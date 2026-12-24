// Миры (saves/*/level.dat) и сохранённые серверы (servers.dat) сборки — как их видит сама игра.
import fs from 'node:fs/promises';
import path from 'node:path';
import { readNbt, writeNbt } from './nbt.js';

const MODES = ['Выживание', 'Творческий', 'Приключение', 'Наблюдатель'];

async function dirSize(p) {
  const st = await fs.lstat(p).catch(() => null);
  if (!st) return 0;
  if (!st.isDirectory()) return st.size;
  let n = 0;
  for (const e of await fs.readdir(p)) n += await dirSize(path.join(p, e));
  return n;
}

// -> [{ folder, name, mode, hardcore, cheats, lastPlayed, version, icon: bool, size }], свежие сверху
export async function listWorlds(gameDir) {
  const saves = path.join(gameDir, 'saves');
  const out = [];
  for (const d of await fs.readdir(saves, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    const dir = path.join(saves, d.name);
    let data = null;
    try {
      data = readNbt(await fs.readFile(path.join(dir, 'level.dat'))).Data ?? null;
    } catch {
      // нет level.dat или он повреждён — мир всё равно покажем по имени папки
    }
    out.push({
      folder: d.name,
      name: data?.LevelName || d.name,
      mode: data?.hardcore ? 'Хардкор' : MODES[data?.GameType ?? 0] ?? 'Выживание',
      cheats: !!data?.allowCommands,
      lastPlayed: data?.LastPlayed ? Number(data.LastPlayed) : (await fs.stat(dir)).mtimeMs,
      version: data?.Version?.Name ?? null,
      icon: await fs.access(path.join(dir, 'icon.png')).then(() => true, () => false),
      size: await dirSize(dir),
    });
  }
  return out.sort((a, b) => b.lastPlayed - a.lastPlayed);
}

export function worldDir(gameDir, folder) {
  if (typeof folder !== 'string' || !folder || folder === '.' || folder === '..' || path.basename(folder) !== folder ||
      (process.platform === 'win32' && /[:]|[. ]$/.test(folder))) throw new Error('Некорректная папка мира');
  return path.join(gameDir, 'saves', folder);
}

// -> [{ name, ip, icon: 'data:image/png;base64,…' | null }]
export async function listServers(gameDir) {
  const buf = await fs.readFile(path.join(gameDir, 'servers.dat')).catch(() => null);
  if (!buf) return [];
  const root = readNbt(buf);
  return (root.servers ?? []).map((s) => ({ name: s.name ?? s.ip, ip: s.ip ?? '', icon: s.icon ? `data:image/png;base64,${s.icon}` : null, raw: s }));
}

async function saveServers(gameDir, list) {
  const servers = list.map((s) => ({ ...s.raw, name: s.name, ip: s.ip }));
  await fs.mkdir(gameDir, { recursive: true });
  await fs.writeFile(path.join(gameDir, 'servers.dat'), writeNbt({ servers }));
}

export async function addServer(gameDir, name, ip) {
  name = String(name ?? '').trim().slice(0, 60);
  ip = String(ip ?? '').trim();
  if (!/^[\w.-]+(:\d{1,5})?$/.test(ip)) throw new Error('Адрес сервера: например play.example.com или 1.2.3.4:25565');
  const list = await listServers(gameDir);
  if (list.some((s) => s.ip.toLowerCase() === ip.toLowerCase())) throw new Error('Этот сервер уже в списке');
  // Пишем только то, что задаём сами: незнакомые поля старых записей (raw) сохраняются как были
  await saveServers(gameDir, [...list, { name: name || ip, ip, raw: {} }]);
}

export async function removeServer(gameDir, ip) {
  const list = await listServers(gameDir);
  await saveServers(gameDir, list.filter((s) => s.ip !== ip));
}

// Сервер сборки всегда первым в списке. prevIp — адрес, который ставили в прошлый раз (панель могла его сменить).
// Имя и значок, которые игра сохранила для записи, не теряются. -> true, если список изменился
// aliases — другие адреса того же сервера (например, адрес у хостинга в обход домена): тоже убираются
export async function pinServer(gameDir, { name, ip }, prevIp, aliases = []) {
  const list = await listServers(gameDir);
  // Тот же сервер под другим видом: прошлый адрес из панели или адрес с портом 25565 по умолчанию —
  // такие записи игра сама добавляла при быстром входе, когда старые версии лаунчера передавали «адрес:25565»
  const forms = (a) => (a ? [a.toLowerCase(), ...(a.includes(':') ? [] : [`${a.toLowerCase()}:25565`])] : []);
  const known = new Set([...forms(ip), ...forms(prevIp), ...aliases.map((a) => a.toLowerCase())]);
  const same = (s) => known.has(s.ip.toLowerCase());
  const old = list.find(same);
  if (list[0] && list[0].ip.toLowerCase() === ip.toLowerCase() && list[0].name === name && list.filter(same).length === 1) return false;
  await saveServers(gameDir, [{ name, ip, raw: old?.raw ?? {} }, ...list.filter((s) => !same(s))]);
  return true;
}
