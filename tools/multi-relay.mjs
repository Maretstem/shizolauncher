import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

const DAY = 24 * 60 * 60 * 1000;
const MAX_ROOMS = 16;
const MAX_PAIRS = 12;
const MAX_WORLD_BYTES = 256 * 1024 * 1024;
const token = (bytes = 24) => randomBytes(bytes).toString('hex');
const json = (response, value) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
const fail = (response, code, message) => response.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }).end(message);
const identity = (request) => request.headers.authorization?.match(/^Bearer ([a-f\d]{48})$/)?.[1];

export async function makeRelay({ storage, tls }) {
  await fs.mkdir(storage, { recursive: true, mode: 0o700 });
  const rooms = new Map();
  // Only paused worlds survive relay restarts. A live Minecraft tunnel is always ephemeral.
  for (const id of (await fs.readdir(storage)).filter((name) => /^[a-f\d]{24}$/.test(name)).slice(0, MAX_ROOMS)) {
    try {
      const state = JSON.parse(await fs.readFile(path.join(storage, id, 'room.json'), 'utf8'));
      if (state.id !== id || !/^[a-f\d]{48}$/.test(state.handoff ?? '')) continue;
      if (Date.now() - state.touched <= DAY) {
        rooms.set(id, { ...state, waiting: null, active: new Set(), busy: false });
      } else {
        await fs.rm(path.join(storage, id), { recursive: true, force: true });
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const pausedFile = (room) => path.join(storage, room.id, 'world.zip');
  const metaFile = (room) => path.join(storage, room.id, 'room.json');
  const disconnect = (room) => {
    room.waiting?.destroy();
    for (const socket of room.active) socket.destroy();
  };
  const handle = async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') return json(res, { service: 'shizo-multi', protocol: 1 });
    if (req.method === 'POST' && req.url === '/rooms') {
      if (rooms.size >= MAX_ROOMS) return fail(res, 503, 'На ретрансляторе закончились комнаты');
      const id = token(12);
      const room = { id, host: token(), viewer: token(), handoff: null, busy: false, waiting: null, active: new Set(), touched: Date.now() };
      rooms.set(id, room);
      return json(res, { room: id, host: room.host, viewer: room.viewer });
    }
    const match = /^\/rooms\/([a-f\d]{24})\/(world|claim)$/.exec(req.url ?? '');
    const room = rooms.get(match?.[1]);
    if (!room) return fail(res, 404, 'Комната не найдена');
    const key = identity(req);
    if (match[2] === 'world' && req.method === 'PUT' && key === room.host) {
      if (room.busy || room.handoff) return fail(res, 409, 'Передача мира уже началась');
      const size = Number(req.headers['content-length']);
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_WORLD_BYTES) return fail(res, 413, 'Превышен размер снимка мира');
      room.busy = true;
      const dest = pausedFile(room);
      try {
        await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
        await pipeline(req, createWriteStream(dest + '.part', { flags: 'w', mode: 0o600 }));
        if ((await fs.stat(dest + '.part')).size !== size) throw new Error('Снимок получен не полностью');
        await fs.rename(dest + '.part', dest);
        const handoff = token();
        const touched = Date.now();
        await fs.writeFile(metaFile(room) + '.part', JSON.stringify({ id: room.id, host: room.host, viewer: room.viewer, handoff, touched }), { mode: 0o600 });
        await fs.rename(metaFile(room) + '.part', metaFile(room));
        Object.assign(room, { handoff, touched });
        disconnect(room);
        return json(res, { handoff });
      } finally {
        room.busy = false;
        await fs.rm(dest + '.part', { force: true });
        await fs.rm(metaFile(room) + '.part', { force: true });
      }
    }
    if (match[2] === 'world' && req.method === 'GET' && room.handoff && key === room.handoff) {
      const file = pausedFile(room);
      const handle = await fs.open(file);
      try {
        const { size } = await handle.stat();
        res.writeHead(200, { 'content-type': 'application/zip', 'content-length': size });
        await pipeline(handle.createReadStream(), res);
      } finally { await handle.close(); }
      return;
    }
    if (match[2] === 'claim' && req.method === 'POST' && room.handoff && key === room.handoff) {
      if (room.busy) return fail(res, 409, 'Передача мира уже началась');
      room.busy = true;
      try {
        await fs.rm(metaFile(room), { force: true });
        room.handoff = null;
        room.host = token();
        room.touched = Date.now();
        disconnect(room);
        return json(res, { room: room.id, viewer: room.viewer, host: room.host });
      } finally { room.busy = false; }
    }
    return fail(res, 403, 'Доступ к комнате не разрешён');
  };
  const serve = (req, res) => handle(req, res).catch(() => {
    if (!res.headersSent) fail(res, 500, 'Ретранслятор не смог обработать запрос');
    else res.destroy();
  });
  const server = tls ? https.createServer(tls, serve) : http.createServer(serve);
  server.on('connect', (req, socket, head) => {
    socket.on('error', () => {});
    const match = /^\/(host|join)\/([a-f\d]{24})$/.exec(req.url ?? '');
    const room = rooms.get(match?.[2]);
    const reject = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    if (!room || room.handoff || room.busy || head.length) return reject('409 Room unavailable');
    room.touched = Date.now();
    const key = identity(req);
    if (match[1] === 'host' && key === room.host) {
      if (room.waiting) return reject('409 Host already waiting');
      room.waiting = socket;
      socket.on('close', () => { if (room.waiting === socket) room.waiting = null; });
      socket.on('end', () => socket.destroy());
      socket.resume();
      socket.setTimeout(30000, () => socket.destroy());
      return;
    }
    if (match[1] !== 'join' || key !== room.viewer) return reject('403 Forbidden');
    if (!room.waiting || room.active.size >= 2 * MAX_PAIRS) return reject('503 Host unavailable');
    const host = room.waiting;
    room.waiting = null;
    host.setTimeout(0);
    for (const [a, b] of [[host, socket], [socket, host]]) {
      room.active.add(a);
      a.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      a.on('close', () => { room.active.delete(a); b.destroy(); });
      a.pipe(b);
    }
  });
  const cleanup = setInterval(() => {
    for (const [id, room] of rooms) {
      if (room.busy || room.active.size || Date.now() - room.touched < DAY) continue;
      rooms.delete(id);
      disconnect(room);
      fs.rm(path.join(storage, id), { recursive: true, force: true }).catch(() => {});
    }
  }, 60000);
  cleanup.unref();
  server.on('close', () => { clearInterval(cleanup); for (const room of rooms.values()) disconnect(room); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { SHIZO_MULTI_CERT: cert, SHIZO_MULTI_KEY: key } = process.env;
  if (!!cert !== !!key) throw new Error('Configure both SHIZO_MULTI_CERT and SHIZO_MULTI_KEY');
  const tls = cert ? { cert: await fs.readFile(cert), key: await fs.readFile(key) } : null;
  const server = await makeRelay({ tls, storage: path.resolve(process.env.SHIZO_MULTI_STORAGE || 'multi-worlds') });
  const port = Number(process.env.SHIZO_MULTI_PORT || 29425);
  server.listen(port, tls ? '0.0.0.0' : '127.0.0.1', () => console.log(`ShizoMulti listening on ${port}`));
}
