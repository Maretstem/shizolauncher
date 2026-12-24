import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { offlineAccount, offlineUuid } from '../src/main/core/auth.js';
import { OS, allowed, buildArgs, libraryFiles, mavenPath, mergeVersion, splitCommand } from '../src/main/core/minecraft.js';
import { mrpackLoader } from '../src/main/core/modrinth.js';
import { downloadAll, httpsUrl, safeJoin, useDownloadPlan, zipFiles } from '../src/main/core/net.js';
import { packTasks, staleFiles } from '../src/main/core/pack.js';
import { parseAddress, ping } from '../src/main/core/ping.js';
import { gameEnvironment, proxyConfig } from '../src/main/core/settings.js';
import { migrateAppearance } from '../src/main/core/themes.js';
import { worldDir } from '../src/main/core/worlds.js';
import { compareVersions } from '../src/main/core/update.js';
import { curseForgeManifest } from '../src/main/core/curseforge.js';

const win = { name: 'windows', arch: 'x64' };
const mac = { name: 'osx', arch: 'arm64' };
const packPlan = process.env.SHIZO_TEST_RUST
  ? (input) => JSON.parse(execFileSync(process.env.SHIZO_TEST_RUST, ['pack-plan'], { input: JSON.stringify(input), encoding: 'utf8' }))
  : undefined;

test('настройки запуска, прокси и перенос старого оформления', () => {
  assert.deepEqual(splitCommand('run "-Dpath=C:\\My Games" ""'), ['run', '-Dpath=C:\\My Games', '']);
  assert.deepEqual({ ...gameEnvironment('A=some value\nB=one=two') }, { A: 'some value', B: 'one=two' });
  assert.throws(() => gameEnvironment('bad name=value'), /ИМЯ/);
  assert.equal(proxyConfig({ proxyMode: 'socks5', proxyHost: '::1', proxyPort: 1080 }).proxyRules, 'socks5://[::1]:1080');
  assert.throws(() => proxyConfig({ proxyMode: 'http', proxyHost: 'https://example.com', proxyPort: 80 }), /адрес/);
  const saved = { layoutTheme: { id: 'workbench', palette: 'mono', accent: '#508ade' } };
  assert.equal(migrateAppearance(saved), true);
  assert.deepEqual(saved, { uiMode: 'classic', theme: 'mono', accent: '#508ade' });
  assert.equal(migrateAppearance(saved), false);
  const violet = { layoutTheme: { id: 'violet-hub', palette: 'night', accent: '#83a3ff' }, accent: '#43ac84' };
  assert.equal(migrateAppearance(violet), true);
  assert.deepEqual(violet, { uiMode: 'modern', theme: 'night', accent: '#43ac84' });
  const invalid = { layoutTheme: { id: 'violet-hub', palette: 'unsupported', accent: 'invalid' }, theme: 'sunset' };
  migrateAppearance(invalid);
  assert.deepEqual(invalid, { uiMode: 'modern', theme: 'sunset' });
  assert.equal(compareVersions('1.10.0-beta.1', '1.9.4'), 1);
  assert.equal(compareVersions('1.10.0-beta.1', '1.10.0'), -1);
  assert.equal(compareVersions('1.10.0-beta.10', '1.10.0-beta.2'), 1);
});

test('путь мира остаётся внутри saves', () => {
  const dir = path.resolve('game');
  assert.equal(worldDir(dir, 'Мой мир'), path.join(dir, 'saves', 'Мой мир'));
  for (const folder of ['.', '..', '../world', '']) {
    assert.throws(() => worldDir(dir, folder), /Некорректная папка/);
  }
});

test('выбранные папки находят сборки и Java без переноса старых файлов', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const { setLocations } = await import('../src/main/core/locations.js');
  const { createInstance, listInstances } = await import('../src/main/core/instances.js');
  const { findJavas } = await import('../src/main/core/java.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-locations-'));
  try {
    await createInstance(root, { id: 'old', name: 'Old', mc: '1.21' });
    const instances = path.join(root, 'Другие сборки');
    const runtimes = path.join(root, 'Моя Java');
    setLocations(root, { instances, runtimes });
    assert.deepEqual(await listInstances(root), []);
    await createInstance(root, { id: 'new', name: 'New', mc: '1.21' });
    assert.deepEqual((await listInstances(root)).map((item) => item.id), ['new']);
    const java = path.join(runtimes, 'jre', 'bin', process.platform === 'win32' ? 'javaw.exe' : 'java');
    await fs.mkdir(path.dirname(java), { recursive: true });
    await fs.writeFile(java, '');
    await fs.writeFile(path.join(runtimes, 'jre', 'release'), 'JAVA_VERSION="21.0.4"\nOS_ARCH="amd64"\n');
    const native = process.env.SHIZO_TEST_RUST ? (input) => JSON.parse(execFileSync(process.env.SHIZO_TEST_RUST, ['java-scan'], { input: JSON.stringify(input), encoding: 'utf8' })) : undefined;
    const runtime = (await findJavas(root, {}, native)).find((candidate) => candidate.path === java);
    assert.equal(runtime.major, 21);
    assert.equal(runtime.architecture, 'amd64');
    setLocations(root, {});
    assert.deepEqual((await listInstances(root)).map((item) => item.id), ['old']);
  } finally {
    setLocations(root, {});
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Rust-план загрузки сохраняет настройки и не пропускает проверку хеша', { skip: !process.env.SHIZO_TEST_RUST }, async () => {
  const fs = await import('node:fs/promises');
  const http = await import('node:http');
  const os = await import('node:os');
  const { createHash } = await import('node:crypto');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-download-plan-'));
  let requests = 0;
  const server = http.createServer((_req, res) => { requests++; res.end('new'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/file`;
  const sha1 = createHash('sha1').update('new').digest('hex');
  useDownloadPlan((tasks) => JSON.parse(execFileSync(process.env.SHIZO_TEST_RUST, ['download-plan'], { input: JSON.stringify(tasks), encoding: 'utf8' })));
  try {
    const tasks = await Promise.all(Array.from({ length: 12 }, async (_, i) => {
      const dest = path.join(root, String(i));
      await fs.writeFile(dest, i < 2 ? 'old' : 'new');
      return { dest, url, sha1, size: 3, keep: i === 0 };
    }));
    assert.equal(await downloadAll(tasks), 1);
    assert.equal(requests, 1);
    assert.equal(await fs.readFile(tasks[0].dest, 'utf8'), 'old');
    assert.equal(await fs.readFile(tasks[1].dest, 'utf8'), 'new');
  } finally {
    useDownloadPlan(undefined);
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('аргументы Minecraft из Rust совпадают с JavaScript у старых и новых профилей', { skip: !process.env.SHIZO_TEST_RUST }, () => {
  const vars = { name: 'Two Words', natives_directory: 'C:/Mine Craft/natives', classpath: 'libs.jar' };
  const os = OS;
  const profiles = [
    { mainClass: 'game.Main', minecraftArguments: '--name ${name} --unknown ${missing}' },
    { mainClass: 'game.Main', arguments: {
      jvm: ['-Dname=${name}', { rules: [{ action: 'allow', os }], value: ['-Dgfx=win', 'literal'] }],
      game: [{ rules: [{ action: 'allow', features: { resolution: true } }], value: ['--resolution', 'large'] }, '--user=${name}'],
    } },
  ];
  for (const profile of profiles) {
    const options = { features: { resolution: true }, jvmExtra: ['-Xmx2G'], gameExtra: ['--fullscreen'] };
    const native = JSON.parse(execFileSync(process.env.SHIZO_TEST_RUST, ['minecraft-args'], {
      input: JSON.stringify({ profile, vars, os, ...options }), encoding: 'utf8',
    }));
    assert.deepEqual(native, buildArgs(profile, vars, options));
  }
});

test('правила Mojang', () => {
  assert.equal(allowed(undefined), true);
  assert.equal(allowed([{ action: 'allow', os: { name: 'osx' } }], {}, win), false);
  assert.equal(allowed([{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }], {}, mac), false);
  assert.equal(allowed([{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }], {}, win), true);
  assert.equal(allowed([{ action: 'allow', features: { is_demo_user: true } }], {}, win), false);
  assert.equal(allowed([{ action: 'allow', features: { has_custom_resolution: true } }], { has_custom_resolution: true }, win), true);
});

test('maven-пути', () => {
  assert.equal(mavenPath('net.fabricmc:fabric-loader:0.16.9'), 'net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar');
  assert.equal(mavenPath('org.lwjgl:lwjgl:3.3.3:natives-windows'), 'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar');
});

test('оффлайн-аккаунт: UUID как у ванильного сервера', () => {
  assert.equal(offlineUuid('Notch'), 'b50ad385829d3141a2167e7d7539ba7f');
  assert.throws(() => offlineAccount('a b'));
  assert.throws(() => offlineAccount('ab'));
  assert.equal(offlineAccount('Shizo_1').type, 'offline');
});

test('загрузчик поверх ванилы: библиотеки потомка главнее, аргументы склеиваются', () => {
  const vanilla = { id: '1.21', mainClass: 'net.minecraft.Main', libraries: [{ name: 'org.ow2.asm:asm:9.6' }, { name: 'a:b:1' }], arguments: { jvm: ['-cp', '${classpath}'], game: ['--username', '${auth_player_name}'] } };
  const fabric = { id: 'fabric', inheritsFrom: '1.21', mainClass: 'Knot', libraries: [{ name: 'org.ow2.asm:asm:9.7', url: 'https://maven.fabricmc.net/' }], arguments: { jvm: ['-DFabric'], game: [] } };
  const v = mergeVersion(vanilla, fabric);
  assert.equal(v.mainClass, 'Knot');
  assert.equal(v.jar, '1.21');
  const libs = libraryFiles(v, 'R', win);
  assert.equal(libs.length, 2);
  assert.ok(libs[0].url.startsWith('https://maven.fabricmc.net/org/ow2/asm/asm/9.7/'));
  const args = buildArgs(v, { classpath: 'CP', auth_player_name: 'Bob' }, { jvmExtra: ['-Xmx2G'], gameExtra: ['--x'] });
  assert.deepEqual(args, ['-Xmx2G', '-cp', 'CP', '-DFabric', 'Knot', '--username', 'Bob', '--x']);
});

test('аргументы: правила с features и старый формат', () => {
  const v = { mainClass: 'M', arguments: { jvm: ['-cp', '${classpath}'], game: [{ rules: [{ action: 'allow', features: { is_quick_play_multiplayer: true } }], value: ['--quickPlayMultiplayer', '${quickPlayMultiplayer}'] }] } };
  assert.deepEqual(buildArgs(v, { classpath: 'CP', quickPlayMultiplayer: 'h:1' }), ['-cp', 'CP', 'M']);
  assert.deepEqual(buildArgs(v, { classpath: 'CP', quickPlayMultiplayer: 'h:1' }, { features: { is_quick_play_multiplayer: true } }).slice(-2), ['--quickPlayMultiplayer', 'h:1']);
  const legacy = { mainClass: 'M', minecraftArguments: '--username ${auth_player_name}' };
  assert.deepEqual(buildArgs(legacy, { natives_directory: 'N', classpath: 'CP', auth_player_name: 'Bob' }), ['-Djava.library.path=N', '-cp', 'CP', 'M', '--username', 'Bob']);
});

test('пути и адреса из внешних данных', () => {
  assert.equal(safeJoin('base', 'mods/a.jar'), path.resolve('base', 'mods', 'a.jar'));
  for (const bad of ['../x', 'mods/../../x', path.resolve('/etc/passwd'), '', null]) assert.throws(() => safeJoin('base', bad));
  assert.throws(() => httpsUrl('file:///c:/x'));
  assert.equal(httpsUrl('files/a b.jar', 'https://h.ru/pack/pack.json'), 'https://h.ru/pack/files/a%20b.jar');
});

test('сборка: задачи, относительные адреса, удаление только своих старых файлов', () => {
  const m = { files: [{ path: 'mods/Мод 1.jar', sha1: 'x', size: 1 }, { path: 'config/a.toml', overwrite: false }, { path: 'mods/b.jar', url: 'https://cdn.ru/b.jar' }] };
  const t = packTasks(m, 'https://h.ru/pack/pack.json', 'G');
  assert.equal(t[0].url, 'https://h.ru/pack/files/mods/%D0%9C%D0%BE%D0%B4%201.jar');
  assert.equal(t[1].keep, true);
  assert.equal(t[2].url, 'https://cdn.ru/b.jar');
  assert.throws(() => packTasks({ files: [{ path: '../../evil.exe' }] }, 'https://h.ru/pack.json', 'G'));
  assert.deepEqual(staleFiles(['mods/old.jar', 'mods/b.jar'], m), ['mods/old.jar']);
  assert.deepEqual(staleFiles(undefined, m), []);
});

test('mrpack: загрузчик', () => {
  assert.deepEqual(mrpackLoader({ minecraft: '1.21', 'fabric-loader': '0.16' }), { type: 'fabric', version: '0.16' });
  assert.equal(mrpackLoader({ minecraft: '1.21' }), null);
  assert.deepEqual(mrpackLoader({ minecraft: '1.21', forge: '1' }), { type: 'forge', version: '1' });
});

test('пинг сервера', async () => {
  assert.deepEqual(parseAddress('mc.ru'), { host: 'mc.ru', port: 25565, explicit: false });
  assert.deepEqual(parseAddress('mc.ru:1234'), { host: 'mc.ru', port: 1234, explicit: true });
  assert.deepEqual(parseAddress('[::1]:1234'), { host: '::1', port: 1234, explicit: true });
  const json = Buffer.from(JSON.stringify({ players: { online: 7, max: 50 }, version: { name: '1.21.11' }, description: { text: '§dSHIZO', extra: [{ text: 'STAN' }] } }));
  const payload = Buffer.concat([Buffer.from([0x00, json.length]), json]); // id пакета + длина строки (json < 128 байт)
  const server = net.createServer((s) => s.once('data', () => s.write(Buffer.concat([Buffer.from([payload.length]), payload]))));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const address = `127.0.0.1:${server.address().port}`;
    const r = await ping(address);
    assert.equal(r.online, 7);
    assert.equal(r.max, 50);
    assert.equal(r.motd, 'SHIZOSTAN');
    if (process.env.SHIZO_TEST_RUST) {
      const native = await ping(address, 4000, (host, port) => new Promise((resolve, reject) => {
        execFile(process.env.SHIZO_TEST_RUST, ['minecraft-ping', host, String(port)], { timeout: 5000 }, (error, stdout) => {
          if (error) reject(error);
          else resolve(JSON.parse(stdout));
        });
      }));
      assert.deepEqual({ ...native, latency: 0 }, { ...r, latency: 0 });
    }
  } finally {
    server.close();
  }
});

test('сборка сервера: установка, обновление, удаление убранных файлов, конфиги не перезаписываются', async () => {
  const fs = await import('node:fs/promises');
  const http = await import('node:http');
  const os = await import('node:os');
  const { createHash } = await import('node:crypto');
  const { syncPack, packStatus, PACK_ID } = await import('../src/main/core/pack.js');
  const { gameDir } = await import('../src/main/core/instances.js');

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-test-'));
  const served = {}; // url -> содержимое
  const file = (p, body, extra = {}) => ((served[`/files/${p}`] = body), { path: p, sha1: createHash('sha1').update(body).digest('hex'), size: body.length, ...extra });
  const publish = (version, files) => (served['/pack.json'] = JSON.stringify({ name: 'T', version, minecraft: '1.21.11', loader: { type: 'fabric', version: '0.1' }, files }));
  const server = http.createServer((req, res) => (served[req.url] != null ? res.end(served[req.url]) : res.writeHead(404).end()));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/pack.json`;
  const dir = gameDir(root, PACK_ID);
  const read = (p) => fs.readFile(path.join(dir, p), 'utf8').catch(() => null);
  try {
    publish('1.0', [file('mods/a.jar', 'A1'), file('mods/old.jar', 'OLD'), file('config/x.toml', 'default', { overwrite: false })]);
    assert.equal((await packStatus(root, url)).installed, null);
    const installed = await syncPack(root, url, { plan: packPlan });
    assert.deepEqual(installed.changes, { added: [], removed: [] });
    assert.equal(await read('mods/a.jar'), 'A1');
    assert.deepEqual(await packStatus(root, url).then((s) => [s.installed, s.updateAvailable]), ['1.0', false]);

    await fs.writeFile(path.join(dir, 'config/x.toml'), 'мои настройки');
    await fs.writeFile(path.join(dir, 'mods/minimap.jar'), 'свой мод игрока');
    await fs.writeFile(path.join(dir, 'mods/a.jar'), 'испорчен');
    publish('1.1', [file('mods/a.jar', 'A2'), file('config/x.toml', 'new default', { overwrite: false })]);
    assert.equal((await packStatus(root, url)).updateAvailable, true);
    const updated = await syncPack(root, url, { plan: packPlan });
    assert.deepEqual(updated.changes, { added: [], removed: ['old.jar'] });
    assert.equal(await read('mods/a.jar'), 'A2'); // обновлён
    assert.equal(await read('mods/old.jar'), null); // убран из сборки — удалён
    assert.equal(await read('mods/minimap.jar'), 'свой мод игрока'); // чужое не трогаем
    assert.equal(await read('config/x.toml'), 'мои настройки'); // настройки игрока целы

    served['/files/mods/a.jar'] = 'ПОДМЕНА';
    await fs.rm(path.join(dir, 'mods/a.jar'));
    await assert.rejects(syncPack(root, url, { plan: packPlan }), /хеш/); // подменённый файл не принимается
    assert.equal(await read('mods/a.jar'), null);
  } finally {
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('панель сборки: ключ мода и следующая версия', async () => {
  const { modKey, nextVersion } = await import('../tools/pack-panel.mjs');
  assert.equal(modKey('binary-barrier-1.4.1.jar'), modKey('binary-barrier-1.2.0.jar'));
  assert.equal(modKey('sodium-fabric-0.8.15-beta.1+mc1.21.11.jar'), modKey('sodium-fabric-0.8.14+mc1.21.11.jar'));
  assert.notEqual(modKey('sodium-fabric-0.8.14.jar'), modKey('sodium-extra-fabric-0.9.5.jar'));
  assert.notEqual(modKey('fabric-api-0.141.6.jar'), modKey('fabric-language-kotlin-1.14.2.jar'));
  assert.equal(modKey('races.jar'), 'races');
  assert.equal(nextVersion('1.0.5'), '1.0.6');
  assert.equal(nextVersion('1.9'), '1.10');
  assert.equal(nextVersion(undefined), '1.0.0');
});

test('веб-панель: публикация через API GitHub (макет сервера)', async (t) => {
  const corePath = new URL('../../shizostan-pack/admin/core.js', import.meta.url);
  const fs = await import('node:fs');
  if (!fs.existsSync(corePath)) return t.skip('нет папки shizostan-pack');
  const http = await import('node:http');
  const { createHash } = await import('node:crypto');
  const core = await import(corePath.href);
  const sha1 = (s) => createHash('sha1').update(s).digest('hex');
  const gitSha = (buf) => sha1(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf]));

  // Макет: blobs по sha, одно дерево, ветки
  const blobs = new Map();
  const put = (text) => { const b = Buffer.from(text); blobs.set(gitSha(b), b); return gitSha(b); };
  const a = put('AAA'), old = put('OLD'), site = put('uploaded-via-site');
  const pack0 = { name: 'T', version: '1.0', minecraft: '1.21.11', loader: { type: 'fabric', version: '0.1' }, changelog: '', files: [
    { path: 'mods/a-1.0.jar', sha1: sha1('AAA'), size: 3, git: a },
    { path: 'mods/old-1.0.jar', sha1: sha1('OLD'), size: 3, git: old },
  ] };
  let tree = { 'pack.json': put(JSON.stringify(pack0)), 'files/mods/a-1.0.jar': a, 'files/mods/old-1.0.jar': old, 'files/mods/site-1.0.jar': site };
  const refs = { main: 'c0' };
  const commits = { c0: { tree: 't0' } };
  const trees = { t0: tree };
  const calls = [];
  let race = null; // что «другой админ» успевает сделать прямо перед нашим обновлением ветки
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    const p = req.url.replace('/repos/Maretstem/shizo-mods', '');
    calls.push(`${req.method} ${p.split('?')[0].replace(/[0-9a-f]{40}/, ':sha')}`);
    const json = (code, d) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(d));
    let m;
    if (p === '') return json(200, { permissions: { push: req.headers.authorization === 'Bearer good' } });
    if ((m = p.match(/^\/git\/ref\/heads\/(.+)$/))) return json(200, { object: { sha: refs[m[1]] } });
    if ((m = p.match(/^\/git\/commits\/(.+)$/))) return json(200, { tree: { sha: commits[m[1]].tree } });
    if ((m = p.match(/^\/git\/trees\/([^?]+)/))) return json(200, { truncated: false, tree: Object.entries(trees[m[1]]).map(([path, sha]) => ({ path, sha, type: 'blob', size: blobs.get(sha).length })) });
    if (req.method === 'GET' && (m = p.match(/^\/git\/blobs\/(.+)$/))) return res.writeHead(200).end(blobs.get(m[1]));
    if (req.method === 'POST' && p === '/git/blobs') { const b = Buffer.from(body.content, 'base64'); blobs.set(gitSha(b), b); return json(201, { sha: gitSha(b) }); }
    if (req.method === 'POST' && p === '/git/trees') {
      const next = { ...trees[body.base_tree] };
      for (const e of body.tree) { if (e.sha === null) delete next[e.path]; else next[e.path] = e.sha ?? put(e.content); }
      trees.t1 = next; return json(201, { sha: 't1' });
    }
    if (req.method === 'POST' && p === '/git/commits') { commits.c1 = { tree: body.tree, parents: body.parents, message: body.message }; return json(201, { sha: 'c1' }); }
    if (req.method === 'PATCH' && (m = p.match(/^\/git\/refs\/heads\/(.+)$/))) {
      if (m[1] === 'main' && race) { race(); race = null; return json(422, { message: 'Update is not a fast forward' }); }
      if (!refs[m[1]]) return json(422, {}); refs[m[1]] = body.sha; return json(200, {});
    }
    if (req.method === 'POST' && p === '/git/refs') { refs[body.ref.replace('refs/heads/', '')] = body.sha; return json(201, {}); }
    json(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal(await core.canPush(core.client('bad', base)), false);
    const gh = core.client('good', base);
    assert.equal(await core.canPush(gh), true);
    const state = await core.loadState(gh);
    assert.deepEqual(state.files.map((f) => `${f.path}:${f.status}`), ['mods/a-1.0.jar:same', 'mods/old-1.0.jar:same', 'mods/site-1.0.jar:new']);
    await assert.rejects(core.publish(gh, state, { version: '1.0' }), /уже выпущена/);
    await assert.rejects(core.publish(gh, state, { version: '1.1', adds: [{ name: '../x.jar', data: new ArrayBuffer(1) }] }), /\.jar/);

    const data = new TextEncoder().encode('NEWMOD').buffer;
    const pack = await core.publish(gh, state, { version: '1.1', changelog: 'тест', adds: [{ name: 'new-2.0.jar', data }], removes: ['mods/old-1.0.jar'] });
    assert.deepEqual(pack.files.map((f) => f.path), ['mods/a-1.0.jar', 'mods/new-2.0.jar', 'mods/site-1.0.jar']);
    assert.equal(pack.files[1].sha1, sha1('NEWMOD'));
    assert.equal(pack.files[2].sha1, sha1('uploaded-via-site')); // загруженное через сайт дохешировано по содержимому
    assert.equal(pack.files[0].sha1, sha1('AAA'));
    assert.deepEqual([pack.name, pack.minecraft, pack.loader.version, pack.changelog], ['T', '1.21.11', '0.1', 'тест']);
    // В репозитории: один коммит поверх прежнего, файлы и pack.json согласованы, обе ветки на нём
    assert.deepEqual(Object.keys(trees.t1).sort(), ['files/mods/a-1.0.jar', 'files/mods/new-2.0.jar', 'files/mods/site-1.0.jar', 'pack.json']);
    assert.deepEqual(JSON.parse(blobs.get(trees.t1['pack.json'])), pack);
    assert.equal(trees.t1['files/mods/new-2.0.jar'], pack.files[1].git);
    assert.deepEqual([commits.c1.parents, commits.c1.message], [['c0'], 'Сборка 1.1']);
    assert.deepEqual(refs, { main: 'c1', 'gh-pages': 'c1' });
    assert.equal(calls.filter((c) => c === 'GET /git/blobs/:sha').length, 2); // pack.json + один файл с сайта, остальное не перекачивалось

    // Два админа одновременно: пока мы публикуем 1.2, другой успевает выпустить свою 1.2 с новым модом
    const mine = await core.loadState(gh);
    race = () => {
      const theirs = { ...pack, version: '1.2', history: [{ version: '1.2', date: '2026-01-01', changelog: 'чужая' }] };
      trees.t9 = { ...trees[commits[refs.main].tree], 'pack.json': put(JSON.stringify(theirs)), 'files/mods/other-1.0.jar': put('OTHER') };
      delete trees.t9['files/mods/mine-1.0.jar'];
      commits.c9 = { tree: 't9' };
      refs.main = 'c9';
    };
    const steps = [];
    const done = await core.publishSafe(gh, mine, { version: '1.2', changelog: 'моя', adds: [{ name: 'mine-1.0.jar', data: new TextEncoder().encode('MINE').buffer }], onStep: (s) => steps.push(s) });
    assert.equal(done.pack.version, '1.3'); // номер 1.2 занят — выпущено следующим
    assert.ok(done.pack.files.some((f) => f.path === 'mods/other-1.0.jar'), 'чужой мод сохранён');
    assert.ok(done.pack.files.some((f) => f.path === 'mods/mine-1.0.jar'), 'свой мод добавлен');
    assert.deepEqual(done.pack.history.map((h) => h.version).slice(0, 2), ['1.3', '1.2']);
    assert.deepEqual(commits.c1.parents, ['c9']); // поверх чужого коммита, ничего не затёрто
    assert.equal(refs.main, 'c1');
    assert.ok(steps.some((s) => /поверх его версии/.test(s)) && steps.some((s) => /выпускаю как 1\.3/.test(s)));

    // Пост «Разработки»: devlog.json и картинки в devlog/, сборка не меняется
    await assert.rejects(core.publishDevlog(gh, { post: { title: ' ', tag: 'dev' } }), /заголовок/);
    await assert.rejects(core.publishDevlog(gh, { post: { title: 'x', tag: 'dev' }, media: [{ name: 'a.exe', data: new ArrayBuffer(1) }] }), /PNG/);
    const gif = new TextEncoder().encode('GIF89a').buffer;
    const posts = await core.publishDevlog(gh, { post: { title: 'Новый биом', tag: 'event', text: 'Скоро' }, media: [{ name: 'a.GIF', data: gif }, { name: 'b.mp4', data: gif }], now: new Date(1000) });
    assert.deepEqual(posts.map((p) => [p.id, p.title, p.tag, p.media]), [['rs', 'Новый биом', 'event', [{ src: 'devlog/rs-0.gif', type: 'image' }, { src: 'devlog/rs-1.mp4', type: 'video' }]]]);
    assert.deepEqual(JSON.parse(blobs.get(trees.t1['devlog.json'])).posts, posts);
    assert.ok(trees.t1['devlog/rs-0.gif'] && trees.t1['files/mods/mine-1.0.jar'], 'медиа добавлены, сборка на месте');
    assert.equal(JSON.parse(blobs.get(trees.t1['pack.json'])).version, '1.3');
    assert.deepEqual([refs.main, refs['gh-pages'], commits.c1.message], ['c1', 'c1', 'Разработка: Новый биом']);
    assert.deepEqual(await core.publishDevlog(gh, { removeId: 'rs' }), []);
    assert.ok(!trees.t1['devlog/rs-0.gif'] && !trees.t1['devlog/rs-1.mp4'], 'файлы удалённого поста убраны');
  } finally {
    server.close();
  }
});

test('подбор памяти и флагов, разбор вылета, чистка кэша', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const { recommendMemory, recommendFlags, diagnose, cleanCache } = await import('../src/main/core/care.js');
  assert.equal(recommendMemory(4096, 90), 2048); // слабый ПК: не больше половины ОЗУ
  assert.equal(recommendMemory(8192, 90), 4096);
  assert.equal(recommendMemory(16384, 90), 6144);
  assert.equal(recommendMemory(32768, 0), 3072); // без модов много не нужно
  assert.equal(recommendMemory(2048, 10), 2048);
  assert.match(recommendFlags(4096), /UseG1GC.*G1HeapRegionSize=8M/);
  assert.match(recommendFlags(16384), /G1HeapRegionSize=16M/);

  assert.deepEqual(diagnose('[main/INFO]: всё хорошо'), []);
  assert.equal(diagnose('java.lang.OutOfMemoryError: Java heap space')[0].title, 'Игре не хватило памяти');
  const dep = diagnose("[main/ERROR]: Mod resolution encountered an incompatible mod set!\n - Mod 'Sodium' requires version 0.5 of fabric-api, which is missing!");
  assert.equal(dep[0].lines.length, 2);
  assert.match(diagnose('Unrecognized VM option \'UseFoo\'')[0].fix, /Аргументы JVM/);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-clean-'));
  const mk = async (rel, ageDays) => {
    const f = path.join(root, rel);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, 'x'.repeat(10));
    const t = new Date(Date.now() - ageDays * 86_400_000);
    await fs.utimes(f, t, t);
  };
  try {
    await mk('libraries/a.jar.part', 0);
    await mk('instances/i/.minecraft/logs/2026-01-01-1.log.gz', 30);
    await mk('instances/i/.minecraft/logs/fresh.log.gz', 1);
    await mk('instances/i/.minecraft/logs/latest.log', 30);
    await mk('instances/i/.minecraft/crash-reports/old.txt', 60);
    await mk('instances/i/.minecraft/saves/world/level.dat', 400);
    await mk('instances/i/.minecraft/screenshots/old.png', 400);
    assert.deepEqual(await cleanCache(root, { dry: true, tmp: root }), { files: 3, bytes: 30 });
    assert.deepEqual(await cleanCache(root, { tmp: root }), { files: 3, bytes: 30 });
    const left = (await fs.readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name).sort();
    assert.deepEqual(left, ['fresh.log.gz', 'latest.log', 'level.dat', 'old.png']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('обновление лаунчера: сравнение версий, поиск релиза, проверка контрольной суммы', async () => {
  const fs = await import('node:fs/promises');
  const http = await import('node:http');
  const os = await import('node:os');
  const { createHash } = await import('node:crypto');
  const { compareVersions, checkUpdate, downloadUpdate } = await import('../src/main/core/update.js');
  assert.equal(compareVersions('1.10.0', '1.9.3'), 1);
  assert.equal(compareVersions('v1.2.0', '1.2'), 0);
  assert.equal(compareVersions('1.1.9', '1.2.0'), -1);

  const exe = Buffer.from('installer-bytes');
  let digest = `sha256:${createHash('sha256').update(exe).digest('hex')}`;
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url === '/a/b/releases/latest/download/latest.yml') return res.end('version: 1.3.0\npath: Setup.exe\n');
    if (req.url === '/repos/a/b/releases/latest') return res.end(JSON.stringify({ tag_name: 'v1.3.0', body: 'что нового', assets: [{ name: 'notes.txt' }, { name: 'Setup.exe', size: exe.length, digest, browser_download_url: `${base}/Setup.exe` }] }));
    if (req.url === '/Setup.exe') return res.end(exe);
    res.writeHead(404).end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${server.address().port}`;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-upd-'));
  try {
    assert.equal(await checkUpdate('', '1.0.0', api, api), null); // репозиторий не задан
    assert.equal(await checkUpdate('no/repo', '1.0.0', api, api), null); // релизов нет — не ошибка
    assert.equal(await checkUpdate('a/b', '1.3.0', api, api), null); // уже последняя
    const info = await checkUpdate('a/b', '1.2.0', api, api);
    assert.deepEqual([info.version, info.notes, info.size], ['1.3.0', 'что нового', exe.length]);
    assert.equal(await fs.readFile(await downloadUpdate(info, dir), 'utf8'), 'installer-bytes');
    await assert.rejects(downloadUpdate({ ...info, sha256: undefined }, dir), /контрольная сумма/);
    await assert.rejects(downloadUpdate({ ...info, sha256: '0'.repeat(64) }, dir), /контрольная сумма/);
    assert.deepEqual(await fs.readdir(dir), []); // повреждённый установщик не остаётся на диске
    digest = null;
    assert.equal(await checkUpdate('a/b', '1.2.0', api, api), null);
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('моды: опознание по хешу и обновление (макет Modrinth)', async () => {
  const fs = await import('node:fs/promises');
  const http = await import('node:http');
  const os = await import('node:os');
  const { createHash } = await import('node:crypto');
  const { contentInfo, updateContent } = await import('../src/main/core/modrinth.js');
  const { createInstance, gameDir } = await import('../src/main/core/instances.js');
  const sha1 = (s) => createHash('sha1').update(s).digest('hex');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-mods-'));
  const inst = await createInstance(root, { name: 'T', mc: '1.21.11', loader: { type: 'fabric', version: '0.1' } });
  const mods = path.join(gameDir(root, inst.id), 'mods');
  await fs.mkdir(mods, { recursive: true });
  await fs.writeFile(path.join(mods, 'sodium-1.0.jar'), 'SODIUM1');
  await fs.writeFile(path.join(mods, 'lithium-2.0.jar.disabled'), 'LITHIUM2');
  await fs.writeFile(path.join(mods, 'private.jar'), 'PRIVATE'); // свой мод, на Modrinth его нет
  let asked;
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const base = `http://127.0.0.1:${server.address().port}`;
    const ver = (id, project, number, date, body) => ({ id, project_id: project, version_number: number, date_published: date, files: [{ primary: true, filename: `${project}-${number}.jar`, url: `${base}/f/${project}-${number}`, hashes: { sha1: sha1(body) }, size: body.length }] });
    const cur = { [sha1('SODIUM1')]: ver('s1', 'sodium', '1.0', '2026-01-01', 'SODIUM1'), [sha1('LITHIUM2')]: ver('l2', 'lithium', '2.0', '2026-01-01', 'LITHIUM2') };
    if (req.url === '/version_files') return res.end(JSON.stringify(cur));
    if (req.url === '/version_files/update') { asked = JSON.parse(raw); return res.end(JSON.stringify({ [sha1('SODIUM1')]: ver('s2', 'sodium', '1.1', '2026-02-01', 'SODIUM-NEW'), [sha1('LITHIUM2')]: ver('l3', 'lithium', '2.1', '2026-02-01', 'LITHIUM-NEW') })); }
    if (req.url === '/f/sodium-1.1') return res.end('SODIUM-NEW');
    if (req.url === '/f/lithium-2.1') return res.end('LITHIUM-NEW');
    res.writeHead(404).end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${server.address().port}`;
  try {
    const info = await contentInfo(root, inst.id, api);
    assert.deepEqual(info.map((m) => [m.file, m.projectId ?? null, m.update?.version ?? null]), [['lithium-2.0.jar.disabled', 'lithium', '2.1'], ['private.jar', null, null], ['sodium-1.0.jar', 'sodium', '1.1']]);
    assert.deepEqual([asked.loaders, asked.game_versions], [['fabric'], ['1.21.11']]);
    assert.equal(await updateContent(root, inst.id, ['sodium-1.0.jar'], {}, api), 1); // только один
    assert.deepEqual((await fs.readdir(mods)).sort(), ['lithium-2.0.jar.disabled', 'private.jar', 'sodium-1.1.jar']);
    assert.equal(await updateContent(root, inst.id, null, {}, api), 1); // остальные; sodium уже новый — его хеша в «текущих» нет
    assert.deepEqual((await fs.readdir(mods)).sort(), ['lithium-2.1.jar.disabled', 'private.jar', 'sodium-1.1.jar']); // выключенный мод остался выключенным
    assert.equal(await fs.readFile(path.join(mods, 'sodium-1.1.jar'), 'utf8'), 'SODIUM-NEW');
  } finally {
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('NeoForge: префикс версии по версии игры', async () => {
  const { neoforgePrefix, isForge } = await import('../src/main/core/forge.js');
  assert.equal(neoforgePrefix('1.21.11'), '21.11.');
  assert.equal(neoforgePrefix('1.21'), '21.0.');
  assert.equal(neoforgePrefix('26.3'), '26.3.');
  assert.deepEqual(['forge', 'neoforge', 'fabric'].map(isForge), [true, true, false]);
});

test('свой сервер авторизации (authlib-injector): поиск API, вход, продление сессии', async () => {
  const http = await import('node:http');
  const { resolveAuthServer, customLogin, freshAccount } = await import('../src/main/core/auth.js');
  let valid = true;
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const json = (code, d) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(d === undefined ? '' : JSON.stringify(d));
    if (req.url === '/') return res.writeHead(200, { 'X-Authlib-Injector-API-Location': '/api/yggdrasil/' }).end('<html>сайт</html>');
    if (req.url === '/api/yggdrasil') return json(200, { meta: { serverName: 'Тестовый скин-сервер' }, skinDomains: ['x'] });
    if (req.url === '/plain') return json(200, { hello: 1 });
    if (req.url === '/api/yggdrasil/authserver/authenticate') {
      if (body.password !== 'secret') return json(403, { error: 'ForbiddenOperationException', errorMessage: 'Invalid credentials' });
      return json(200, { accessToken: 'tok1', clientToken: body.clientToken, availableProfiles: [{ id: 'abc123', name: 'Hero' }] });
    }
    if (req.url === '/api/yggdrasil/authserver/validate') return valid ? json(204) : json(403, { error: 'ForbiddenOperationException' });
    if (req.url === '/api/yggdrasil/authserver/refresh') return json(200, { accessToken: 'tok2', selectedProfile: { id: 'abc123', name: 'Hero2' } });
    json(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.deepEqual(await resolveAuthServer(site), { api: `${site}/api/yggdrasil`, name: 'Тестовый скин-сервер' });
    await assert.rejects(resolveAuthServer(`${site}/plain`), /нет сервера авторизации/);
    await assert.rejects(resolveAuthServer('http://example.com'), /https/); // пароль по открытому каналу не отправляем
    await assert.rejects(resolveAuthServer('https://user@example.com'), /логин или пароль/);
    await assert.rejects(customLogin(site, 'u', 'wrong'), /Неверный логин или пароль/);
    const acc = await customLogin(site, 'u', 'secret');
    assert.deepEqual([acc.type, acc.name, acc.uuid, acc.accessToken, acc.server, acc.serverName], ['custom', 'Hero', 'abc123', 'tok1', `${site}/api/yggdrasil`, 'Тестовый скин-сервер']);
    assert.equal((await freshAccount(acc)).accessToken, 'tok1'); // сессия жива — ничего не меняется
    valid = false;
    assert.deepEqual(await freshAccount(acc).then((a) => [a.accessToken, a.name]), ['tok2', 'Hero2']); // истекла — продлена
  } finally {
    server.close();
  }
});

test('сборка: выключенный мод остаётся выключенным, убранный удаляется даже выключенным', async () => {
  const fs = await import('node:fs/promises');
  const http = await import('node:http');
  const os = await import('node:os');
  const { createHash } = await import('node:crypto');
  const { syncPack, PACK_ID } = await import('../src/main/core/pack.js');
  const { gameDir } = await import('../src/main/core/instances.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-off-'));
  const served = {};
  const file = (p, body) => ((served[`/files/${p}`] = body), { path: p, sha1: createHash('sha1').update(body).digest('hex'), size: body.length });
  const publish = (version, files) => (served['/pack.json'] = JSON.stringify({ version, minecraft: '1.21.11', files }));
  const server = http.createServer((req, res) => (served[req.url] != null ? res.end(served[req.url]) : res.writeHead(404).end()));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/pack.json`;
  const mods = path.join(gameDir(root, PACK_ID), 'mods');
  const list = async () => (await fs.readdir(mods)).sort();
  try {
    publish('1', [file('mods/keep.jar', 'K1'), file('mods/shader.jar', 'S1'), file('mods/gone.jar', 'G1'), file('mods/dup.jar', 'D1')]);
    await syncPack(root, url, { plan: packPlan });
    await fs.rename(path.join(mods, 'shader.jar'), path.join(mods, 'shader.jar.disabled')); // игрок выключил
    await fs.rename(path.join(mods, 'gone.jar'), path.join(mods, 'gone.jar.disabled'));
    await fs.copyFile(path.join(mods, 'dup.jar'), path.join(mods, 'dup.jar.disabled')); // след старого бага: обе копии

    publish('2', [file('mods/keep.jar', 'K1'), file('mods/shader.jar', 'S2'), file('mods/dup.jar', 'D1')]); // shader обновился, gone убран
    served['/files/mods/shader.jar'] = 'BAD';
    await assert.rejects(syncPack(root, url, { plan: packPlan }), /хеш/);
    assert.ok((await list()).includes('dup.jar.disabled'));
    assert.ok((await list()).includes('gone.jar.disabled'));
    served['/files/mods/shader.jar'] = 'S2';
    await syncPack(root, url, { plan: packPlan });
    assert.deepEqual(await list(), ['dup.jar', 'keep.jar', 'shader.jar.disabled']);
    assert.equal(await fs.readFile(path.join(mods, 'shader.jar.disabled'), 'utf8'), 'S2'); // обновлён, но выключен
  } finally {
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('проверка модов: зависимости, дубли, несовместимости с версиями, чужой загрузчик', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const { checkMods, satisfies } = await import('../src/main/core/modcheck.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-mc-'));
  const mods = path.join(root, 'mods');
  await fs.mkdir(mods);
  // Собирает настоящий jar (zip) с описанием мода
  const jar = async (file, files) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-jar-'));
    for (const [name, body] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
      await fs.writeFile(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
    }
    await zipFiles(path.join(mods, file), dir, Object.keys(files));
    await fs.rm(dir, { recursive: true, force: true });
  };
  try {
    await jar('api.jar', { 'fabric.mod.json': { id: 'fabric-api', version: '0.141.0', jars: [] } });
    await jar('iris.jar', { 'fabric.mod.json': { id: 'iris', version: '1.8.1', depends: { sodium: '*' } } });
    await jar('sodium.jar', { 'fabric.mod.json': { id: 'sodium', version: '0.8.15', breaks: { iris: '<1.8', optifabric: '*' } } });
    await jar('needs.jar', { 'fabric.mod.json': { id: 'needs', name: 'Needs', version: '1.0', depends: { 'fabric-api': '*', 'cloth-config': '>=1' } } });
    await jar('dup-a.jar', { 'fabric.mod.json': { id: 'dup', version: '1' } });
    await jar('dup-b.jar', { 'fabric.mod.json': { id: 'dup', version: '2' } });
    await jar('forgeonly.jar', { 'META-INF/mods.toml': 'modLoader="javafml"\n[[mods]]\nmodId="create"\n' });
    await jar('broken.jar.disabled', { 'fabric.mod.json': { id: 'off', depends: { nothing: '*' } } }); // выключен — не проверяется
    const r = await checkMods(root, 'fabric');
    const texts = r.problems.map((p) => p.text);
    assert.equal(r.checked, 7);
    assert.ok(texts.some((t) => /Needs.*не хватает: cloth-config/.test(t)), texts.join('\n'));
    assert.ok(texts.some((t) => /«dup» установлен 2 раза/.test(t)), texts.join('\n'));
    assert.ok(texts.some((t) => /create.*сделан для Forge/.test(t)), texts.join('\n'));
    assert.ok(!texts.some((t) => /iris/.test(t)), 'iris 1.8.1 не попадает под «<1.8» — тревоги быть не должно');
    assert.equal(r.problems.length, 3, texts.join('\n'));
    assert.equal(satisfies('1.7.9', '<1.8'), true);
    assert.equal(satisfies('0.8.15-beta.1+mc1.21.11', '>=0.8.15'), false); // бета раньше релиза
    assert.equal(satisfies('непонятная-версия', '<1'), true); // не понимаем — не пугаем
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('резервные копии: сохранить, восстановить, хранить последние 5', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const { makeBackup, listBackups, removeBackup, restoreBackup } = await import('../src/main/core/backup.js');
  const { createInstance, gameDir } = await import('../src/main/core/instances.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-bk-'));
  try {
    const inst = await createInstance(root, { name: 'T', mc: '1.21.11' });
    const g = gameDir(root, inst.id);
    assert.equal(await makeBackup(root, inst.id, 'пусто'), null); // нечего сохранять
    await fs.mkdir(path.join(g, 'saves', 'Мир'), { recursive: true });
    await fs.writeFile(path.join(g, 'saves', 'Мир', 'level.dat'), 'v1');
    await fs.writeFile(path.join(g, 'options.txt'), 'fov:70');
    const first = await makeBackup(root, inst.id, 'перед обновлением', 1000);
    await fs.writeFile(path.join(g, 'saves', 'Мир', 'level.dat'), 'v2-сломано');
    await fs.mkdir(path.join(g, 'saves', 'Новый'), { recursive: true });
    await restoreBackup(root, inst.id, first);
    assert.equal(await fs.readFile(path.join(g, 'saves', 'Мир', 'level.dat'), 'utf8'), 'v1');
    assert.deepEqual(await fs.readdir(path.join(g, 'saves')), ['Мир']);
    const list = await listBackups(root, inst.id);
    assert.equal(list[0].label, 'перед восстановлением'); // откат тоже можно отменить
    for (let n = 0; n < 6; n++) await makeBackup(root, inst.id, `#${n}`, Date.now() + 1000 + n);
    assert.equal((await listBackups(root, inst.id)).length, 5);
    await assert.rejects(restoreBackup(root, inst.id, '../x'), /Некорректная/);
    const [backup] = await listBackups(root, inst.id);
    await assert.rejects(removeBackup(root, inst.id, '../x', () => assert.fail('invalid path reached trash')), /Некорректная/);
    await removeBackup(root, inst.id, backup.name, (source) => fs.rename(source, path.join(root, 'discarded-backup')));
    assert.equal((await listBackups(root, inst.id)).length, 4);
    assert.equal(await fs.readFile(path.join(g, 'saves', 'Мир', 'level.dat'), 'utf8'), 'v1');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('заготовка CurseForge отличает обязательные моды и фиксирует загрузчик', () => {
  const minecraft = { version: '1.21', modLoaders: [{ id: 'plain' }, { id: 'fabric-0.18.0', primary: true }] };
  const files = [{ projectID: 1, fileID: 2 }, { projectID: 3, fileID: 4, required: false }];
  assert.deepEqual(curseForgeManifest({ name: 'Pack', minecraft, files }), {
    name: 'Pack', minecraft: '1.21', loader: 'fabric-0.18.0', files: [files[0]], overrides: 'overrides',
  });
  assert.throws(() => curseForgeManifest({ minecraft, files: [{ projectID: -1, fileID: 2 }] }), /Некорректные/);
});

test('перенос из других лаунчеров: находит папки, копирует без перезаписи', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const { findSources, importFrom } = await import('../src/main/core/importer.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-imp-'));
  const put = async (p, body = 'x') => {
    await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true });
    await fs.writeFile(path.join(root, p), body);
  };
  try {
    await put('tl/.minecraft/saves/Остров/level.dat');
    await put('tl/.minecraft/screenshots/a.png');
    await put('tl/.minecraft/options.txt', 'fov:90');
    await put('prism/instances/Пак/minecraft/saves/W/level.dat');
    await put('prism/instances/Пусто/minecraft/mods/m.jar'); // без миров и скриншотов — не показываем
    const found = await findSources([
      { launcher: 'TLauncher', single: path.join(root, 'tl/.minecraft') },
      { launcher: 'Prism', instances: path.join(root, 'prism/instances'), inner: ['.minecraft', 'minecraft'] },
      { launcher: 'Нет', instances: path.join(root, 'nope'), inner: [''] },
    ]);
    assert.deepEqual(found.map((f) => [f.launcher, f.name, f.worlds, f.shots, f.options]), [['TLauncher', '.minecraft', 1, 1, true], ['Prism', 'Пак', 1, 0, false]]);
    const dest = path.join(root, 'dest');
    await put('dest/saves/Остров/level.dat', 'мой');
    const r = await importFrom(found[0].dir, dest, { options: true });
    assert.deepEqual(r, { worlds: 1, shots: 1, packs: 0, options: true });
    assert.deepEqual((await fs.readdir(path.join(dest, 'saves'))).sort(), ['Остров', 'Остров (перенос)']);
    assert.equal(await fs.readFile(path.join(dest, 'saves', 'Остров', 'level.dat'), 'utf8'), 'мой'); // свой мир не тронут
    assert.equal((await importFrom(found[0].dir, dest)).shots, 0); // повторно скриншоты не дублируются
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('режим слабого ПК: облегчает графику, ставит недостающие моды, выключение возвращает как было', async () => {
  const fs = await import('node:fs/promises');
  const http = await import('node:http');
  const os = await import('node:os');
  const { enableLowEnd, disableLowEnd, readOptions } = await import('../src/main/core/lowend.js');
  const { createInstance, gameDir, getInstance } = await import('../src/main/core/instances.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-low-'));
  const server = http.createServer((req, res) => res.end(JSON.stringify([{ id: 'P1', slug: 'sodium', title: 'Sodium' }, { id: 'P2', slug: 'lithium', title: 'Lithium' }, { id: 'P3', slug: 'modernfix', title: 'ModernFix' }])));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const inst = await createInstance(root, { name: 'T', mc: '1.21.11', loader: { type: 'fabric', version: '0.1' } });
    const g = gameDir(root, inst.id);
    await fs.mkdir(path.join(g, 'mods'), { recursive: true });
    await fs.writeFile(path.join(g, 'mods', 'sodium-mine.jar'), 'x');
    await fs.writeFile(path.join(g, 'options.txt'), 'renderDistance:16\nfov:0.5\n');
    const install = async (id) => {
      if (id === 'P3') throw new Error('нет версии');
      await fs.writeFile(path.join(g, 'mods', `${id}.jar`), 'x');
      return [`${id}.jar`];
    };
    const r = await enableLowEnd(root, inst.id, { install, installed: new Set(['P1']) }, `http://127.0.0.1:${server.address().port}`);
    assert.deepEqual([r.added, r.skipped], [['P2.jar'], ['ModernFix']]); // Sodium уже стоял — не трогаем
    const on = readOptions(await fs.readFile(path.join(g, 'options.txt'), 'utf8'));
    assert.deepEqual([on.get('renderDistance'), on.get('fov'), on.get('graphicsMode')], ['6', '0.5', '0']);
    await disableLowEnd(root, inst.id);
    const off = readOptions(await fs.readFile(path.join(g, 'options.txt'), 'utf8'));
    assert.deepEqual([off.get('renderDistance'), off.get('fov'), off.has('graphicsMode')], ['16', '0.5', false]);
    assert.deepEqual((await fs.readdir(path.join(g, 'mods'))).sort(), ['sodium-mine.jar']); // убрали только своё
    assert.equal((await getInstance(root, inst.id)).lowEnd, null);
  } finally {
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('статус Discord: рукопожатие и установка активности (имитация канала Discord)', async () => {
  const net = await import('node:net');
  const { showPresence, frame } = await import('../src/main/core/discord.js');
  const got = [];
  const prefix = `\\\\?\\pipe\\shizo-test-discord-${process.pid}-`;
  const read = (buf) => JSON.parse(buf.subarray(8, 8 + buf.readInt32LE(4)).toString());
  const server = net.createServer((sock) => {
    sock.on('error', () => {});
    sock.on('data', (b) => {
      const msg = read(b);
      got.push([b.readInt32LE(0), msg]);
      if (msg.client_id) sock.write(frame(1, msg.client_id === 'good' ? { evt: 'READY', data: {} } : { evt: 'ERROR', data: { message: 'Invalid Client ID' } }));
    });
  });
  await new Promise((r) => server.listen(`${prefix}0`, r));
  try {
    assert.equal(await showPresence('', {}, { prefix }), null); // ID не задан
    assert.equal(await showPresence('bad', {}, { prefix }), null);
    const p = await showPresence('good', { details: 'Играет на SHIZOSTAN' }, { prefix, pid: 4242 });
    assert.ok(p);
    await new Promise((r) => setTimeout(r, 100));
    const set = got.find(([op, m]) => op === 1 && m.cmd === 'SET_ACTIVITY');
    assert.equal(set[1].args.activity.details, 'Играет на SHIZOSTAN');
    assert.equal(set[1].args.pid, 4242); // статус привязан к процессу игры, а не лаунчера
    p.stop();
    assert.equal(await showPresence('good', {}, { prefix: `\\\\?\\pipe\\shizo-nobody-${process.pid}-`, timeout: 500 }), null); // Discord не запущен
  } finally {
    server.close();
  }
});

test('обновление лаунчера через latest.yml: без API, с проверкой sha512, API лежит — всё равно работает', async () => {
  const fs = await import('node:fs/promises');
  const http = await import('node:http');
  const os = await import('node:os');
  const { createHash } = await import('node:crypto');
  const { checkUpdate, downloadUpdate } = await import('../src/main/core/update.js');
  const exe = Buffer.from('installer-1.4.0');
  const sha512 = createHash('sha512').update(exe).digest('base64');
  const yml = `version: 1.4.0\nfiles:\n  - url: ShizoLauncher-Setup-1.4.0.exe\n    sha512: ${sha512}\n    size: ${exe.length}\npath: ShizoLauncher-Setup-1.4.0.exe\nsha512: ${sha512}\nreleaseDate: '2026-11-17T00:00:00.000Z'\n`;
  let apiCalls = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/a/b/releases/latest/download/latest.yml') return res.end(yml);
    if (req.url === '/a/b/releases/download/v1.3.5/latest.yml') return res.end(yml.replaceAll('1.4.0', '1.3.5'));
    if (req.url === '/repos/a/b/releases/tags/v1.3.6') return res.writeHead(404).end('{}');
    if (req.url === '/a/b/releases/download/v1.4.0/ShizoLauncher-Setup-1.4.0.exe') return res.end(exe);
    if (req.url.startsWith('/repos/')) {
      apiCalls++;
      return res.writeHead(403).end('{"message":"API rate limit exceeded"}'); // лимит API исчерпан
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-yml-'));
  try {
    assert.equal(await checkUpdate('a/b', '1.4.0', base, base), null); // уже последняя — API не нужен
    assert.equal(apiCalls, 0);
    const info = await checkUpdate('a/b', '1.3.2', base, base);
    assert.deepEqual([info.version, info.size, info.notes], ['1.4.0', exe.length, '']); // описание недоступно — не беда
    const order = '1.3.5, 1.4.0';
    assert.equal((await checkUpdate('a/b', '1.3.2', base, base, order)).version, '1.3.5');
    assert.equal((await checkUpdate('a/b', '1.3.5', base, base, '1.3.5')).version, '1.4.0');
    await assert.rejects(checkUpdate('a/b', '1.3.2', base, base, '1.3.6'), /Обязательная версия 1.3.6/);
    await assert.rejects(checkUpdate('a/b', '1.3.2', base, base, '1.4.0, 1.3.5'), /порядке возрастания/);
    assert.equal(await fs.readFile(await downloadUpdate(info, dir), 'utf8'), 'installer-1.4.0');
    await assert.rejects(downloadUpdate({ ...info, sha512: 'AAAA' }, dir), /контрольная сумма/);
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('очередь лаунчера: файл из админки, локальный приоритет и кэш общей очереди', async () => {
  const fs = await import('node:fs/promises');
  const http = await import('node:http');
  const os = await import('node:os');
  const { loadLauncherUpdatePolicy } = await import('../src/main/core/update.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-policy-'));
  let requests = 0;
  let payload = { checkpoints: ['1.2.2', '1.2.4'] };
  const server = http.createServer((_req, res) => {
    requests++;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(payload));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/launcher-updates.json`;
  try {
    assert.deepEqual(await loadLauncherUpdatePolicy(dir, url), payload);
    await fs.writeFile(path.join(dir, 'launcher-updates.json'), '{"checkpoints":[]}');
    assert.deepEqual(await loadLauncherUpdatePolicy(dir, url), { checkpoints: [] });
    assert.equal(requests, 1);
    await fs.unlink(path.join(dir, 'launcher-updates.json'));
    payload = { checkpoints: ['1.2.4', '1.2.2'] };
    assert.deepEqual(await loadLauncherUpdatePolicy(dir, url), { checkpoints: ['1.2.2', '1.2.4'] });
    await fs.writeFile(path.join(dir, 'launcher-updates.json'), '{"checkpoints":["1.2.2,1.2.4"]}');
    await assert.rejects(loadLauncherUpdatePolicy(dir, url), /список версий/);
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('уведомления: первая проверка молчит, дальше — только новое', async () => {
  const { diffNews, wanted } = await import('../src/main/core/devlog.js');
  const now = { launcher: '1.4.0', pack: { version: '1.0.5', changelog: 'Новые мобы\nи прочее' }, news: [{ date: '2026-11-17', text: 'Ивент в субботу' }], posts: [{ id: 'a', tag: 'dev', title: 'Новый биом', text: 'Скоро' }] };
  const first = diffNews({}, now);
  assert.equal(first.items.length, 0); // при первом запуске не заваливаем старыми новостями
  assert.deepEqual(diffNews(first.seen, now).items, []);
  const later = diffNews(first.seen, { launcher: '1.4.1', pack: { version: '1.0.6', changelog: 'Вайп' }, news: [{ date: '2026-11-18', text: 'Турнир' }, ...now.news], posts: [{ id: 'd', tag: 'news', title: 'Тихо', text: '', notify: false }, { id: 'c', tag: 'news', title: 'Вайп', text: '' }, { id: 'b', tag: 'event', title: 'Турнир', text: '' }, ...now.posts] });
  assert.deepEqual(later.items.map((i) => [i.kind, i.title]), [['launcher', 'Вышел ShizoLauncher 1.4.1'], ['pack', 'Сборка обновлена до 1.0.6'], ['news', 'Новость сервера'], ['news', 'Новость: Вайп'], ['news', 'Ивент: Турнир']]);
  // Нет сети (null/undefined) — ничего не забываем и не показываем
  const offline = diffNews(later.seen, { launcher: undefined, pack: null, news: null, posts: null });
  assert.deepEqual([offline.items, offline.seen], [[], later.seen]);
  assert.equal(wanted({ notifications: true, notify: { pack: false } }, 'pack'), false);
  assert.equal(wanted({ notifications: true, notify: { pack: false } }, 'devlog'), true);
  assert.equal(wanted({ notifications: false, notify: {} }, 'devlog'), false);
});

test('лента разработки: devlog.json рядом с pack.json, медиа — только веб-адреса', async () => {
  const http = await import('node:http');
  const { fetchDevlog } = await import('../src/main/core/devlog.js');
  const body = JSON.stringify({ posts: [{ id: 'x1', date: '2026-11-17', title: 'Замок', tag: 'event', text: 'Превью', media: [{ src: 'devlog/x1-0.gif', type: 'image' }, { src: 'file:///C:/Windows/win.ini' }, { src: 'devlog/x1-1.mp4', type: 'video' }] }, { title: 'без id' }] });
  let has = true;
  const server = http.createServer((req, res) => (req.url === '/p/devlog.json' && has ? res.end(body) : res.writeHead(404).end()));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/p/pack.json`;
  try {
    const d = await fetchDevlog(base);
    assert.equal(d.posts.length, 1);
    assert.deepEqual(d.posts[0].media, [{ src: base.replace('pack.json', 'devlog/x1-0.gif'), type: 'image' }, { src: base.replace('pack.json', 'devlog/x1-1.mp4'), type: 'video' }]);
    has = false;
    assert.deepEqual(await fetchDevlog(base), { posts: [] }); // постов ещё не было — не ошибка
    assert.deepEqual(await fetchDevlog(''), { posts: [] });
  } finally {
    server.close();
  }
});

test('скин из профиля Yggdrasil', async () => {
  const { skinFromProfile } = await import('../src/main/core/skin.js');
  const value = Buffer.from(JSON.stringify({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc', metadata: { model: 'slim' } } } })).toString('base64');
  assert.deepEqual(skinFromProfile({ properties: [{ name: 'textures', value }] }), { url: 'https://textures.minecraft.net/texture/abc', slim: true });
  assert.equal(skinFromProfile({ properties: [] }), null);
});

test('перенос сборок: форматы лаунчеров, экспорт Prism и обратный импорт, .mrpack', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const http = await import('node:http');
  const { createHash } = await import('node:crypto');
  const { parseLoader, findInstances, launcherDirs, importInstance, exportPrism, importArchive, exportMrpack } = await import('../src/main/core/transfer.js');
  const { gameDir, setIcon, instanceStats } = await import('../src/main/core/instances.js');
  const { unzip } = await import('../src/main/core/net.js');
  assert.deepEqual(parseLoader('fabric-0.16.9-1.21.1'), { type: 'fabric', version: '0.16.9' });
  assert.deepEqual(parseLoader('forge-1.20.1-47.2.0'), { type: 'forge', version: '47.2.0' });
  assert.deepEqual(parseLoader('neoforge-21.1.77'), { type: 'neoforge', version: '21.1.77' });
  assert.equal(parseLoader('vanilla'), null);

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-transfer-'));
  const w = async (p, data) => {
    await fs.mkdir(path.dirname(path.join(tmp, p)), { recursive: true });
    await fs.writeFile(path.join(tmp, p), data);
  };
  try {
    // Prism, CurseForge, ATLauncher и FTB — каждый со своим файлом описания
    await w('app/PrismLauncher/instances/Магия/mmc-pack.json', JSON.stringify({ components: [{ uid: 'net.minecraft', version: '1.20.1' }, { uid: 'net.fabricmc.fabric-loader', version: '0.15.0' }] }));
    await w('app/PrismLauncher/instances/Магия/instance.cfg', 'InstanceType=OneSix\nname=Магия\n');
    await w('app/PrismLauncher/instances/Магия/.minecraft/mods/a.jar', 'A');
    await w('app/PrismLauncher/instances/Магия/.minecraft/saves/Мир/level.dat', 'L');
    await w('app/PrismLauncher/instances/Магия/.minecraft/logs/latest.log', 'не переносить');
    await w('home/curseforge/minecraft/Instances/CF/minecraftinstance.json', JSON.stringify({ name: 'CF', gameVersion: '1.20.1', baseModLoader: { name: 'forge-47.2.0' } }));
    await w('app/ATLauncher/instances/AT/instance.json', JSON.stringify({ id: '1.19.2', launcher: { name: 'AT pack', loaderVersion: { type: 'Fabric', version: '0.14.0' } } }));
    await w('local/.ftba/instances/x1/instance.json', JSON.stringify({ name: 'FTB pack', mcVersion: '1.21.1', modLoader: 'neoforge-21.1.77' }));
    await w('app/PrismLauncher/instances/мусор/readme.txt', 'не сборка');
    const found = await findInstances(launcherDirs({ APPDATA: path.join(tmp, 'app'), LOCALAPPDATA: path.join(tmp, 'local') }, path.join(tmp, 'home')));
    assert.deepEqual(found.map((f) => [f.launcher, f.name, f.mc, f.loader?.type, f.loader?.version, f.mods]), [
      ['Prism Launcher', 'Магия', '1.20.1', 'fabric', '0.15.0', 1],
      ['ATLauncher', 'AT pack', '1.19.2', 'fabric', '0.14.0', 0],
      ['CurseForge', 'CF', '1.20.1', 'forge', '47.2.0', 0],
      ['FTB App', 'FTB pack', '1.21.1', 'neoforge', '21.1.77', 0],
    ]);

    const root = path.join(tmp, 'root');
    const inst = await importInstance(root, found[0]);
    const dir = gameDir(root, inst.id);
    assert.deepEqual([inst.mc, inst.loader, inst.importedFrom], ['1.20.1', { type: 'fabric', version: '0.15.0' }, 'Prism Launcher']);
    assert.equal(await fs.readFile(path.join(dir, 'mods/a.jar'), 'utf8'), 'A');
    assert.equal(await fs.readFile(path.join(dir, 'saves/Мир/level.dat'), 'utf8'), 'L');
    await assert.rejects(fs.access(path.join(dir, 'logs')), 'логи не переносятся');
    const st = await instanceStats(root, inst.id);
    assert.deepEqual([st.mods, st.worlds, st.shots], [1, 1, 0]);

    // Иконка
    await w('pic.png', 'PNG');
    assert.match((await setIcon(root, inst.id, path.join(tmp, 'pic.png'))).icon, /^icon\.png\?v=\d+$/);
    await assert.rejects(setIcon(root, inst.id, path.join(tmp, 'app/PrismLauncher/instances/мусор/readme.txt')), /картинка/i);
    assert.equal((await setIcon(root, inst.id, null)).icon, null);

    // Экспорт для Prism и импорт этого же архива обратно — без миров
    const zip = path.join(tmp, 'out.zip');
    await exportPrism(root, inst.id, zip);
    const back = await importArchive(root, zip);
    assert.deepEqual([back.inst.name, back.inst.mc, back.inst.loader.type, back.failed], ['Магия', '1.20.1', 'fabric', []]);
    assert.equal(await fs.readFile(path.join(gameDir(root, back.inst.id), 'mods/a.jar'), 'utf8'), 'A');
    await assert.rejects(fs.access(path.join(gameDir(root, back.inst.id), 'saves')), 'миры не экспортировались');

    // .mrpack: мод, известный Modrinth, — ссылкой; неизвестный и настройки — внутри архива
    await w(`root/instances/${inst.id}/.minecraft/mods/known.jar`, 'KNOWN');
    await w(`root/instances/${inst.id}/.minecraft/config/x.toml`, 'cfg=1');
    const sha1 = createHash('sha1').update('KNOWN').digest('hex');
    const server = http.createServer((req, res) => res.end(JSON.stringify({ [sha1]: { files: [{ hashes: { sha1 }, url: 'https://cdn.modrinth.com/data/x/known.jar', size: 5 }] } })));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const mr = path.join(tmp, 'out.mrpack');
      const r = await exportMrpack(root, inst.id, mr, { api: `http://127.0.0.1:${server.address().port}` });
      assert.deepEqual([r.linked, r.packed], [1, 1]);
      const un = path.join(tmp, 'un');
      await fs.mkdir(un);
      await unzip(mr, un);
      const index = JSON.parse(await fs.readFile(path.join(un, 'modrinth.index.json'), 'utf8'));
      assert.deepEqual([index.dependencies, index.files.map((f) => f.path)], [{ minecraft: '1.20.1', 'fabric-loader': '0.15.0' }, ['mods/known.jar']]);
      assert.equal(await fs.readFile(path.join(un, 'overrides/mods/a.jar'), 'utf8'), 'A');
      assert.equal(await fs.readFile(path.join(un, 'overrides/config/x.toml'), 'utf8'), 'cfg=1');
    } finally {
      server.close();
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('проверка модов: исправление по кнопке — дубли оставляют новую версию, зависимости ищутся на Modrinth', async () => {
  const http = await import('node:http');
  const { findProblems } = await import('../src/main/core/modcheck.js');
  const { findProjectByModId } = await import('../src/main/core/modrinth.js');
  const mod = (id, version, file, depends = []) => ({ id, version, file, name: id, provides: [], versions: {}, depends, breaks: {}, loaders: new Set(['fabric']) });
  const problems = findProblems([mod('sodium', '0.5.8', 'sodium-0.5.8.jar'), mod('sodium', '0.6.0', 'sodium-0.6.0.jar'), mod('xaero', '1.0', 'x.jar', ['owo'])], 'fabric');
  assert.deepEqual(problems.map((p) => p.action), [{ type: 'remove', files: ['sodium-0.5.8.jar'] }, { type: 'deps', ids: ['owo'] }]);

  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/project/')) return res.writeHead(404).end('{}');
    res.end(JSON.stringify({ hits: [{ slug: 'something', title: 'Другое', project_id: 'no' }, { slug: 'owo-lib', title: 'owo-lib', project_id: 'P1' }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal(await findProjectByModId('owo', '1.21.1', 'fabric', api), 'P1');
    assert.equal(await findProjectByModId('nothing-like-it', '1.21.1', 'fabric', api), null);
  } finally {
    server.close();
  }
});

test('свой скин офлайн-аккаунта: локальный сервер отдаёт подписанный профиль и текстуру', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const { createVerify } = await import('node:crypto');
  const { checkSkinPng, setLocalSkin, getLocalSkin, removeLocalSkin, startSkinServer } = await import('../src/main/core/localskin.js');
  const png = (w, hh) => {
    const b = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(hh, 20);
    return b;
  };
  checkSkinPng(png(64, 64));
  checkSkinPng(png(64, 32));
  assert.throws(() => checkSkinPng(png(128, 128)), /64×64/);
  assert.throws(() => checkSkinPng(Buffer.from('GIF89a................')), /PNG/);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-skin-'));
  try {
    await fs.writeFile(path.join(root, 's.png'), png(64, 64));
    await setLocalSkin(root, 'offline:steve', path.join(root, 's.png'), true);
    const skin = await getLocalSkin(root, 'offline:steve');
    assert.equal(skin.slim, true);
    const srv = await startSkinServer(root, { uuid: 'a'.repeat(32), name: 'Steve' }, skin);
    try {
      const meta = await (await fetch(srv.url)).json();
      assert.deepEqual(meta.skinDomains, ['127.0.0.1', 'localhost']);
      const prof = await (await fetch(`${srv.url}sessionserver/session/minecraft/profile/${'a'.repeat(32)}?unsigned=false`)).json();
      const t = prof.properties[0];
      assert.ok(createVerify('RSA-SHA1').update(t.value).verify(meta.signaturePublickey, t.signature, 'base64'), 'подпись сходится с ключом из meta');
      const tex = JSON.parse(Buffer.from(t.value, 'base64').toString()).textures.SKIN;
      assert.equal(tex.metadata.model, 'slim');
      assert.deepEqual(Buffer.from(await (await fetch(tex.url)).arrayBuffer()), skin.data);
      assert.equal((await fetch(`${srv.url}sessionserver/session/minecraft/profile/${'b'.repeat(32)}`)).status, 204);
      assert.equal((await fetch(`${srv.url}sessionserver/session/minecraft/join`, { method: 'POST', body: '{}' })).status, 204);
    } finally {
      srv.close();
    }
    await removeLocalSkin(root, 'offline:steve');
    assert.equal(await getLocalSkin(root, 'offline:steve'), null);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});


test('миры и серверы: NBT читается и пишется, level.dat в gzip, servers.dat без потерь', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const zlib = await import('node:zlib');
  const { readNbt, writeNbt } = await import('../src/main/core/nbt.js');
  const { listWorlds, listServers, addServer, removeServer } = await import('../src/main/core/worlds.js');
  const back = readNbt(writeNbt({ a: 'текст', n: 7, b: true, l: 5n, list: [{ x: 1 }, { x: 2 }], o: { s: 'x' } }));
  assert.deepEqual(back, { a: 'текст', n: 7, b: 1, l: 5n, list: [{ x: 1 }, { x: 2 }], o: { s: 'x' } });

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-worlds-'));
  try {
    await fs.mkdir(path.join(dir, 'saves', 'Мир 1'), { recursive: true });
    await fs.writeFile(path.join(dir, 'saves', 'Мир 1', 'level.dat'), zlib.gzipSync(writeNbt({ Data: { LevelName: 'Мой замок', GameType: 1, allowCommands: true, LastPlayed: 1700000000000n, Version: { Name: '1.21.1' } } })));
    await fs.writeFile(path.join(dir, 'saves', 'Мир 1', 'icon.png'), 'PNG');
    await fs.mkdir(path.join(dir, 'saves', 'битый'), { recursive: true });
    await fs.writeFile(path.join(dir, 'saves', 'битый', 'level.dat'), 'мусор');
    const worlds = await listWorlds(dir);
    const castle = worlds.find((w) => w.folder === 'Мир 1');
    assert.deepEqual([castle.name, castle.mode, castle.cheats, castle.version, castle.icon, castle.lastPlayed], ['Мой замок', 'Творческий', true, '1.21.1', true, 1700000000000]);
    assert.equal(worlds.find((w) => w.folder === 'битый').name, 'битый'); // повреждённый level.dat не ломает список

    // servers.dat как у игры: незнакомые поля (acceptTextures, icon) переживают добавление и удаление
    await fs.writeFile(path.join(dir, 'servers.dat'), writeNbt({ servers: [{ name: 'Старый', ip: 'old.example.com', icon: 'AAAA', acceptTextures: true }] }));
    await addServer(dir, 'SHIZOSTAN', 'play.shizostan.fun');
    await assert.rejects(addServer(dir, 'дубль', 'PLAY.shizostan.fun'), /уже в списке/);
    await assert.rejects(addServer(dir, 'x', 'не адрес!'), /Адрес/);
    let list = await listServers(dir);
    assert.deepEqual(list.map((s) => [s.name, s.ip, !!s.icon]), [['Старый', 'old.example.com', true], ['SHIZOSTAN', 'play.shizostan.fun', false]]);
    assert.equal(list[0].raw.acceptTextures, 1);
    await removeServer(dir, 'old.example.com');
    list = await listServers(dir);
    assert.deepEqual(list.map((s) => s.ip), ['play.shizostan.fun']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('поиск Java по папкам и иконка мода из jar', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const { findJavas } = await import('../src/main/core/java.js');
  const { modIcon } = await import('../src/main/core/modcheck.js');
  const { zipFiles } = await import('../src/main/core/net.js');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-java-'));
  try {
    const jdk = (home, version) => Promise.all([
      fs.mkdir(path.join(home, 'bin'), { recursive: true }).then(() => fs.writeFile(path.join(home, 'bin', process.platform === 'win32' ? 'javaw.exe' : 'java'), '')),
      fs.writeFile(path.join(home, 'release'), `JAVA_VERSION="${version}"\nIMPLEMENTOR="Eclipse Adoptium"\n`).catch(async () => { await fs.mkdir(home, { recursive: true }); await fs.writeFile(path.join(home, 'release'), `JAVA_VERSION="${version}"\n`); }),
    ]);
    await fs.mkdir(path.join(tmp, 'pf', 'Eclipse Adoptium', 'jdk-17'), { recursive: true });
    await jdk(path.join(tmp, 'pf', 'Eclipse Adoptium', 'jdk-17'), '17.0.9');
    await fs.mkdir(path.join(tmp, 'root', 'runtimes', 'java-runtime-delta', 'windows-x64', 'java-runtime-delta'), { recursive: true });
    await jdk(path.join(tmp, 'root', 'runtimes', 'java-runtime-delta', 'windows-x64', 'java-runtime-delta'), '21.0.3');
    const found = await findJavas(path.join(tmp, 'root'), { ProgramFiles: path.join(tmp, 'pf'), APPDATA: path.join(tmp, 'none'), LOCALAPPDATA: path.join(tmp, 'none') });
    assert.deepEqual(found.map((j) => [j.major, j.source]).filter(([, s]) => s !== 'IntelliJ'), [[21, 'ShizoLauncher'], [17, 'Eclipse Adoptium']]);

    // jar с fabric.mod.json и иконкой
    const mod = path.join(tmp, 'mod');
    await fs.mkdir(path.join(mod, 'assets', 'x'), { recursive: true });
    await fs.writeFile(path.join(mod, 'fabric.mod.json'), JSON.stringify({ id: 'x', icon: { 16: 'assets/x/i16.png', 64: 'assets/x/icon.png' } }));
    await fs.writeFile(path.join(mod, 'assets', 'x', 'icon.png'), 'ICON64');
    await fs.writeFile(path.join(mod, 'assets', 'x', 'i16.png'), 'ICON16');
    await zipFiles(path.join(tmp, 'x.jar'), mod, ['fabric.mod.json', 'assets']);
    assert.equal(modIcon(await fs.readFile(path.join(tmp, 'x.jar'))), `data:image/png;base64,${Buffer.from('ICON64').toString('base64')}`);
    assert.equal(modIcon(Buffer.from('не zip')), null);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('Modrinth: план установки показывает недостающие библиотеки, список версий — под сборку', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const http = await import('node:http');
  const { planInstall, listVersions } = await import('../src/main/core/modrinth.js');
  const { createInstance } = await import('../src/main/core/instances.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-plan-'));
  const ver = (id, deps = []) => [{ id: `v-${id}`, version_number: '1.0', name: id, date_published: '2026-01-01', version_type: 'release', files: [{ primary: true, filename: `${id}.jar` }], dependencies: deps.map((d) => ({ project_id: d, dependency_type: 'required' })) }];
  let lastQuery = '';
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const m = u.pathname.match(/^\/project\/([^/]+)\/version$/);
    if (m) {
      lastQuery = u.search;
      return res.end(JSON.stringify({ map: ver('map', ['lib', 'api']), lib: ver('lib', ['api']), api: ver('api') }[m[1]] ?? []));
    }
    if (u.pathname === '/projects') return res.end(JSON.stringify(JSON.parse(u.searchParams.get('ids')).map((id) => ({ id, title: `Title ${id}` }))));
    res.writeHead(404).end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${server.address().port}`;
  try {
    const inst = await createInstance(root, { name: 'p', mc: '1.21.1', loader: { type: 'fabric', version: '0.16' } });
    const plan = await planInstall(root, inst.id, 'map', 'mod', api);
    assert.deepEqual([plan.title, plan.deps.map((d) => d.title)], ['Title map', ['Title lib', 'Title api']]); // api один раз, хоть и нужен двоим
    const versions = await listVersions(root, inst.id, 'map', 'mod', api);
    assert.deepEqual(versions.map((v) => v.file), ['map.jar']);
    assert.match(decodeURIComponent(lastQuery), /game_versions=\["1\.21\.1"\]&loaders=\["fabric"\]/);
  } finally {
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('сборка: свой сервер первым, настройки игры без затирания своих, список изменений модов', async () => {
  const fs = (await import('node:fs/promises')).default;
  const os = (await import('node:os')).default;
  const { applyOptions, modChanges } = await import('../src/main/core/pack.js');
  const { addServer, listServers, pinServer } = await import('../src/main/core/worlds.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-pack-'));
  try {
    await addServer(dir, 'Друг', 'friend.example.com');
    await addServer(dir, 'Старый', 'old.shizostan.fun');
    assert.equal(await pinServer(dir, { name: 'SHIZOSTAN', ip: 'play.shizostan.fun' }, 'old.shizostan.fun'), true);
    assert.deepEqual((await listServers(dir)).map((s) => s.ip), ['play.shizostan.fun', 'friend.example.com']); // старый адрес заменён
    assert.equal(await pinServer(dir, { name: 'SHIZOSTAN', ip: 'play.shizostan.fun' }), false); // уже на месте — файл не трогаем
    await addServer(dir, 'Сервер Minecraft', 'play.shizostan.fun:25565'); // запись от быстрого входа старых версий
    assert.equal(await pinServer(dir, { name: 'SHIZOSTAN', ip: 'play.shizostan.fun' }), true);
    assert.deepEqual((await listServers(dir)).map((s) => s.ip), ['play.shizostan.fun', 'friend.example.com']);

    let applied = await applyOptions(dir, { 'key_key.jump': 'key.keyboard.space', lang: 'ru_ru' });
    await fs.writeFile(path.join(dir, 'options.txt'), (await fs.readFile(path.join(dir, 'options.txt'), 'utf8')).replace('lang:ru_ru', 'lang:en_us')); // игрок сменил язык сам
    applied = await applyOptions(dir, { 'key_key.jump': 'key.keyboard.j', lang: 'uk_ua', 'bad key': 'x' }, applied);
    const text = await fs.readFile(path.join(dir, 'options.txt'), 'utf8');
    assert.match(text, /key_key\.jump:key\.keyboard\.j/); // панель сменила бинд, игрок его не трогал — обновили
    assert.match(text, /lang:en_us/); // своё не трогаем
    assert.doesNotMatch(text, /bad key/);
    assert.deepEqual(applied, { 'key_key.jump': 'key.keyboard.j', lang: 'uk_ua' });

    assert.deepEqual(modChanges(['mods/a.jar', 'mods/b.jar', 'config/x.json'], ['mods/b.jar', 'mods/c.jar']), { added: ['c.jar'], removed: ['a.jar'] });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});


test('сборка: адрес хостинга в обход домена считается тем же сервером', async () => {
  const fs = (await import('node:fs/promises')).default;
  const os = (await import('node:os')).default;
  const { serverAliases } = await import('../src/main/core/pack.js');
  const { addServer, listServers, pinServer } = await import('../src/main/core/worlds.js');
  const dns = {
    resolveSrv: async (q) => (q === '_minecraft._tcp.play.shizostan.fun' ? [{ name: 'connect.shizostan.fun', port: 16059 }] : []),
    resolve4: async (h) => ({ 'connect.shizostan.fun': ['93.184.171.177'], 'msk2.netrix.pw': ['93.184.171.177'], 'friend.example.com': ['1.1.1.1'] })[h] ?? [],
  };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-alias-'));
  try {
    await addServer(dir, 'Хостинг', 'msk2.netrix.pw:16059');
    await addServer(dir, 'Друг', 'friend.example.com:16059');
    await addServer(dir, 'Старый', 'play.shizostan.fun:25565');
    const aliases = await serverAliases(dir, 'play.shizostan.fun', dns);
    assert.deepEqual(aliases, ['connect.shizostan.fun:16059', 'msk2.netrix.pw:16059']);
    await pinServer(dir, { name: 'SHIZOSTAN', ip: 'play.shizostan.fun' }, undefined, aliases);
    assert.deepEqual((await listServers(dir)).map((s) => s.ip), ['play.shizostan.fun', 'friend.example.com:16059']);
    assert.deepEqual(await serverAliases(dir, '1.2.3.4:25565', dns), []); // адрес с портом — SRV нет
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

