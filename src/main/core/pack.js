// Сборка сервера: pack.json на хостинге -> проверка версии -> докачка изменённых файлов -> удаление убранных.
//
// pack.json: { name, version, minecraft, loader: { type: "fabric", version }, changelog?,
//              server?: { name, address } — всегда первым в списке серверов игры,
//              options?: { "key_key.jump": "key.keyboard.space", … } — строки options.txt (бинды, настройки),
//              files: [{ path, sha1, size, url?, overwrite? }] }
// url по умолчанию — files/<path> рядом с pack.json. overwrite:false — качать только если файла нет (конфиги).
import fs from 'node:fs/promises';
import { createInstance, gameDir, getInstance, updateInstance } from './instances.js';
import { downloadAll, fetchJson, httpsUrl, safeJoin } from './net.js';
import { listServers, pinServer } from './worlds.js';
import dns from 'node:dns/promises';
import { isIP } from 'node:net';
import path from 'node:path';

export const PACK_ID = 'shizostan';

export async function fetchPack(url) {
  const m = await fetchJson(httpsUrl(url), { cache: 'no-store' });
  if (typeof m?.version !== 'string' || typeof m.minecraft !== 'string' || !Array.isArray(m.files)) {
    throw new Error('pack.json повреждён: нужны поля version, minecraft, files');
  }
  return m;
}

export function packTasks(manifest, manifestUrl, dir) {
  return manifest.files.map((f) => ({
    dest: safeJoin(dir, f.path),
    url: httpsUrl(f.url ?? `files/${f.path.split('/').map(encodeURIComponent).join('/')}`, manifestUrl),
    sha1: f.sha1,
    size: f.size,
    keep: f.overwrite === false,
  }));
}

// Файлы прошлой версии сборки, которых нет в новой. Чужие файлы (моды игрока, миры, настройки) не трогаем.
export function staleFiles(previous = [], manifest) {
  const now = new Set(manifest.files.map((f) => f.path));
  return previous.filter((p) => !now.has(p));
}

export async function packStatus(root, url) {
  const installed = (await getInstance(root, PACK_ID))?.pack?.version ?? null;
  if (!url) return { installed, configured: false };
  try {
    const m = await fetchPack(url);
    return { installed, configured: true, latest: m.version, minecraft: m.minecraft, loader: m.loader ?? null, changelog: m.changelog ?? '', history: Array.isArray(m.history) ? m.history : [], news: Array.isArray(m.news) ? m.news.slice(0, 5) : [], updateAvailable: installed !== m.version };
  } catch (e) {
    return { installed, configured: true, error: e.message };
  }
}

// Настройки игры из панели. Ставим значение, если у игрока его ещё нет или оно осталось тем, что ставили мы прошлый раз:
// своё, изменённое игроком, не трогаем. applied — что ставили прошлый раз. -> что поставлено сейчас
export async function applyOptions(dir, options, applied = {}) {
  const file = path.join(dir, 'options.txt');
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  const lines = text.split(/\r?\n/).filter((l) => l !== '');
  const at = new Map(lines.map((l, i) => [l.slice(0, l.indexOf(':')), i]));
  let changed = false;
  const now = {};
  for (const [key, raw] of Object.entries(options ?? {})) {
    const value = String(raw);
    if (!/^[\w.-]+$/.test(key) || /[\r\n]/.test(value)) continue;
    now[key] = value;
    const i = at.get(key);
    const cur = i == null ? undefined : lines[i].slice(key.length + 1);
    if (cur === value || (cur !== undefined && cur !== applied[key])) continue;
    if (i == null) lines.push(`${key}:${value}`);
    else lines[i] = `${key}:${value}`;
    changed = true;
  }
  if (changed) {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(file, lines.join('\n') + '\n');
  }
  return now;
}

// Записи в списке серверов, которые ведут на тот же сервер в обход домена: домен по SRV-записи указывает
// на хост:порт хостинга (play.shizostan.fun -> connect.shizostan.fun:16059 = msk2.netrix.pw:16059).
// Совпадение — тот же порт и тот же IP. Нет сети — ничего не считаем лишним.
export async function serverAliases(gameDir, address, resolve = dns) {
  if (address.includes(':')) return [];
  const [srv] = await resolve.resolveSrv(`_minecraft._tcp.${address}`).catch(() => []);
  if (!srv) return [];
  const ips = async (host) => new Set(isIP(host) ? [host] : await resolve.resolve4(host).catch(() => []));
  const target = await ips(srv.name);
  const out = [`${srv.name}:${srv.port}`];
  for (const s of await listServers(gameDir).catch(() => [])) {
    const [host, port] = s.ip.split(':');
    if (Number(port) !== srv.port || host.toLowerCase() === address.toLowerCase()) continue;
    if ([...(await ips(host))].some((x) => target.has(x))) out.push(s.ip);
  }
  return out;
}

// Какие моды добавились и пропали между двумя списками файлов сборки
export function modChanges(before = [], after = []) {
  const mods = (l) => new Set(l.filter((p) => p.startsWith('mods/')).map((p) => p.slice(5)));
  const a = mods(before);
  const b = mods(after);
  return { added: [...b].filter((x) => !a.has(x)), removed: [...a].filter((x) => !b.has(x)) };
}

// server — адрес по умолчанию (из настроек лаунчера), если в pack.json его нет
export async function syncPack(root, url, { signal, onProgress, server: fallback, plan } = {}) {
  const m = await fetchPack(url);
  const meta = { name: m.name ?? 'SHIZOSTAN', mc: m.minecraft, loader: m.loader ?? null };
  const inst = (await getInstance(root, PACK_ID)) ?? (await createInstance(root, { id: PACK_ID, ...meta }));
  const dir = gameDir(root, PACK_ID);
  const exists = (f) => fs.access(f).then(() => true, () => false);
  const manifestTasks = packTasks(m, url, dir);
  const files = m.files.map((file) => file.path);
  const local = await Promise.all(manifestTasks.map(async ({ dest }, index) => {
    const disabled = await exists(`${dest}.disabled`);
    return { path: files[index], disabled, enabled: disabled && await exists(dest) };
  }));
  const previous = inst.pack ? inst.pack.files ?? [] : null;
  const { destinations, stale, changes } = (await plan?.({ previous, files: local })) ?? {
    destinations: local.map(({ disabled, enabled }) => !disabled ? 'active' : enabled ? 'dedupe' : 'disabled'),
    stale: staleFiles(previous ?? [], m),
    changes: previous ? modChanges(previous, files) : { added: [], removed: [] },
  };
  const removed = stale.flatMap((old) => [safeJoin(dir, old), safeJoin(dir, `${old}.disabled`)]);
  // Старый лаунчер мог оставить обе копии. Убираем лишнюю только после успешной загрузки.
  const duplicates = manifestTasks.filter((_, n) => destinations[n] === 'dedupe');
  const tasks = manifestTasks.map((task, n) => destinations[n] === 'disabled' ? { ...task, dest: `${task.dest}.disabled` } : task);
  signal?.throwIfAborted();
  const restored = await downloadAll(tasks, { signal, onProgress: (p) => onProgress?.({ ...p, label: `Сборка ${m.version}` }) });
  signal?.throwIfAborted();
  for (const file of [...removed, ...duplicates.map(({ dest }) => `${dest}.disabled`)]) await fs.rm(file, { force: true });
  const address = String(m.server?.address ?? fallback ?? '').trim();
  const server = address ? { name: String(m.server?.name || meta.name).slice(0, 60), ip: address } : null;
  if (server) await pinServer(dir, server, inst.pack?.server, await serverAliases(dir, server.ip).catch(() => [])).catch(() => {}); // повреждённый servers.dat не должен мешать игре
  const options = m.options ? await applyOptions(dir, m.options, inst.pack?.options).catch(() => inst.pack?.options) : undefined;
  return { ...(await updateInstance(root, PACK_ID, { ...meta, pack: { version: m.version, files, server: server?.ip, options } })), restored, changes };
}
