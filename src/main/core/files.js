// Менеджер файлов: что и сколько места занимает, и описание мода или ресурспака прямо из файла.
import fs from 'node:fs/promises';
import path from 'node:path';
import { zipEntries, zipRead } from './modcheck.js';
import { location } from './locations.js';

async function size(p) {
  const st = await fs.lstat(p).catch(() => null);
  if (!st) return 0;
  if (!st.isDirectory()) return st.size;
  let total = 0;
  for (const e of await fs.readdir(p).catch(() => [])) total += await size(path.join(p, e));
  return total;
}

// Папки игры, которые показываем отдельной строкой; всё остальное — «Прочее»
export const GAME = [
  ['mods', 'Моды'],
  ['resourcepacks', 'Ресурспаки'],
  ['shaderpacks', 'Шейдеры'],
  ['saves', 'Миры'],
  ['screenshots', 'Скриншоты'],
  ['config', 'Настройки модов'],
  ['logs', 'Журналы'],
  ['crash-reports', 'Отчёты о вылетах'],
];
// Общее для всех сборок: лежит в папке лаунчера один раз
export const SHARED = [
  ['libraries', 'Библиотеки игры и загрузчиков'],
  ['assets', 'Звуки, языки и текстуры игры'],
  ['versions', 'Версии Minecraft'],
  ['runtimes', 'Java'],
  ['backups', 'Резервные копии'],
  ['updates', 'Скачанные обновления лаунчера'],
];

// -> { game: [{ key, label, bytes, items?: [{ name, bytes }] }], shared: [...], total }
export async function diskUsage(root, gameDir) {
  const known = new Set(GAME.map(([k]) => k));
  const game = [];
  for (const [key, label] of GAME) {
    const dir = path.join(gameDir, key);
    const entry = { key, label, bytes: await size(dir) };
    // Миры — каждый отдельно: обычно именно они и разрастаются
    if (key === 'saves' && entry.bytes) {
      entry.items = [];
      for (const d of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) if (d.isDirectory()) entry.items.push({ name: d.name, bytes: await size(path.join(dir, d.name)) });
      entry.items.sort((a, b) => b.bytes - a.bytes);
    }
    if (entry.bytes) game.push(entry);
  }
  let other = 0;
  for (const name of await fs.readdir(gameDir).catch(() => [])) if (!known.has(name)) other += await size(path.join(gameDir, name));
  other += await size(path.join(gameDir, '..', 'natives'));
  if (other) game.push({ key: 'other', label: 'Прочее: настройки игры, кэш, natives', bytes: other });
  game.sort((a, b) => b.bytes - a.bytes);
  const shared = [];
  for (const [key, label] of SHARED) {
    const bytes = await size(location(root, key));
    if (bytes) shared.push({ key, label, bytes });
  }
  shared.sort((a, b) => b.bytes - a.bytes);
  return { game, shared, total: game.reduce((n, x) => n + x.bytes, 0) };
}

const looseJson = (text) => JSON.parse(text.replace(/^﻿/, '').replace(/[\u0000-\u001f]+/g, ' '));
const tomlValue = (text, key) => {
  // description = '''многострочное''' или "строка"
  const multi = text.match(new RegExp(`^\\s*${key}\\s*=\\s*'''([\\s\\S]*?)'''`, 'm')) ?? text.match(new RegExp(`^\\s*${key}\\s*=\\s*"""([\\s\\S]*?)"""`, 'm'));
  if (multi) return multi[1].trim();
  return text.match(new RegExp(`^\\s*${key}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'm'))?.[1]?.replace(/\\n/g, '\n').replace(/\\"/g, '"');
};
// Цветовые коды § в описаниях ресурспаков — убираем; описание бывает и JSON-текстом
const plain = (d) => (typeof d === 'string' ? d : Array.isArray(d) ? d.map(plain).join('') : d && typeof d === 'object' ? `${d.text ?? ''}${(d.extra ?? []).map(plain).join('')}` : '').replace(/§./g, '');
const authorsOf = (list) => (Array.isArray(list) ? list.map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean) : []);

// -> { name, version?, description, authors: [], homepage?, icon?: data:-URL } — то, что автор записал внутрь файла
export async function localInfo(file) {
  const st = await fs.stat(file);
  if (st.isDirectory()) {
    const meta = await fs.readFile(path.join(file, 'pack.mcmeta'), 'utf8').then(looseJson, () => null);
    const png = await fs.readFile(path.join(file, 'pack.png')).catch(() => null);
    return { name: path.basename(file), description: plain(meta?.pack?.description), authors: [], icon: png && `data:image/png;base64,${png.toString('base64')}` };
  }
  if (st.size > 300 * 1024 * 1024) throw new Error('Файл слишком большой, чтобы читать его описание');
  const buf = await fs.readFile(file);
  const entries = zipEntries(buf);
  const text = (n) => (entries.has(n) ? zipRead(buf, entries.get(n)).toString('utf8') : null);
  const image = (n) => {
    const e = n && entries.get(String(n).replace(/^\//, ''));
    return e && e.size < 2 * 1024 * 1024 ? `data:image/png;base64,${zipRead(buf, e).toString('base64')}` : null;
  };
  const base = path.basename(file).replace(/\.disabled$/, '');
  const fabric = text('fabric.mod.json');
  if (fabric) {
    const j = looseJson(fabric);
    return { name: j.name ?? j.id ?? base, version: j.version, description: j.description ?? '', authors: authorsOf(j.authors), homepage: j.contact?.homepage ?? j.contact?.sources, icon: image(typeof j.icon === 'string' ? j.icon : Object.values(j.icon ?? {}).pop()) };
  }
  const quilt = text('quilt.mod.json');
  if (quilt) {
    const q = looseJson(quilt).quilt_loader ?? {};
    return { name: q.metadata?.name ?? q.id ?? base, version: q.version, description: q.metadata?.description ?? '', authors: Object.keys(q.metadata?.contributors ?? {}), homepage: q.metadata?.contact?.homepage, icon: image(q.metadata?.icon) };
  }
  const toml = text('META-INF/neoforge.mods.toml') ?? text('META-INF/mods.toml');
  if (toml) {
    const mod = toml.split(/^\s*\[\[mods\]\]/m)[1] ?? toml;
    const authors = tomlValue(mod, 'authors') ?? tomlValue(toml, 'authors');
    return { name: tomlValue(mod, 'displayName') ?? tomlValue(mod, 'modId') ?? base, version: tomlValue(mod, 'version'), description: tomlValue(mod, 'description') ?? '', authors: authors ? authors.split(/,\s*/) : [], homepage: tomlValue(mod, 'displayURL'), icon: image(tomlValue(mod, 'logoFile') ?? tomlValue(toml, 'logoFile')) };
  }
  const meta = text('pack.mcmeta');
  if (meta) {
    const j = looseJson(meta);
    return { name: base.replace(/\.zip$/i, ''), description: plain(j.pack?.description), authors: [], icon: image('pack.png') };
  }
  return { name: base, description: '', authors: [] };
}
