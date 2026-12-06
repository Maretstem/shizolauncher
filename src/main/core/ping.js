// Server List Ping: онлайн, MOTD и задержка сервера Minecraft.
import dns from 'node:dns/promises';
import net from 'node:net';
import { rawFetch } from './net.js';

function varint(n) {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return Buffer.from(out);
}

// -> [значение, смещение после] либо null, если данных пока не хватает
function readVarint(buf, at) {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    if (at + i >= buf.length) return null;
    const b = buf[at + i];
    value |= (b & 0x7f) << (7 * i);
    if (!(b & 0x80)) return [value, at + i + 1];
  }
  throw new Error('Некорректный ответ сервера');
}

const text = (c) => (typeof c === 'string' ? c : (c?.text ?? '') + (c?.extra ?? []).map(text).join('')).replace(/§./g, '');

// explicit — порт написан в адресе. Без него игра сама находит порт по SRV-записи домена (как play.shizostan.fun)
export function parseAddress(address) {
  const [host, port] = String(address).trim().split(':');
  return { host, port: Number(port) || 25565, explicit: !!Number(port) };
}

// Свежий адрес сервера в обход кэша DNS у игрока. Когда SRV-запись домена меняют (переезд хостинга, новый порт),
// провайдер и Windows ещё часами отдают старую — и игра уходит на старый сервер. Спрашиваем публичные DNS
// по HTTPS напрямую (Google, Cloudflare), потом обычный DNS. -> { host: IP, port, explicit: true, target } или null
const DOH = ['https://dns.google/resolve', 'https://cloudflare-dns.com/dns-query'];
async function doh(name, type) {
  for (const base of DOH) {
    try {
      const res = await rawFetch(`${base}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { Accept: 'application/dns-json' }, cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (!res.ok) continue;
      const j = await res.json();
      if (j.Status !== 0) return [];
      return (j.Answer ?? []).filter((a) => a.type === (type === 'SRV' ? 33 : 1)).map((a) => a.data);
    } catch {
      // этот DNS недоступен — пробуем следующий
    }
  }
  return null; // ни один не ответил
}

export async function freshAddress(address, resolver = { doh, dns }) {
  const { host, explicit, port: given } = parseAddress(address);
  if (net.isIP(host)) return null;
  let target = host;
  let port = given;
  if (!explicit) {
    let srv = await resolver.doh(`_minecraft._tcp.${host}`, 'SRV');
    srv = srv?.length ? srv.map((d) => d.split(/\s+/)).map(([, , p, name]) => ({ name, port: Number(p) })) : srv === null ? await resolver.dns.resolveSrv(`_minecraft._tcp.${host}`).catch(() => []) : [];
    if (srv[0]) ({ name: target, port } = srv[0]);
  }
  target = target.replace(/\.$/, '');
  let ips = await resolver.doh(target, 'A');
  if (!ips?.length) ips = await resolver.dns.resolve4(target).catch(() => []);
  const ip = ips.find((x) => net.isIPv4(x));
  return ip ? { host: ip, port, explicit: true, target: `${target}:${port}` } : null;
}

export async function ping(address, timeout = 4000) {
  let { host, port } = parseAddress(address);
  if (!address.includes(':')) {
    const [srv] = await dns.resolveSrv(`_minecraft._tcp.${host}`).catch(() => []);
    if (srv) ({ name: host, port } = srv);
  }
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const sock = net.connect({ host, port });
    let buf = Buffer.alloc(0);
    sock.setTimeout(timeout, () => sock.destroy(new Error('Сервер не отвечает')));
    sock.on('error', reject);
    sock.on('connect', () => {
      const name = Buffer.from(host);
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(port);
      const handshake = Buffer.concat([varint(0), varint(0), varint(name.length), name, portBuf, varint(1)]);
      sock.write(Buffer.concat([varint(handshake.length), handshake, varint(1), varint(0)]));
    });
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      try {
        const len = readVarint(buf, 0);
        if (!len || buf.length < len[1] + len[0]) return;
        const id = readVarint(buf, len[1]);
        const str = readVarint(buf, id[1]);
        const s = JSON.parse(buf.subarray(str[1], str[1] + str[0]).toString());
        // sample — ники игроков онлайн (сервер отдаёт до 12; некоторые серверы прячут их или пишут туда текст)
        const players = (s.players?.sample ?? []).map((p) => text(p.name).trim()).filter((n) => /^[A-Za-z0-9_]{2,16}$/.test(n));
        resolve({ online: s.players?.online ?? 0, max: s.players?.max ?? 0, players, motd: text(s.description).trim(), version: s.version?.name ?? '', latency: Date.now() - started });
      } catch (e) {
        reject(e);
      }
      sock.destroy();
    });
  });
}
