import { isIP } from 'node:net';

export const EXTRA_DEFAULTS = {
  downloadThreads: 12, downloadAttempts: 3, httpTimeout: 60, maxJobs: 10,
  launcherUpdateMinutes: 30, launcherChecks: true, logLines: 5000, stopFullLog: false,
  consoleStart: false, consoleCrash: true, consoleClose: false, trackPlayTime: true,
  showPlayTime: true, showTotalPlayTime: false, hoursOnly: false, exitAfterGame: false,
  autoDependencies: true, copyGameScreenshots: false,
  gameWrapper: '', preLaunch: '', postExit: '', gameEnvironment: '',
  glfwPath: '', openalPath: '', userAgent: '',
  metadataUrl: '', resourcesUrl: '', logService: 'off', logServiceUrl: '', textEditor: '', worldEditor: '', profiler: '',
  proxyMode: 'system', proxyHost: '', proxyPort: 8080, multiEnabled: false, multiRelay: '',
  directories: {}, moveLocalMods: false, validateLocalMods: true, trackModMetadata: true,
};

const ranges = {
  downloadThreads: [1, 32], downloadAttempts: [1, 10], httpTimeout: [5, 600], maxJobs: [1, 32],
  launcherUpdateMinutes: [5, 10080], logLines: [100, 100000], proxyPort: [1, 65535],
  gameWidth: [0, 16384], gameHeight: [0, 16384],
};

export function gameEnvironment(text) {
  const env = Object.create(null);
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([a-z_][a-z\d_]*)=(.*)$/i.exec(line);
    if (!match || match[2].includes('\0')) throw new Error('Введи переменные в формате ИМЯ=значение');
    env[match[1]] = match[2];
  }
  return env;
}

export function proxyConfig({ proxyMode, proxyHost, proxyPort }) {
  if (proxyMode === 'system' || proxyMode === 'direct') return { mode: proxyMode };
  if (!['http', 'socks5'].includes(proxyMode)) throw new Error('Неизвестный тип прокси');
  const host = String(proxyHost).trim();
  const ip = isIP(host);
  if (!ip && !/^[a-z\d](?:[a-z\d.-]*[a-z\d])?$/i.test(host)) throw new Error('Укажи адрес прокси без протокола и порта');
  if (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) throw new Error('Укажи порт прокси от 1 до 65535');
  return { mode: 'fixed_servers', proxyRules: `${proxyMode}://${ip === 6 ? `[${host}]` : host}:${proxyPort}` };
}

export function validateExtraSettings(patch) {
  for (const [key, [min, max]] of Object.entries(ranges)) {
    if (!(key in patch)) continue;
    if (!Number.isInteger(patch[key]) || patch[key] < min || patch[key] > max) throw new Error(`Недопустимое значение ${key}`);
  }
  if ('gameEnvironment' in patch) gameEnvironment(patch.gameEnvironment);
  if ('userAgent' in patch && !/^[\x20-\x7e]{0,300}$/.test(patch.userAgent)) throw new Error('User Agent должен содержать до 300 печатных ASCII-символов');
  if ('logService' in patch && !['off', 'mclogs'].includes(patch.logService)) throw new Error('Неизвестный сервис журналов');
  for (const key of ['metadataUrl', 'resourcesUrl', 'logServiceUrl']) {
    if (!patch[key]) continue;
    const url = new URL(patch[key]);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Сервер ресурсов должен использовать HTTPS');
  }
}

export function redactGameLog(text, secrets = []) {
  let cleaned = String(text).split(/\r?\n/).slice(-20000).join('\n').slice(-2_000_000);
  for (const secret of secrets) if (typeof secret === 'string' && secret.length > 6) cleaned = cleaned.replaceAll(secret, '[hidden]');
  return cleaned.replace(/((?:accessToken|access_token|refreshToken|refresh_token|password|authorization)\s*["']?\s*(?:[:=]\s*|\s+)(?:Bearer\s+)?["']?)[^\s"',;]+/gi, '$1[hidden]');
}
