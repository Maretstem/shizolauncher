// Главный процесс: окно, хранение настроек/аккаунтов, IPC-мост к ядру.
import { execFile, spawn } from 'node:child_process';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, Notification, protocol, safeStorage, session, shell, Tray } from 'electron';
import { constants as fsConstants, readdirSync, readFileSync, watch } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { diskUsage, GAME, SHARED } from './core/files.js';
import { cleanCache, diagnose, recommendFlags, recommendMemory } from './core/care.js';
import { authAgent, customLogin, ensureAuthlibInjector, elyLogin, freshAccount, offlineAccount } from './core/auth.js';
import * as instances from './core/instances.js';
import { ensureJava, ensureLoader, install, launch, loaderVersions, resolveVersion, setMinecraftSources, splitCommand, versionList } from './core/minecraft.js';
import * as modrinth from './core/modrinth.js';
import { fetchJson, postJson, readJson, safeJoin, setNetLimits, setUserAgent, useDownloadPlan, useFetch, writeJson, zipFiles } from './core/net.js';
import { fetchPack, PACK_ID, packStatus, syncPack } from './core/pack.js';
import { diffNews, fetchDevlog, wanted } from './core/devlog.js';
import { loadSkin } from './core/skin.js';
import { findJavas } from './core/java.js';
import { addServer, listServers, listWorlds, removeServer, worldDir } from './core/worlds.js';
import { getLocalSkin, removeLocalSkin, setLocalSkin, startSkinServer } from './core/localskin.js';
import { exportMrpack, exportPrism, findInstances, importArchive, importInstance } from './core/transfer.js';
import { checkUpdate, downloadUpdate, launcherUpdatePolicy, loadLauncherUpdatePolicy, updateCheckpoints } from './core/update.js';
import { listBackups, makeBackup, removeBackup, restoreBackup } from './core/backup.js';
import { showPresence } from './core/discord.js';
import { findSources, importFrom } from './core/importer.js';
import { disableLowEnd, enableLowEnd } from './core/lowend.js';
import { checkMods, readMod } from './core/modcheck.js';
import { parseAddress, ping } from './core/ping.js';
import { migrateAppearance } from './core/themes.js';
import { EXTRA_DEFAULTS, gameEnvironment, proxyConfig, redactGameLog, validateExtraSettings } from './core/settings.js';
import { location, locationType, setLocations } from './core/locations.js';
import { checkRelay, claimWorld, createRoom, downloadWorld, expandWorld, hostRoom, joinRoom, parseInvitation, relayInvitation, relayUrl, releaseWorld, roomCode } from './core/multi.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Своя папка: %APPDATA%\Shizolauncher занята старым лаунчером
const ROOT = process.env.SHIZO_DATA ?? path.join(app.getPath('appData'), 'ShizostanLauncher');
// Electron creates its data directory during startup, so inspect it before configuring userData.
const freshProfile = (() => {
  try { return readdirSync(ROOT).every((entry) => entry === 'electron'); }
  catch (error) { return error.code === 'ENOENT'; }
})();
app.setPath('userData', path.join(ROOT, 'electron'));

useFetch((url, init) => net.fetch(url, init));

const brand = JSON.parse(readFileSync(path.join(here, '../../launcher.config.json'), 'utf8'));
const DEFAULTS = { memory: 4096, javaPath: '', jvmArgs: '', autoJoin: true, selected: null, current: PACK_ID, theme: 'sunset', accent: '', bgImage: '', bgBlur: 0, bgDim: 45, autoClean: true, bgUpdate: true, discordPresence: true, modCheck: true, autostart: false, closeToTray: false, notifications: true, notify: { launcher: true, pack: true, news: true, devlog: true }, onLaunch: 'keep', gameWidth: 0, gameHeight: 0, gameFullscreen: false, uiMode: 'modern', sortBy: 'played', collapsedGroups: [], showServerPack: true, autoUpdate: true, splash: true, liveBg: true, uiScale: 100, calm: false, minMemory: 512, autoJava: true, warnLowMemory: true, modWarn: true };
const HOSTS = { 'Серверы Minecraft': 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', Fabric: 'https://meta.fabricmc.net/v2/versions/loader', Modrinth: 'https://api.modrinth.com/v2/tag/loader', 'Ely.by': 'https://authserver.ely.by/' };
// Картинки с диска (скриншоты, свой фон) окно получает только через эту схему — прямого доступа к файлам у него нет
protocol.registerSchemesAsPrivileged([{ scheme: 'shizo', privileges: { standard: true, secure: true, stream: true } }]);
// Адрес сборки, сервера и Azure ID задаёт только launcher.config.json: игрок их больше не меняет
const SETTING_KEYS = [...Object.keys(DEFAULTS), ...Object.keys(EXTRA_DEFAULTS), 'launcherUpdateOrder', 'language', 'setupComplete'];
const ADMIN_ONLY = ['packUrl', 'serverAddress', 'azureClientId'];
const settingsFile = path.join(ROOT, 'settings.json');
const accountsFile = path.join(ROOT, 'accounts.bin');
const proxyCredentialsFile = path.join(ROOT, 'proxy.bin');
const seenFile = path.join(ROOT, 'notified.json'); // что уже показывали в уведомлениях
const ICON = path.join(here, '../renderer/assets/icon.png');
const rendererFile = path.join(here, '../renderer/index.html');
const rendererUrl = pathToFileURL(rendererFile).href;
// Запуск из автозагрузки Windows: окно не показываем, лаунчер живёт в трее
const hiddenStart = process.argv.includes('--hidden');

let win;
let importList = []; // найденные папки других лаунчеров: окну отдаём номер, а не путь
let instanceList = []; // найденные сборки других лаунчеров — тоже по номеру
let tray = null;
let quitting = false;
const skins = new Map(); // id аккаунта -> { at, skin }

// Обновляет сборку сервера; если версия меняется — сначала сохраняет миры и настройки
async function updatePack(opts) {
  const cfg = config();
  const status = await packStatus(ROOT, cfg.packUrl);
  if (status.installed && status.latest && status.installed !== status.latest) {
    opts.onProgress?.({ label: 'Сохраняю миры и настройки', files: 0, totalFiles: 1, bytes: 0, totalBytes: 0 });
    await makeBackup(ROOT, PACK_ID, `перед обновлением сборки до ${status.latest}`);
  }
  return syncPack(ROOT, cfg.packUrl, {
    ...opts,
    server: cfg.serverAddress,
    plan: (input) => runRust('pack-plan', [], { input, signal: opts.signal }),
  });
}
let settings = {};
let settingsWrite = Promise.resolve();
let accounts = [];
let proxyCredentials = null;
const jobs = new Map(); // id -> AbortController
const games = new Map(); // id экземпляра -> процесс игры
let multiHost;
let multiGuest;

function relayAddress() {
  const cfg = config();
  if (!cfg.multiEnabled) throw new Error('Включи ShizoMulti в настройках');
  if (!cfg.multiRelay) throw new Error('Укажи адрес ретранслятора ShizoMulti');
  return relayUrl(cfg.multiRelay);
}

function multiStatus() {
  return multiHost ? { instance: multiHost.id, invite: relayInvitation(multiHost.relay, roomCode(multiHost.info.room, multiHost.info.viewer)), hosting: !!multiHost.close } : null;
}

async function worldStaging(fn, base = ROOT) {
  await fs.mkdir(base, { recursive: true });
  const temporary = await fs.mkdtemp(path.join(base, '.multi-'));
  try { return await fn(temporary); }
  finally { await fs.rm(temporary, { recursive: true, force: true }); }
}

const config = () => ({ language: 'ru', setupComplete: false, ...DEFAULTS, ...EXTRA_DEFAULTS, ...(app.getVersion().includes('-beta.') ? { launcherChecks: false } : {}), ...Object.fromEntries(Object.entries(settings).filter(([key, value]) => SETTING_KEYS.includes(key) && value !== '' && value != null)), ...brand });
function applyNetworkSettings(cfg) {
  setNetLimits({ threads: cfg.downloadThreads, retries: cfg.downloadAttempts, timeout: cfg.httpTimeout });
  setUserAgent(cfg.userAgent.replaceAll('$LAUNCHER_VER', app.getVersion()));
  setMinecraftSources(cfg.metadataUrl, cfg.resourcesUrl);
}

async function runHook(command, opts) {
  if (!command?.trim()) return;
  const [file, ...args] = splitCommand(command);
  if (!file) return;
  await promisify(execFile)(file, args, { ...opts, timeout: 60000, windowsHide: true });
}
let policyRequest;
function getUpdatePolicy() {
  return policyRequest ??= loadLauncherUpdatePolicy(ROOT, brand.launcherUpdatePolicyUrl)
    .finally(() => { policyRequest = undefined; });
}

async function watchScreenshots(id) {
  const dir = path.join(instances.gameDir(ROOT, id), 'screenshots');
  await fs.mkdir(dir, { recursive: true });
  const seen = new Set(await fs.readdir(dir));
  const pending = new Map();
  const watcher = watch(dir, (_event, file) => {
    if (!file || seen.has(file) || !/\.png$/i.test(file)) return;
    clearTimeout(pending.get(file));
    pending.set(file, setTimeout(() => {
      pending.delete(file);
      try {
        const image = nativeImage.createFromPath(instances.screenshotFile(ROOT, id, file));
        if (!image.isEmpty()) {
          clipboard.writeImage(image);
          seen.add(file);
        }
      } catch { /* The screenshot may have been canceled. */ }
    }, 350));
  });
  watcher.on('error', () => watcher.close());
  return () => {
    watcher.close();
    for (const timer of pending.values()) clearTimeout(timer);
  };
}

async function runRust(command, args = [], { input, signal, timeout } = {}) {
  const name = process.platform === 'win32' ? 'shizo-core.exe' : 'shizo-core';
  const binary = app.isPackaged ? path.join(process.resourcesPath, name) : path.join(here, '../../rust-core/target/release', name);
  try {
    const processResult = promisify(execFile)(binary, [command, ...args], { windowsHide: true, maxBuffer: 8 * 1024 * 1024, signal, timeout });
    if (input !== undefined) {
      processResult.child.stdin.on('error', () => {}); // The child result reports early exit or cancellation.
      processResult.child.stdin.end(JSON.stringify(input));
    }
    const { stdout } = await processResult;
    return JSON.parse(stdout);
  } catch (error) {
    if (!app.isPackaged && error.code === 'ENOENT') return undefined;
    throw error;
  }
}
const serverPing = (address) => ping(String(address), 4000,
  (host, port) => runRust('minecraft-ping', [host, String(port)], { timeout: 5000 }));
const scanJavas = () => findJavas(ROOT, process.env, (input) => runRust('java-scan', [], { input }));
useDownloadPlan((input, signal) => runRust('download-plan', [], { input, signal }));
const getLauncherUpdate = async () => {
  if (process.platform !== 'win32') return null;
  const cfg = config();
  const policy = await getUpdatePolicy();
  const order = policy ? policy.checkpoints : cfg.launcherUpdateOrder;
  return checkUpdate(cfg.updateRepo, app.getVersion(), undefined, undefined, order,
    (current, versions) => runRust('next-update', [current, versions.join(',')]));
};
const send = (channel, data) => win?.webContents.send(channel, data);
const publicAccount = ({ id, type, name, uuid, serverName }) => ({ id, type, name, uuid, serverName });
const supportedAccounts = () => accounts.filter((account) => ['ely', 'custom', 'offline'].includes(account.type));
const redactLog = (text) => redactGameLog(text, accounts.flatMap((account) => [account.accessToken, account.refreshToken]));

async function loadAccounts() {
  try {
    const raw = await fs.readFile(accountsFile);
    return JSON.parse((await safeStorage.isAsyncEncryptionAvailable()) ? (await safeStorage.decryptStringAsync(raw)).result : raw.toString());
  } catch {
    return [];
  }
}
async function saveAccounts() {
  const json = JSON.stringify(accounts);
  // Токены шифруются ключом ОС (DPAPI на Windows); без него (редкий Linux без keyring) — открытым текстом
  await fs.writeFile(accountsFile, (await safeStorage.isAsyncEncryptionAvailable()) ? await safeStorage.encryptStringAsync(json) : json);
}
async function setProxyCredentials(username, password) {
  const cfg = config();
  if (!username && !password) {
    await fs.rm(proxyCredentialsFile, { force: true });
    proxyCredentials = null;
  } else {
    if (cfg.proxyMode !== 'http' || !cfg.proxyHost || !username) throw new Error('Включи HTTP-прокси и укажи имя пользователя');
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Шифрование пароля средствами ОС недоступно');
    const secret = { host: cfg.proxyHost.toLowerCase(), port: cfg.proxyPort, username, password };
    await fs.mkdir(ROOT, { recursive: true });
    await fs.writeFile(proxyCredentialsFile + '.tmp', await safeStorage.encryptStringAsync(JSON.stringify(secret)));
    await fs.rename(proxyCredentialsFile + '.tmp', proxyCredentialsFile);
    proxyCredentials = secret;
  }
  await session.defaultSession.clearAuthCache();
  await session.defaultSession.closeAllConnections();
}

app.on('login', (event, _window, _details, authentication, callback) => {
  const secret = proxyCredentials;
  const cfg = config();
  if (authentication.isProxy && secret && cfg.proxyMode === 'http' &&
      String(cfg.proxyHost).toLowerCase() === secret.host && cfg.proxyPort === secret.port &&
      String(authentication.host).toLowerCase() === secret.host && Number(authentication.port) === secret.port) {
    event.preventDefault();
    callback(secret.username, secret.password);
  }
});
function queueSettings(task) {
  const result = settingsWrite.then(task);
  settingsWrite = result.catch(() => {});
  return result;
}

const saveSettings = (patch) => queueSettings(() => commitSettings(patch));

async function commitSettings(patch, replace = false) {
  for (const k of Object.keys(patch)) if (!SETTING_KEYS.includes(k)) throw new Error(`Неизвестная настройка: ${k}`);
  if ('launcherUpdateOrder' in patch) updateCheckpoints(patch.launcherUpdateOrder);
  if ('language' in patch && !['ru', 'en'].includes(patch.language)) throw new Error('Неподдерживаемый язык');
  if ('uiMode' in patch && !['modern', 'classic'].includes(patch.uiMode)) throw new Error('Неизвестный вид лаунчера');
  if ('directories' in patch && (games.size || jobs.size || multiHost)) throw new Error('Закрой игру, комнату и активные задания');
  validateExtraSettings(patch);
  if (patch.multiRelay) patch.multiRelay = relayUrl(patch.multiRelay);
  const proxyKeys = ['proxyMode', 'proxyHost', 'proxyPort'];
  if (proxyKeys.some((key) => key in patch)) {
    await session.defaultSession.setProxy(proxyConfig({ ...config(), ...patch }));
    await session.defaultSession.closeAllConnections();
  }
  if ('autostart' in patch) setAutostart(!!patch.autostart);
  if ('uiScale' in patch) win?.webContents.setZoomFactor(scaleOf(patch.uiScale));
  const next = replace ? { ...patch } : { ...settings, ...patch };
  if (patch.setupComplete === true) delete next.appearanceSetupVersion;
  await writeJson(settingsFile, next);
  settings = next;
  applyNetworkSettings(config());
  if ('directories' in patch) {
    setLocations(ROOT, config().directories);
    instanceList = [];
    skins.clear();
  }
  updateTray();
}

// Автозапуск с Windows: запись в HKCU\…\Run. В режиме разработки (electron .) запись вела бы на голый electron.exe.
function setAutostart(on) {
  if (process.platform !== 'win32') return;
  if (!app.isPackaged) {
    if (on) throw new Error('Автозапуск работает только в установленном лаунчере');
    return;
  }
  app.setLoginItemSettings({ openAtLogin: on, name: 'ShizoLauncher', path: process.execPath, args: ['--hidden'] });
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Значок в трее нужен, только когда лаунчер умеет жить без окна
function updateTray() {
  const need = hiddenStart || config().autostart || config().closeToTray;
  if (!need) {
    tray?.destroy();
    tray = null;
    return;
  }
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip(`ShizoLauncher ${app.getVersion()}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Открыть ShizoLauncher', click: showWindow },
    { label: 'Разработка', click: () => (showWindow(), send('navigate', { tab: 'dev' })) },
    { label: 'Проверить обновления', click: () => (showWindow(), send('navigate', { action: 'checkUpdate' })) },
    { type: 'separator' },
    { label: 'Выйти', click: () => app.quit() },
  ]));
  tray.on('click', showWindow);
}

// ---------- уведомления: обновления лаунчера и сборки, новости, ивенты, посты о разработке ----------
// Проверяет главный процесс, а не окно: так они приходят и когда лаунчер свёрнут в трей.
async function checkNews() {
  const cfg = config();
  if (cfg.notifications === false) return;
  const [launcher, pk, dev] = await Promise.all([
    cfg.launcherChecks ? getLauncherUpdate().then((u) => u?.version ?? null, () => undefined) : undefined,
    cfg.packUrl ? fetchPack(cfg.packUrl).catch(() => null) : null,
    cfg.packUrl ? fetchDevlog(cfg.packUrl).catch(() => null) : null,
  ]);
  const seen = await readJson(seenFile, {});
  const { items, seen: next } = diffNews(seen, {
    launcher,
    pack: pk && { version: pk.version, changelog: pk.changelog },
    news: pk && (Array.isArray(pk.news) ? pk.news : []),
    posts: dev?.posts ?? null,
  });
  await writeJson(seenFile, next);
  if (!Notification.isSupported()) return;
  for (const it of items.filter((x) => wanted(cfg, x.kind))) notify(it);
}

function notify({ title, body, tab, post }) {
  const n = new Notification({ title, body, icon: ICON });
  n.on('click', () => {
    showWindow();
    send('navigate', tab === 'update' ? { action: 'checkUpdate' } : { tab, post });
  });
  n.show();
}
async function addAccount(acc) {
  accounts = [...accounts.filter((a) => a.id !== acc.id), acc];
  await saveAccounts();
  await saveSettings({ selected: acc.id });
  return publicAccount(acc);
}

async function job(id, fn) {
  if (jobs.has(id)) throw new Error('Эта операция уже выполняется');
  if (jobs.size >= config().maxJobs) throw new Error('Достигнут лимит параллельных задач');
  const ac = new AbortController();
  jobs.set(id, ac);
  let last = 0;
  const onProgress = (p) => {
    if (p.files !== p.totalFiles && Date.now() - last < 100) return; // не заваливаем окно событиями
    last = Date.now();
    send('progress', { id, ...p });
  };
  try {
    return await fn({ signal: ac.signal, onProgress });
  } finally {
    jobs.delete(id);
    send('progress', { id, done: true });
  }
}

const handlers = {
  async state() {
    return {
      config: config(),
      accounts: supportedAccounts().map(publicAccount),
      instances: await instances.listInstances(ROOT),
      running: [...games.keys()],
      busy: [...jobs.keys()],
      version: app.getVersion(),
      platform: process.platform,
      multi: multiStatus(),
      proxyCredentials: !!proxyCredentials,
      totalMem: Math.floor(os.totalmem() / 1048576),
      packId: PACK_ID,
      dataDir: ROOT,
      directories: Object.fromEntries(['instances', 'runtimes', 'skins', 'icons', 'mods', 'downloads'].map((key) =>
        [key, location(ROOT, key, key === 'downloads' ? app.getPath('downloads') : undefined)])),
    };
  },
  setSettings: (patch) => saveSettings(patch),
  async pickLocation(kind) {
    if (!locationType(kind)) throw new Error('Неизвестная папка');
    const result = await dialog.showOpenDialog(win, { defaultPath: location(ROOT, kind), properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled) return false;
    await saveSettings({ directories: { ...config().directories, [kind]: result.filePaths[0] } });
    return true;
  },
  resetLocations() { return saveSettings({ directories: {} }); },
  saveProxyCredentials(user, password) {
    if (typeof user !== 'string' || typeof password !== 'string' || user.length > 200 || password.length > 1024) throw new Error('Некорректные данные для прокси');
    return setProxyCredentials(user.trim(), password);
  },
  // Сброс к начальным: остаются выбранный аккаунт и сборка, автозапуск выключается
  resetSettings: () => queueSettings(async () => {
    const keep = { selected: settings.selected, current: settings.current, language: settings.language };
    await commitSettings({ directories: {}, autostart: false, setupComplete: true,
      ...Object.fromEntries(Object.entries(keep).filter(([, value]) => value != null)) }, true);
    await session.defaultSession.setProxy({ mode: 'system' });
    await setProxyCredentials('', '');
    await session.defaultSession.closeAllConnections();
    win?.webContents.setZoomFactor(1);
  }),
  devlog: () => fetchDevlog(config().packUrl),
  testNotification: () => notify({ title: 'Уведомления ShizoLauncher работают', body: 'Так будут выглядеть новости, ивенты и обновления.', tab: 'home' }),
  // Скин для 3D-превью; кэш на 10 минут, чтобы меню не дёргало серверы скинов при каждом открытии
  async skin(id) {
    const acc = supportedAccounts().find((a) => a.id === id);
    if (!acc) return null;
    const hit = skins.get(id);
    if (hit && Date.now() - hit.at < 600_000) return hit.skin;
    const own = acc.type === 'offline' ? await getLocalSkin(ROOT, acc.id) : null;
    const skin = own ? { data: `data:image/png;base64,${own.data.toString('base64')}`, slim: own.slim, local: true } : await loadSkin(acc);
    skins.set(id, { at: Date.now(), skin });
    return skin;
  },

  // --- аккаунты ---
  addOffline: (name) => addAccount(offlineAccount(String(name).trim())),
  addEly: async (login, password, totp) => addAccount(await elyLogin(login, password, totp)),
  addCustom: async (server, login, password) => addAccount(await customLogin(server, login, password)),
  async removeAccount(id) {
    accounts = accounts.filter((a) => a.id !== id);
    await saveAccounts();
    if (settings.selected === id) await saveSettings({ selected: supportedAccounts()[0]?.id ?? null });
  },

  // --- версии и экземпляры ---
  versions: async () => (await versionList()).versions.map(({ id, type }) => ({ id, type })),
  loaderVersions,
  async createInstance({ name, mc, type }) {
    // Версию загрузчика фиксируем сразу, чтобы экземпляр не менялся сам от запуска к запуску
    const loader = type && type !== 'vanilla' ? { type, version: (await loaderVersions(type, mc))[0] } : null;
    if (loader && !loader.version) throw new Error(`Для Minecraft ${mc} нет версии ${type} — выбери другую версию игры или другой загрузчик`);
    return instances.createInstance(ROOT, { name, mc, loader });
  },
  updateInstance: (id, { name, memory, jvmArgs, javaPath }) => instances.updateInstance(ROOT, id, { name, memory, jvmArgs, javaPath }),
  async removeInstance(id) {
    if (games.has(id) || jobs.has(id)) throw new Error('Сначала останови игру');
    await instances.removeInstance(ROOT, id);
  },
  async openFolder(id) {
    const dir = id ? instances.gameDir(ROOT, id) : ROOT;
    await fs.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  },
  listScreenshots: (id) => instances.listScreenshots(ROOT, id),
  listWorlds: (id) => listWorlds(instances.gameDir(ROOT, id)),
  multiCreate(id, port) {
    return job('shizo-multi', async () => {
      if (multiHost) throw new Error('Сначала закрой текущую комнату ShizoMulti');
      if (!games.has(id)) throw new Error('Запусти Minecraft и открой мир для сети');
      const relay = relayAddress();
      const info = await createRoom(relay);
      multiHost = { id, relay, info, close: hostRoom(relay, info, port) };
      return multiStatus();
    });
  },
  multiHostPort(port) {
    if (!multiHost || !games.has(multiHost.id)) throw new Error('Запусти сборку комнаты и открой мир для сети');
    const close = hostRoom(multiHost.relay, multiHost.info, port);
    multiHost.close?.();
    multiHost.close = close;
    return multiStatus();
  },
  async multiJoin(code) {
    return job('shizo-multi', async () => {
      if (!config().multiEnabled) throw new Error('Включи ShizoMulti в настройках');
      const { relay, code: key } = parseInvitation(code, config().multiRelay);
      const connection = await joinRoom(relay, key);
      multiGuest?.close();
      multiGuest = connection;
      return connection.address;
    });
  },
  async checkMultiRelay(address) {
    await checkRelay(address);
    return true;
  },
  multiStop() {
    if (jobs.has('shizo-multi') || (multiHost && jobs.has(multiHost.id))) throw new Error('Дождись завершения передачи');
    multiHost?.close?.();
    multiGuest?.close();
    multiHost = multiGuest = null;
  },
  async exportMultiRelay() {
    const result = await dialog.showSaveDialog(win, { defaultPath: 'ShizoMulti-VPS.zip', filters: [{ name: 'ZIP', extensions: ['zip'] }] });
    if (result.canceled) return false;
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shizo-vps-'));
    try {
      const script = app.isPackaged ? path.join(process.resourcesPath, 'multi-relay.mjs') : path.join(here, '../../tools/multi-relay.mjs');
      const docs = app.isPackaged ? path.join(process.resourcesPath, 'SHIZOMULTI.md') : path.join(here, '../../docs/SHIZOMULTI.md');
      await fs.copyFile(script, path.join(dir, 'multi-relay.mjs'));
      await fs.copyFile(docs, path.join(dir, 'README.md'));
      await zipFiles(result.filePath, dir, ['multi-relay.mjs', 'README.md']);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
    return true;
  },
  multiRelease(id, folder) {
    if (multiHost?.id !== id) throw new Error('Выбери сборку, которой открыта комната');
    if (games.has(id)) throw new Error('Сохрани мир и закрой Minecraft перед передачей');
    const { relay, info } = multiHost;
    const source = safeJoin(path.join(instances.gameDir(ROOT, id), 'saves'), folder);
    return job(id, () => worldStaging(async (temporary) => {
      await fs.access(path.join(source, 'level.dat'));
      await fs.cp(source, path.join(temporary, 'world'), { recursive: true });
      const archive = path.join(temporary, 'world.zip');
      await zipFiles(archive, temporary, ['world']);
      const code = await releaseWorld(relay, info, archive);
      multiHost?.close?.();
      multiHost = null;
      return relayInvitation(relay, code);
    }));
  },
  multiClaim(id, code) {
    if (multiHost) throw new Error('Закрой текущую комнату перед приёмом другой');
    if (games.has(id)) throw new Error('Закрой Minecraft перед приёмом мира');
    if (!config().multiEnabled) throw new Error('Включи ShizoMulti в настройках');
    const { relay, code: key, room } = parseInvitation(code, config().multiRelay);
    const saves = path.join(instances.gameDir(ROOT, id), 'saves');
    return job(id, () => worldStaging(async (temporary) => {
      const archive = path.join(temporary, 'world.zip');
      const extracted = path.join(temporary, 'world');
      await downloadWorld(relay, key, archive);
      await expandWorld(archive, extracted);
      const folder = `ShizoMulti-${room}-${Date.now()}`;
      await fs.mkdir(saves, { recursive: true });
      await fs.rename(extracted, path.join(saves, folder));
      const info = await claimWorld(relay, key);
      multiHost = { id, relay, info, close: null };
      return { folder, ...multiStatus() };
    }, path.dirname(saves)));
  },
  openWorld: (id, folder) => shell.openPath(worldDir(instances.gameDir(ROOT, id), folder)),
  async removeWorld(id, folder) {
    if (games.has(id)) throw new Error('Сначала закрой игру');
    await shell.trashItem(worldDir(instances.gameDir(ROOT, id), folder)); // в корзину — можно вернуть
  },
  listServers: (id) => listServers(instances.gameDir(ROOT, id)).then((l) => l.map(({ raw, ...s }) => s)),
  pingServer: serverPing,
  async addServer(id, name, ip) {
    if (games.has(id)) throw new Error('Сначала закрой игру — она перезапишет список серверов при выходе');
    await addServer(instances.gameDir(ROOT, id), name, ip);
  },
  async removeServer(id, ip) {
    if (games.has(id)) throw new Error('Сначала закрой игру — она перезапишет список серверов при выходе');
    await removeServer(instances.gameDir(ROOT, id), ip);
  },
  findJavas: scanJavas,
  installJava(mc) {
    return job('java', async (opts) => {
      if (typeof mc !== 'string' || !(await versionList()).versions.some((version) => version.id === mc)) throw new Error('Выбери известную версию Minecraft');
      return ensureJava(ROOT, await resolveVersion(ROOT, mc), opts);
    });
  },
  async removeManagedJava(executable) {
    if (games.size || jobs.size) throw new Error('Сначала закрой игры и дождись заданий');
    const java = (await scanJavas()).find((candidate) => candidate.path === executable && candidate.source === 'ShizoLauncher');
    if (!java || config().javaPath === executable) throw new Error('Удали привязку Java или выбери управляемую установку');
    if ((await instances.listInstances(ROOT)).some((instance) => instance.javaPath === executable)) throw new Error('Эта Java настроена для одной из сборок');
    const runtimeRoot = await fs.realpath(location(ROOT, 'runtimes'));
    const actual = await fs.realpath(java.home);
    const rel = path.relative(runtimeRoot, actual);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Эта Java находится вне папки лаунчера');
    await shell.trashItem(actual);
  },
  async testJava() {
    const entry = config().javaPath;
    if (!entry || !path.isAbsolute(entry)) throw new Error('Сначала выбери исполняемый файл Java');
    const consoleJava = entry.toLowerCase().endsWith('javaw.exe') ? path.join(path.dirname(entry), 'java.exe') : entry;
    const { stdout, stderr } = await promisify(execFile)(consoleJava, ['-version'], { timeout: 5000, windowsHide: true });
    return stderr || stdout;
  },
  async pickTool(name) {
    if (!['textEditor', 'worldEditor', 'profiler'].includes(name)) throw new Error('Неизвестный инструмент');
    const result = await dialog.showOpenDialog(win, { properties: ['openFile'] });
    if (result.canceled) return false;
    await saveSettings({ [name]: result.filePaths[0] });
    return true;
  },
  async openTool(name, id, folder) {
    if (!['textEditor', 'worldEditor', 'profiler'].includes(name)) throw new Error('Неизвестный инструмент');
    const executable = config()[name];
    if (!executable || !path.isAbsolute(executable)) throw new Error('Сначала выбери инструмент в настройках');
    if (name === 'worldEditor' && games.has(id)) throw new Error('Перед редактированием мира закрой игру');
    const world = name === 'worldEditor' ? safeJoin(path.join(instances.gameDir(ROOT, id), 'saves'), folder) : null;
    const args = name === 'textEditor' ? [settingsFile] : world ? [world] : [];
    const child = spawn(executable, args, { stdio: 'ignore' });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    child.unref();
  },
  memInfo: () => ({ total: Math.floor(os.totalmem() / 1048576), free: Math.floor(os.freemem() / 1048576) }),
  removeScreenshot: (id, file) => shell.trashItem(instances.screenshotFile(ROOT, id, file)), // в корзину, а не насовсем
  copyScreenshot: (id, file) => void clipboard.writeImage(nativeImage.createFromPath(instances.screenshotFile(ROOT, id, file))),
  showScreenshot: (id, file) => void shell.showItemInFolder(instances.screenshotFile(ROOT, id, file)),
  async openLogs(id) {
    const dir = path.join(instances.gameDir(ROOT, id), 'logs');
    await fs.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  },
  previewGameLog(text) {
    return redactLog(text);
  },
  async publishGameLog(text) {
    const cfg = config();
    if (cfg.logService !== 'mclogs') throw new Error('Сначала включи сервис журналов');
    const content = redactLog(text).trim();
    if (!content) throw new Error('Журнал пуст');
    const base = (cfg.logServiceUrl || 'https://api.mclo.gs').replace(/\/+$/, '');
    const reply = await postJson(`${base}/1/log`, { content, source: 'ShizoLauncher' }, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    if (!reply?.success || new URL(reply.url).protocol !== 'https:') throw new Error('Сервис не вернул ссылку на журнал');
    return reply.url;
  },

  // --- оформление ---
  async pickBackground() {
    const r = await dialog.showOpenDialog(win, { title: 'Фон лаунчера', filters: [{ name: 'Картинки, GIF и видео', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm'] }], properties: ['openFile'] });
    if (r.canceled) return null;
    if ((await fs.stat(r.filePaths[0])).size > 150 * 1024 * 1024) throw new Error('Файл больше 150 МБ — лаунчер будет тормозить');
    const name = `background${path.extname(r.filePaths[0]).toLowerCase()}`;
    for (const old of (await fs.readdir(ROOT)).filter((f) => f.startsWith('background.'))) await fs.rm(path.join(ROOT, old));
    await fs.copyFile(r.filePaths[0], path.join(ROOT, name));
    await saveSettings({ bgImage: `${name}?v=${Date.now()}` }); // ?v — чтобы окно не показало старую картинку из кэша
    return config().bgImage;
  },

  // --- оптимизация, диагностика, чистка ---
  // С id — только посчитать для этого экземпляра (сохранит сам игрок), без id — выставить общие настройки
  async tune(id) {
    const total = Math.floor(os.totalmem() / 1048576);
    const mods = (await instances.listContent(ROOT, id ?? config().current, 'mods').catch(() => [])).length;
    const memory = recommendMemory(total, mods);
    const jvmArgs = recommendFlags(memory);
    if (!id) await saveSettings({ memory, jvmArgs });
    return { memory, jvmArgs, total, mods, cpus: os.cpus().length };
  },
  async checkup() {
    const cfg = config();
    const out = [];
    const add = (name, ok, text) => out.push({ name, ok, text });
    const total = Math.floor(os.totalmem() / 1048576);
    const free = Math.floor(os.freemem() / 1048576);
    add('Память', cfg.memory <= total - 1536 && cfg.memory <= free + 1024, `игре выделено ${cfg.memory} МБ, свободно сейчас ${free} из ${total} МБ`);
    const disk = await fs.statfs(ROOT).then((s) => Math.floor((s.bavail * s.bsize) / 1048576), () => null);
    if (disk != null) add('Место на диске', disk > 3072, `свободно ${(disk / 1024).toFixed(1)} ГБ`);
    if (cfg.javaPath) add('Своя Java', await fs.access(cfg.javaPath).then(() => true, () => false), cfg.javaPath);
    else add('Java', true, 'подбирается и скачивается автоматически');
    const selected = supportedAccounts().find((a) => a.id === cfg.selected);
    add('Аккаунт', !!selected, selected?.name ?? 'не выбран');
    const urls = { ...HOSTS, ...(cfg.packUrl && { 'Сборка сервера': cfg.packUrl }) };
    await Promise.all(Object.entries(urls).map(async ([name, url]) => {
      const started = Date.now();
      const ok = await net.fetch(url, { signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
      add(name, ok, ok ? `доступен, ${Date.now() - started} мс` : 'нет связи — проверь интернет или VPN/прокси');
    }));
    if (cfg.serverAddress) {
      const s = await serverPing(cfg.serverAddress).catch(() => null);
      add('Игровой сервер', !!s, s ? `${s.online} из ${s.max} игроков, пинг ${s.latency} мс` : 'не отвечает');
    }
    return out;
  },
  async cleanCache(dry) {
    if (jobs.size || games.size) throw new Error('Сначала закрой игру и дождись конца загрузок');
    return cleanCache(ROOT, { dry: !!dry });
  },

  listContent: (id, kind) => instances.listContent(ROOT, id, kind),
  toggleContent: (id, kind, file) => instances.toggleContent(ROOT, id, kind, file),
  removeContent: (id, kind, file) => instances.removeContent(ROOT, id, kind, file),

  // --- сборка сервера ---
  packStatus: () => packStatus(ROOT, config().packUrl),

  // Один повтор: единичный сбой сети не должен рисовать «сервер не отвечает»
  ping: () => serverPing(config().serverAddress).catch(() => serverPing(config().serverAddress)),

  // --- игра ---
  // force — запустить, даже если проверка модов нашла проблемы
  // server — адрес из списка серверов сборки: игра сразу зайдёт туда
  play(id, force, server) {
    if (games.has(id)) throw new Error('Игра уже запущена');
    return job(id, async (opts) => {
      const cfg = config();
      if (cfg.autoJava === false && !cfg.javaPath) throw new Error('Автозагрузка Java выключена, а своя Java не указана — выбери её в настройках → Java');
      let account = supportedAccounts().find((a) => a.id === cfg.selected);
      if (!account) throw new Error('Сначала добавь аккаунт');
      const tail = []; // хвост журнала для разбора причин вылета
      const log = (text) => {
        tail.push(text);
        if (tail.length > 400) tail.shift();
        send('log', { id, text });
      };

      if (id === PACK_ID && cfg.packUrl) {
        try {
          const { changes } = await updatePack(opts);
          if (changes?.added.length) log(`[лаунчер] Новые моды сборки: ${changes.added.join(', ')}
`);
          if (changes?.removed.length) log(`[лаунчер] Убраны из сборки: ${changes.removed.join(', ')}
`);
        } catch (e) {
          // Без сети играем на уже установленной сборке
          if (opts.signal.aborted || !(await instances.getInstance(ROOT, id))?.pack) throw e;
          log(`[лаунчер] Сборку проверить не удалось (${e.message}) — запускаю установленную версию\n`);
        }
      }
      const inst = await instances.getInstance(ROOT, id);
      if (!inst) throw new Error(id === PACK_ID ? 'Сборка сервера ещё не настроена: укажи адрес pack.json в настройках' : 'Экземпляр не найден');
      if (!force && cfg.modCheck !== false && cfg.modWarn !== false && inst.loader) {
        opts.onProgress({ label: 'Проверяю моды', files: 0, totalFiles: 1, bytes: 0, totalBytes: 0 });
        const check = await checkMods(instances.gameDir(ROOT, id), inst.loader.type);
        if (check.problems.length) return { problems: check.problems }; // окно спросит игрока, запускать ли всё равно
      }

      // Свой скин офлайн-аккаунта: локальный сервер скинов живёт, пока идёт игра
      const localSkin = account.type === 'offline' ? await getLocalSkin(ROOT, account.id) : null;
      const skinServer = localSkin ? await startSkinServer(ROOT, { uuid: account.uuid.replace(/-/g, ''), name: account.name }, localSkin) : null;
      account = await freshAccount(account);
      accounts = accounts.map((a) => (a.id === account.id ? account : a));
      await saveAccounts();

      const instanceDir = instances.gameDir(ROOT, id);
      const env = gameEnvironment(cfg.gameEnvironment);
      const hookEnv = { ...process.env, ...env, INST_NAME: inst.name, INST_ID: id, INST_DIR: path.dirname(instanceDir), INST_MC_DIR: instanceDir };
      const child = await launch({
        ...opts,
        root: ROOT,
        versionId: await ensureLoader(ROOT, inst.mc, inst.loader, { ...opts, javaPath: inst.javaPath || cfg.javaPath }),
        gameDir: instanceDir,
        account,
        memory: inst.memory || cfg.memory,
        minMemory: Number(cfg.minMemory) || undefined,
        jvmArgs: [
          ...splitCommand(inst.jvmArgs || cfg.jvmArgs),
          ...(cfg.glfwPath ? [`-Dorg.lwjgl.glfw.libname=${cfg.glfwPath}`] : []),
          ...(cfg.openalPath ? [`-Dorg.lwjgl.openal.libname=${cfg.openalPath}`] : []),
        ],
        wrapper: cfg.gameWrapper,
        env,
        beforeSpawn: (java) => {
          hookEnv.INST_JAVA = java;
          return runHook(cfg.preLaunch, { cwd: instanceDir, env: hookEnv, signal: opts.signal });
        },
        resolveArgs: (input) => runRust('minecraft-args', [], { input, signal: opts.signal }),
        width: cfg.gameWidth || undefined,
        height: cfg.gameHeight || undefined,
        fullscreen: !!cfg.gameFullscreen,
        javaPath: inst.javaPath || cfg.javaPath,
        // Только адрес как есть (play.shizostan.fun): порт игра найдёт сама по SRV-записи, IP хостинга игрокам не виден
        server: server ? parseAddress(String(server)) : id === PACK_ID && cfg.autoJoin && cfg.serverAddress ? parseAddress(cfg.serverAddress) : null,
        // authlib-injector направляет игру на нужный сервер авторизации: Ely.by или свой
        systemProxy: !skinServer,
        agent: skinServer ? { jar: await ensureAuthlibInjector(ROOT), target: skinServer.url, prefetched: skinServer.prefetched } : await authAgent(ROOT, account),
        onLog: log,
      }).catch((e) => {
        skinServer?.close();
        throw e;
      });
      games.set(id, child);
      let stopScreenshots;
      if (cfg.copyGameScreenshots) watchScreenshots(id).then((stop) => {
        if (games.get(id) === child) stopScreenshots = stop;
        else stop();
      }).catch(() => {});
      if (cfg.onLaunch === 'minimize') win?.minimize();
      else if (cfg.onLaunch === 'hide') win?.hide();
      let presence = null;
      const started = Date.now();
      const ended = (code) => {
        if (!games.delete(id)) return;
        stopScreenshots?.();
        presence?.stop();
        skinServer?.close();
        if (multiHost?.id === id && multiHost.close) {
          multiHost.close();
          multiHost.close = null;
        }
        if (cfg.onLaunch === 'hide' && !games.size) showWindow(); // игра закрылась — лаунчер возвращается
        // Время в игре для «Обзора»: сессии короче минуты (вылет на загрузке) не считаем
        const played = Date.now() - started;
        if (cfg.trackPlayTime && played > 60_000) instances.getInstance(ROOT, id).then((x) => x && instances.updateInstance(ROOT, id, { playTime: (x.playTime ?? 0) + played })).catch(() => {});
        send('game', { id, running: false, code, problems: code ? diagnose(tail.join('')) : [] });
        runHook(cfg.postExit, { cwd: instanceDir, env: hookEnv }).catch((e) => log(e.message)).finally(() => {
          if (cfg.exitAfterGame && !games.size && !jobs.size) app.quit();
        });
      };
      child.on('error', (e) => {
        log(`[лаунчер] Не удалось запустить Java: ${e.message}\n`);
        ended(-1);
      });
      child.on('exit', ended);
      await instances.updateInstance(ROOT, id, { lastPlayed: Date.now() });
      send('game', { id, running: true });
      if (cfg.discordPresence !== false && games.has(id)) {
        const onServer = id === PACK_ID;
        presence = await showPresence(cfg.discordClientId, {
          details: onServer ? `Играет на ${cfg.serverName}` : 'Играет в Minecraft',
          state: onServer ? cfg.serverAddress || undefined : `${inst.name} · ${inst.mc}`,
          timestamps: { start: Date.now() },
          assets: { large_image: 'logo', large_text: cfg.serverName },
          buttons: cfg.links?.discord ? [{ label: `Discord ${cfg.serverName}`, url: cfg.links.discord }] : undefined,
        }, { pid: child.pid }).catch(() => null);
        if (!games.has(id)) presence?.stop(); // игра успела закрыться, пока подключались к Discord
      }
    });
  },
  stop: (id) => void games.get(id)?.kill(),
  cancel: (id) => void jobs.get(id)?.abort(),
  // Перепроверяет по хешам всё, без чего игра не запустится: моды сборки, загрузчик, библиотеки, ресурсы, Java.
  // Возвращает число восстановленных файлов — 0 значит, что всё действительно на месте.
  repair: (id) =>
    job(id, async (opts) => {
      const cfg = config();
      let restored = 0;
      if (id === PACK_ID && cfg.packUrl) restored += (await updatePack(opts)).restored;
      const inst = await instances.getInstance(ROOT, id);
      if (!inst) throw new Error('Экземпляр не найден');
      const javaPath = inst.javaPath || cfg.javaPath;
      if (javaPath && !(await fs.access(javaPath).then(() => true, () => false))) throw new Error(`Java не найдена по пути ${javaPath} — очисти поле «Путь к Java»`);
      const versionId = await ensureLoader(ROOT, inst.mc, inst.loader, { ...opts, javaPath, full: true });
      restored += (await install(ROOT, versionId, { ...opts, full: true, javaPath })).restored;
      return { restored };
    }),

  // --- проверка модов, резервные копии, фоновое обновление ---
  async checkMods(id) {
    const inst = await instances.getInstance(ROOT, id);
    return checkMods(instances.gameDir(ROOT, id), inst?.loader?.type);
  },
  // Тихо докачивает новую версию сборки, пока лаунчер открыт и игра не запущена
  prefetchPack() {
    const cfg = config();
    if (!cfg.packUrl || games.has(PACK_ID) || jobs.has(PACK_ID)) return null;
    return job(PACK_ID, async (opts) => {
      if (!(await instances.getInstance(ROOT, PACK_ID))?.pack) return null; // ещё не установлена — ставит сам игрок
      return (await updatePack(opts)).pack.version;
    });
  },
  listBackups: (id) => listBackups(ROOT, id),
  removeBackup(id, name) {
    return job(id, () => removeBackup(ROOT, id, name, (folder) => shell.trashItem(folder)));
  },
  makeBackup: (id) => makeBackup(ROOT, id, 'вручную'),
  restoreBackup(id, name) {
    if (games.has(id) || jobs.has(id)) throw new Error('Сначала закрой игру');
    return restoreBackup(ROOT, id, name);
  },

  // --- перенос из других лаунчеров ---
  async importSources() {
    importList = await findSources();
    return importList.map((s, index) => ({ ...s, index }));
  },
  importFrom(index, id, options) {
    const src = importList[index];
    if (!src) throw new Error('Источник не найден — обнови список');
    if (games.has(id)) throw new Error('Сначала закрой игру');
    return job(`import:${id}`, () => importFrom(src.dir, instances.gameDir(ROOT, id), { options: !!options }));
  },

  // --- режим слабого ПК ---
  lowEnd(id, on) {
    if (games.has(id)) throw new Error('Сначала закрой игру');
    return job(`lowend:${id}`, async (opts) =>
      on
        ? enableLowEnd(ROOT, id, {
            install: (projectId) => modrinth.installProject(ROOT, id, projectId, 'mod', opts),
            installed: new Set((await modrinth.contentInfo(ROOT, id).catch(() => [])).map((m) => m.projectId).filter(Boolean)),
          })
        : disableLowEnd(ROOT, id),
    );
  },

  // --- сборки целиком: импорт из других лаунчеров и архивов, экспорт, иконки ---
  async instanceSources() {
    instanceList = await findInstances();
    return instanceList.map(({ game, ...s }, index) => ({ ...s, index }));
  },
  importInstance(index) {
    const src = instanceList[index];
    if (!src) throw new Error('Сборка не найдена — обнови список');
    return job('import-instance', (opts) => importInstance(ROOT, src, opts));
  },
  async importArchive() {
    const r = await dialog.showOpenDialog(win, { title: 'Архив сборки', defaultPath: location(ROOT, 'downloads', app.getPath('downloads')), filters: [{ name: 'Сборки (.mrpack, .zip)', extensions: ['mrpack', 'zip'] }], properties: ['openFile'] });
    if (r.canceled) return null;
    const file = r.filePaths[0];
    return job('import-instance', async (opts) => (/\.mrpack$/i.test(file) ? { inst: await modrinth.installMrpack(ROOT, file, opts), failed: [] } : importArchive(ROOT, file, opts)));
  },
  async installLocalMods(id) {
    if (!(await instances.getInstance(ROOT, id))) throw new Error('Экземпляр не найден');
    const result = await dialog.showOpenDialog(win, { title: 'Файлы модов', defaultPath: location(ROOT, 'mods'), filters: [{ name: 'Minecraft mods', extensions: ['jar'] }], properties: ['openFile', 'multiSelections'] });
    if (result.canceled) return [];
    return job(id, async () => {
      if (games.has(id)) throw new Error('Сначала закрой игру');
      const cfg = config();
      const dir = path.join(instances.gameDir(ROOT, id), 'mods');
      const valid = [];
      for (const source of result.filePaths) {
        const name = path.basename(source);
        if (!/\.jar$/i.test(name)) throw new Error('Выбери файлы модов JAR');
        if (cfg.validateLocalMods) {
          if ((await fs.stat(source)).size > 256 * 1024 * 1024) throw new Error(`Мод слишком большой для проверки: ${name}`);
          if (!(await readMod(await fs.readFile(source)))) throw new Error(`Метаданные мода не найдены: ${name}`);
        }
        valid.push({ source, name, dest: safeJoin(dir, name) });
      }
      await fs.mkdir(dir, { recursive: true });
      const installed = [];
      for (const { source, name, dest } of valid) {
        if (path.resolve(source) === path.resolve(dest)) continue;
        await fs.copyFile(source, dest, fsConstants.COPYFILE_EXCL);
        if (cfg.moveLocalMods) await shell.trashItem(source);
        installed.push(name);
      }
      return installed;
    });
  },
  async exportInstance(id, format, withWorlds) {
    const inst = await instances.getInstance(ROOT, id);
    if (!inst) throw new Error('Экземпляр не найден');
    const ext = format === 'prism' ? 'zip' : 'mrpack';
    const r = await dialog.showSaveDialog(win, {
      title: format === 'prism' ? 'Экспорт для Prism / MultiMC' : 'Экспорт в Modrinth (.mrpack)',
      defaultPath: path.join(location(ROOT, 'downloads', app.getPath('downloads')), `${inst.name.replace(/[\\/:*?"<>|]/g, '_')}.${ext}`),
      filters: [{ name: format === 'prism' ? 'Архив Prism' : 'Модпак Modrinth', extensions: [ext] }],
    });
    if (r.canceled) return null;
    const out = await job(`export:${id}`, () => (format === 'prism' ? exportPrism : exportMrpack)(ROOT, id, r.filePath, { withWorlds: !!withWorlds }));
    shell.showItemInFolder(out.file);
    return out;
  },
  async pickIcon(id) {
    const r = await dialog.showOpenDialog(win, { title: 'Иконка сборки', defaultPath: location(ROOT, 'icons'), filters: [{ name: 'Картинки', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }], properties: ['openFile'] });
    return r.canceled ? null : instances.setIcon(ROOT, id, r.filePaths[0]);
  },
  resetIcon: (id) => instances.setIcon(ROOT, id, null),
  setGroup: (id, group) => instances.updateInstance(ROOT, id, { group: String(group ?? '').trim().slice(0, 30) || null }),
  // Ярлык на рабочем столе: запускает лаунчер сразу с игрой в этой сборке
  async makeShortcut(id) {
    if (process.platform !== 'win32') throw new Error('Создание ярлыков сборок доступно в Windows');
    const inst = id === PACK_ID ? { name: config().serverName, icon: null, ...(await instances.getInstance(ROOT, id)) } : await instances.getInstance(ROOT, id);
    if (!inst) throw new Error('Экземпляр не найден');
    const file = path.join(app.getPath('desktop'), `${inst.name.replace(/[\\/:*?"<>|]/g, '_')}.lnk`);
    let icon = process.execPath;
    if (inst.icon) {
      icon = path.join(instances.gameDir(ROOT, id), '..', 'shortcut.ico');
      await fs.writeFile(icon, pngToIco(nativeImage.createFromPath(instances.iconFile(ROOT, id, inst.icon.split('?')[0])).resize({ width: 256, height: 256 }).toPNG()));
    }
    const ok = shell.writeShortcutLink(file, 'create', { target: process.execPath, args: `${app.isPackaged ? '' : `"${app.getAppPath()}" `}--instance=${id}`, icon, iconIndex: 0, description: `Играть: ${inst.name}` });
    if (!ok) throw new Error('Windows не дала создать ярлык');
    return file;
  },

  // --- свой скин офлайн-аккаунта ---
  async pickSkin(accId, slim) {
    if (!accounts.some((a) => a.id === accId && a.type === 'offline')) throw new Error('Свой скин ставится офлайн-аккаунту. Ely.by и другие серверы меняют скин у себя на сайте.');
    const r = await dialog.showOpenDialog(win, { title: 'Скин (PNG 64×64)', filters: [{ name: 'Скин', extensions: ['png'] }], properties: ['openFile'] });
    if (r.canceled) return false;
    await setLocalSkin(ROOT, accId, r.filePaths[0], slim);
    skins.delete(accId);
    return true;
  },
  async removeSkin(accId) {
    await removeLocalSkin(ROOT, accId);
    skins.delete(accId);
  },
  instanceStats: (id) => instances.instanceStats(ROOT, id),
  async diskUsage(id) {
    if (!(await instances.getInstance(ROOT, id))) throw new Error('Экземпляр не найден');
    const dir = instances.gameDir(ROOT, id);
    const usage = await runRust('disk-usage', [ROOT, dir, location(ROOT, 'runtimes')]);
    if (!usage) return diskUsage(ROOT, dir);
    const labels = new Map([...GAME, ...SHARED, ['other', 'Прочее']]);
    for (const entry of [...usage.game, ...usage.shared]) entry.label = labels.get(entry.key) ?? entry.key;
    return usage;
  },

  // --- очередь модов и починка по кнопке из проверки модов ---
  installMany(id, items) {
    if (!Array.isArray(items) || !items.length) throw new Error('Очередь пуста');
    if (games.has(id)) throw new Error('Сначала закрой игру');
    return job(`queue:${id}`, (opts) => modrinth.installMany(ROOT, id, items.slice(0, 50).map((x) => ({ projectId: String(x.projectId), type: x.type, title: String(x.title ?? '') })), { ...opts, deps: config().autoDependencies }));
  },
  // actions — из проверки модов: { type: 'remove', files } или { type: 'deps', ids }
  fixMods(id, actions) {
    if (games.has(id)) throw new Error('Сначала закрой игру');
    return job(`fix:${id}`, async (opts) => {
      const inst = await instances.getInstance(ROOT, id);
      const dir = path.join(instances.gameDir(ROOT, id), 'mods');
      const out = { removed: 0, installed: [], notFound: [] };
      for (const a of actions ?? []) {
        if (a.type === 'remove') {
          for (const f of a.files ?? []) {
            if (path.basename(f) !== f) continue;
            await shell.trashItem(path.join(dir, f)).catch(() => fs.rm(path.join(dir, f), { force: true }));
            out.removed++;
          }
        } else if (a.type === 'deps') {
          for (const modId of a.ids ?? []) {
            opts.onProgress({ label: `Ищу ${modId}`, files: 0, totalFiles: 1, bytes: 0, totalBytes: 0 });
            const project = await modrinth.findProjectByModId(modId, inst?.mc, inst?.loader?.type);
            if (!project) {
              out.notFound.push(modId);
              continue;
            }
            await modrinth.installProject(ROOT, id, project, 'mod', opts).then((files) => out.installed.push(...files), () => out.notFound.push(modId));
          }
        }
      }
      return out;
    });
  },

  // --- Modrinth ---
  search: (params) => modrinth.search(params),
  contentInfo: (id) => config().trackModMetadata ? modrinth.contentInfo(ROOT, id) : instances.listContent(ROOT, id, 'mods'),
  modVersions: (id, projectId, type) => modrinth.listVersions(ROOT, id, projectId, type),
  planInstall: (id, projectId, type) => modrinth.planInstall(ROOT, id, projectId, type),
  installVersion(id, versionId, replace, kind) {
    if (games.has(id)) throw new Error('Сначала закрой игру');
    return job(`version:${id}`, (opts) => modrinth.installVersion(ROOT, id, versionId, replace, kind, opts));
  },
  updateContent(id, files) {
    if (id === PACK_ID) throw new Error('Моды сборки сервера обновляют админы — иначе на сервер не пустит');
    if (games.has(id)) throw new Error('Сначала закрой игру');
    return job(`update:${id}`, (opts) => modrinth.updateContent(ROOT, id, files, opts));
  },

  // --- обновление самого лаунчера ---
  async importLauncherUpdatePolicy() {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Очередь обновлений', extensions: ['json'] }], properties: ['openFile'] });
    if (r.canceled) return false;
    const file = r.filePaths[0];
    if ((await fs.stat(file)).size > 4096) throw new Error('Файл очереди слишком большой');
    const policy = launcherUpdatePolicy(JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '')));
    await writeJson(path.join(ROOT, 'launcher-updates.json'), policy);
    return true;
  },
  removeLauncherUpdatePolicy: () => fs.rm(path.join(ROOT, 'launcher-updates.json'), { force: true }),
  checkUpdate: getLauncherUpdate,
  installUpdate() {
    if (process.platform !== 'win32') throw new Error('Установи новую версию из Linux-пакета');
    if (games.size) throw new Error('Сначала закрой игру');
    return job('update', async (opts) => {
      const info = await getLauncherUpdate();
      if (!info) throw new Error('Обновление уже не нужно');
      const file = await downloadUpdate(info, path.join(ROOT, 'updates'), { ...opts, onProgress: (p) => opts.onProgress({ ...p, label: `Обновление ${info.version}` }) });
      await applyUpdate(file);
    });
  },
  // Шейдер ставится вместе с Iris/Oculus, если его ещё нет. -> { files, extra }
  installProject: (id, projectId, type) =>
    job(`mod:${projectId}`, async (opts) => {
      const extra = type === 'shader' ? await modrinth.ensureShaderLoader(ROOT, id, opts) : null;
      return { files: await modrinth.installProject(ROOT, id, projectId, type, { ...opts, deps: config().autoDependencies }), extra };
    }),
  installModpack: (projectId) => job('modpack', (opts) => modrinth.installModpackProject(ROOT, projectId, opts)),
  async importMrpack() {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Модпак Modrinth', extensions: ['mrpack'] }], properties: ['openFile'] });
    return r.canceled ? null : job('modpack', (opts) => modrinth.installMrpack(ROOT, r.filePaths[0], opts));
  },
  async pickJava() {
    const r = await dialog.showOpenDialog(win, { title: 'Выбери java/javaw', properties: ['openFile'] });
    return r.canceled ? null : r.filePaths[0];
  },
  async openExternal(url) {
    if (new URL(url).protocol !== 'https:') throw new Error('Разрешены только https-ссылки');
    await shell.openExternal(url);
  },
};

ipcMain.handle('api', ({ sender, senderFrame }, name, ...args) => {
  if (sender !== win?.webContents || !senderFrame || senderFrame !== sender.mainFrame || senderFrame.url !== rendererUrl) {
    throw new Error('Запрос разрешён только из главного окна лаунчера');
  }
  if (!Object.hasOwn(handlers, name)) throw new Error(`Неизвестный метод: ${name}`);
  return handlers[name](...args);
});

if (!app.requestSingleInstanceLock()) app.quit();
// Ярлык сборки (--instance=id): лаунчер открывается и сразу запускает игру
const launchArg = (argv) => argv.find((a) => a.startsWith('--instance='))?.slice(11);
let pendingLaunch = launchArg(process.argv);
app.on('second-instance', (_e, argv) => {
  showWindow();
  const id = launchArg(argv);
  if (id) send('navigate', { launch: id });
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  quitting = true;
  multiHost?.close?.();
  multiGuest?.close();
});

app.whenReady().then(async () => {
  settings = await readJson(settingsFile) ?? {};
  const version = app.getVersion();
  const chooseAppearance = !process.argv.includes('--updated') && settings.setupComplete !== true
    && (freshProfile || settings.appearanceSetupVersion === version);
  settings.setupComplete = !chooseAppearance;
  const migratedAppearance = migrateAppearance(settings);
  const previousSetupVersion = settings.appearanceSetupVersion;
  if (chooseAppearance && settings.appearanceSetupVersion !== version) {
    settings.appearanceSetupVersion = version;
  } else if (!chooseAppearance && 'appearanceSetupVersion' in settings) {
    delete settings.appearanceSetupVersion;
  }
  if (migratedAppearance || previousSetupVersion !== settings.appearanceSetupVersion) {
    await writeJson(settingsFile, settings);
  }
  setLocations(ROOT, config().directories);
  applyNetworkSettings(config());
  await session.defaultSession.setProxy(proxyConfig(config())).catch(() => session.defaultSession.setProxy({ mode: 'system' }));
  for (const k of ADMIN_ONLY) delete settings[k]; // старые ручные адреса больше не перебивают настройки сервера
  accounts = await loadAccounts();
  if (!supportedAccounts().some((account) => account.id === settings.selected)) settings.selected = supportedAccounts()[0]?.id ?? null;
  try {
    if (await safeStorage.isAsyncEncryptionAvailable()) {
      const { result } = await safeStorage.decryptStringAsync(await fs.readFile(proxyCredentialsFile));
      proxyCredentials = JSON.parse(result);
    }
  } catch { /* Missing or unreadable local credentials. */ }
  Menu.setApplicationMenu(null);
  if (process.platform === 'win32') app.setAppUserModelId('ru.shizostan.launcher');
  if (config().autostart) setAutostart(true); // путь к exe мог смениться после переустановки
  // Окно загрузки, как у Discord: проверяет обновление и ставит его до того, как откроется лаунчер
  const splash = !chooseAppearance && !hiddenStart && config().splash !== false ? await openSplash() : null;
  if (splash && (await startupUpdate(splash))) return; // обновление ставится, лаунчер перезапустится сам
  splashStatus(splash, 'Запускаю…');
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1040,
    minHeight: 660,
    show: false,
    backgroundColor: '#100a1c',
    icon: ICON,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#cbbfe0', height: 40 },
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  protocol.handle('shizo', async (req) => {
    try {
      const url = new URL(req.url);
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      const file =
        url.hostname === 'shot' ? instances.screenshotFile(ROOT, parts[0], parts[1])
        : url.hostname === 'icon' ? instances.iconFile(ROOT, parts[0], parts[1])
        : url.hostname === 'world' ? path.join(worldDir(instances.gameDir(ROOT, parts[0]), parts[1]), 'icon.png')
        : url.hostname === 'bg' && /^background\.(png|jpe?g|webp|gif|mp4|webm)$/.test(parts[0]) ? path.join(ROOT, parts[0])
        : null;
      if (!file) throw new Error('нет такого ресурса');
      const range = req.headers.get('range');
      return await net.fetch(pathToFileURL(file).href, range ? { headers: { Range: range } } : undefined);
    } catch {
      return new Response('', { status: 404 });
    }
  });
  if (config().autoClean) cleanCache(ROOT).catch(() => {}); // тихо, при каждом запуске
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => {
    if (!hiddenStart) win.show();
    if (splash && !splash.isDestroyed()) splash.destroy();
  });
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(scaleOf(config().uiScale)));
  // Крестик сворачивает в трей, если игрок так выбрал; «Выйти» в трее и обновление закрывают по-настоящему
  win.on('close', (e) => {
    if (quitting || !config().closeToTray) return;
    e.preventDefault();
    win.hide();
  });
  updateTray();
  await win.loadFile(rendererFile);
  if (pendingLaunch) setTimeout(() => send('navigate', { launch: pendingLaunch }), 1500); // окно уже загружено
  setTimeout(() => checkNews().catch(() => {}), 15_000);
  setInterval(() => checkNews().catch(() => {}), 10 * 60_000);
});

function pngToIco(png) {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2); // тип: иконка
  head.writeUInt16LE(1, 4); // одна картинка
  head.writeUInt8(0, 6); // 0 = 256 px
  head.writeUInt8(0, 7);
  head.writeUInt16LE(1, 10); // плоскости
  head.writeUInt16LE(32, 12); // бит на пиксель
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}

const scaleOf = (v) => Math.min(1.5, Math.max(0.75, (Number(v) || 100) / 100));

// Тихая установка поверх текущей версии, затем запуск новой. Делает это крошечный скрипт Windows Script Host:
// флаг установщика --force-run ищет ярлык в «Пуске», которого в этот момент нет, а отдельно запущенный
// PowerShell без консоли молча завершается. wscript — оконная программа, ей консоль не нужна.
async function applyUpdate(file) {
  const helper = path.join(path.dirname(file), 'finish-update.js');
  const js = `var sh = new ActiveXObject('WScript.Shell');\nvar status = sh.Run(${JSON.stringify(`"${file}" /S`)}, 0, true);\nif (status !== 0) sh.Popup("ShizoLauncher setup failed (" + status + ").", 0, "ShizoLauncher", 16);\nsh.Run(${JSON.stringify(`"${process.execPath}" --updated`)}, 1, false);\n`;
  await fs.writeFile(helper, '\ufeff' + js, 'utf16le'); // UTF-16 с BOM: путь может быть на русском
  spawn('wscript.exe', ['//B', '//Nologo', helper], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
  setTimeout(() => app.quit(), 500);
}

async function openSplash() {
  const splash = new BrowserWindow({ width: 300, height: 340, frame: false, resizable: false, maximizable: false, show: false, center: true, backgroundColor: '#120c22', icon: ICON, title: 'ShizoLauncher', webPreferences: { sandbox: true } });
  splash.once('ready-to-show', () => splash.show());
  await splash.loadFile(path.join(here, '../renderer/splash.html')).catch(() => {});
  splashStatus(splash, 'Загрузка', '', null, `v${app.getVersion()}`);
  return splash;
}

// Текст и полоска окна загрузки; progress = null — без полоски
function splashStatus(splash, status, detail = '', progress = null, ver) {
  if (!splash || splash.isDestroyed()) return;
  const js = `(() => {
    document.getElementById('status').textContent = ${JSON.stringify(status)};
    document.getElementById('detail').textContent = ${JSON.stringify(detail)};
    document.getElementById('bar').style.visibility = ${progress == null ? "'hidden'" : "'visible'"};
    document.getElementById('fill').style.width = '${Math.round((progress ?? 0) * 100)}%';
    ${ver ? `document.getElementById('ver').textContent = ${JSON.stringify(ver)};` : ''}
  })()`;
  splash.webContents.executeJavaScript(js).catch(() => {});
}

// -> true, если обновление скачано и уже ставится (лаунчер закроется и откроется новым)
async function startupUpdate(splash) {
  if (process.platform !== 'win32' || process.argv.includes('--updated')) return false;
  const started = Date.now();
  splashStatus(splash, 'Проверяю обновления…');
  const cfg = config();
  // В режиме разработки (electron .) ставить нечего; долго не ждём — без сети лаунчер должен открываться быстро
  const info = app.isPackaged && cfg.launcherChecks !== false && cfg.autoUpdate !== false
    ? await Promise.race([getLauncherUpdate().catch(() => null), new Promise((r) => setTimeout(() => r(null), 7000))])
    : null;
  if (info) {
    try {
      let last = 0;
      const file = await downloadUpdate(info, path.join(ROOT, 'updates'), {
        onProgress: (p) => {
          if (Date.now() - last < 120) return;
          last = Date.now();
          const ratio = p.totalBytes ? p.bytes / p.totalBytes : 0;
          splashStatus(splash, `Обновление ${info.version}`, p.totalBytes ? `${(p.bytes / 1048576).toFixed(1)} из ${(p.totalBytes / 1048576).toFixed(1)} МБ` : 'Скачиваю…', ratio);
        },
      });
      splashStatus(splash, `Устанавливаю ${info.version}…`, 'Лаунчер откроется сам', 1);
      await applyUpdate(file);
      return true;
    } catch (e) {
      splashStatus(splash, 'Обновиться не вышло', 'Запускаю текущую версию');
      await new Promise((r) => setTimeout(r, 1200));
    }
  }
  // Окно не мелькает: даём анимации хотя бы секунду
  await new Promise((r) => setTimeout(r, Math.max(0, 1000 - (Date.now() - started))));
  return false;
}
