import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkRelay, claimWorld, createRoom, downloadWorld, expandWorld, hostRoom, joinRoom, parseInvitation, relayInvitation, releaseWorld, roomCode } from '../src/main/core/multi.js';
import { zipFiles } from '../src/main/core/net.js';
import { makeRelay } from '../tools/multi-relay.mjs';

const start = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const close = (server) => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); });

async function exchange(address, payload) {
  const [, port] = address.split(':');
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(port), '127.0.0.1', () => socket.write(payload));
    socket.setTimeout(800, () => socket.destroy());
    socket.once('data', (data) => { resolve(data.toString()); socket.destroy(); });
    socket.once('error', reject);
    socket.once('close', () => reject(new Error('Tunnel closed without a reply')));
  });
}

async function reconnect(address, payload) {
  for (let attempt = 0; attempt < 8; attempt++) {
    try { return await exchange(address, payload); }
    catch (error) {
      if (attempt === 7) throw error;
      await sleep(80);
    }
  }
}

test('ShizoMulti: tunnel traffic and hand the world to a new host in the same room', { timeout: 15000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-multi-'));
  const storage = path.join(root, 'rooms');
  const tls = process.env.SHIZO_TEST_RELAY_CERT ? {
    cert: await fs.readFile(process.env.SHIZO_TEST_RELAY_CERT),
    key: await fs.readFile(process.env.SHIZO_TEST_RELAY_KEY),
  } : undefined;
  let relay = await makeRelay({ storage, tls });
  const gameA = net.createServer((socket) => socket.on('data', (data) => socket.write('A:' + data)));
  const gameB = net.createServer((socket) => socket.on('data', (data) => socket.write('B:' + data)));
  const relayPort = await start(relay);
  const url = `${tls ? 'https' : 'http'}://127.0.0.1:${relayPort}`;
  const a = await start(gameA);
  const b = await start(gameB);
  let stopA, stopB, guest;
  try {
    await checkRelay(url);
    const first = await createRoom(url);
    stopA = hostRoom(url, first, a);
    const invitation = relayInvitation(url, roomCode(first.room, first.viewer));
    const next = parseInvitation(invitation, '');
    assert.equal(next.relay, url);
    guest = await joinRoom(next.relay, next.code);
    assert.equal(await reconnect(guest.address, 'hello'), 'A:hello');
    stopA();

    await fs.mkdir(path.join(root, 'world'));
    await fs.writeFile(path.join(root, 'world', 'level.dat'), 'example world');
    const archive = path.join(root, 'snapshot.zip');
    await zipFiles(archive, root, ['world']);
    const handoff = await releaseWorld(url, first, archive);
    await close(relay);
    relay = await makeRelay({ storage, tls });
    await new Promise((resolve, reject) => {
      relay.once('error', reject);
      relay.listen(relayPort, '127.0.0.1', resolve);
    });
    const copy = path.join(root, 'received.zip');
    await assert.rejects(downloadWorld(url, roomCode(first.room, first.viewer), copy), /Доступ/);
    await downloadWorld(url, handoff, copy);
    await expandWorld(copy, path.join(root, 'extracted'));
    assert.equal(await fs.readFile(path.join(root, 'extracted', 'level.dat'), 'utf8'), 'example world');
    const second = await claimWorld(url, handoff);
    assert.notEqual(second.host, first.host);
    assert.equal(second.viewer, first.viewer);
    await assert.rejects(claimWorld(url, handoff), /Доступ/);
    stopB = hostRoom(url, second, b);
    assert.equal(await reconnect(guest.address, 'hello'), 'B:hello');
  } finally {
    stopA?.();
    stopB?.();
    guest?.close();
    await Promise.all([close(relay), close(gameA), close(gameB)]);
    await fs.rm(root, { recursive: true, force: true });
  }
});
