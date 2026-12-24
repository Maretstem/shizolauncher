// Аккаунты: оффлайн, Ely.by (Yggdrasil + authlib-injector).
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { downloadAll, fetchJson, postJson, rawFetch } from './net.js';

const ELY = 'https://authserver.ely.by/auth';
const noCredentialRedirect = { redirect: 'error' };

// ---- Оффлайн ----
// UUID как у ванильного сервера в offline-mode: UUID v3 от "OfflinePlayer:<ник>"
export function offlineUuid(name) {
  const b = createHash('md5').update(`OfflinePlayer:${name}`).digest();
  b[6] = (b[6] & 0x0f) | 0x30;
  b[8] = (b[8] & 0x3f) | 0x80;
  return b.toString('hex');
}

export function offlineAccount(name) {
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error('Ник: 3–16 символов, латиница, цифры и _');
  return { id: `offline:${name.toLowerCase()}`, type: 'offline', name, uuid: offlineUuid(name), accessToken: '0' };
}

// ---- Ely.by ----
function elyError(e) {
  const msg = e.body?.errorMessage;
  if (msg === 'Account protected with two factor auth.') return Object.assign(new Error('Нужен код двухфакторной защиты'), { code: 'TOTP' });
  if (e.body?.error === 'ForbiddenOperationException') return new Error('Ely.by: неверный логин или пароль');
  return new Error(msg ? `Ely.by: ${msg}` : e.message);
}

export async function elyLogin(login, password, totp) {
  const clientToken = randomUUID();
  const body = { username: login, password: totp ? `${password}:${totp}` : password, clientToken, requestUser: true };
  const r = await postJson(`${ELY}/authenticate`, body, noCredentialRedirect).catch((e) => {
    throw elyError(e);
  });
  const p = r.selectedProfile;
  return { id: `ely:${p.id}`, type: 'ely', name: p.name, uuid: p.id, accessToken: r.accessToken, clientToken };
}

async function elyFresh(acc) {
  const ok = await postJson(`${ELY}/validate`, { accessToken: acc.accessToken }, noCredentialRedirect).then(() => true, () => false);
  if (ok) return acc;
  const r = await postJson(`${ELY}/refresh`, { accessToken: acc.accessToken, clientToken: acc.clientToken }, noCredentialRedirect).catch(() => {
    throw new Error('Сессия Ely.by истекла — войди в аккаунт заново');
  });
  return { ...acc, accessToken: r.accessToken, name: r.selectedProfile?.name ?? acc.name };
}

// authlib-injector подменяет серверы авторизации в игре на Ely.by (скины и вход на серверы)
export async function ensureAuthlibInjector(root) {
  const dest = path.join(root, 'authlib-injector.jar');
  const meta = await fetchJson('https://authlib-injector.yushi.moe/artifact/latest.json').catch(() => null);
  if (meta) await downloadAll([{ dest, url: meta.download_url, keep: true }]); // без сети возьмём уже скачанный
  return dest;
}

// ---- Свой сервер авторизации (стандарт authlib-injector: LittleSkin, Blessing Skin, Drasl и т. п.) ----
function authUrl(input, base) {
  const url = new URL(input, base);
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if ((!localHttp && url.protocol !== 'https:') || url.username || url.password) {
    throw new Error('Адрес должен начинаться с https:// и не содержать логин или пароль');
  }
  return url;
}

// Игрок вводит адрес сайта; настоящий адрес API сервер сообщает заголовком X-Authlib-Injector-API-Location.
export async function resolveAuthServer(input) {
  const typed = String(input ?? '').trim();
  if (!typed) throw new Error('Укажи адрес сервера авторизации');
  const url = authUrl(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
  const res = await rawFetch(url.href).catch(() => {
    throw new Error(`Сервер ${url.host} не отвечает`);
  });
  const hint = res.headers.get('x-authlib-injector-api-location');
  const finalUrl = authUrl(res.url);
  const apiUrl = hint ? authUrl(hint, finalUrl) : finalUrl;
  if (url.protocol === 'https:' && apiUrl.protocol !== 'https:') throw new Error('Сервер авторизации должен использовать https://');
  apiUrl.search = '';
  apiUrl.hash = '';
  const api = apiUrl.href.replace(/\/+$/, '');
  const meta = await fetchJson(api, noCredentialRedirect).catch(() => null);
  if (!meta || typeof meta !== 'object' || (!meta.meta && !meta.skinDomains && !meta.signaturePublickey)) throw new Error('По этому адресу нет сервера авторизации authlib-injector');
  return { api, name: String(meta.meta?.serverName ?? new URL(api).host).slice(0, 40) };
}

const customError = (e) => new Error(e.body?.error === 'ForbiddenOperationException' ? 'Неверный логин или пароль' : e.body?.errorMessage ? `Сервер ответил: ${e.body.errorMessage}` : e.message);

export async function customLogin(server, login, password) {
  const { api, name } = await resolveAuthServer(server);
  const clientToken = randomUUID();
  const r = await postJson(`${api}/authserver/authenticate`, { username: login, password, clientToken, requestUser: true, agent: { name: 'Minecraft', version: 1 } }, noCredentialRedirect).catch((e) => {
    throw customError(e);
  });
  const p = r.selectedProfile ?? r.availableProfiles?.[0];
  if (!p) throw new Error('У аккаунта нет игрового профиля — создай персонажа на сайте сервера');
  return { id: `custom:${new URL(api).host}:${p.id}`, type: 'custom', name: p.name, uuid: p.id, accessToken: r.accessToken, clientToken, server: api, serverName: name };
}

async function customFresh(acc) {
  const api = authUrl(acc.server).href.replace(/\/+$/, '');
  const ok = await postJson(`${api}/authserver/validate`, { accessToken: acc.accessToken, clientToken: acc.clientToken }, noCredentialRedirect).then(() => true, () => false);
  if (ok) return acc;
  const r = await postJson(`${api}/authserver/refresh`, { accessToken: acc.accessToken, clientToken: acc.clientToken }, noCredentialRedirect).catch(() => {
    throw new Error(`Сессия на «${acc.serverName}» истекла — войди в аккаунт заново`);
  });
  return { ...acc, accessToken: r.accessToken, name: r.selectedProfile?.name ?? acc.name };
}

// Что передать игре, чтобы она работала с Ely.by или своим сервером: сам authlib-injector, адрес API
// и заранее скачанные сведения о сервере. Без них модуль качает их сам при старте Java — напрямую, мимо
// системного прокси, — и если не дозвонится, игра закрывается, даже не начав загружаться.
export async function authAgent(root, account) {
  if (account.type !== 'ely' && account.type !== 'custom') return null;
  const jar = await ensureAuthlibInjector(root);
  try {
    const api = account.server ?? (await resolveAuthServer('ely.by')).api;
    const meta = await (await rawFetch(api)).text();
    JSON.parse(meta); // убедиться, что пришёл JSON, а не страница ошибки
    return { jar, target: api, prefetched: Buffer.from(meta).toString('base64') };
  } catch {
    return { jar, target: account.server ?? 'ely.by' }; // без сети: пусть попробует сам
  }
}

// Перед запуском: проверить/обновить токен. Оффлайн-аккаунту ничего не нужно.
export function freshAccount(acc) {
  if (acc.type === 'ely') return elyFresh(acc);
  if (acc.type === 'custom') return customFresh(acc);
  return acc;
}
