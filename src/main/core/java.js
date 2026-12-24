// Поиск установленных Java — для кнопки «Найти» в настройках. Версию читаем из файла release рядом с bin,
// ничего не запуская.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { location } from './locations.js';

const exists = (p) => fs.access(p).then(() => true, () => false);
const subdirs = async (dir) => (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name));

async function describe(home) {
  const exe = path.join(home, 'bin', process.platform === 'win32' ? 'javaw.exe' : 'java');
  if (!(await exists(exe))) return null;
  const release = await fs.readFile(path.join(home, 'release'), 'utf8').catch(() => '');
  const version = release.match(/^JAVA_VERSION="([^"]+)"/m)?.[1] ?? null;
  const vendor = release.match(/^IMPLEMENTOR="([^"]+)"/m)?.[1] ?? null;
  const architecture = release.match(/^OS_ARCH="([^"]+)"/m)?.[1] ?? null;
  const major = version ? Number(version.startsWith('1.') ? version.split('.')[1] : version.split(/[.+-]/)[0]) : null;
  return { path: exe, home, version, major, vendor, architecture };
}

// Java внутри runtime-папок лаунчеров: runtimes/<компонент>/... /bin/javaw.exe на глубине до 4
async function scan(dir, depth, out) {
  if (depth < 0) return;
  const d = await describe(dir);
  if (d) return void out.push(d);
  for (const s of await subdirs(dir)) await scan(s, depth - 1, out);
}

// -> [{ path, version, major, vendor, source }] без повторов, новые версии сверху
export async function findJavas(root, env = process.env, native) {
  const pf = [env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean);
  const roots = [
    ...pf.flatMap((p) => ['Java', 'Eclipse Adoptium', 'Zulu', 'Microsoft', 'BellSoft', 'Amazon Corretto', 'Semeru'].map((v) => [path.join(p, v), 1, v])),
    [location(root, 'runtimes'), 4, 'ShizoLauncher'],
    [path.join(env.APPDATA ?? '', '.minecraft', 'runtime'), 4, 'Minecraft'],
    [path.join(env.LOCALAPPDATA ?? '', 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe', 'LocalCache', 'Local', 'runtime'), 4, 'Minecraft'],
    [path.join(os.homedir(), '.jdks'), 1, 'IntelliJ'],
  ];
  const result = await native?.({ home: env.JAVA_HOME || null, roots });
  if (result !== undefined) return result;
  const out = [];
  if (env.JAVA_HOME) {
    const d = await describe(env.JAVA_HOME);
    if (d) out.push({ ...d, source: 'JAVA_HOME' });
  }
  for (const [dir, depth, source] of roots) {
    const found = [];
    await scan(dir, depth, found);
    out.push(...found.map((f) => ({ ...f, source })));
  }
  const seen = new Set();
  return out
    .filter((j) => !seen.has(j.path.toLowerCase()) && seen.add(j.path.toLowerCase()))
    .sort((a, b) => (b.major ?? 0) - (a.major ?? 0));
}
