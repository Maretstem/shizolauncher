// ShizoMulti joins either a direct Minecraft address or a room through the HTTPS relay.
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { zipEntries, zipRead } from './modcheck.js';
import { safeJoin } from './net.js';

const TOKEN = /^[a-f\d]{48}$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
export const MAX_WORLD_BYTES = 256 * 1024 * 1024;
const ROOM = /^[a-f\d]{24}$/;

export function relayUrl(input) {
  const url = new URL(input);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname)))
      || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Введи HTTPS-адрес ретранслятора без пути');
  }
  return url.origin;
}

export function roomCode(room, key) {
  if (!ROOM.test(room) || !TOKEN.test(key)) throw new Error('Некорректный код комнаты');
  return `${room}.${key}`;
}

export function parseRoomCode(code) {
  const [room, key, extra] = String(code).trim().split('.');
  if (extra !== undefined) throw new Error('Некорректный код комнаты');
  roomCode(room, key);
  return { room, key };
}

export function relayInvitation(relay, code) {
  const { room, key } = parseRoomCode(code);
  return `${relayUrl(relay)}/#${roomCode(room, key)}`;
}

export function parseInvitation(value, fallback) {
  const input = String(value).trim();
  if (!/^https?:\/\//i.test(input)) {
    const { room, key } = parseRoomCode(input);
    return { relay: relayUrl(fallback), code: roomCode(room, key), room };
  }
  const link = new URL(input);
  const { room, key } = parseRoomCode(link.hash.slice(1));
  link.hash = '';
  return { relay: relayUrl(link.href), code: roomCode(room, key), room };
}

export async function checkRelay(relay) {
  const response = await request(relay, '/health', { signal: AbortSignal.timeout(5000) });
  const service = await response.json();
  if (service?.service !== 'shizo-multi' || service?.protocol !== 1) throw new Error('По этому адресу нет совместимого ретранслятора ShizoMulti');
}

async function request(relay, part, { key, method = 'GET', body, size, signal } = {}) {
  const url = new URL(part, relayUrl(relay));
  const response = await fetch(url, {
    method, redirect: 'error', body, duplex: body ? 'half' : undefined,
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(size != null ? { 'content-length': size } : {}) },
    signal: signal || AbortSignal.timeout(body || method === 'GET' ? 120000 : 10000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(text || `Ретранслятор: HTTP ${response.status}`);
  }
  return response;
}

export async function createRoom(relay) {
  const info = await (await request(relay, '/rooms', { method: 'POST' })).json();
  roomCode(info.room, info.viewer);
  roomCode(info.room, info.host);
  return info;
}

export async function releaseWorld(relay, info, archive) {
  const size = (await fs.stat(archive)).size;
  if (size > MAX_WORLD_BYTES) throw new Error('Снимок мира больше 256 МБ');
  const response = await request(relay, `/rooms/${info.room}/world`, {
    key: info.host, method: 'PUT', body: createReadStream(archive), size,
  });
  const { handoff } = await response.json();
  return roomCode(info.room, handoff);
}

export async function downloadWorld(relay, code, target) {
  const { room, key } = parseRoomCode(code);
  const response = await request(relay, `/rooms/${room}/world`, { key });
  const size = Number(response.headers.get('content-length'));
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_WORLD_BYTES) throw new Error('Недопустимый размер снимка мира');
  await pipeline(Readable.fromWeb(response.body), createWriteStream(target, { flags: 'wx' }));
  if ((await fs.stat(target)).size !== size) throw new Error('Снимок мира загружен не полностью');
}

export async function claimWorld(relay, code) {
  const { room, key } = parseRoomCode(code);
  const response = await request(relay, `/rooms/${room}/claim`, { key, method: 'POST' });
  const info = await response.json();
  roomCode(info.room, info.viewer);
  roomCode(info.room, info.host);
  return info;
}

export async function expandWorld(archive, target) {
  const buffer = await fs.readFile(archive);
  if (buffer.length > MAX_WORLD_BYTES) throw new Error('Снимок мира больше 256 МБ');
  const entries = zipEntries(buffer);
  if (!entries.has('world/level.dat')) throw new Error('Снимок не содержит мир Minecraft');
  let total = 0;
  for (const [name, entry] of entries) {
    if (name === 'world/') continue;
    const relative = name.slice('world/'.length).replace(/\/$/, '');
    if (!name.startsWith('world/') || relative.split('/').some((part) =>
      !part || part === '.' || part === '..' || /[\\:\0]/.test(part) || /[. ]$/.test(part)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error('Недопустимый путь в снимке мира');
    const dest = safeJoin(target, relative);
    if (name.endsWith('/')) {
      await fs.mkdir(dest, { recursive: true });
      continue;
    }
    if (total >= 1024 ** 3) throw new Error('Распакованный мир больше 1 ГБ');
    const data = zipRead(buffer, entry, Math.min(64 * 1024 * 1024, 1024 ** 3 - total));
    total += data.length;
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, data, { flag: 'wx' });
  }
}

function tunnel(relay, side, room, key, onSocket, onError) {
  const url = new URL(relayUrl(relay));
  const request = (url.protocol === 'https:' ? https : http).request({
    protocol: url.protocol, hostname: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port || undefined, method: 'CONNECT', path: `/${side}/${room}`,
    headers: { authorization: `Bearer ${key}` }, agent: false,
  });
  request.on('error', () => onError());
  request.on('connect', (res, socket, head) => {
    if (res.statusCode !== 200) { socket.destroy(); onError(); return; }
    socket.setTimeout(0);
    if (head.length) socket.unshift(head);
    onSocket(socket);
  });
  request.end();
  return request;
}

function bridge(a, b) {
  a.on('error', () => b.destroy());
  b.on('error', () => a.destroy());
  a.on('close', () => b.destroy());
  b.on('close', () => a.destroy());
  a.pipe(b).pipe(a);
}

export function hostRoom(relay, info, port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Укажи порт открытого LAN-мира');
  const sockets = new Set();
  let pending;
  let timer;
  let closed = false;
  const wait = () => {
    if (closed) return;
    pending = tunnel(relay, 'host', info.room, info.host, (socket) => {
      if (closed) { socket.destroy(); return; }
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      bridge(socket, net.connect(port, '127.0.0.1'));
      wait();
    }, () => { if (!closed) timer = setTimeout(wait, 1000); });
  };
  wait();
  return () => {
    closed = true;
    clearTimeout(timer);
    pending?.destroy();
    for (const socket of sockets) socket.destroy();
  };
}

export async function joinRoom(relay, code) {
  relayUrl(relay);
  const { room, key } = parseRoomCode(code);
  const clients = new Set();
  const server = net.createServer((local) => {
    clients.add(local);
    const pending = tunnel(relay, 'join', room, key, (socket) => {
      if (local.destroyed) socket.destroy();
      else bridge(local, socket);
    }, () => local.destroy());
    pending.setTimeout(8000, () => pending.destroy());
    local.on('error', () => local.destroy());
    local.on('close', () => { pending.destroy(); clients.delete(local); });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { address: `127.0.0.1:${server.address().port}`, close() {
    server.close();
    for (const client of clients) client.destroy();
  } };
}
