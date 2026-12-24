// Автообновление лаунчера: последняя версия берётся из релизов GitHub-репозитория (launcher.config.json -> updateRepo).
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { downloadAll, fetchJson, rawFetch, writeJson } from './net.js';

// 1.10.0 новее 1.9.3: сравниваем числа по частям, а не строки
export function compareVersions(a, b) {
  const [baseA, preA] = String(a).replace(/^v/, '').split('+', 1)[0].split(/-(.*)/);
  const [baseB, preB] = String(b).replace(/^v/, '').split('+', 1)[0].split(/-(.*)/);
  const pa = baseA.split('.').map(Number);
  const pb = baseB.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  if (preA === preB) return 0;
  if (!preA || !preB) return preA ? -1 : 1;
  const aa = preA.split('.');
  const bb = preB.split('.');
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
    const [x, y] = [aa[i], bb[i]];
    if (x === y) continue;
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (nx && ny) return Math.sign(Number(x) - Number(y));
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function updateCheckpoints(value) {
  const versions = String(value ?? '').split(/[\s,]+/).filter(Boolean);
  if (versions.length > 32 || versions.some((version, index) => !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version) ||
      (index && compareVersions(version, versions[index - 1]) <= 0))) {
    throw new Error('Введи версии в порядке возрастания, например 1.2.2, 1.2.4');
  }
  return versions;
}

export function launcherUpdatePolicy(data) {
  if (!Array.isArray(data?.checkpoints) || data.checkpoints.some((value) => typeof value !== 'string' || !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(value))) {
    throw new Error('В файле очереди нужен список версий checkpoints');
  }
  return { checkpoints: updateCheckpoints(data.checkpoints) };
}

async function readPolicy(file) {
  const text = await fs.readFile(file, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  return text === null ? null : launcherUpdatePolicy(JSON.parse(text.replace(/^\uFEFF/, '')));
}

export async function loadLauncherUpdatePolicy(root, url) {
  const local = await readPolicy(path.join(root, 'launcher-updates.json'));
  if (local || !url) return local;
  const cacheFile = path.join(root, 'launcher-updates-cache.json');
  try {
    const data = await fetchJson(url, { cache: 'no-store', signal: AbortSignal.timeout(2500) });
    const policy = launcherUpdatePolicy(data);
    await writeJson(cacheFile, policy);
    return policy;
  } catch (error) {
    const cached = await readPolicy(cacheFile);
    if (cached) return cached;
    if (error.status === 404) return null;
    throw new Error('Не удалось получить очередь обновлений лаунчера', { cause: error });
  }
}

// latest.yml, который пишет electron-builder: version, path, sha512, size — хватает простого разбора строк
export function parseLatestYml(text) {
  const get = (key) => text.match(new RegExp(`^${key}:\\s*['"]?([^'"\\r\\n]+)`, 'm'))?.[1]?.trim();
  const version = get('version');
  const file = get('path');
  return version && file ? { version, file, sha512: get('sha512') ?? null, size: Number(get(' *size')) || undefined } : null;
}

const releaseVersion = /^\d{1,8}\.\d{1,8}\.\d{1,8}(?:-[a-z\d]+(?:[.-][a-z\d]+)*)?$/i;
const installerName = /^[a-z\d][a-z\d ._+-]*\.exe$/i;
const sha256Hex = /^[a-f\d]{64}$/i;
const sha512Base64 = /^[a-z0-9+/]{85}[AQgw]==$/i;

// -> null, если обновления нет; иначе { version, notes, url, size, sha256 | sha512 }
// Сначала обычная ссылка на файл релиза: у неё нет лимита 60 запросов в час, как у API GitHub,
// который на общих VPN и с одного адреса быстро кончается — и проверка молча падала.
export async function checkUpdate(repo, current, api = 'https://api.github.com', site = 'https://github.com', order = '', selectNext) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) return null;
  const versions = updateCheckpoints(order);
  const selected = versions.length ? await selectNext?.(current, versions) : null;
  const next = selected === undefined
    ? versions.find((version) => compareVersions(version, current) > 0)
    : selected;
  const release = next ? `download/v${next}` : 'latest/download';
  const res = await rawFetch(`${site}/${repo}/releases/${release}/latest.yml`, { cache: 'no-store' }).catch(() => null);
  const yml = res?.ok ? parseLatestYml(await res.text()) : null;
  if (yml && releaseVersion.test(yml.version) && installerName.test(yml.file) &&
      sha512Base64.test(yml.sha512) && (!next || yml.version === next)) {
    if (compareVersions(yml.version, current) <= 0) return null;
    // Описание релиза — из API, если он сейчас отвечает; без него обновление всё равно ставится
    const notes = await fetchJson(`${api}/repos/${repo}/releases/tags/v${yml.version}`).then((r) => r.body ?? '', () => '');
    return { version: yml.version, notes, url: `${site}/${repo}/releases/download/v${yml.version}/${encodeURIComponent(yml.file)}`, size: yml.size, sha512: yml.sha512 };
  }
  const rel = await fetchJson(`${api}/repos/${repo}/releases/${next ? `tags/v${next}` : 'latest'}`, { cache: 'no-store' }).catch((e) => {
    if (e.status === 404) return null; // репозитория или релизов ещё нет
    throw e;
  });
  const asset = rel?.assets?.find((a) => installerName.test(a.name) && /^sha256:[a-f\d]{64}$/i.test(a.digest ?? ''));
  if (next && (rel?.tag_name !== `v${next}` || !asset)) {
    throw new Error(`Обязательная версия ${next} недоступна или опубликована без контрольной суммы`);
  }
  const version = String(rel?.tag_name ?? '').replace(/^v/, '');
  if (!asset || !releaseVersion.test(version) || compareVersions(version, current) <= 0) return null;
  const url = new URL(asset.browser_download_url);
  if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1') throw new Error('Обновление лежит по небезопасному адресу');
  return { version, notes: rel.body ?? '', url: url.href, size: asset.size, sha256: asset.digest.slice(7).toLowerCase() };
}

// Скачивает установщик и сверяет его с контрольной суммой из релиза. Возвращает путь к файлу.
export async function downloadUpdate(info, dir, opts = {}) {
  if (!releaseVersion.test(info.version)) throw new Error('Некорректная версия обновления');
  const algorithm = sha512Base64.test(info.sha512) ? 'sha512' : 'sha256';
  const expected = algorithm === 'sha512' ? info.sha512 : info.sha256?.toLowerCase();
  if (algorithm === 'sha256' && !sha256Hex.test(expected)) throw new Error('У обновления отсутствует корректная контрольная сумма');
  const dest = path.join(dir, `ShizoLauncher-Setup-${info.version}.exe`);
  await fs.rm(dest, { force: true });
  await downloadAll([{ dest, url: info.url, size: info.size }], opts);
  const hash = createHash(algorithm);
  await pipeline(createReadStream(dest), hash);
  if (hash.digest(algorithm === 'sha512' ? 'base64' : 'hex') !== expected) {
    await fs.rm(dest, { force: true });
    throw new Error('Скачанное обновление повреждено (контрольная сумма не совпала) — попробуй ещё раз');
  }
  return dest;
}
