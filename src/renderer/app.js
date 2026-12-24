// Интерфейс. Все внешние строки (Modrinth, MOTD, логи) попадают в DOM только как текст — innerHTML не используется.
/* global api — мост из preload.cjs */
const $ = (s) => document.querySelector(s);
const view = $('#view');
const dlg = $('#dlg');
const appearanceSetup = $('#appearance-setup');

let S; // состояние из главного процесса
let tab = 'home'; // home | mods | packs | accounts | settings
let sub = 'overview'; // overview | mods | resourcepacks | shaderpacks | console | options
let pack = null; // статус сборки сервера
let srv = null; // ответ пинга
const progress = {}; // id задачи -> прогресс
const speeds = {}; // id задачи -> замер скорости загрузки
const logs = {}; // id экземпляра -> строки
const stopping = new Set(); // игры, которые остановил сам игрок
const browse = { type: 'mod', query: '', sort: 'relevance', category: '' };
const consoleView = { filter: '', level: 'all', follow: true };
const queue = { instance: null, items: new Map() }; // очередь установки: projectId -> { projectId, type, title }
let menuOpen = false; // выпадающее меню аккаунтов
let update = null; // доступное обновление лаунчера
let devlog = null; // посты вкладки «Разработка»
const skinViews = new Map(); // id аккаунта -> готовая 3D-сцена или Promise, пока грузится
const DEV_TAGS = { dev: 'Разработка', event: 'Ивент', news: 'Новость', update: 'Обновление' };
const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      // без хранилища просто не запомним, что прочитано
    }
  },
};
// Сколько постов вышло с тех пор, как игрок последний раз открывал «Разработку»
const unreadDev = () => {
  const posts = devlog?.posts ?? [];
  const at = posts.findIndex((p) => p.id === store.get('devlog-read'));
  return at === -1 ? posts.length : at;
};

const THEMES = { sunset: 'Закат', night: 'Ночь', forest: 'Лес', ember: 'Огонь', mono: 'Графит' };
const APPEARANCES = {
  modern: 'ShizoLauncher',
  classic: 'Prism · классическая сетка',
};
const t = (text) => S?.config.language === 'en' ? (window.shizoEnglish.get(text) ?? text) : text;
const locale = () => S?.config.language === 'en' ? 'en-US' : 'ru-RU';
const localized = (ru, en) => S?.config.language === 'en' ? en : ru;
const SORTS = { relevance: 'По релевантности', downloads: 'По загрузкам', follows: 'По подписчикам', newest: 'Сначала новые', updated: 'Недавно обновлённые' };
const CATEGORIES = { '': 'Все категории', optimization: 'Оптимизация', adventure: 'Приключения', decoration: 'Декор', equipment: 'Снаряжение', food: 'Еда', magic: 'Магия', mobs: 'Мобы', storage: 'Хранение', technology: 'Технологии', transportation: 'Транспорт', utility: 'Утилиты', worldgen: 'Генерация мира', library: 'Библиотеки' };

const ICONS = {
  play: 'M7 4.5v15l13-7.5z',
  stop: 'M7 7h10v10H7z',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  plus: 'M12 5v14M5 12h14',
  sliders: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  chevron: 'M6 9l6 6 6-6',
  terminal: 'M4 5h16v14H4zM7 9l3 3-3 3M12 15h5',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  chat: 'M4 5h16v11H9l-5 4z',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  check: 'M5 12l5 5 9-10',
  wand: 'M5 19L16 8M14 4v3M19 9h-3M18 5l-1.5 1.5M9 4l.7 1.8L11.5 6.5 9.7 7.2 9 9l-.7-1.8L6.5 6.5l1.8-.7z',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  box: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  heart: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z',
  sort: 'M4 6h16M7 12h10M10 18h4',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
};
const KIND = { mods: 'Моды', resourcepacks: 'Ресурспаки', shaderpacks: 'Шейдеры' };
const option = (map, value) => Object.entries(map).map(([v, label]) => h('option', { value: v, selected: v === value }, label));
const TYPE_KIND = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' };
const ACCOUNT = { ely: 'Ely.by', offline: 'Офлайн' };
const accountLabel = (a) => (a.type === 'custom' ? a.serverName || 'Свой сервер' : ACCOUNT[a.type]);
const LOADER = { fabric: 'Fabric', quilt: 'Quilt', neoforge: 'NeoForge', forge: 'Forge' };

// ---------- помощники ----------
function h(spec, attrs, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = ['title', 'placeholder'].includes(k) ? t(v) : v;
    else if (v != null && v !== false) el.setAttribute(k, k.startsWith('aria-') ? t(v) : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x != null && x !== false).map((x) => typeof x === 'string' ? t(x) : x));
  return el;
}

const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((x) => x != null && x !== false && x !== ''));

function icon(name, size = 18) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ic');
  if (name === 'play' || name === 'stop') svg.classList.add('fill');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

async function call(name, ...args) {
  try {
    return await api.call(name, ...args);
  } catch (e) {
    throw new Error(e.message.replace(/^Error invoking remote method '\w+': (\w*Error: )?/, ''));
  }
}

// Действие по кнопке: ошибка показывается уведомлением, а не теряется
async function act(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e.message !== 'Отменено') toast(e.message, true);
  }
}

function toast(text, bad) {
  const el = h(`div.toast${bad ? '.bad' : ''}`, { role: bad ? 'alert' : 'status' }, h('span.toast-ic', {}, bad ? '!' : '✓'), h('span', {}, text));
  $('#toast').append(el);
  setTimeout(() => (el.classList.add('out'), setTimeout(() => el.remove(), 250)), bad ? 7000 : 3500);
}

const compact = new Intl.NumberFormat('ru', { notation: 'compact' });
const mb = (bytes) => `${(bytes / 1048576).toLocaleString(locale(), { maximumFractionDigits: 1 })} ${localized('МБ', 'MB')}`;
const loaderLabel = (i) => (i.loader ? `${LOADER[i.loader.type] ?? i.loader.type} ${i.loader.version ?? ''}`.trim() : 'Vanilla');

// Сборку сервера игрок может убрать из списка (настройка «Показывать сборку сервера»)
const showPack = () => S.config.showServerPack !== false;
function entries() {
  const own = S.instances.find((i) => i.id === S.packId) ?? { id: S.packId, name: S.config.serverName, virtual: true };
  const rest = S.instances.filter((i) => i.id !== S.packId);
  return showPack() ? [{ ...own, isPack: true }, ...rest] : rest;
}
// Выбранная сборка; null — если список пуст (сборка сервера скрыта и своих нет)
const cur = () => entries().find((i) => i.id === S.config.current) ?? entries()[0] ?? null;
const SORT_BY = { played: 'Недавно запущенные', name: 'По названию', created: 'Новые сначала' };
const sorters = { played: (a, b) => (b.lastPlayed ?? b.created ?? 0) - (a.lastPlayed ?? a.created ?? 0), name: (a, b) => a.name.localeCompare(b.name, 'ru'), created: (a, b) => (b.created ?? 0) - (a.created ?? 0) };
// Сборка сервера всегда первой, дальше без группы, потом группы по алфавиту. -> [[название группы | '', [экземпляры]]]
function grouped() {
  const all = entries();
  const own = all.find((i) => i.isPack);
  const rest = all.filter((i) => !i.isPack);
  const groups = new Map([['', own ? [own] : []]]);
  for (const i of [...rest].sort(sorters[S.config.sortBy] ?? sorters.played)) {
    const g = i.group || '';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(i);
  }
  return [...groups].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, 'ru')));
}
const knownGroups = () => [...new Set(S.instances.map((i) => i.group).filter(Boolean))];
const toggleGroup = (g) => {
  const set = new Set(S.config.collapsedGroups ?? []);
  set.has(g) ? set.delete(g) : set.add(g);
  S.config.collapsedGroups = [...set];
  renderSide();
  act(() => call('setSettings', { collapsedGroups: [...set] }));
};
let classicOpen = false; // классический вид: открыта страница одной сборки, а не сетка
const account = () => S.accounts.find((a) => a.id === S.config.selected);

// Тема — набор переменных в styles.css; акцент и фон игрок задаёт сам
function applyStyle() {
  const c = S.config;
  const root = document.documentElement;
  root.lang = c.language === 'en' ? 'en' : 'ru';
  $('#side-label').textContent = t('Сборки');
  $('#add').title = t('Новый экземпляр');
  $('#add').setAttribute('aria-label', t('Новый экземпляр'));
  $('#tabs').setAttribute('aria-label', t('Разделы'));
  const palette = c.theme;
  const accent = c.accent;
  root.dataset.theme = THEMES[palette] ? palette : 'sunset';
  for (const v of ['--pink', '--violet', '--grad']) root.style.removeProperty(v);
  if (/^#[0-9a-f]{6}$/i.test(accent)) {
    root.style.setProperty('--pink', accent);
    root.style.setProperty('--violet', accent);
    root.style.setProperty('--grad', `linear-gradient(180deg, ${accent}, color-mix(in srgb, ${accent} 62%, #000))`);
  }
  const bg = $('#bgimg');
  const video = $('#bgvideo');
  const own = c.bgImage ? `shizo://bg/${c.bgImage}` : '';
  const isVideo = /\.(mp4|webm)(\?|$)/i.test(c.bgImage ?? '');
  // Без своего фона — живой фон лаунчера; если «Живой фон» выключен — его неподвижный кадр
  const src = own ? (isVideo ? own : '') : c.liveBg !== false && !c.calm ? 'assets/bg.webm' : '';
  bg.style.backgroundImage = own && !isVideo ? `url("${own}")` : !src ? 'url("assets/bg-poster.jpg")' : '';
  if ((video.getAttribute('src') ?? '') !== src) {
    if (src) video.setAttribute('src', src);
    else video.removeAttribute('src');
    video.load();
  }
  video.hidden = !src;
  if (src && !document.hidden) video.play().catch(() => {});
  for (const el of [bg, video]) el.style.filter = own ? `blur(${Number(c.bgBlur) || 0}px)` : '';
  root.style.setProperty('--bg-dim', String(own ? (Number(c.bgDim) || 0) / 100 : 0.2));
  $('#sky').classList.add('custom');
  document.body.classList.toggle('calm', !!c.calm);
  document.body.classList.toggle('classic', c.uiMode === 'classic');
}

async function refresh() {
  S = await call('state');
  applyStyle();
  render();
}

function appearanceCards(selected, choose) {
  const colors = [['#25152e', '#e86bb1'], ['#171c29', '#8e9fcf']];
  return h('div.appearance-grid', {}, Object.entries(APPEARANCES).map(([id, label], index) => {
    const [bg, accent] = colors[index];
    return h('button.appearance-card', {
      type: 'button', 'data-appearance': id, 'aria-pressed': String(selected === id), onclick: () => choose(id),
    }, h('span.appearance-swatch', { style: `--swatch-bg:${bg};--swatch-color:${accent}`, 'aria-hidden': 'true' }, h('i'), h('i')), h('span', {}, label));
  }));
}

function firstRun() {
  let appearance = S.config.uiMode;
  const language = h('select', { onchange: translate }, option({ ru: 'Русский', en: 'English' }, S.config.language));
  const title = h('h2', { id: 'appearance-setup-title' });
  const hint = h('p.muted');
  const languageLabel = h('span');
  const importSummary = h('summary');
  const importHint = h('p.muted');
  const found = h('div.rows.scroll');
  const status = h('p.muted', { role: 'status' });
  let statusMessage = '';
  let statusError = '';
  const selected = new Set();
  const imported = new Set();
  const cards = appearanceCards(appearance, (id) => {
    appearance = id;
    for (const card of cards.children) card.setAttribute('aria-pressed', String(card.dataset.appearance === id));
  });
  const search = h('button.btn', { type: 'button', onclick: async () => {
    busy(true);
    try {
      setStatus('Ищу сборки на компьютере…');
      const sources = await call('instanceSources');
      selected.clear();
      fill(found, sources.map(({ index, name, launcher }) => h('label.check', {},
        h('input', { type: 'checkbox', value: index, onchange: (e) => e.target.checked ? selected.add(index) : selected.delete(index) }),
        `${name} · ${launcher}`)));
      setStatus(sources.length ? 'Выбери сборки для переноса.' : 'Сборки не найдены.');
    } catch (error) {
      setStatus('', error.message);
    } finally {
      busy(false);
    }
  } });
  const confirm = h('button.btn.primary', { id: 'confirm-appearance', type: 'button', onclick: async () => {
    busy(true);
    try {
      for (const index of selected) {
        setStatus('Переношу сборки…');
        await call('importInstance', index);
        imported.add(index);
        selected.delete(index);
      }
      await call('setSettings', { uiMode: appearance, language: language.value, setupComplete: true });
      await refresh();
      appearanceSetup.close();
      document.body.classList.remove('booting');
      startLauncher();
    } catch (error) {
      setStatus('', error.message);
    } finally {
      busy(false);
    }
  } });
  appearanceSetup.replaceChildren(h('div.stack', {},
    h('div.setup-heading', {}, title, h('label.field', {}, languageLabel, language)),
    hint, cards,
    h('details.setup-import', {}, importSummary, importHint, search, found),
    status,
    h('div.actions', {}, confirm),
  ));
  translate();
  appearanceSetup.showModal();

  function busy(value) {
    confirm.disabled = language.disabled = value;
    search.disabled = value || imported.size > 0;
    for (const card of cards.children) card.disabled = value;
    for (const input of found.querySelectorAll('input')) input.disabled = value || imported.has(Number(input.value));
  }
  function translate() {
    const label = (message) => language.value === 'en' ? (window.shizoEnglish.get(message) ?? message) : message;
    appearanceSetup.lang = language.value;
    title.textContent = label('Выбери оформление');
    hint.textContent = label('Оформление можно изменить в настройках.');
    languageLabel.textContent = label('Язык');
    importSummary.textContent = label('Перенести сборки из другого лаунчера');
    importHint.textContent = label('Можно перенести сборки из других лаунчеров или пропустить этот шаг.');
    search.textContent = label('Найти сборки');
    confirm.textContent = label('Открыть лаунчер');
    for (const card of cards.children) card.lastElementChild.textContent = label(APPEARANCES[card.dataset.appearance]);
    status.textContent = statusError || (statusMessage ? label(statusMessage) : '');
  }
  function setStatus(message, error = '') {
    statusMessage = message;
    statusError = error;
    translate();
  }
}

async function loadRemote() {
  [pack, srv, devlog] = await Promise.all([
    call('packStatus').catch((e) => ({ error: e.message, configured: true })),
    S.config.serverAddress ? call('ping').catch(() => null) : null,
    call('devlog').catch(() => devlog),
  ]);
  if (tab === 'home') render();
  else (renderSide(), renderTop());
  // Вышла новая версия сборки, а игра не запущена — докачиваем тихо, чтобы «Играть» запускал сразу
  const installed = S.instances.find((x) => x.id === S.packId)?.pack;
  if (pack?.updateAvailable && installed && S.config.bgUpdate !== false && !S.busy.includes(S.packId) && !S.running.includes(S.packId)) {
    call('prefetchPack')
      .then((v) => v && (toast(`Сборка обновлена до ${v} в фоне — миры и настройки сохранены в резервную копию`), refresh().then(loadRemote)))
      .catch(() => {}); // не вышло — обновится при нажатии «Играть»
  }
}

// Лицо со скина (8×8 и второй слой — шапка), нарисованное на холсте; кэш на сессию
const faces = new Map(); // id аккаунта -> data:-URL | null | Promise
function drawFace(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 8, 8, 8, 8, 0, 0, 64, 64);
      g.drawImage(img, 40, 8, 8, 8, 0, 0, 64, 64);
      resolve(c.toDataURL());
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
function faceOf(acc) {
  const hit = faces.get(acc.id);
  if (typeof hit === 'string' || hit === null) return hit;
  if (!hit) {
    faces.set(acc.id, call('skin', acc.id).then((s) => (s?.data ? drawFace(s.data) : null), () => null).then((url) => {
      faces.set(acc.id, url);
      if (url) for (const el of document.querySelectorAll(`.avatar[data-acc="${CSS.escape(acc.id)}"]`)) el.append(h('img.head', { src: url, alt: '' }));
      return url;
    }));
  }
  return undefined;
}

function avatar(acc) {
  if (acc) {
    const el = h('div.avatar', { 'data-acc': acc.id }, acc.name[0].toUpperCase());
    const url = faceOf(acc);
    if (url) el.append(h('img.head', { src: url, alt: '' }));
    return el;
  }
  const el = h('div.avatar', {}, '?');
  if (acc?.type === 'ely') {
    const face = h('div.face');
    face.style.backgroundImage = `url("https://skinsystem.ely.by/skins/${encodeURIComponent(acc.name)}.png")`;
    el.append(face);
  }
  return el;
}

function tile(i) {
  if (i.icon) return h('div.tile', {}, h('img.own', { src: `shizo://icon/${i.id}/${i.icon}`, alt: '' }));
  return h('div.tile', {}, i.isPack ? h('img', { src: 'assets/sz.webp', alt: '' }) : i.name[0].toUpperCase());
}

function dialog(title, body, buttons) {
  dlg.replaceChildren(h('div.stack', {}, h('h3', {}, title), body, h('div.actions', {}, buttons)));
  dlg.showModal();
}
const closeBtn = (label = 'Отмена') => h('button.btn', { type: 'button', onclick: () => dlg.close() }, label);

function confirmDialog(title, text, label, fn) {
  dialog(title, h('p.muted', {}, text), [
    closeBtn(),
    h('button.btn.danger', { onclick: () => (dlg.close(), act(fn)) }, label),
  ]);
}

// ---------- каркас ----------
function render() {
  renderSide();
  renderTop();
  ({ home: viewHome, mods: viewBrowse, packs: viewPacks, dev: viewDev, accounts: viewAccounts, settings: viewSettings })[tab]();
}

function instStatus(i) {
  if (S.running.includes(i.id)) return ['ok', 'Запущено'];
  if (S.busy.includes(i.id)) return ['warn', 'Установка…'];
  if (!i.isPack) return ['', `${i.mc} · ${loaderLabel(i)}`];
  if (i.virtual) return ['', pack?.configured === false ? 'Не настроена' : 'Не установлена'];
  if (pack?.updateAvailable) return ['warn', `${t('Обновление')} ${pack.latest}`];
  return ['ok', `${t('Сборка')} ${i.pack?.version ?? ''}`];
}

function renderSide() {
  const active = cur()?.id;
  const collapsed = new Set(S.config.collapsedGroups ?? []);
  const strip = $('#inst-list');
  const focused = strip.contains(document.activeElement) ? document.activeElement : null;
  const item = (i) => {
    const [dot, text] = instStatus(i);
    const selected = i.id === active && tab === 'home';
    return h(`button.inst${selected ? '.on' : ''}`, {
      'data-instance': i.id, 'aria-current': selected ? 'true' : null,
      title: i.name, onclick: () => select(i.id),
    }, tile(i), h('span', {}, h('b', {}, i.name), h('small', {}, h(`i.dot${dot ? '.' + dot : ''}`), text)));
  };
  strip.replaceChildren(...grouped().flatMap(([g, list]) => {
    if (!g) return list.map(item);
    const open = !collapsed.has(g);
    const heading = h('button.group-head', { 'data-group': g, 'aria-expanded': String(open), onclick: () => toggleGroup(g) },
      h('span.chev', { 'aria-hidden': 'true' }, open ? '▾' : '▸'), h('span.group-name', {}, g), h('small', {}, String(list.length)));
    return [heading, ...(open ? list.map(item) : [])];
  }));
  if (focused) {
    const cards = [...strip.querySelectorAll('.inst, .group-head')];
    cards.find((card) => card.dataset.instance === focused.dataset.instance &&
      card.dataset.group === focused.dataset.group)?.focus({ preventScroll: true });
  }
  const sortBtn = $('#sort');
  sortBtn.title = `${t('Сортировка')}: ${t(SORT_BY[S.config.sortBy] ?? SORT_BY.played)}`;
  const { discord, telegram, site } = S.config.links ?? {};
  const sideLink = (label, glyph, onclick, style = '') => h(`button.side-link${style}`, { title: label, onclick }, icon(glyph), label);
  fill($('#side-foot'),
    discord && sideLink('Вступить в Discord', 'chat', () => act(() => call('openExternal', discord)), '.discord'),
    telegram && sideLink('Telegram', 'chat', () => act(() => call('openExternal', telegram))),
    site && sideLink('Сайт', 'globe', () => act(() => call('openExternal', site))),
    sideLink('Папка лаунчера', 'folder', () => act(() => call('openFolder'))),
    sideLink('Поддержать лаунчер', 'heart', supportDialog, '.support'),
    versionCard(),
  );
}

const DONATE_URL = 'https://donatex.gg/donate/maret_stem';
function supportDialog() {
  dialog('Поддержать лаунчер',
    h('div.stack', {},
      h('p', {}, 'Это поддержка именно ShizoLauncher, а не сервера SHIZOSTAN. Все деньги идут на развитие лаунчера: новые функции, исправления и время разработчика.'),
      h('p.muted', {}, 'Донат добровольный и ничего не даёт в игре. Оплата проходит на сайте DonateX — лаунчер не видит данных карты.'),
    ),
    [closeBtn('Не сейчас'), h('button.btn.primary', { onclick: () => act(() => call('openExternal', DONATE_URL)).then(() => dlg.close()) }, icon('heart', 16), 'Открыть DonateX')]);
}

// Версия лаунчера и сборки на виду, с кнопками проверки обновлений
function versionCard() {
  const inst = S.instances.find((x) => x.id === S.packId);
  const packText = !inst?.pack ? 'сборка не установлена' : pack?.updateAvailable ? `сборка ${inst.pack.version} → ${pack.latest}` : `сборка ${inst.pack.version}`;
  return h('div.ver-card', {},
    h('div.ver-head', {},
      h('span.ver-badge', {}, `v${S.version}`),
      h('span', {}, h('b', {}, 'ShizoLauncher'), h('small', { className: update || pack?.updateAvailable ? 'warn' : '' }, update ? `доступна ${update.version}` : packText)),
    ),
    h('div.ver-btns', {},
      S.platform === 'win32' && h(`button.mini${update ? '.hot' : ''}`, { title: 'Проверить обновления лаунчера', onclick: manualUpdateCheck }, icon('refresh', 15), 'Лаунчер'),
      h(`button.mini${pack?.updateAvailable && inst?.pack ? '.hot' : ''}`, { title: 'Проверить обновления сборки сервера', onclick: manualPackCheck }, icon('box', 15), 'Сборка'),
    ),
  );
}

async function manualPackCheck() {
  if (!S.config.packUrl) return toast('Адрес сборки не задан — укажи его в настройках', true);
  toast('Проверяю сборку…');
  await loadRemote();
  if (pack?.error) return toast(`Не удалось проверить сборку: ${pack.error}`, true);
  const inst = S.instances.find((x) => x.id === S.packId);
  if (!inst?.pack) return (await select(S.packId), toast(`Сборка ${pack.latest} ещё не установлена — нажми «Установить»`));
  if (!pack.updateAvailable) return toast(`Сборка актуальна — ${inst.pack.version}`);
  dialog(`Обновление сборки ${pack.latest}`,
    h('div.stack', {}, h('pre.changelog', {}, pack.changelog || 'Без описания.'), h('p.muted', {}, `Сейчас стоит ${inst.pack.version}. Скачаются только изменения, миры и настройки сохранятся в резервную копию.`)),
    [closeBtn('Позже'), h('button.btn.primary', { disabled: S.running.includes(S.packId), onclick: () => (dlg.close(), updatePackNow()) }, 'Обновить сейчас')]);
}

async function updatePackNow() {
  await select(S.packId);
  S.busy.push(S.packId);
  render();
  const v = await act(() => call('prefetchPack'));
  if (v) toast(`Сборка обновлена до ${v}`);
  await refresh();
  loadRemote();
}

function renderTop() {
  const tabs = [['home', 'Главная'], ['mods', 'Добавить'], ['packs', 'Модпаки'], ['dev', 'Разработка']];
  $('#tabs').replaceChildren(...tabs.map(([id, label]) => h(`button.pill${tab === id ? '.on' : ''}`, { onclick: () => go(id) }, label, id === 'dev' && unreadDev() > 0 && h('span.badge', { title: `Новых постов: ${unreadDev()}` }, unreadDev() > 9 ? '9+' : String(unreadDev())))));
  const acc = account();
  const pick = (id) => act(async () => (await call('setSettings', { selected: id }), (menuOpen = false), await refresh()));
  const item = (attrs, ...kids) => h('button.menu-item', { role: 'menuitem', ...attrs }, kids);
  fill($('#top-right'),
    update && h('button.btn.primary', { onclick: updateDialog, title: 'Вышла новая версия лаунчера' }, icon('refresh', 16), `${t('Обновление')} ${update.version}`),
    h('div.acct-wrap', { onclick: (e) => e.stopPropagation() },
      h('button.acct.glass', { 'aria-haspopup': 'menu', 'aria-expanded': String(menuOpen), title: 'Аккаунты', onclick: () => ((menuOpen = !menuOpen), renderTop()) },
        avatar(acc), h('span', {}, h('b', {}, acc?.name ?? 'Нет аккаунта'), h('small', {}, acc ? accountLabel(acc) : 'Войти')), icon('chevron', 16)),
      menuOpen && h('div.menu.glass', { role: 'menu' },
        acc && skinCard(acc),
        acc && h('hr'),
        S.accounts.map((a) => item({ onclick: () => pick(a.id) }, avatar(a), h('span', {}, h('b', {}, a.name), h('small', {}, accountLabel(a))), a.id === S.config.selected && icon('check', 16))),
        S.accounts.length > 0 && h('hr'),
        item({ onclick: () => ((menuOpen = false), renderTop(), addAccount()) }, icon('plus'), 'Добавить аккаунт'),
        item({ onclick: () => go('accounts') }, icon('sliders'), 'Управление аккаунтами'),
      ),
    ),
    S.config.multiEnabled && h('button.btn.glass', { onclick: multiDialog }, 'ShizoMulti'),
    h('button.icon-btn.glass', { onclick: () => go('settings'), title: 'Настройки', 'aria-label': 'Настройки' }, icon('sliders', 20)),
  );
}

function multiDialog() {
  const instance = h('select', {}, S.instances.map((i) => h('option', { value: i.id, selected: i.id === S.config.current }, i.name)));
  const direct = h('input', { placeholder: '192.168.1.10:25565' });
  const invite = h('input', { placeholder: t('Код комнаты') });
  const port = h('input', { type: 'number', min: 1, max: 65535, value: 25565 });
  const transfer = h('input', { placeholder: t('Код передачи мира') });
  const worlds = h('select');
  const output = h('div.stack', { role: 'status' });
  const content = h('div.multi-content');
  const state = () => h('p.muted', {}, S.multi
    ? S.multi.hosting ? 'Комната открыта.' : 'Комната готова. Открой мир для сети и укажи его порт.'
    : 'Комната не создана.');
  const updateRoom = async () => {
    S = await call('state');
    fill(output, state(), S.multi && h('div.inline.multi-invite', {},
      h('label.field', {}, 'Приглашение', h('input', { readOnly: true, value: S.multi.invite })),
      btn('Копировать', () => navigator.clipboard.writeText(S.multi.invite)),
    ));
  };
  const btn = (label, fn) => h('button.btn', { onclick: (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    act(fn).finally(() => { button.disabled = false; });
  } }, label);
  const selected = () => {
    if (!instance.value) throw new Error(t('Сначала создай сборку'));
    return instance.value;
  };
  async function connect(address) {
    if (!address) throw new Error(t('Укажи адрес или приглашение'));
    const id = selected();
    dlg.close();
    await select(id);
    await play(id, false, address);
  }
  async function loadWorldFolders() {
    const list = await call('listWorlds', selected());
    fill(worlds, list.map(({ folder, name }) => h('option', { value: folder }, name)));
  }
  const join = h('section.multi-pane', {},
    h('label.field', {}, 'Ссылка-приглашение ShizoMulti', invite),
    btn('Войти в комнату', async () => { selected(); await connect(await call('multiJoin', invite.value.trim())); }),
    h('details', {}, h('summary', {}, 'Прямое подключение без VPS'),
      h('label.field', {}, 'Адрес и порт игрока', direct), btn('Подключиться напрямую', () => connect(direct.value.trim()))));
  const host = h('section.multi-pane', {},
    h('p.muted', {}, 'На своём VPS запусти ретранслятор. Здесь открой мир для сети и введи порт, который показал Minecraft.'),
    h('label.field', {}, 'Порт LAN-мира', port),
    h('div.actions', {},
      btn('Создать комнату', async () => { await call('multiCreate', selected(), Number(port.value)); await updateRoom(); }),
      btn('Открыть принятую комнату', async () => { await call('multiHostPort', Number(port.value)); await updateRoom(); }),
      btn('Закрыть комнату', async () => { await call('multiStop'); await updateRoom(); })),
    btn('Скачать комплект для VPS', () => call('exportMultiRelay')));
  const handoff = h('section.multi-pane', {},
    h('p.muted', {}, 'Перед передачей сохрани мир и закрой Minecraft. Гости затем подключатся по прежнему приглашению.'),
    h('label.field', {}, 'Мир для передачи', worlds),
    btn('Загрузить снимок мира', async () => {
      if (!worlds.value) throw new Error(t('Выбери мир'));
      const code = await call('multiRelease', selected(), worlds.value);
      await updateRoom();
      output.append(h('div.inline.multi-invite', {}, h('label.field', {}, 'Код передачи мира', h('input', { readOnly: true, value: code })),
        btn('Копировать', () => navigator.clipboard.writeText(code))));
    }),
    h('label.field', {}, 'Код передачи мира', transfer),
    btn('Принять мир', async () => {
      const result = await call('multiClaim', selected(), transfer.value);
      await loadWorldFolders();
      await updateRoom();
      toast(`${t('Мир принят')}: ${result.folder}`);
    }));
  const modes = [['join', 'Подключиться', join], ['host', 'Открыть комнату', host], ['handoff', 'Передать мир', handoff]];
  const tabs = h('nav.pills', { 'aria-label': 'ShizoMulti' });
  const selectMode = (mode) => {
    fill(tabs, modes.map(([key, label]) => h(`button.pill${mode === key ? '.on' : ''}`, { 'aria-pressed': String(mode === key), onclick: () => selectMode(key) }, label)));
    fill(content, modes.find(([key]) => key === mode)[2]);
    if (mode === 'handoff' && instance.value) act(loadWorldFolders);
  };
  instance.onchange = () => { if (handoff.isConnected) act(loadWorldFolders); };
  dialog('ShizoMulti', h('div.stack', {}, h('label.field', {}, 'Сборка', instance), tabs, content, output), [closeBtn('Закрыть')]);
  selectMode(S.multi ? 'host' : 'join');
  act(updateRoom);
}

// 3D-скин выбранного аккаунта в меню. Сцена строится один раз и переиспользуется при перерисовках меню.
const SKIN_SITE = { ely: 'https://ely.by/', offline: 'https://ely.by/' };
function skinCard(acc) {
  let view3d = skinViews.get(acc.id);
  if (view3d instanceof HTMLElement) queueMicrotask(() => view3d.start());
  else {
    const holder = h('div.skin3d.loading', {}, h('span.muted', {}, 'Загружаю скин…'));
    if (!view3d) {
      const p = call('skin', acc.id)
        .catch(() => null)
        .then((s) => SkinView.create(s?.data ?? SkinView.fallback(), !!s?.slim))
        .then((el) => {
          skinViews.set(acc.id, el);
          const shown = $('.skin3d.loading');
          if (shown?.dataset.acc === acc.id) (shown.replaceWith(el), el.start());
          return el;
        });
      skinViews.set(acc.id, p);
    }
    holder.dataset.acc = acc.id;
    view3d = holder;
  }
  const site = SKIN_SITE[acc.type];
  return h('div.skin-card', {},
    view3d,
    h('div.skin-meta', {},
      h('b', {}, acc.name),
      h('small', {}, acc.type === 'offline' ? 'Офлайн · свой скин или с Ely.by по нику' : accountLabel(acc)),
      acc.type === 'offline'
        ? h('button.link', { onclick: () => ownSkinDialog(acc) }, 'Свой скин…')
        : site && h('button.link', { onclick: () => act(() => call('openExternal', site)) }, 'Сменить скин'),
    ),
  );
}

// Свой скин офлайн-аккаунта: PNG 64×64 с компьютера. Видит его сам игрок; другим — если сервер раздаёт скины.
function ownSkinDialog(acc) {
  menuOpen = false;
  renderTop();
  const slim = h('input', { type: 'checkbox' });
  const done = async (fn) => {
    if (!(await act(fn))) return;
    skinViews.delete(acc.id);
    faces.delete(acc.id);
    dlg.close();
    toast('Скин сохранён — он появится в игре при следующем запуске');
  };
  dialog('Свой скин',
    h('div.stack', {},
      h('p.muted', {}, 'Выбери файл скина PNG 64×64 (как на сайтах скинов). В игре его увидишь ты. Другие игроки увидят его, только если сервер сам раздаёт скины; на нашем сервере надёжнее поставить скин на Ely.by.'),
      h('label.check', {}, slim, 'Тонкие руки (модель Alex)'),
    ),
    [
      h('button.btn', { onclick: () => done(async () => (await call('removeSkin', acc.id), true)) }, 'Убрать свой'),
      h('button.btn', { onclick: () => act(() => call('openExternal', 'https://ely.by/')) }, 'Ely.by'),
      h('button.btn.primary', { onclick: () => done(() => call('pickSkin', acc.id, slim.checked)) }, 'Выбрать файл…'),
    ]);
}

// Один диалог на все способы входа
function addAccount() {
  const way = (title, text, fn) => h('button.way.glass', { onclick: fn }, h('b', {}, title), h('span', {}, text));
  dialog('Добавить аккаунт',
    h('div.stack', {},
      way('Ely.by', 'Бесплатный аккаунт со скинами', () => loginEly()),
      way('Свой сервер', 'Сервер авторизации со скинами: LittleSkin, Blessing Skin и другие', loginCustom),
      way('Офлайн', 'Только ник, без пароля', loginOffline),
    ),
    [closeBtn()]);
}

async function manualUpdateCheck() {
  toast('Проверяю обновления…');
  try {
    const u = await checkLauncherUpdate();
    if (u) updateDialog();
    else toast(`У тебя последняя версия — ${S.version}`);
  } catch (e) {
    toast(`Не удалось проверить: ${e.message}. Проверь интернет или VPN.`, true);
  }
}

function updateDialog() {
  dialog(`Обновление лаунчера ${update.version}`,
    h('div.stack', {}, h('pre.changelog', {}, update.notes || 'Новая версия лаунчера.'), h('p.muted', { id: 'upd-status' }, `Размер ${mb(update.size)}. Лаунчер скачает обновление, установит его и перезапустится сам.`)),
    [closeBtn('Позже'), h('button.btn.primary', { onclick: (e) => ((e.target.disabled = true), act(() => call('installUpdate'))) }, 'Обновить сейчас')]);
}

function go(next) {
  tab = next;
  menuOpen = false;
  render();
  view.scrollTop = 0;
}

async function select(id) {
  tab = 'home';
  sub = 'overview';
  S.config.current = id;
  render();
  view.scrollTop = 0;
  await act(() => call('setSettings', { current: id }));
}

// ---------- главная: герой выбранной сборки ----------
function playButton(i) {
  if (S.running.includes(i.id)) return h('button.play.alt', { onclick: () => (stopping.add(i.id), call('stop', i.id)) }, icon('stop', 22), 'Остановить');
  if (S.busy.includes(i.id)) return h('button.play.alt', { onclick: () => call('cancel', i.id) }, icon('stop', 22), 'Отмена');
  let label = 'Играть';
  if (i.isPack && i.virtual) label = 'Установить';
  else if (i.isPack && pack?.updateAvailable) label = 'Обновить и играть';
  const blocked = i.isPack && i.virtual && !S.config.packUrl;
  return h('button.play', { disabled: blocked, onclick: () => play(i.id) }, icon('play', 22), label);
}

// server — адрес из списка серверов сборки: игра сразу зайдёт туда
async function play(id, force, server) {
  if (!account()) {
    toast('Сначала добавь аккаунт');
    return go('accounts');
  }
  if (S.config.warnLowMemory !== false && !force) {
    const m = await call('memInfo').catch(() => null);
    const need = cur()?.memory || S.config.memory;
    if (m && need > m.free + 1024) toast(`Свободно ${m.free} МБ памяти, а игре выделено ${need} МБ — закрой браузер и другие программы, иначе игра может тормозить или вылететь`, true);
  }
  S.busy.push(id);
  render();
  const r = await act(() => call('play', id, force, server));
  await refresh();
  loadRemote();
  if (r?.problems) modProblems(id, r.problems, true);
}

// Что нашла проверка модов. canPlay — показать кнопку «Всё равно играть».
function modProblems(id, problems, canPlay) {
  dlg.classList.add('wide');
  const fixable = problems.filter((p) => p.action);
  // Исправляет выбранные проблемы и сразу проверяет моды заново
  const fix = (list, btn) => act(async () => {
    btn.disabled = true;
    btn.textContent = 'Исправляю…';
    const r = await call('fixMods', id, list.map((p) => p.action));
    const parts = [r.removed && `убрано в корзину: ${r.removed}`, r.installed.length && `докачано: ${r.installed.length}`, r.notFound.length && `не нашлось на Modrinth: ${r.notFound.join(', ')}`].filter(Boolean);
    toast(parts.length ? `Готово — ${parts.join(', ')}` : 'Готово', !!r.notFound.length);
    const again = await call('checkMods', id);
    if (again.problems.length) modProblems(id, again.problems, canPlay);
    else {
      dlg.close();
      toast(`Проверено модов: ${again.checked} — проблем больше нет`);
      if (canPlay) play(id);
    }
  }).finally(() => btn.isConnected && (btn.disabled = false));
  const never = canPlay && h('input', { type: 'checkbox' });
  dialog(canPlay ? 'Есть вероятность, что сборка не запустится' : problems.length ? `Проверка модов: найдено проблем — ${problems.length}` : 'Проверка модов: всё в порядке',
    h('div.stack', {},
      h('p.muted', {}, canPlay ? 'Проверка нашла то, что часто мешает игре запуститься. Можно исправить сейчас или попробовать запустить как есть.' : 'Это то, из-за чего игра обычно вылетает при запуске. Большинство проблем лаунчер исправит сам — кнопкой «Исправить».'),
      h('div.rows.scroll', {}, problems.map((p, n) => h('div.row', {},
        h('span.n', {}, String(n + 1).padStart(2, '0')),
        h('div.body', {}, h('b.wrap', {}, p.text), h('span.wrap', {}, p.fix)),
        p.action && h('button.btn', { onclick: (e) => fix([p], e.currentTarget) }, p.action.type === 'deps' ? 'Докачать' : 'Убрать'),
      ))),
    ),
    [
      never && h('label.check.never', {}, never, 'Больше не показывать это окно'),
      canPlay && h('button.btn', { onclick: () => act(async () => { if (never.checked) await call('setSettings', { modWarn: false }), (S.config.modWarn = false); dlg.close(); play(id, true); }) }, 'Всё равно играть'),
      h('button.btn', { onclick: () => (dlg.close(), select(id).then(() => ((sub = 'mods'), render()))) }, 'Открыть моды'),
      fixable.length > 0 && h('button.btn.primary', { onclick: (e) => fix(fixable, e.currentTarget) }, icon('wand', 16), `Исправить всё (${fixable.length})`),
    ]);
}

function paintProgress() {
  const box = $('#prog');
  if (!box) return;
  const p = progress[box.dataset.id];
  const bar = box.querySelector('.bar');
  if (!p) {
    bar.classList.add('wait');
    box.querySelector('span').textContent = 'Подготовка…';
    return;
  }
  const ratio = p.totalBytes ? p.bytes / p.totalBytes : p.totalFiles ? p.files / p.totalFiles : 0;
  bar.classList.remove('wait');
  bar.firstChild.style.width = `${(ratio * 100).toFixed(1)}%`;
  // Скорость и сколько осталось — по последним замерам
  const sp = (speeds[box.dataset.id] ??= { at: Date.now(), bytes: p.bytes ?? 0, rate: 0 });
  const dt = (Date.now() - sp.at) / 1000;
  if (dt > 0.8 && p.bytes != null) (sp.rate = sp.rate ? sp.rate * 0.6 + ((p.bytes - sp.bytes) / dt) * 0.4 : (p.bytes - sp.bytes) / dt), (sp.at = Date.now()), (sp.bytes = p.bytes);
  const left = p.totalBytes && sp.rate > 1024 ? Math.max(0, (p.totalBytes - p.bytes) / sp.rate) : null;
  const parts = [
    `${Math.floor(ratio * 100)}%`,
    p.totalBytes ? `${mb(p.bytes)} из ${mb(p.totalBytes)}` : p.totalFiles > 1 && `файлов ${p.files} из ${p.totalFiles}`,
    sp.rate > 1024 && `${mb(sp.rate)}/с`,
    left != null && (left < 60 ? `осталось ${Math.ceil(left)} с` : `осталось ${Math.ceil(left / 60)} мин`),
  ].filter(Boolean);
  box.querySelector('span').replaceChildren(h('b', {}, p.label ?? 'Загрузка'), ` · ${parts.join(' · ')}`);
}

function subtitle(i) {
  if (S.running.includes(i.id)) return 'Игра запущена. Приятной игры!';
  if (!i.isPack) return i.lastPlayed ? `${t('Последний запуск')}: ${new Date(i.lastPlayed).toLocaleString(locale())}` : 'Ещё ни разу не запускался';
  if (srv) return `${srv.online} из ${srv.max} сейчас на сервере · пинг ${srv.latency} мс`;
  if (S.config.serverAddress) return 'Сервер сейчас не отвечает';
  return 'Официальная сборка сервера: ставится и обновляется одной кнопкой';
}

let classicFilter = '';
function viewClassic() {
  const i = cur();
  const collapsed = new Set(S.config.collapsedGroups ?? []);
  const q = classicFilter.toLowerCase();
  const cell = (x) => h(`button.cell${x.id === i.id ? '.on' : ''}`, { onclick: () => select(x.id), ondblclick: () => play(x.id), title: `${x.name} — двойной щелчок, чтобы играть` },
    tile(x), h('b', {}, x.name), S.running.includes(x.id) && h('i.dot.ok.cell-dot'));
  const tool = (label, ic, fn) => h('button.ptool', { onclick: fn }, icon(ic, 16), label);
  const side = (label, ic, fn, cls = '') => h(`button.pbtn${cls}`, { onclick: fn }, icon(ic, 16), label);
  const open = (to) => () => ((classicOpen = true), (sub = to), render());
  const groups = grouped().map(([g, list]) => [g, list.filter((x) => !q || x.name.toLowerCase().includes(q))]).filter(([, list]) => list.length);
  const played = S.instances.reduce((n, x) => n + (x.playTime ?? 0), 0);
  const acc = account();
  const busy = S.busy.includes(i.id);
  fill(view,
    h('div.prism', {},
      h('div.ptoolbar.glass', {},
        tool('Добавить сборку', 'plus', newInstance),
        tool('Перенести', 'folder', importInstanceDialog),
        tool('Импорт', 'save', importArchiveFile),
        tool('Модпаки', 'grid', () => go('packs')),
        h('span.psep'),
        tool('Папка лаунчера', 'folder', () => act(() => call('openFolder'))),
        h('input.pfilter', { type: 'search', placeholder: 'Фильтр…', value: classicFilter, 'aria-label': 'Фильтр сборок', oninput: (e) => { classicFilter = e.target.value; const pos = e.target.selectionStart; viewClassic(); const inp = $('.pfilter'); inp.focus(); inp.setSelectionRange(pos, pos); } }),
      ),
      h('div.pbody', {},
        h('div.pgrid', {},
          groups.length ? groups.map(([g, list]) => h('section.pgroup', {},
            h('button.pghead', { onclick: () => (toggleGroup(g || 'Без группы'), render()) }, h('span.chev', {}, collapsed.has(g || 'Без группы') ? '▸' : '▾'), g || 'Без группы', h('span.pgline')),
            !collapsed.has(g || 'Без группы') && h('div.cells', {}, list.map(cell)),
          )) : h('div.empty', {}, 'Ничего не нашлось.'),
        ),
        h('aside.pside.glass', {},
          h('div.pside-head', {}, tile(i), h('b', {}, i.name), h('small', {}, i.isPack ? `Сервер · сборка ${i.pack?.version ?? pack?.latest ?? '—'}` : `${i.mc} · ${loaderLabel(i)}`)),
          S.running.includes(i.id)
            ? side('Остановить', 'stop', () => (stopping.add(i.id), call('stop', i.id)), '.danger')
            : busy ? side('Отмена', 'stop', () => call('cancel', i.id)) : side(i.virtual ? 'Установить' : 'Играть', 'play', () => play(i.id), '.go'),
          busy && h('div.progress', { id: 'prog' }, h('div.bar.wait', {}, h('div')), h('span.muted', {}, 'Подготовка…')),
          h('hr'),
          side('Открыть сборку', 'grid', open('overview')),
          !i.virtual && side('Моды', 'sliders', open('mods')),
          !i.virtual && side('Ресурспаки', 'grid', open('resourcepacks')),
          !i.virtual && side('Шейдеры', 'wand', open('shaderpacks')),
          !i.virtual && side('Скриншоты', 'folder', open('shots')),
          side('Консоль', 'terminal', open('console')),
          h('hr'),
          !i.virtual && side('Папка сборки', 'folder', () => act(() => call('openFolder', i.id))),
          S.platform === 'win32' && side('Ярлык на рабочий стол', 'link', () => makeShortcut(i)),
          !i.virtual && !i.isPack && side('Экспорт', 'save', () => exportDialog(i)),
          !i.isPack && side('Сменить группу', 'sort', () => groupDialog(i)),
          !i.virtual && side('Параметры', 'sliders', open('options')),
          !i.virtual && !i.isPack && side('Удалить', 'trash', () => confirmDialog(`Удалить «${i.name}»?`, 'Папка сборки удалится целиком: миры, скриншоты, моды и настройки. Вернуть будет нельзя.', 'Удалить навсегда', async () => { await call('removeInstance', i.id); await refresh(); }), '.danger'),
        ),
      ),
      h('div.pstatus.glass', {},
        h('span', {}, `Сборок: ${entries().length}`),
        S.config.showTotalPlayTime && h('span', {}, `${t('Наиграно всего')}: ${hours(played)}`),
        h('span', {}, acc ? `Аккаунт: ${acc.name} (${accountLabel(acc)})` : 'Аккаунт не выбран'),
        h('span.pstatus-ver', {}, `ShizoLauncher ${S.version}`),
      ),
    ),
  );
  if (busy) ($('#prog').dataset.id = i.id), paintProgress();
}

function groupDialog(i) {
  const input = h('input', { type: 'text', value: i.group ?? '', maxLength: 30, placeholder: 'Без группы', list: 'groups-dlg' });
  dialog(`Группа для «${i.name}»`,
    h('div.stack', {}, h('label.field', {}, 'Название группы', input, h('datalist', { id: 'groups-dlg' }, knownGroups().map((g) => h('option', { value: g })))), h('p.muted', {}, 'Пустое поле — убрать из группы. Группы сворачиваются щелчком по заголовку.')),
    [closeBtn(), h('button.btn.primary', { onclick: () => act(async () => { await call('setGroup', i.id, input.value); dlg.close(); await refresh(); }) }, 'Сохранить')]);
}

function emptyHome() {
  fill(view,
    h('h2', {}, 'Сборок пока нет'),
    h('p.sub', {}, 'Создай свою сборку, поставь модпак или перенеси сборку из другого лаунчера. Сборку сервера можно вернуть в настройках → «Оформление».'),
    h('div.actions', {},
      h('button.btn.primary', { onclick: newInstance }, icon('plus', 16), 'Новая сборка'),
      h('button.btn', { onclick: () => go('packs') }, 'Модпаки'),
      h('button.btn', { onclick: importInstanceDialog }, 'Из другого лаунчера'),
    ),
  );
}

function viewHome() {
  if (!cur()) return emptyHome();
  const classic = S.config.uiMode === 'classic';
  if (classic && !classicOpen) return viewClassic();
  const i = cur();
  const busy = S.busy.includes(i.id);
  const mc = i.mc ?? pack?.minecraft;
  const subs = [['overview', 'Обзор'], ...(i.virtual ? [] : [...Object.entries(KIND), ['worlds', 'Миры'], ['servers', 'Серверы'], ['shots', 'Скриншоты'], ['disk', 'Диск']]), ['console', 'Консоль'], ...(i.virtual ? [] : [['options', 'Параметры']])];
  if (!subs.some(([id]) => id === sub)) sub = 'overview';

  const chips = h('div.chips', {},
      classic && h('button.chip', { onclick: () => ((classicOpen = false), render()) }, '← Все сборки'),
      h('span.chip.hot', {}, i.isPack ? 'Сервер' : 'Экземпляр'),
      h('span.chip.ver-chip', { title: 'Версия лаунчера' }, `ShizoLauncher v${S.version}`),
      i.isPack && (i.pack?.version || pack?.latest) && h('span.chip', {}, `Сборка ${i.pack?.version ?? pack.latest}`),
      mc && h('span.chip', {}, `Minecraft ${mc}`),
      (i.loader ?? pack?.loader) && h('span.chip', {}, loaderLabel({ loader: i.loader ?? pack.loader })),
  );
  const launch = h('div.actions', {},
      playButton(i),
      h('div.box.glass', {}, h('small', {}, i.isPack ? 'Сборка' : 'Версия'), h('b', {}, i.isPack ? (i.pack?.version ?? pack?.latest ?? '—') : `${i.mc} · ${loaderLabel(i)}`)),
      i.isPack && S.config.serverAddress && h('label.box.glass.joinbox', { title: 'После запуска игра сама подключится к серверу' },
        h('small', {}, 'Сразу на сервер'),
        h('button.switch', { role: 'switch', 'aria-checked': String(!!S.config.autoJoin), 'aria-label': 'Сразу заходить на сервер', onclick: () => act(async () => (await call('setSettings', { autoJoin: !S.config.autoJoin }), refresh())) })),
      !i.virtual && h('button.sq.glass', { title: 'Открыть папку игры', 'aria-label': 'Открыть папку игры', onclick: () => act(() => call('openFolder', i.id)) }, icon('folder', 22)),
  );
  fill(view,
    chips,
    i.isPack ? h('img.hero-logo', { src: 'assets/logo.webp', alt: S.config.serverName }) : h('h1', {}, tile(i), i.name),
    h('p.sub', {}, subtitle(i)),
    i.isPack && srv?.players?.length > 0 && h('div.online', {}, h('span.muted', {}, 'Сейчас играют:'), srv.players.map((n) => h('span.chip', {}, h('img', { src: `https://mc-heads.net/avatar/${encodeURIComponent(n)}/32`, alt: '', onerror: (e) => e.target.remove() }), n)), srv.online > srv.players.length && h('span.muted', {}, `и ещё ${srv.online - srv.players.length}`)),
    launch,
    busy && h('div.progress', { id: 'prog' }, h('div.bar.wait', {}, h('div')), h('span.muted', {}, 'Подготовка…')),
    h('nav.pills.glass.tabs2', {}, subs.map(([id, label]) => h(`button.pill${sub === id ? '.on' : ''}`, { onclick: () => ((sub = id), render()) }, id === 'console' && icon('terminal', 16), label))),
  );
  if (busy) {
    $('#prog').dataset.id = i.id;
    paintProgress();
  }
  if (sub === 'overview') panelOverview(i);
  else if (sub === 'console') panelConsole(i);
  else if (sub === 'shots') panelShots(i);
  else if (sub === 'worlds') panelWorlds(i);
  else if (sub === 'disk') panelDisk(i);
  else if (sub === 'servers') panelServers(i);
  else if (sub === 'options') panelOptions(i);
  else panelContent(i, sub);
}

const lineLevel = (l) => (/\/(ERROR|FATAL)\]|Exception|^\s+at |\[лаунчер\] Не/.test(l) ? 'err' : /\/WARN\]/.test(l) ? 'warn' : '');
const lineShown = (l) => (consoleView.level === 'all' || lineLevel(l) === 'err' || (consoleView.level === 'warn' && lineLevel(l) === 'warn')) && (!consoleView.filter || l.toLowerCase().includes(consoleView.filter));
const logLine = (l) => h(`div${lineLevel(l) ? '.' + lineLevel(l) : ''}`, {}, l);

// full=false — короткий хвост на «Обзоре» (без фильтров); full=true — вся консоль
function logBox(id, lines, full) {
  const all = logs[id] ?? [];
  const shown = (full ? all.filter(lineShown) : all).slice(-lines);
  const pre = h(`div.log${full ? '.tall' : ''}`, { id: 'console', role: 'log', tabIndex: 0 }, shown.length ? shown.map(logLine) : h('div.muted', {}, all.length ? 'Под фильтр ничего не подходит.' : 'Журнал появится после запуска игры.'));
  pre.dataset.id = id;
  pre.dataset.lines = lines;
  if (full) pre.dataset.full = '1';
  // Игрок прокрутил вверх, чтобы прочитать или выделить, — не дёргаем его вниз
  pre.addEventListener('scroll', () => (consoleView.follow = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40));
  queueMicrotask(() => (pre.scrollTop = pre.scrollHeight));
  return pre;
}

function panelConsole(i) {
  const redraw = () => $('#console').replaceWith(logBox(i.id, 1500, true));
  const copy = (text, what) => (navigator.clipboard.writeText(text), toast(`${what} в буфере обмена`));
  view.append(
    h('section.panel.glass', {},
      h('div.panel-head', {}, h('h3', {}, 'Журнал игры'), h('span.muted', { id: 'log-count' }, `${(logs[i.id] ?? []).length} строк`)),
      h('div.searchbar', {},
        h('input', { type: 'search', placeholder: 'Фильтр по тексту…', value: consoleView.filter, 'aria-label': 'Фильтр журнала', oninput: (e) => ((consoleView.filter = e.target.value.toLowerCase()), redraw()) }),
        h('nav.pills.glass', {}, [['all', 'Всё'], ['warn', 'Предупреждения'], ['err', 'Ошибки']].map(([lv, label]) => h(`button.pill${consoleView.level === lv ? '.on' : ''}`, { onclick: () => ((consoleView.level = lv), render()) }, label))),
      ),
      logBox(i.id, 1500, true),
      h('div.actions', {},
        h('button.btn.primary', { onclick: () => copy((logs[i.id] ?? []).filter(lineShown).join('\n'), 'Журнал') }, 'Скопировать всё'),
        h('button.btn', { onclick: () => copy((logs[i.id] ?? []).filter((l) => lineLevel(l) === 'err').join('\n') || 'Ошибок нет', 'Ошибки') }, 'Скопировать ошибки'),
        S.config.logService === 'mclogs' && h('button.btn', { onclick: () => act(async () => {
          const text = await call('previewGameLog', (logs[i.id] ?? []).join('\n'));
          const editor = h('textarea.args', { value: text, rows: 14, spellcheck: false, 'aria-label': 'Текст журнала' });
          dialog('Отправить журнал', h('div.stack', {},
            h('p.muted', {}, 'Проверь текст перед отправкой. Любой, у кого есть ссылка, сможет прочитать журнал.'),
            editor,
          ), [closeBtn(), h('button.btn.primary', { onclick: (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            act(async () => {
              const url = await call('publishGameLog', editor.value);
              dialog('Ссылка на журнал', h('input', { value: url, readOnly: true }), [closeBtn('Закрыть'), h('button.btn', { onclick: () => copy(url, t('Ссылка')) }, 'Копировать')]);
            }).finally(() => { button.disabled = false; });
          } }, 'Отправить')]);
        }) }, 'Поделиться журналом'),
        !i.virtual && h('button.btn', { onclick: () => act(() => call('openLogs', i.id)) }, icon('folder', 16), 'Файлы журналов'),
        h('button.btn', { onclick: () => ((logs[i.id] = []), render()) }, 'Очистить'),
        h('span.muted', {}, 'Текст можно выделять мышью и копировать Ctrl+C.'),
      ),
    ),
  );
}

// ---------- миры сборки (saves/*/level.dat) ----------
async function panelWorlds(i) {
  const section = h('section.panel.glass', {}, h('div.panel-head', {}, h('h3', {}, 'Миры'), h('button.btn', { onclick: () => act(() => call('openFolder', i.id)) }, icon('folder', 16), 'Папка игры')));
  view.append(section);
  const list = (await act(() => call('listWorlds', i.id))) ?? [];
  if (!section.isConnected) return;
  const ago = (date) => new Date(date).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  section.append(list.length
    ? h('div.worlds', {}, list.map((w) => h('div.world.glass', {},
        w.icon ? h('img.world-ic', { src: `shizo://world/${i.id}/${encodeURIComponent(w.folder)}?t=${w.lastPlayed}`, alt: '' }) : h('div.world-ic.tile', {}, w.name[0]?.toUpperCase() ?? '?'),
        h('div.body', {},
          h('b', {}, w.name),
          h('span', {}, [w.mode, w.cheats && 'читы', w.version].filter(Boolean).join(' · ')),
          h('small.muted', {}, `${ago(w.lastPlayed)} · ${mb(w.size)}`),
        ),
        h('div.inline', {},
          S.config.worldEditor && h('button.btn', { onclick: () => act(() => call('openTool', 'worldEditor', i.id, w.folder)) }, 'Редактор'),
          h('button.ghost-btn', { title: 'Открыть папку мира', onclick: () => act(() => call('openWorld', i.id, w.folder)) }, icon('folder')),
          h('button.ghost-btn', { title: 'Удалить в корзину', onclick: () => confirmDialog(`Удалить мир «${w.name}»?`, 'Мир уйдёт в корзину Windows — оттуда его можно вернуть.', 'В корзину', async () => { await call('removeWorld', i.id, w.folder); toast('Мир в корзине'); render(); }) }, icon('trash')),
        ))))
    : h('div.empty', {}, 'Миров пока нет. Создай мир в игре или перенеси из другого лаунчера (Параметры → «Перенести»).'));
}

// ---------- сохранённые серверы сборки (servers.dat) ----------
async function panelServers(i) {
  const name = h('input', { type: 'text', placeholder: 'Название', maxLength: 60 });
  const ip = h('input', { type: 'text', placeholder: 'Адрес, например play.example.com' });
  const section = h('section.panel.glass', {},
    h('div.panel-head', {}, h('h3', {}, 'Серверы'), h('span.muted', {}, 'Тот же список, что в игре → «Сетевая игра»')),
    h('form.add-server', { onsubmit: (e) => (e.preventDefault(), act(async () => { await call('addServer', i.id, name.value, ip.value); toast('Сервер добавлен'); render(); })) }, name, ip, h('button.btn.primary', { type: 'submit' }, icon('plus', 16), 'Добавить')),
  );
  view.append(section);
  const list = (await act(() => call('listServers', i.id))) ?? [];
  if (!section.isConnected) return;
  if (!list.length) return section.append(h('div.empty', {}, 'Серверов пока нет — добавь адрес выше.'));
  const rows = h('div.rows');
  section.append(rows);
  for (const sv of list) {
    const status = h('span', {}, 'Проверяю…');
    rows.append(h('div.row', {},
      sv.icon ? h('img.pic', { src: sv.icon, alt: '' }) : h('div.tile.pic-tile', {}, sv.name[0]?.toUpperCase() ?? '?'),
      h('div.body', {}, h('b', {}, sv.name), h('span', {}, sv.ip), status),
      h('button.btn.primary', { title: 'Запустить сборку и сразу зайти на этот сервер', onclick: () => play(i.id, false, sv.ip) }, icon('play', 16), 'Играть'),
      h('button.ghost-btn', { title: 'Убрать из списка', onclick: () => act(async () => { await call('removeServer', i.id, sv.ip); render(); }) }, icon('trash')),
    ));
    call('pingServer', sv.ip).then(
      (r) => (status.className = 'ok-text', (status.textContent = `В сети · ${r.online} из ${r.max} · пинг ${r.latency} мс`)),
      () => (status.className = 'bad-text', (status.textContent = 'Не отвечает')),
    );
  }
}

// ---------- галерея скриншотов ----------
async function panelShots(i) {
  const section = h('section.panel.glass', {}, h('div.panel-head', {}, h('h3', {}, 'Скриншоты'), h('span.muted', {}, 'F2 в игре — сделать снимок')));
  view.append(section);
  const shots = (await act(() => call('listScreenshots', i.id))) ?? [];
  if (!section.isConnected) return;
  const src = (s) => `shizo://shot/${i.id}/${encodeURIComponent(s.file)}`;
  const again = () => (dlg.close(), section.remove(), panelShots(i));
  const open = (s) => dialog(new Date(s.time).toLocaleString(locale()), h('img.shot-big', { src: src(s), alt: s.file }), [
    h('button.btn.danger', { onclick: () => act(() => call('removeScreenshot', i.id, s.file)).then(again) }, 'В корзину'),
    h('button.btn', { onclick: () => act(() => call('showScreenshot', i.id, s.file)) }, 'Показать в папке'),
    h('button.btn', { onclick: () => act(async () => (await call('copyScreenshot', i.id, s.file), toast('Скриншот в буфере обмена'))) }, 'Скопировать'),
    closeBtn('Закрыть'),
  ]);
  section.append(
    shots.length
      ? h('div.gallery', {}, shots.map((s) => h('button.shot', { title: s.file, 'aria-label': `Скриншот ${s.file}`, onclick: () => (dlg.classList.add('wide'), open(s)) }, h('img', { src: src(s), alt: '', loading: 'lazy' }))))
      : h('div.empty', {}, 'Скриншотов пока нет. Нажми F2 в игре.'),
  );
}

function row(n, title, text, button) {
  return h('div.row', {}, h('span.n', {}, String(n).padStart(2, '0')), h('div.body', {}, h('b', {}, title), h('span', {}, text)), button);
}
const linkBtn = (label, fn) => h('button.link', { onclick: fn }, label);

const hours = (ms) => {
  if (S?.config.hoursOnly) return `${((ms ?? 0) / 3600000).toFixed(1)} ${t('ч')}`;
  const m = Math.round((ms ?? 0) / 60000);
  const minutes = t('мин');
  return m < 60 ? `${m} ${minutes}` : `${Math.floor(m / 60)} ${t('ч')} ${m % 60} ${minutes}`;
};

// «Обзор»: цифры по сборке сверху, ниже — что в порядке (зелёный), что требует внимания (жёлтый, красный) и что нажать
function diskSize(bytes) {
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(1)} ${t('ГБ')}`;
  if (bytes >= 1048576) return mb(bytes);
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} ${t('КБ')}`;
  return `${bytes} ${t('Б')}`;
}

async function panelDisk(i) {
  const body = h('div.disk-usage', { 'aria-live': 'polite' }, h('p.muted', {}, 'Считаю размер файлов…'));
  view.append(h('section.panel.glass.disk-panel', {},
    h('div.panel-head', {}, h('h3', {}, 'Место на диске'), h('button.btn', { onclick: () => render() }, 'Пересчитать')),
    body));
  try {
    const { game, shared, total } = await call('diskUsage', i.id);
    if (!body.isConnected) return;
    const colors = ['#fa779e', '#a994ff', '#69cacc', '#ffbc73', '#9ec879', '#7daeff', '#f695d0', '#e7d77f', '#b8a8ca'];
    const sharedTotal = shared.reduce((sum, item) => sum + item.bytes, 0);
    const chart = h('div.disk-chart', {}, h('div.disk-center', {}, h('strong', {}, diskSize(total)), h('span', {}, 'Эта сборка')));
    let offset = 0;
    const segments = game.map((entry, n) => {
      const start = offset;
      offset += entry.bytes / total * 100;
      return `${colors[n]} ${start}% ${n === game.length - 1 ? 100 : offset}%`;
    });
    if (segments.length) chart.style.background = `conic-gradient(${segments.join(', ')})`;
    const row = (entry, n) => {
      const ratio = n != null && total ? entry.bytes / total : 0;
      return h('li', {},
      h('div.disk-row', {},
        n != null && h('span.disk-dot', { style: `background:${colors[n]}`, 'aria-hidden': 'true' }),
        h('span', {}, entry.label), n != null && h('small.muted', {}, new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 1 }).format(ratio)),
        h('b', {}, diskSize(entry.bytes))),
      n != null && h('div.disk-meter', { 'aria-hidden': 'true' }, h('span', { style: `width:${ratio * 100}%;background:${colors[n]}` })),
      !!entry.items?.length && h('details', {}, h('summary', {}, 'Размеры миров'),
        h('ul.disk-list', {}, entry.items.map((world) => h('li.disk-row', {}, h('span', {}, world.name), diskSize(world.bytes))))),
      );
    };
    fill(body,
      h('div.disk-overview', {}, chart, game.length ? h('ul.disk-list', { 'aria-label': 'Файлы сборки' }, game.map(row)) : h('p.muted', {}, 'В сборке пока нет файлов.')),
      shared.length > 0 && h('details', {},
        h('summary', {}, `${t('Общие файлы лаунчера')} · ${diskSize(sharedTotal)}`),
        h('ul.disk-list', {}, shared.map((entry) => row(entry)))),
    );
  } catch (error) {
    fill(body, h('p', {}, error.message));
  }
}

function panelOverview(i) {
  const cfg = S.config;
  const acc = account();
  const rows = []; // [уровень ok|warn|bad, заголовок, текст, кнопка]
  if (i.isPack) {
    let row = ['ok', 'Сборка', `Версия ${i.pack?.version} — актуальная, обновится сама перед игрой`, linkBtn('Проверить файлы', () => repair(i.id))];
    if (!cfg.packUrl) row = ['bad', 'Сборка', 'Адрес сборки не задан: укажи ссылку на pack.json в настройках', linkBtn('Настройки', () => go('settings'))];
    else if (!pack) row = ['warn', 'Сборка', 'Проверяю версию…', null];
    else if (pack.error) row = ['bad', 'Сборка', `Не удалось проверить: ${pack.error}. Проверь интернет или VPN.`, linkBtn('Повторить', loadRemote)];
    else if (i.virtual) row = ['warn', 'Сборка', `Ещё не установлена. Нажми «Установить» — скачается версия ${pack.latest} со всеми модами.`, null];
    else if (pack.updateAvailable) row = ['warn', 'Сборка', `Стоит ${i.pack?.version}, вышла ${pack.latest}. Обновится при нажатии «Играть».`, linkBtn('Обновить сейчас', updatePackNow)];
    rows.push(row);
  } else {
    rows.push(['ok', 'Версия', `Minecraft ${i.mc} · ${loaderLabel(i)}${i.importedFrom ? ` · перенесено из ${i.importedFrom}` : ''}`, linkBtn('Проверить файлы', () => repair(i.id))]);
  }
  rows.push(acc ? ['ok', 'Аккаунт', `${acc.name} · ${accountLabel(acc)}`, linkBtn('Сменить', () => go('accounts'))] : ['bad', 'Аккаунт', 'Не выбран — без аккаунта игра не запустится', linkBtn('Добавить', addAccount)]);
  if (i.isPack && cfg.serverAddress) {
    rows.push(srv ? ['ok', 'Сервер', `${cfg.serverAddress} · онлайн ${srv.online} из ${srv.max} · пинг ${srv.latency} мс`, linkBtn('Скопировать IP', () => (navigator.clipboard.writeText(cfg.serverAddress), toast('IP скопирован')))] : ['bad', 'Сервер', `${cfg.serverAddress} не отвечает — возможно, перезапуск или техработы`, linkBtn('Повторить', loadRemote)]);
  }
  rows.push(['ok', 'Запуск', `${i.memory || cfg.memory} МБ памяти · Java ${i.javaPath || cfg.javaPath ? 'своя' : 'подбирается автоматически'}${i.lowEnd ? ' · режим слабого ПК' : ''}`, i.virtual ? linkBtn('Настройки', () => go('settings')) : linkBtn('Параметры', () => ((sub = 'options'), render()))]);

  const stats = !i.virtual && h('div.stats');
  if (stats) {
    const tileStat = (label, value, onclick) => h(`${onclick ? 'button' : 'div'}.stat.glass`, { onclick }, h('b', {}, value), h('small', {}, label));
    const paint = (st) => fill(stats,
      tileStat('модов' + (st?.modsOff ? `, выкл. ${st.modsOff}` : ''), st ? String(st.mods) : '…', () => ((sub = 'mods'), render())),
      tileStat('миров', st ? String(st.worlds) : '…', () => ((sub = 'worlds'), render())),
      tileStat('скриншотов', st ? String(st.shots) : '…', () => ((sub = 'shots'), render())),
      S.config.showPlayTime && tileStat('наиграно', hours(i.playTime)),
      tileStat('последний запуск', i.lastPlayed ? new Date(i.lastPlayed).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) : 'ещё не было'),
      tileStat('на диске', st ? diskSize(st.bytes) : '…', () => ((sub = 'disk'), render())),
    );
    paint(null);
    call('instanceStats', i.id).then((st) => stats.isConnected && paint(st), () => {});
  }
  const bad = rows.filter((r) => r[0] !== 'ok').length;
  const main = h('section.panel.glass', {},
    h('div.panel-head', {}, h('h3', {}, 'Состояние'), h(`span.chip${bad ? '' : '.hot'}`, {}, h(`i.dot.${rows.some((r) => r[0] === 'bad') ? 'bad' : bad ? 'warn' : 'ok'}`), bad ? `${t('Требует внимания')}: ${bad}` : 'Всё готово к игре')),
    h('div.rows', {}, rows.map(([lvl, t, text, b]) => h('div.row', {}, h(`i.dot.${lvl}`), h('div.body', {}, h('b', {}, t), h('span.wrap', {}, text)), b))),
    h('div.panel-head', {}, h('h3', {}, 'Журнал игры'), linkBtn('Вся консоль', () => ((sub = 'console'), render()))),
    logBox(i.id, 8),
  );
  if (stats) view.append(stats);
  const past = (i.isPack && pack?.history) || [];
  // Новости на главной: из сборки и посты «Новость»/«Ивент» из вкладки «Разработка», свежие сверху
  const posted = (devlog?.posts ?? []).filter((p) => p.tag === 'news' || p.tag === 'event').map((p) => ({ date: p.date, text: `${p.tag === 'event' ? '🎉 ' : ''}${p.title}${p.text ? `\n${p.text}` : ''}` }));
  const news = i.isPack ? [...posted, ...(pack?.news ?? [])].sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''))).slice(0, 5) : [];
  const notes = i.isPack && (pack?.changelog || past.length || news.length);
  view.append(notes
    ? h('div.cols', {}, main, h('div.side-stack', {},
      news.length > 0 && h('section.panel.glass', {}, h('h3', {}, 'Новости сервера'), h('div.history', {}, news.map((n) => h('div', {}, n.date && h('span.muted', {}, new Date(n.date).toLocaleDateString(locale())), h('pre.changelog', {}, n.text))))),
      h('section.panel.glass', {},
        h('h3', {}, `Что нового в ${pack.latest}`),
        h('pre.changelog', {}, pack.changelog || 'Без описания.'),
        modDiff(past.find((p) => p.version === pack.latest)),
        past.length > 1 && h('h3', {}, 'Прошлые версии'),
        past.length > 1 && h('div.history', {}, past.filter((p) => p.version !== pack.latest).map((p) => h('div', {}, h('b', {}, p.version), h('span.muted', {}, p.date ? ` · ${new Date(p.date).toLocaleDateString(locale())}` : ''), h('pre.changelog', {}, p.changelog || 'Без описания.'), modDiff(p)))),
      )))
    : main);
}

// Какие моды добавились и убраны в версии сборки (панель пишет это в историю)
function modDiff(p) {
  const add = p?.mods?.added ?? [];
  const del = p?.mods?.removed ?? [];
  if (!add.length && !del.length) return null;
  const list = (cls, sign, items) => items.map((n) => h(`li.${cls}`, {}, `${sign} ${n.replace(/.jar$/i, '')}`));
  return h('details.moddiff', {}, h('summary', {}, [add.length && `+${add.length} модов`, del.length && `−${del.length} убрано`].filter(Boolean).join(' · ')), h('ul', {}, list('add', '+', add), list('del', '−', del)));
}

async function repair(id) {
  S.busy.push(id);
  render();
  const r = await act(() => call('repair', id));
  if (r) toast(r.restored ? `Не хватало файлов: ${r.restored} — все восстановлены` : 'Проверены игра, библиотеки, ресурсы, Java, загрузчик и моды сборки — всё на месте');
  await refresh();
}

async function panelContent(i, kind) {
  const section = h('section.panel.glass', {}, h('div.panel-head', {}, h('h3', {}, KIND[kind]), h('div.inline', {}, kind === 'mods' && i.loader && h('button.btn', { onclick: () => act(async () => { const r = await call('checkMods', i.id); r.problems.length ? modProblems(i.id, r.problems, false) : toast(`Проверено модов: ${r.checked} — проблем не найдено`); }) }, icon('check', 16), 'Проверить моды'), h('button.btn.primary', { onclick: () => openFinder() }, icon('search', 16), `Найти ${{ mods: 'моды', resourcepacks: 'ресурспаки', shaderpacks: 'шейдеры' }[kind]}`))));
  view.append(section);
  // Поиск на Modrinth открывается под списком, не уводя со страницы сборки
  if (kind === 'mods' && !i.virtual) section.querySelector('.panel-head .inline').append(
    h('button.btn', { onclick: () => act(async () => {
      const installed = await call('installLocalMods', i.id);
      if (installed.length) render();
    }) }, 'Добавить JAR с диска'),
  );
  const finder = h('section.panel.glass.finder');
  const openFinder = () => {
    if (finder.isConnected) return finder.scrollIntoView({ behavior: 'smooth' });
    browse.type = Object.keys(TYPE_KIND).find((t) => TYPE_KIND[t] === kind);
    view.append(h('div.panel-head.finder-head', {}, h('h3', {}, `Добавить: ${KIND[kind].toLowerCase()} с Modrinth`), h('button.btn', { onclick: () => (finder.previousSibling?.remove(), finder.remove(), again()) }, 'Готово')), finder);
    viewBrowse(finder);
    finder.scrollIntoView({ behavior: 'smooth' });
  };
  // Для своих экземпляров моды опознаются на Modrinth — так видно, что можно обновить. Сборку сервера обновляют админы.
  const smart = kind === 'mods'; // иконки и версии — и для сборки сервера; обновлять её моды по-прежнему нельзя
  const loading = smart && h('div.empty', {}, 'Сверяю моды с Modrinth…');
  if (loading) section.append(loading);
  const files = (smart ? await call('contentInfo', i.id).catch(() => null) : null) ?? (await act(() => call('listContent', i.id, kind))) ?? [];
  if (!section.isConnected) return;
  loading?.remove?.();
  const again = () => (section.remove(), panelContent(i, kind));
  const upgrade = (only, btn) => act(async () => {
    btn.disabled = true;
    const n = await call('updateContent', i.id, only);
    toast(n ? `Обновлено модов: ${n}` : 'Обновлять нечего');
  }).then(again);
  const stale = i.isPack ? [] : files.filter((f) => f.update);
  if (stale.length) section.querySelector('.panel-head').append(h('button.btn.primary', { onclick: (e) => upgrade(null, e.currentTarget) }, icon('refresh', 16), `Обновить все (${stale.length})`));
  if (i.isPack && kind === 'mods') section.append(h('p.muted', {}, 'Ненужный мод можно выключить переключателем — при обновлениях сборки он останется выключенным. Не выключай моды, без которых сервер не пустит: обычно это библиотеки и моды с новыми блоками и предметами.'));
  // Фильтр по установленным — при сотне модов иначе не найти нужный
  if (files.length > 8) {
    section.append(h('input.filter', { type: 'search', placeholder: `Найти среди установленных (${files.length})…`, 'aria-label': 'Фильтр установленных',
      oninput: (e) => { const q = e.target.value.toLowerCase(); for (const r of section.querySelectorAll('.rows > .row')) r.hidden = !r.dataset.name.includes(q); } }));
  }
  section.append(
    files.length
      ? h('div.rows', {}, files.map((f, n) =>
          contentRow(i, kind, f, n, upgrade)))
      : h('div.empty', {}, 'Пока пусто. Нажми «Найти» выше или положи файлы в папку игры.'),
  );
}

// Строка установленного мода: переключатель и удаление меняют только её — фильтр и прокрутка остаются
function contentRow(i, kind, f, n, upgrade) {
  const name = (f.title ?? f.file.replace(/\.disabled$/, '').replace(/\.jar$/, ''));
  const row = h(`div.row${f.enabled ? '' : '.off'}`, { 'data-name': `${f.file} ${f.title ?? ''}`.toLowerCase() },
    h('span.n', {}, String(n + 1).padStart(2, '0')),
    f.icon ? h('img.pic', { src: f.icon, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(h('div.tile.pic-tile', {}, name[0]?.toUpperCase() ?? '?')) }) : h('div.tile.pic-tile', {}, name[0]?.toUpperCase() ?? '?'),
    h('div.body', {}, h('b', {}, name), h('span', {}, [f.title && f.file.replace(/\.disabled$/, ''), mb(f.size), f.version && `версия ${f.version}`, !i.isPack && f.update && `доступна ${f.update.version}`].filter(Boolean).join(' · '))),
    !i.isPack && f.update && h('button.btn', { onclick: (e) => upgrade([f.file], e.currentTarget) }, 'Обновить'),
    !i.isPack && f.projectId && h('button.ghost-btn', { title: 'Другая версия (откат)', 'aria-label': `Версии ${name}`, onclick: () => versionsDialog(i, kind, f, name) }, icon('sort')),
    h('button.switch', { role: 'switch', 'aria-checked': String(f.enabled), 'aria-label': `Включить ${f.file}`, onclick: (e) => act(async () => {
      await call('toggleContent', i.id, kind, f.file);
      f.enabled = !f.enabled;
      f.file = f.enabled ? f.file.replace(/\.disabled$/, '') : `${f.file}.disabled`;
      e.target.setAttribute('aria-checked', String(f.enabled));
      row.classList.toggle('off', !f.enabled);
    }) }),
    h('button.ghost-btn', { title: 'Удалить', 'aria-label': `Удалить ${f.file}`, onclick: () => act(async () => { await call('removeContent', i.id, kind, f.file); row.remove(); toast(`«${name}» удалён`); }) }, icon('trash')),
  );
  return row;
}

// Откат или переход на другую версию мода с Modrinth
async function versionsDialog(i, kind, f, name) {
  dialog(`Версии «${name}»`, h('p.muted', {}, 'Загружаю список версий…'), [closeBtn()]);
  const list = (await act(() => call('modVersions', i.id, f.projectId, 'mod'))) ?? [];
  if (!dlg.open) return;
  dlg.classList.add('wide');
  dialog(`Версии «${name}»`,
    h('div.stack', {},
      h('p.muted', {}, `Только версии под Minecraft ${i.mc} · ${loaderLabel(i)}. Старая версия заменит текущую — настройки мода останутся.`),
      list.length ? h('div.rows.scroll', {}, list.map((v) => h('div.row', {},
        h('div.body', {}, h('b', {}, v.number), h('span', {}, [new Date(v.date).toLocaleDateString(locale()), v.type !== 'release' && (v.type === 'beta' ? 'бета' : 'альфа'), v.file].filter(Boolean).join(' · '))),
        v.id === f.versionId ? h('span.chip.hot', {}, 'Сейчас стоит') : h('button.btn', { onclick: (e) => act(async () => {
          e.currentTarget.disabled = true;
          await call('installVersion', i.id, v.id, f.file, kind);
          dlg.close();
          toast(`«${name}» теперь версии ${v.number}`);
          render();
        }) }, 'Поставить'),
      ))) : h('div.empty', {}, 'Других версий под эту сборку нет.'),
    ),
    [closeBtn('Закрыть')]);
}

async function makeShortcut(i) {
  const file = await act(() => call('makeShortcut', i.id));
  if (file) toast(`Ярлык «${i.name}» на рабочем столе: открывает лаунчер и сразу запускает игру`);
}

function panelOptions(i) {
  const name = h('input', { type: 'text', value: i.name, maxLength: 40, disabled: i.isPack });
  const group = h('input', { type: 'text', value: i.group ?? '', maxLength: 30, placeholder: 'Без группы', list: 'groups-list', disabled: i.isPack });
  const memory = h('input', { type: 'number', min: 1024, max: S.totalMem, step: 256, value: i.memory ?? '', placeholder: `Общая настройка: ${S.config.memory}` });
  const jvm = h('input', { type: 'text', value: i.jvmArgs ?? '', placeholder: 'Например: -XX:+UseZGC' });
  const java = h('input', { type: 'text', value: i.javaPath ?? '', placeholder: 'Пусто — лаунчер сам скачает нужную Java' });
  const save = () =>
    act(async () => {
      await call('updateInstance', i.id, { name: name.value.trim() || i.name, memory: Number(memory.value) || undefined, jvmArgs: jvm.value.trim(), javaPath: java.value.trim() });
      if (!i.isPack && (group.value.trim() || null) !== (i.group ?? null)) await call('setGroup', i.id, group.value);
      toast('Сохранено');
      await refresh();
    });
  view.append(
    h('section.panel.glass', {},
      h('h3', {}, 'Параметры экземпляра'),
      h('div.form', {},
        h('label.field', {}, 'Название', name),
        h('label.field', {}, 'Группа', group, h('datalist', { id: 'groups-list' }, knownGroups().map((g) => h('option', { value: g })))),
        h('label.field', {}, 'Память, МБ', memory),
        h('label.field.wide', {}, 'Аргументы JVM', jvm),
        h('label.field.wide', {}, 'Путь к Java', java),
      ),
      h('div.toolbar', {},
        h('button.tool.go', { onclick: save }, icon('save', 20), h('span', {}, h('b', {}, 'Сохранить'), h('small', {}, 'применится при следующем запуске'))),
        h('button.tool', { onclick: () => act(async () => {
          const t = await call('tune', i.id);
          memory.value = t.memory;
          jvm.value = t.jvmArgs;
          java.value = '';
          toast(`Подобрано под ${t.total} МБ ОЗУ и ${t.mods} модов: ${t.memory} МБ, Java — автоматически. Нажми «Сохранить».`);
        }) }, icon('wand', 20), h('span', {}, h('b', {}, 'Подобрать автоматически'), h('small', {}, 'память, флаги и Java'))),
        h('button.tool', { onclick: () => repair(i.id) }, icon('check', 20), h('span', {}, h('b', {}, 'Проверить файлы'), h('small', {}, 'найти и восстановить повреждённые'))),
        h('button.tool', { onclick: () => act(async () => (await call('pickIcon', i.id)) && (await refresh())) }, tile(i), h('span', {}, h('b', {}, 'Сменить иконку'), h('small', {}, i.icon ? h('span.link-inline', { onclick: (e) => (e.stopPropagation(), act(async () => (await call('resetIcon', i.id), await refresh()))) }, 'вернуть обычную') : 'PNG, JPG, WebP или GIF'))),
        !i.isPack && h('button.tool', { onclick: () => exportDialog(i) }, icon('save', 20), h('span', {}, h('b', {}, 'Экспорт'), h('small', {}, '.mrpack или .zip для Prism'))),
        S.platform === 'win32' && h('button.tool', { onclick: () => makeShortcut(i) }, icon('link', 20), h('span', {}, h('b', {}, 'Ярлык на рабочий стол'), h('small', {}, 'запуск этой сборки в один клик'))),
        h('button.tool.danger', {
          onclick: () =>
            confirmDialog(`Удалить «${i.name}»?`, 'Папка экземпляра удалится целиком: миры, скриншоты, моды и настройки. Вернуть будет нельзя.', 'Удалить навсегда', async () => {
              await call('removeInstance', i.id);
              await select(S.packId);
              await refresh();
              loadRemote();
            }),
        }, icon('trash', 20), h('span', {}, h('b', {}, i.isPack ? 'Удалить сборку' : 'Удалить экземпляр'), h('small', {}, 'вместе с мирами и настройками'))),
      ),
    ),
  );
  panelExtras(i);
}

// Режим слабого ПК, перенос из других лаунчеров и резервные копии
async function panelExtras(i) {
  const low = !!i.lowEnd;
  const toggleLow = (btn) => act(async () => {
    btn.disabled = true;
    toast(low ? 'Возвращаю прежние настройки…' : 'Ставлю моды оптимизации и облегчаю графику…');
    const r = await call('lowEnd', i.id, !low);
    toast(low ? 'Режим слабого ПК выключен — всё как было' : `Режим слабого ПК включён${r?.added?.length ? `: добавлено модов — ${r.added.length}` : ''}${r?.skipped?.length ? `, недоступны для этой версии: ${r.skipped.join(', ')}` : ''}`);
    await refresh();
  });
  const backups = h('div.rows');
  const section = h('section.panel.glass', {},
    h('div.row', {},
      h('div.body', {}, h('b', {}, 'Режим слабого ПК'), h('span.wrap', {}, i.loader ? 'Добавит моды оптимизации (Sodium, Lithium, FerriteCore и др.) и облегчит графику: дальность 6 чанков, быстрая графика, без теней и облаков. Выключение вернёт всё как было.' : 'Облегчит графику: дальность 6 чанков, быстрая графика, без теней и облаков. Моды оптимизации нужен загрузчик модов.')),
      h('button.switch', { role: 'switch', 'aria-checked': String(low), 'aria-label': 'Режим слабого ПК', onclick: (e) => toggleLow(e.currentTarget) }),
    ),
    h('div.row', {},
      h('div.body', {}, h('b', {}, 'Перенос из другого лаунчера'), h('span.wrap', {}, 'Миры, скриншоты, ресурспаки и настройки из TLauncher, Prism, CurseForge, Modrinth и других. Ничего не перезаписывается.')),
      h('button.btn', { onclick: () => importDialog(i) }, 'Перенести…'),
    ),
    h('div.panel-head', {}, h('h3', {}, 'Резервные копии миров и настроек'), h('button.btn', { onclick: () => act(async () => { toast((await call('makeBackup', i.id)) ? 'Копия сохранена' : 'Пока нечего сохранять — миров и настроек ещё нет'); drawBackups(); }) }, 'Сделать копию')),
    h('p.muted', {}, i.isPack ? 'Копия делается сама перед каждым обновлением сборки. Хранятся последние 5.' : 'Хранятся последние 5 копий.'),
    backups,
  );
  view.append(section);
  const drawBackups = async () => {
    const list = (await act(() => call('listBackups', i.id))) ?? [];
    backups.replaceChildren(...(list.length ? list.map((b) => h('div.row', {},
      h('div.body', {}, h('b', {}, new Date(b.at).toLocaleString(locale())), h('span', {}, `${b.label} · ${b.items.join(', ')}`)),
      h('button.btn', { onclick: () => confirmDialog('Восстановить копию?', `Миры и настройки вернутся к состоянию на ${new Date(b.at).toLocaleString(locale())}. Текущие перед этим тоже сохранятся в копию — откат можно отменить.`, 'Восстановить', async () => { await call('restoreBackup', i.id, b.name); toast('Восстановлено'); drawBackups(); }) }, 'Восстановить'),
      h('button.btn.danger', { onclick: () => confirmDialog('Удалить резервную копию?', new Date(b.at).toLocaleString(locale()), 'В корзину', async () => {
        await call('removeBackup', i.id, b.name);
        toast('Копия перемещена в корзину');
        await drawBackups();
      }) }, 'Удалить'),
    )) : [h('div.empty', {}, 'Копий пока нет.')]));
  };
  drawBackups();
}

async function importDialog(i) {
  dialog('Перенос из другого лаунчера', h('p.muted', {}, 'Ищу другие лаунчеры на компьютере…'), [closeBtn()]);
  const sources = (await act(() => call('importSources'))) ?? [];
  if (!dlg.open) return;
  if (!sources.length) return dialog('Перенос из другого лаунчера', h('p.muted', {}, 'Не нашёл других лаунчеров с мирами или скриншотами. Поддерживаются TLauncher, официальный лаунчер, Prism, MultiMC, CurseForge, Modrinth App, ATLauncher, FreesmLauncher.'), [closeBtn('Понятно')]);
  const pick = h('select', { 'aria-label': 'Откуда переносить' }, sources.map((s) => h('option', { value: s.index }, `${s.launcher} · ${s.name} — миров: ${s.worlds}, скриншотов: ${s.shots}`)));
  const opts = h('input', { type: 'checkbox' });
  dialog(`Перенос в «${i.name}»`,
    h('div.stack', {}, h('label.field', {}, 'Откуда', pick), h('label.check', {}, opts, 'Перенести и настройки игры (управление, графика, звук) — заменят текущие'), h('p.muted', {}, 'Миры с одинаковыми названиями не перезапишутся — к новым добавится «(перенос)».')),
    [closeBtn(), h('button.btn.primary', { onclick: (e) => {
      e.currentTarget.disabled = true;
      act(async () => {
        const r = await call('importFrom', Number(pick.value), i.id, opts.checked);
        dlg.close();
        toast(`Перенесено: миров — ${r.worlds}, скриншотов — ${r.shots}, ресурспаков — ${r.packs}${r.options ? ', настройки' : ''}`);
      });
    } }, 'Перенести')]);
}

// ---------- Modrinth: моды для выбранного экземпляра ----------
function resultRow(hit, n, button) {
  return h('div.row', {},
    h('span.n', {}, String(n + 1).padStart(2, '0')),
    hit.icon ? h('img.pic', { src: hit.icon, alt: '', loading: 'lazy' }) : h('div.tile', {}, hit.title[0]),
    h('div.body', {}, h('b', {}, hit.title), h('span.clamp', {}, hit.description), h('span', {}, `${hit.author} · ${compact.format(hit.downloads)} загрузок`)),
    button,
  );
}

function searchPanel(title, hint, controls, runSearch, makeButton, into) {
  const list = h('div.rows');
  const input = h('input', { type: 'search', placeholder: 'Поиск на Modrinth…', value: browse.query, 'aria-label': 'Поиск' });
  let timer;
  let shown = 0;
  const more = h('button.btn', { onclick: () => run(true) }, 'Показать ещё');
  const run = async (append) => {
    browse.query = input.value;
    if (!append) (shown = 0), list.replaceChildren(h('div.empty', {}, 'Ищу…'));
    more.disabled = true;
    const hits = await act(() => runSearch(input.value, shown));
    more.disabled = false;
    if (!list.isConnected) return;
    if (!append) list.replaceChildren();
    if (!hits?.length && !shown) list.append(h('div.empty', {}, hits ? 'Ничего не нашлось.' : 'Не удалось загрузить список.'));
    list.append(...(hits ?? []).map((hit, n) => resultRow(hit, shown + n, makeButton(hit))));
    shown += hits?.length ?? 0;
    more.hidden = (hits?.length ?? 0) < 30; // пришла неполная страница — дальше пусто
  };
  input.addEventListener('input', () => (clearTimeout(timer), (timer = setTimeout(() => run(), 350))));
  const filters = h('div.searchbar', {},
    h('select', { 'aria-label': 'Сортировка', onchange: (e) => ((browse.sort = e.target.value), run()) }, option(SORTS, browse.sort)),
    h('select', { 'aria-label': 'Категория', onchange: (e) => ((browse.category = e.target.value), run()) }, option(CATEGORIES, browse.category)),
  );
  if (into) into.replaceChildren(h('p.muted', {}, hint), h('div.searchbar', {}, input, controls), filters, list, more, h('div', { id: 'queue-bar' }));
  else view.replaceChildren(h('h2', {}, title), h('p.sub', {}, hint), h('div.searchbar', {}, input, controls), filters, h('section.panel.glass', {}, list, more), h('div', { id: 'queue-bar' }));
  input.focus();
  run();
}

function viewBrowse(into) {
  const i = cur();
  if (!i || i.virtual) {
    view.replaceChildren(h('h2', {}, 'Моды'), h('p.sub', {}, 'Сначала установи сборку сервера или выбери экземпляр слева — моды ставятся в выбранную сборку.'));
    return;
  }
  const types = h('nav.pills.glass', {}, [['mod', 'Моды'], ['resourcepack', 'Ресурспаки'], ['shader', 'Шейдеры']].map(([t, label]) => h(`button.pill${browse.type === t ? '.on' : ''}`, { onclick: () => ((browse.type = t), render()) }, label)));
  const hint =
    browse.type !== 'resourcepack' && !i.loader ? `«${i.name}» без загрузчика модов — ${browse.type === 'shader' ? 'шейдеры' : 'моды'} в нём не заработают. Создай экземпляр с Fabric, NeoForge или Forge.`
    : browse.type === 'shader' ? `Ставятся в «${i.name}» · Minecraft ${i.mc}. Если нет Iris (или Oculus для Forge) — лаунчер поставит его сам. Включить шейдер: в игре Настройки → Графика → Пакеты шейдеров.`
    : `Ставятся в «${i.name}» · Minecraft ${i.mc} · ${loaderLabel(i)}. Нужные библиотеки подтянутся сами. Можно набрать очередь и поставить всё разом.`;
  if (queue.instance !== i.id) (queue.items.clear(), (queue.instance = i.id)); // очередь — для одного экземпляра
  // Что уже стоит в экземпляре: узнаём один раз до первого поиска, кнопки строятся уже с этим знанием
  let have = new Map();
  const known = browse.type === 'mod' ? call('contentInfo', i.id).then((list) => (have = new Map(list.filter((m) => m.projectId).map((m) => [m.projectId, m]))), () => {}) : Promise.resolve();
  searchPanel('Добавить в сборку', hint, into ? null : types,
    async (query, offset) => (await known, call('search', { query, offset, sort: browse.sort, category: browse.category, type: browse.type, mc: i.mc, loader: i.loader?.type })),
    (hit) => {
      const mine = have.get(hit.id);
      if (mine && !mine.update) return h('button.btn', { disabled: true, title: `Уже установлен: ${mine.file}` }, icon('check', 16), 'Установлен');
      const inQueue = () => queue.items.has(hit.id);
      const qbtn = h('button.btn.qbtn', {
        title: 'Добавить в очередь и поставить потом всё разом',
        onclick: () => {
          if (inQueue()) queue.items.delete(hit.id);
          else queue.items.set(hit.id, { projectId: hit.id, type: browse.type, title: hit.title });
          paintQueueBtn();
          paintQueue(i);
        },
      });
      const paintQueueBtn = () => (qbtn.classList.toggle('on', inQueue()), qbtn.replaceChildren(icon(inQueue() ? 'check' : 'plus', 16), inQueue() ? 'В очереди' : 'В очередь'));
      paintQueueBtn();
      queueMicrotask(() => paintQueue(i));
      const label = mine ? `Обновить до ${mine.update.version}` : 'Установить';
      const btn = h(`button.btn${mine ? '.primary' : ''}`, {
        title: mine ? `Сейчас стоит ${mine.version}` : '',
        onclick: async () => {
          btn.disabled = true;
          btn.textContent = mine ? 'Обновляю…' : 'Ставлю…';
          if (!mine && browse.type === 'mod') {
            // Сначала покажем, какие библиотеки докачаются вместе с модом
            const plan = await act(() => call('planInstall', i.id, hit.id, browse.type));
            if (!plan) return (btn.disabled = false), (btn.textContent = label);
            if (plan.deps.length && !(await confirmDeps(plan))) return (btn.disabled = false), (btn.textContent = label);
            btn.textContent = 'Ставлю…';
          }
          const done = await act(() => (mine ? (i.isPack ? Promise.reject(new Error('Моды сборки сервера обновляют админы')) : call('updateContent', i.id, [mine.file])) : call('installProject', i.id, hit.id, browse.type)));
          if (done?.extra) toast(`Вместе с шейдером поставлен ${done.extra} — без него шейдеры не работают`);
          btn.replaceChildren(...(done ? [icon('check', 16), 'Установлен'] : [label]));
          btn.disabled = !!done;
          if (done) (queue.items.delete(hit.id), qbtn.remove(), paintQueue(i));
        },
      }, label);
      return mine ? btn : h('div.inline', {}, qbtn, btn);
    }, into);
}

// -> Promise<boolean>: игрок согласился поставить мод вместе с зависимостями
function confirmDeps(plan) {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (v) => () => ((answered = true), dlg.close(), resolve(v));
    dlg.addEventListener('close', () => !answered && resolve(false), { once: true });
    dialog(`«${plan.title}» ${plan.version}`,
      h('div.stack', {},
        h('p', {}, 'Для работы этого мода нужны библиотеки — они поставятся автоматически:'),
        h('div.rows', {}, plan.deps.map((d, n) => h('div.row', {}, h('span.n', {}, String(n + 1).padStart(2, '0')), h('div.body', {}, h('b', {}, d.title))))),
      ),
      [h('button.btn', { onclick: answer(false) }, 'Отмена'), h('button.btn.primary', { onclick: answer(true) }, `Установить всё (${plan.deps.length + 1})`)]);
  });
}

// Строка очереди внизу поиска: что набрано и кнопка «Установить всё»
function paintQueue(i) {
  const bar = $('#queue-bar');
  if (!bar) return;
  const items = [...queue.items.values()];
  bar.className = items.length ? 'queue glass' : '';
  if (!items.length) return bar.replaceChildren();
  const busy = S.busy.includes(`queue:${i.id}`);
  fill(bar,
    h('div.body', {}, h('b', {}, `В очереди: ${items.length}`), h('span.muted.clamp1', {}, items.map((x) => x.title).join(', '))),
    h('button.btn', { disabled: busy, onclick: () => (queue.items.clear(), render()) }, 'Очистить'),
    h('button.btn.primary', { disabled: busy, onclick: (e) => installQueue(i, e.currentTarget) }, icon('play', 16), busy ? 'Ставлю…' : `Установить всё (${items.length})`),
  );
}

async function installQueue(i, btn) {
  btn.disabled = true;
  btn.textContent = 'Ставлю…';
  const items = [...queue.items.values()];
  const r = await act(() => call('installMany', i.id, items));
  if (r) {
    for (const it of items) if (!r.failed.some((f) => f.title === it.title)) queue.items.delete(it.projectId);
    toast(`Установлено: ${r.done.length}${r.extra.length ? ` (и ${r.extra.join(', ')} для шейдеров)` : ''}${r.failed.length ? `. Не встали: ${r.failed.map((f) => `${f.title} — ${f.error}`).join('; ')}` : ''}`, r.failed.length > 0);
  }
  render();
}

// ---------- модпаки и новые экземпляры ----------
async function installed(promise) {
  toast('Устанавливаю модпак…');
  const inst = await act(() => promise);
  if (!inst) return;
  toast(`«${inst.name}» готов`);
  await refresh();
  select(inst.id);
}

// Сборка целиком из другого лаунчера: моды, настройки, миры, ресурспаки — новым экземпляром
async function importInstanceDialog() {
  dialog('Перенос сборки из другого лаунчера', h('p.muted', {}, 'Ищу сборки на компьютере…'), [closeBtn()]);
  const list = (await act(() => call('instanceSources'))) ?? [];
  if (!dlg.open) return;
  if (!list.length) {
    return dialog('Перенос сборки из другого лаунчера',
      h('p.muted', {}, 'Сборок не нашлось. Ищу в Prism Launcher, MultiMC, FreesmLauncher, ATLauncher, CurseForge, FTB App, Modrinth App и Technic. Если сборка есть только файлом — нажми «Импорт файла».'),
      [closeBtn('Понятно'), h('button.btn.primary', { onclick: () => (dlg.close(), importArchiveFile()) }, 'Импорт файла')]);
  }
  dlg.classList.add('wide');
  const go = (s, btn) => act(async () => {
    btn.disabled = true;
    btn.textContent = 'Переношу…';
    const inst = await call('importInstance', s.index);
    dlg.close();
    toast(`«${inst.name}» перенесена: моды, настройки и миры. Игру и загрузчик лаунчер скачает при первом запуске.`);
    await refresh();
    select(inst.id);
  }).finally(() => btn.isConnected && (btn.disabled = false));
  dialog('Перенос сборки из другого лаунчера',
    h('div.stack', {},
      h('p.muted', {}, 'Сборка станет отдельным экземпляром: переносятся моды, настройки модов, миры, ресурспаки, шейдеры и скриншоты. В старом лаунчере ничего не удаляется.'),
      h('div.rows.scroll', {}, list.map((s) => h('div.row', {},
        h('div.tile', {}, s.name[0]?.toUpperCase() ?? '?'),
        h('div.body', {}, h('b', {}, s.name), h('span', {}, `${s.launcher} · Minecraft ${s.mc} · ${s.loader ? `${LOADER[s.loader.type] ?? s.loader.type} ${s.loader.version ?? ''}` : 'Vanilla'} · модов: ${s.mods}`)),
        h('button.btn.primary', { onclick: (e) => go(s, e.currentTarget) }, 'Перенести'),
      ))),
    ),
    [closeBtn('Закрыть')]);
}

async function importArchiveFile() {
  toast('Выбери файл сборки: .mrpack (Modrinth), .zip (CurseForge, Prism, MultiMC)');
  const r = await act(() => call('importArchive'));
  if (!r?.inst) return;
  toast(`«${r.inst.name}» готова${r.failed.length ? `. Не скачались моды CurseForge: ${r.failed.length} — поставь их вручную` : ''}`, r.failed.length > 0);
  await refresh();
  select(r.inst.id);
}

function exportDialog(i) {
  const worlds = h('input', { type: 'checkbox' });
  const run = (format, btn) => act(async () => {
    btn.disabled = true;
    const r = await call('exportInstance', i.id, format, worlds.checked);
    if (!r) return;
    dlg.close();
    toast(format === 'prism' ? 'Готово — архив для Prism/MultiMC открыт в папке' : `Готово: модов по ссылкам Modrinth — ${r.linked}, внутри архива — ${r.packed}`);
  }).finally(() => btn.isConnected && (btn.disabled = false));
  dialog(`Экспорт «${i.name}»`,
    h('div.stack', {},
      h('p.muted', {}, 'Файл можно отправить другу или открыть в другом лаунчере.'),
      h('label.check', {}, worlds, 'Положить и миры (файл станет больше)'),
    ),
    [
      closeBtn(),
      h('button.btn', { onclick: (e) => run('prism', e.currentTarget) }, 'Prism / MultiMC (.zip)'),
      h('button.btn.primary', { onclick: (e) => run('mrpack', e.currentTarget) }, 'Modrinth (.mrpack)'),
    ]);
}

function viewPacks() {
  const controls = [
    h('button.btn', { onclick: importInstanceDialog }, icon('folder', 16), 'Из другого лаунчера'),
    h('button.btn', { onclick: importArchiveFile }, 'Импорт файла'),
    h('button.btn.primary', { onclick: newInstance }, icon('plus', 16), 'Пустой экземпляр'),
  ];
  searchPanel('Модпаки', 'Готовые сборки с Modrinth ставятся отдельным экземпляром. Поддерживаются Fabric, Quilt, NeoForge и Forge.', controls,
    (query, offset) => call('search', { query, offset, sort: browse.sort, category: browse.category, type: 'modpack' }),
    (hit) => {
      const btn = h('button.btn', { onclick: () => ((btn.disabled = true), installed(call('installModpack', hit.id)).finally(() => (btn.disabled = false))) }, 'Установить');
      return btn;
    });
}

async function newInstance() {
  const versions = await act(() => call('versions'));
  if (!versions) return;
  const name = h('input', { type: 'text', required: true, maxLength: 40, placeholder: 'Моя сборка' });
  const version = h('select');
  const snapshots = h('input', { type: 'checkbox' });
  const fill = () => version.replaceChildren(...versions.filter((v) => snapshots.checked || v.type === 'release').map((v) => h('option', { value: v.id }, v.id)));
  snapshots.addEventListener('change', fill);
  fill();
  const loader = h('select', {}, h('option', { value: 'fabric' }, 'Fabric — лёгкий, большинство новых модов'), h('option', { value: 'neoforge' }, 'NeoForge — большие моды для новых версий'), h('option', { value: 'forge' }, 'Forge — классика, много старых модов'), h('option', { value: 'quilt' }, 'Quilt — совместим с модами Fabric'), h('option', { value: 'vanilla' }, 'Vanilla — без модов'));
  const submit = h('button.btn.primary', { type: 'submit' }, 'Создать');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      const inst = await act(() => call('createInstance', { name: name.value, mc: version.value, type: loader.value }));
      submit.disabled = false;
      if (!inst) return;
      dlg.close();
      await refresh();
      select(inst.id);
    },
  },
    h('h3', {}, 'Новый экземпляр'),
    h('label.field', {}, 'Название', name),
    h('label.field', {}, 'Версия Minecraft', version),
    h('label.check', {}, snapshots, 'Показывать снапшоты и старые версии'),
    h('label.field', {}, 'Загрузчик модов', loader),
    h('p.muted', {}, 'Моды для разных загрузчиков несовместимы между собой. Forge и NeoForge при первом запуске собираются пару минут.'),
    h('div.actions', {}, closeBtn(), submit),
  );
  dlg.replaceChildren(form);
  dlg.showModal();
}

// ---------- разработка: превью будущих обновлений, ивенты ----------
const postDate = (p) => (p.date ? new Date(p.date).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '');
function media(m, cls = '') {
  return m.type === 'video'
    ? h(`video${cls}`, { src: m.src, muted: true, loop: true, autoplay: true, playsInline: true, controls: !cls, preload: 'metadata' })
    : h(`img${cls}`, { src: m.src, alt: '', loading: 'lazy' });
}

function viewDev() {
  const posts = devlog?.posts ?? [];
  if (posts.length) store.set('devlog-read', posts[0].id); // открыл вкладку — всё прочитано
  queueMicrotask(renderTop);
  const [top, ...rest] = posts;
  const card = (p, big) =>
    h(`article.post.glass${big ? '.big' : ''}`, { tabIndex: 0, role: 'button', onclick: () => openPost(p), onkeydown: (e) => e.key === 'Enter' && openPost(p) },
      p.media[0] ? h('div.post-media', {}, media(p.media[0], '.cover'), p.media.length > 1 && h('span.chip.count', {}, `+${p.media.length - 1}`)) : h('div.post-media.empty-media', {}, h('img', { src: 'assets/sz.webp', alt: '' })),
      h('div.post-body', {},
        h('div.chips', {}, h(`span.chip.tag-${p.tag}`, {}, DEV_TAGS[p.tag]), p.date && h('span.muted', {}, postDate(p))),
        h('h3', {}, p.title),
        p.text && h('p.post-text', {}, p.text),
        h('span.read-more', {}, 'Читать полностью →'),
      ));
  fill(view,
    h('div.panel-head', {}, h('h2', {}, 'Разработка'), h('button.btn', { onclick: () => act(async () => ((devlog = await call('devlog')), render(), toast('Лента обновлена'))) }, icon('refresh', 16), 'Обновить')),
    h('p.sub', {}, 'Что готовят админы: превью будущих обновлений, ивенты и новости сервера.'),
    !devlog && h('div.empty', {}, 'Загружаю…'),
    devlog && !posts.length && h('section.panel.glass', {}, h('div.empty', {}, 'Постов пока нет. Когда админы расскажут о будущих обновлениях, они появятся здесь — и придёт уведомление.')),
    top && card(top, true),
    rest.length > 0 && h('div.posts', {}, rest.map((p) => card(p))),
  );
  if (!devlog) call('devlog').then((d) => ((devlog = d), tab === 'dev' && render()), (e) => tab === 'dev' && fill(view, h('h2', {}, 'Разработка'), h('div.empty', {}, `Не удалось загрузить ленту: ${e.message}`)));
}

// Пост целиком: текст сразу под заголовком, картинки и видео ниже; текст можно выделять и копировать
function openPost(p) {
  dlg.classList.add('wide');
  dialog(p.title,
    h('div.post-full', { tabIndex: -1 },
      h('div.chips', {}, h(`span.chip.tag-${p.tag}`, {}, DEV_TAGS[p.tag]), p.date && h('span.muted', {}, postDate(p))),
      p.text ? h('div.post-article', {}, p.text) : h('p.muted', {}, 'Без текста.'),
      p.media.length > 0 && h('div.post-gallery', {}, p.media.map((m) => media(m))),
    ),
    [h('button.btn', { onclick: () => (navigator.clipboard.writeText(`${p.title}

${p.text}`), toast('Текст поста скопирован')) }, 'Скопировать текст'), closeBtn('Закрыть')]);
}

// ---------- аккаунты ----------
function viewAccounts() {
  const sel = S.config.selected;
  view.replaceChildren(
    h('div.panel-head', {}, h('h2', {}, 'Аккаунты'), h('button.btn.primary', { onclick: addAccount }, icon('plus', 16), 'Добавить аккаунт')),
    h('p.sub', {}, 'Можно добавить несколько и переключаться. Токены хранятся зашифрованными на этом компьютере.'),
    h('div.cards', {},
      h('section.card.glass', {}, h('h3', {}, 'Ely.by'), h('p', {}, 'Бесплатный аккаунт со скинами. Нужен для входа на наш сервер без лицензии.'), h('button.btn.primary', { onclick: () => loginEly() }, 'Войти')),
      h('section.card.glass', {}, h('h3', {}, 'Офлайн'), h('p', {}, 'Только ник. Для одиночной игры и серверов без проверки аккаунта.'), h('button.btn.primary', { onclick: loginOffline }, 'Добавить')),
    ),
    h('section.panel.glass', {},
      S.accounts.length
        ? h('div.rows', {}, S.accounts.map((a) =>
            h('div.row', {},
              avatar(a),
              h('div.body', {}, h('b', {}, a.name), h('span', {}, accountLabel(a))),
              a.id === sel ? h('span.chip.hot', {}, h('i.dot.ok'), 'Активен') : h('button.btn', { onclick: () => act(() => call('setSettings', { selected: a.id })).then(refresh) }, 'Выбрать'),
              h('button.ghost-btn', { title: 'Выйти из аккаунта', 'aria-label': `Удалить аккаунт ${a.name}`, onclick: () => act(() => call('removeAccount', a.id)).then(refresh) }, icon('trash')),
            )))
        : h('div.empty', {}, 'Аккаунтов пока нет — выбери способ входа выше.'),
    ),
  );
}

function loginOffline() {
  const name = h('input', { type: 'text', required: true, minLength: 3, maxLength: 16, pattern: '[A-Za-z0-9_]+', placeholder: 'Ник латиницей' });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (await act(() => call('addOffline', name.value))) (dlg.close(), refresh());
    },
  }, h('h3', {}, 'Офлайн-аккаунт'), h('label.field', {}, 'Ник (3–16 символов: латиница, цифры, _)', name), h('div.actions', {}, closeBtn(), h('button.btn.primary', { type: 'submit' }, 'Добавить')));
  dlg.replaceChildren(form);
  dlg.showModal();
}

function loginCustom() {
  const server = h('input', { type: 'text', required: true, placeholder: 'например, littleskin.cn' });
  const login = h('input', { type: 'text', required: true, placeholder: 'Логин или e-mail', autocomplete: 'username' });
  const password = h('input', { type: 'password', required: true, autocomplete: 'current-password' });
  const submit = h('button.btn.primary', { type: 'submit' }, 'Войти');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      if (await act(() => call('addCustom', server.value, login.value.trim(), password.value))) (dlg.close(), refresh());
      submit.disabled = false;
    },
  },
    h('h3', {}, 'Свой сервер авторизации'),
    h('label.field', {}, 'Адрес сервера', server),
    h('label.field', {}, 'Логин', login),
    h('label.field', {}, 'Пароль', password),
    h('p.muted', {}, 'Подходит любой сервер, который поддерживает authlib-injector. Пароль уйдёт только на указанный адрес — вводи его лишь для серверов, которым доверяешь.'),
    h('div.actions', {}, closeBtn(), submit),
  );
  dlg.replaceChildren(form);
  dlg.showModal();
}

function loginEly(needTotp) {
  const login = h('input', { type: 'text', required: true, placeholder: 'Ник или e-mail', autocomplete: 'username' });
  const password = h('input', { type: 'password', required: true, autocomplete: 'current-password' });
  const totp = h('input', { type: 'text', inputMode: 'numeric', maxLength: 6, placeholder: '6 цифр из приложения' });
  const totpField = h('label.field', { hidden: !needTotp }, 'Код двухфакторной защиты', totp);
  const submit = h('button.btn.primary', { type: 'submit' }, 'Войти');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      try {
        await call('addEly', login.value.trim(), password.value, totp.value.trim() || undefined);
        dlg.close();
        refresh();
      } catch (err) {
        toast(err.message, true);
        if (err.message.includes('двухфакторной')) (totpField.hidden = false), totp.focus();
      }
      submit.disabled = false;
    },
  },
    h('h3', {}, 'Вход через Ely.by'),
    h('label.field', {}, 'Логин', login),
    h('label.field', {}, 'Пароль', password),
    totpField,
    h('p.muted', {}, 'Пароль уходит только на ely.by и нигде не сохраняется — лаунчер хранит лишь выданный токен.'),
    h('div.actions', {}, h('button.link', { type: 'button', onclick: () => act(() => call('openExternal', 'https://account.ely.by/register')) }, 'Регистрация'), closeBtn(), submit),
  );
  dlg.replaceChildren(form);
  dlg.showModal();
}

// ---------- настройки ----------
let settingsTab = 'game';
// Найденные Java: выбрать одну из списка
async function javaFinder(input, set) {
  dialog('Поиск Java', h('p.muted', {}, 'Ищу Java на компьютере…'), [closeBtn()]);
  const list = (await act(() => call('findJavas'))) ?? [];
  if (!dlg.open) return;
  dlg.classList.add('wide');
  dialog('Найденные Java',
    list.length ? h('div.rows.scroll', {}, list.map((j) => h('div.row', {},
      h('span.chip.hot', {}, `Java ${j.major ?? '?'}`),
      h('div.body', {}, h('b', {}, [j.version || t('Версия неизвестна'), j.vendor, j.architecture].filter(Boolean).join(' · ')), h('span.wrap', {}, `${j.source} · ${j.path}`)),
      h('button.btn', { onclick: () => ((input.value = j.path), set({ javaPath: j.path }), dlg.close(), toast(`Выбрана Java ${j.major ?? ''}`)) }, 'Выбрать'),
      j.source === 'ShizoLauncher' && h('button.btn.danger', { onclick: () => confirmDialog('Удалить установку Java?', j.path, 'В корзину', async () => {
        await call('removeManagedJava', j.path);
        toast('Установка Java перемещена в корзину');
      }) }, 'В корзину'),
    ))) : h('p.muted', {}, 'Java не нашлась. Ничего страшного: с включённой автозагрузкой лаунчер скачает нужную сам.'),
    [closeBtn('Закрыть')]);
}

async function javaDownload() {
  const list = (await act(() => call('versions'))) ?? [];
  const release = h('select', {}, list.filter((v) => v.type === 'release').map((v) => h('option', { value: v.id }, v.id)));
  if (!release.options.length) return;
  const download = h('button.btn.primary', { onclick: () => act(async () => {
    download.disabled = true;
    try {
      await call('installJava', release.value);
      dlg.close();
      toast('Java установлена');
    } finally { download.disabled = false; }
  }) }, 'Скачать Java');
  dialog('Скачать Java', h('label.field', {}, 'Версия Minecraft', release), [closeBtn(), download]);
}

const SETTINGS_TABS = [['game', 'Игра'], ['java', 'Java и память'], ['look', 'Оформление'], ['launch', 'Запуск и обновления'], ['tasks', 'Задания и консоль'], ['commands', 'Команды и окружение'], ['files', 'Папки и файлы'], ['proxy', 'Прокси'], ['services', 'Службы'], ['extensions', 'Спецвозможности'], ['notify', 'Уведомления и трей'], ['diag', 'Диагностика'], ['about', 'О лаунчере']];
// Какой раздел к какой вкладке относится — по заголовку панели
const SETTINGS_OF = { 'Игра': 'game', 'Установка Java': 'java', 'Память': 'java', 'Аргументы Java': 'java', 'Скрытые предупреждения': 'diag', 'Оформление': 'look', 'Интерфейс': 'look', 'Запуск и обновления': 'launch', 'Фоновая работа и уведомления': 'notify', 'Диагностика и кэш': 'diag', 'Поддержать лаунчер': 'about', 'Данные': 'about', 'О лаунчере': 'about' };
Object.assign(SETTINGS_OF, { 'Задания и консоль': 'tasks', 'Команды и окружение': 'commands', 'Нативные библиотеки': 'commands', 'Папки и файлы': 'files', 'Прокси': 'proxy', 'Службы': 'services', 'Инструменты': 'services', ShizoMulti: 'extensions' });

function viewSettings() {
  const cfg = S.config;
  const windows = S.platform === 'win32';
  const set = (patch) => act(async () => (await call('setSettings', patch), (S = await call('state')), renderSide()));
  const memLabel = h('b', {}, `${cfg.memory} МБ`);
  const memory = h('input', { type: 'range', min: 1024, max: Math.max(2048, S.totalMem - 1024), step: 256, value: cfg.memory, 'aria-label': 'Память для игры', oninput: (e) => (memLabel.textContent = `${e.target.value} МБ`), onchange: (e) => set({ memory: Number(e.target.value) }) });
  const text = (key, placeholder) => h('input', { type: 'text', value: cfg[key] ?? '', placeholder, onchange: (e) => set({ [key]: e.target.value.trim() }).then(loadRemote) });
  const restyle = (patch) => act(async () => (await call('setSettings', patch), await refresh()));
  const flag = (key, label) => h('label.check', {}, h('input', { type: 'checkbox', checked: !!cfg[key], onchange: (e) => set({ [key]: e.target.checked }) }), label);
  const numberSetting = (key, label, min, max) => h('label.field', {}, label, h('input', { type: 'number', min, max, value: cfg[key], onchange: (e) => {
    if (e.target.checkValidity() && e.target.value !== '') set({ [key]: Number(e.target.value) });
  } }));
  const textSetting = (key, label) => h('label.field', {}, label, h('input', { value: cfg[key] ?? '', spellcheck: false, onchange: (e) => set({ [key]: e.target.value.trim() }) }));
  const proxyMode = h('select', {}, option({ system: 'Системный', direct: 'Без прокси', http: 'HTTP', socks5: 'SOCKS5' }, cfg.proxyMode));
  const proxyHost = h('input', { value: cfg.proxyHost, placeholder: '127.0.0.1' });
  const proxyPort = h('input', { type: 'number', min: 1, max: 65535, value: cfg.proxyPort });
  const proxyUser = h('input', { autocomplete: 'off' });
  const proxyPassword = h('input', { type: 'password', autocomplete: 'new-password' });
  // Пока тянешь ползунок — меняется только картинка, настройка сохранится, когда отпустишь
  const preview = (patch, input) => (Object.assign(S.config, patch), applyStyle(), (input.parentElement.firstChild.textContent = 'bgBlur' in patch ? `Размытие фона: ${patch.bgBlur} px` : `Затемнение фона: ${patch.bgDim}%`));
  const runCheckup = async () => {
    const box = $('#checkup');
    box.replaceChildren(h('div.empty', {}, 'Проверяю…'));
    const items = (await act(() => call('checkup'))) ?? [];
    if (!box.isConnected) return;
    const bad = items.filter((x) => !x.ok).length;
    box.replaceChildren(
      h('div.row', {}, h(`i.dot.${bad ? 'bad' : 'ok'}`), h('div.body', {}, h('b', {}, bad ? `Найдено проблем: ${bad}` : 'Всё в порядке'))),
      ...items.sort((a, b) => a.ok - b.ok).map((x) => h('div.row', {}, h(`i.dot.${x.ok ? 'ok' : 'bad'}`), h('div.body', {}, h('b', {}, x.name), h('span', {}, x.text)))),
    );
  };
  const java = text('javaPath', 'Пусто — лаунчер сам скачает нужную Java');
  view.replaceChildren(
    h('div.panel-head', {}, h('h2', {}, 'Настройки'), h('button.btn', { onclick: () => confirmDialog('Сбросить настройки?', 'Память, вид, фон, уведомления и остальные настройки вернутся к начальным. Аккаунты, сборки и миры не тронутся.', 'Сбросить', async () => { await call('resetSettings'); toast('Настройки сброшены'); await refresh(); }) }, icon('refresh', 16), 'Сбросить всё')),
    h('nav.settings-nav.glass', { 'aria-label': 'Разделы настроек' }, [
      ['Лаунчер', ['look', 'launch', 'notify', 'about']],
      ['Minecraft', ['game', 'java', 'commands', 'files']],
      ['Сеть и инструменты', ['tasks', 'proxy', 'services', 'extensions', 'diag']],
    ].map(([group, ids]) => h('div.settings-group', {}, h('span', {}, group), ids.map((id) => {
      const label = SETTINGS_TABS.find(([key]) => key === id)[1];
      return h(`button.settings-link${settingsTab === id ? '.on' : ''}`, { 'aria-pressed': String(settingsTab === id), onclick: () => ((settingsTab = id), viewSettings(), (view.scrollTop = 0)) }, label);
    })))),
    h('section.panel.glass', {},
      h('h3', {}, 'О лаунчере'),
      h('div.about', {},
        h('img', { src: 'assets/icon.png', alt: '' }),
        h('div', {}, h('b', {}, `ShizoLauncher ${S.version}`), windows && h('span.muted', {}, update ? `Доступна версия ${update.version}` : 'Последняя версия')),
        windows && h('button.btn', { onclick: manualUpdateCheck }, icon('refresh', 16), 'Проверить обновления'),
      ),
      h('div.actions', {},
        h('button.btn', { onclick: () => act(() => call('openExternal', `https://github.com/${S.config.updateRepo}/releases`)) }, 'Что нового в версиях'),
        h('button.btn', { onclick: () => act(() => call('openExternal', `https://github.com/${S.config.updateRepo}`)) }, 'Исходный код'),
      ),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Запуск и обновления'),
      h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.splash !== false, onchange: (e) => set({ splash: e.target.checked }) }), 'Окно загрузки при запуске'),
      windows ? [
      h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.autoUpdate !== false, onchange: (e) => set({ autoUpdate: e.target.checked }) }), 'Обновлять лаунчер автоматически при запуске — как Discord'),
      h('p.muted', {}, 'Окно загрузки проверяет новую версию, скачивает и ставит её, а потом открывает лаунчер. Без окна загрузки обновление предложит кнопка «Обновление» наверху.'),
      flag('launcherChecks', 'Проверять обновления лаунчера в фоне'),
      numberSetting('launcherUpdateMinutes', 'Интервал проверки, мин', 5, 10080),
      h('div.actions', {},
        h('button.btn', { onclick: () => act(async () => {
          if (await call('importLauncherUpdatePolicy')) {
            update = null;
            renderTop();
            toast('Тестовая очередь загружена');
          }
        }) }, 'Импортировать тестовую очередь'),
        h('button.btn', { onclick: () => act(async () => {
          await call('removeLauncherUpdatePolicy');
          update = null;
          renderTop();
          toast('Тестовая очередь сброшена');
        }) }, 'Сбросить тестовую очередь'),
      ),
      h('p.muted', {}, 'Тестовый файл из админки действует только на этом компьютере и имеет приоритет над общей очередью.'),
      ] : h('p.muted', {}, 'На Linux лаунчер обновляется установкой нового пакета.'),
      h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.bgUpdate !== false, onchange: (e) => set({ bgUpdate: e.target.checked }) }), 'Обновлять сборку сервера в фоне, пока лаунчер открыт'),
      h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.modCheck !== false, onchange: (e) => set({ modCheck: e.target.checked }) }), 'Проверять моды перед запуском игры'),
      h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.discordPresence !== false, onchange: (e) => set({ discordPresence: e.target.checked }) }), 'Показывать в Discord, что я играю'),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Установка Java'),
      h('label.field', {}, 'Исполняемый файл Java', java),
      h('div.actions', {},
        h('button.btn', { onclick: () => javaFinder(java, set) }, icon('search', 16), 'Найти'),
        h('button.btn', { onclick: async () => { const p = await act(() => call('pickJava')); if (p) (java.value = p), set({ javaPath: p }); } }, 'Обзор…'),
        h('button.btn', { onclick: javaDownload }, 'Скачать Java'),
        h('button.btn', { disabled: !cfg.javaPath, onclick: () => act(async () => dialog('Версия Java', h('pre', {}, await call('testJava')), [closeBtn('Закрыть')])) }, 'Проверить Java'),
        cfg.javaPath && h('button.btn', { onclick: () => ((java.value = ''), set({ javaPath: '' })) }, 'Подбирать автоматически'),
      ),
      h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.autoJava !== false, onchange: (e) => set({ autoJava: e.target.checked }) }), 'Автозагрузка Java от Mojang — нужная версия под каждую версию игры'),
      h('p.muted', {}, 'Пустое поле — лаунчер сам скачает и подберёт Java. Свою указывай, только если знаешь зачем: Minecraft 1.20.5 и новее нужна Java 21, 1.18–1.20.4 — Java 17.'),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Память'),
      h('div.form', {},
        h('label.field', {}, 'Минимум (-Xms), МБ', h('input', { type: 'number', min: 256, max: S.totalMem, step: 256, value: cfg.minMemory ?? 512, onchange: (e) => set({ minMemory: Math.max(256, Number(e.target.value) || 512) }) })),
        h('label.field', {}, 'Максимум (-Xmx), МБ', h('input', { type: 'number', min: 1024, max: S.totalMem, step: 256, value: cfg.memory, onchange: (e) => set({ memory: Math.max(1024, Number(e.target.value) || 4096) }).then(() => viewSettings()) })),
      ),
      h('label.field', {}, h('span', {}, 'Ползунком: ', memLabel, ` из ${S.totalMem} МБ на компьютере`), memory),
      h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.warnLowMemory !== false, onchange: (e) => set({ warnLowMemory: e.target.checked }) }), 'Предупреждать при недостатке свободной памяти'),
      h('div.actions', {},
        h('button.btn.primary', { onclick: () => act(async () => { const t = await call('tune'); toast(`Подобрано: ${t.memory} МБ из ${t.total} МБ, флаги G1 для ${t.cpus} ядер`); await refresh(); }) }, icon('wand', 16), 'Подобрать под мой компьютер'),
      ),
      h('p.muted', {}, 'PermGen не нужен: его убрали ещё в Java 8, современные версии игры его не используют.'),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Аргументы Java'),
      h('textarea.args', { rows: 5, value: cfg.jvmArgs ?? '', placeholder: 'Например: -XX:+UseZGC -XX:+ZGenerational', spellcheck: false, onchange: (e) => set({ jvmArgs: e.target.value.trim() }) }),
      h('p.muted', {}, 'По одному или через пробел. Неверный аргумент не даст игре запуститься — если так вышло, очисти поле.'),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Игра'),
      h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.autoJoin, onchange: (e) => set({ autoJoin: e.target.checked }) }), 'Сразу заходить на сервер при запуске сборки'),
      h('div.form', {},
        h('label.field', {}, 'Когда игра запущена', h('select', { onchange: (e) => set({ onLaunch: e.target.value }) }, option({ keep: 'Лаунчер остаётся открытым', minimize: 'Свернуть лаунчер', hide: 'Спрятать в трей, вернуть после игры' }, cfg.onLaunch))),
        h('label.field', {}, 'Окно игры', h('select', { onchange: (e) => { const [w, hh] = e.target.value.split('x').map(Number); set({ gameWidth: w || 0, gameHeight: hh || 0 }); } }, option({ '0x0': 'Как решит игра', '854x480': '854 × 480', '1280x720': '1280 × 720', '1600x900': '1600 × 900', '1920x1080': '1920 × 1080', '2560x1440': '2560 × 1440' }, `${cfg.gameWidth || 0}x${cfg.gameHeight || 0}`))),
      ),
      h('label.check', {}, h('input', { type: 'checkbox', checked: !!cfg.gameFullscreen, onchange: (e) => set({ gameFullscreen: e.target.checked }) }), 'Запускать игру на весь экран'),
      h('div.form', {}, numberSetting('gameWidth', 'Ширина окна, пиксели', 0, 16384), numberSetting('gameHeight', 'Высота окна, пиксели', 0, 16384)),
      flag('exitAfterGame', 'Закрывать лаунчер после игры'),
      flag('copyGameScreenshots', 'Копировать снимки Minecraft в буфер обмена'),
      flag('trackPlayTime', 'Записывать время игры'),
      flag('showPlayTime', 'Показывать время игры'),
      flag('showTotalPlayTime', 'Показывать общее время игры'),
      flag('hoursOnly', 'Показывать время только в часах'),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Задания и консоль'),
      h('div.form', {},
        numberSetting('maxJobs', 'Параллельные задачи', 1, 32),
        numberSetting('downloadThreads', 'Потоки загрузки', 1, 32),
        numberSetting('downloadAttempts', 'Попытки загрузки', 1, 10),
        numberSetting('httpTimeout', 'Ожидание ответа HTTP, сек', 5, 600),
        numberSetting('logLines', 'Максимум строк консоли', 100, 100000),
      ),
      flag('stopFullLog', 'Не добавлять новые строки после заполнения консоли'),
      flag('consoleStart', 'Открывать консоль при запуске игры'),
      flag('consoleCrash', 'Открывать консоль при сбое'),
      flag('consoleClose', 'Закрывать консоль после успешного выхода'),
      flag('autoDependencies', 'Устанавливать зависимости модов автоматически'),
      flag('trackModMetadata', 'Показывать сведения о модах с Modrinth'),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Команды и окружение'),
      textSetting('preLaunch', 'Предстартовая команда'),
      textSetting('gameWrapper', 'Команда-обёртка'),
      textSetting('postExit', 'Команда после выхода'),
      h('label.field', {}, 'Переменные окружения', h('textarea.args', { value: cfg.gameEnvironment, rows: 5, placeholder: 'KEY=value', spellcheck: false, onchange: (e) => set({ gameEnvironment: e.target.value }) })),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Нативные библиотеки'),
      textSetting('glfwPath', 'Путь к GLFW'),
      textSetting('openalPath', 'Путь к OpenAL'),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Папки и файлы'),
      h('p.muted', {}, 'Смена папки не переносит файлы. Чтобы снова увидеть старые сборки, верни предыдущую папку.'),
      ...[['instances', 'Сборки'], ['runtimes', 'Автозагрузка Java'], ['skins', 'Локальные скины'], ['icons', 'Исходники иконок'], ['mods', 'Локальные файлы модов'], ['downloads', 'Загрузки']].map(([key, title]) =>
        h('div.row', {}, h('div.body', {}, h('b', {}, title), h('span.wrap', {}, S.directories[key])),
          h('button.btn', { onclick: () => act(async () => { if (await call('pickLocation', key)) await refresh(); }) }, 'Обзор…'))),
      h('button.btn', { onclick: () => act(async () => { await call('resetLocations'); await refresh(); }) }, 'Вернуть стандартные папки'),
      flag('validateLocalMods', 'Проверять метаданные локальных JAR перед импортом'),
      flag('moveLocalMods', 'Перемещать исходные JAR в корзину после копирования'),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Прокси'),
      h('p.muted', {}, 'Эта настройка применяется к сетевым запросам лаунчера.'),
      h('div.form', {}, h('label.field', {}, 'Тип прокси', proxyMode), h('label.field', {}, 'Адрес', proxyHost), h('label.field', {}, 'Порт', proxyPort)),
      textSetting('userAgent', 'User Agent'),
      h('button.btn.primary', { onclick: () => set({ proxyMode: proxyMode.value, proxyHost: proxyHost.value.trim(), proxyPort: Number(proxyPort.value) }) }, 'Сохранить'),
      h('div.form', {}, h('label.field', {}, 'Пользователь HTTP-прокси', proxyUser), h('label.field', {}, 'Пароль HTTP-прокси', proxyPassword)),
      h('div.actions', {},
        h('button.btn', { onclick: () => act(async () => {
          await call('setSettings', { proxyMode: proxyMode.value, proxyHost: proxyHost.value.trim(), proxyPort: Number(proxyPort.value) });
          await call('saveProxyCredentials', proxyUser.value, proxyPassword.value);
          await refresh();
        }) }, 'Сохранить доступ к прокси'),
        S.proxyCredentials && h('button.btn', { onclick: () => act(async () => {
          await call('saveProxyCredentials', '', '');
          await refresh();
        }) }, 'Удалить сохранённый пароль'),
      ),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'ShizoMulti'),
      flag('multiEnabled', 'Включить совместную игру'),
      textSetting('multiRelay', 'HTTPS-адрес ретранслятора'),
      h('div.actions', {},
        h('button.btn', { onclick: multiDialog }, 'Открыть ShizoMulti'),
        h('button.btn', { onclick: () => act(async () => { if (await call('exportMultiRelay')) toast('Комплект VPS сохранён'); }) }, 'Скачать комплект для VPS'),
        h('button.btn', { onclick: () => act(async () => { await call('checkMultiRelay', S.config.multiRelay); toast('Ретранслятор доступен'); }) }, 'Проверить адрес'),
      ),
      h('p.muted', {}, 'Распакуй комплект на своём VPS, запусти сервер по инструкции из архива и укажи его HTTPS-адрес.'),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Службы'),
      textSetting('metadataUrl', 'HTTPS-адрес манифеста Minecraft'),
      textSetting('resourcesUrl', 'HTTPS-адрес ресурсов Minecraft'),
      h('label.field', {}, 'Отправка журналов', h('select', { onchange: (e) => set({ logService: e.target.value }) }, option({ off: 'Отключена', mclogs: 'mclo.gs' }, cfg.logService))),
      textSetting('logServiceUrl', 'HTTPS-адрес сервиса журналов'),
      h('p.muted', {}, 'Пустые поля используют серверы Mojang. Изменяй адреса только для доверенных источников.'),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Инструменты'),
      ...[['textEditor', 'Текстовый редактор'], ['worldEditor', 'Редактор мира'], ['profiler', 'Профайлер']].map(([key, label]) => h('div.row', {},
        h('div.body', {}, h('b', {}, label), h('span.wrap', {}, cfg[key] || 'Не настроен')),
        h('button.btn', { onclick: () => act(async () => { if (await call('pickTool', key)) await refresh(); }) }, 'Обзор…'),
        key !== 'worldEditor' && cfg[key] && h('button.btn', { onclick: () => act(() => call('openTool', key)) }, 'Открыть'),
      )),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Оформление'),
      h('div.form', {},
        h('label.field', {}, 'Порядок сборок', h('select', { onchange: (e) => restyle({ sortBy: e.target.value }) }, option(SORT_BY, cfg.sortBy))),
      ),
      h('div.form', {},
        h('label.field', {}, 'Масштаб интерфейса', h('select', { onchange: (e) => set({ uiScale: Number(e.target.value) }) }, option({ 80: '80 %', 90: '90 %', 100: '100 % — обычный', 110: '110 %', 125: '125 %', 150: '150 %' }, String(cfg.uiScale ?? 100)))),
        h('label.field', {}, 'Фон', h('select', { onchange: (e) => restyle({ liveBg: e.target.value === 'live' }) }, option({ live: 'Живой фон SHIZOSTAN', still: 'Неподвижный кадр — меньше нагрузки' }, cfg.liveBg === false ? 'still' : 'live'))),
      ),
      h('label.check', {}, h('input', { type: 'checkbox', checked: !!cfg.calm, onchange: (e) => restyle({ calm: e.target.checked }) }), 'Спокойный режим: без анимаций и живого фона — для слабых ПК'),
      h('label.field', {}, 'Язык', h('select', { onchange: (e) => restyle({ language: e.target.value }) }, option({ ru: 'Русский', en: 'English' }, cfg.language))),
      h('p.muted', {}, 'Встроенные оформления работают без загрузки. Выбери карточку, чтобы сразу примерить стиль.'),
      appearanceCards(cfg.uiMode, (id) => act(async () => {
          classicOpen = false;
          await call('setSettings', { uiMode: id });
          await refresh();
      })),
      h('div.actions', {},
        h('button.btn', { onclick: importInstanceDialog }, 'Перенести сборки из другого лаунчера'),
      ),
      h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.showServerPack !== false, onchange: (e) => restyle({ showServerPack: e.target.checked }) }), `Показывать сборку сервера ${cfg.serverName} в списке`),
      h('div.themes', {}, Object.entries(THEMES).map(([id, label]) => h(`button.theme.t-${id}${cfg.theme === id ? '.on' : ''}`, { 'aria-pressed': String(cfg.theme === id), onclick: () => restyle({ theme: id }) }, h('i'), label))),
      h('div.form', {},
        h('label.field', {}, 'Свой цвет кнопок', h('div.inline', {}, h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(cfg.accent) ? cfg.accent : '#f03fd0', onchange: (e) => restyle({ accent: e.target.value }) }), h('button.btn', { type: 'button', onclick: () => restyle({ accent: '' }) }, 'Как в теме'))),
        h('label.field', {}, 'Свой фон: картинка, GIF или видео', h('div.inline', {}, h('button.btn', { type: 'button', onclick: () => act(async () => (await call('pickBackground')) && refresh()) }, 'Выбрать файл…'), cfg.bgImage && h('button.btn', { type: 'button', onclick: () => restyle({ bgImage: '' }) }, 'Вернуть фон SHIZOSTAN'))),
        h('label.field', {}, `Размытие фона: ${cfg.bgBlur} px`, h('input', { type: 'range', min: 0, max: 40, value: cfg.bgBlur, disabled: !cfg.bgImage, oninput: (e) => preview({ bgBlur: Number(e.target.value) }, e.target), onchange: (e) => restyle({ bgBlur: Number(e.target.value) }) })),
        h('label.field', {}, `Затемнение фона: ${cfg.bgDim}%`, h('input', { type: 'range', min: 0, max: 90, value: cfg.bgDim, disabled: !cfg.bgImage, oninput: (e) => preview({ bgDim: Number(e.target.value) }, e.target), onchange: (e) => restyle({ bgDim: Number(e.target.value) }) })),
      ),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Фоновая работа и уведомления'),
      S.platform === 'win32' && h('label.check', {}, h('input', { type: 'checkbox', checked: !!cfg.autostart, onchange: (e) => set(e.target.checked ? { autostart: true, closeToTray: true } : { autostart: false }).then(() => viewSettings()) }), 'Запускать вместе с Windows — свёрнутым в трей'),
      h('label.check', {}, h('input', { type: 'checkbox', checked: !!cfg.closeToTray, onchange: (e) => set({ closeToTray: e.target.checked }) }), 'Крестик сворачивает лаунчер в трей, а не закрывает'),
      h('p.muted', {}, 'В трее лаунчер заранее докачивает обновления сборки и присылает уведомления. Закрыть совсем — правой кнопкой по значку в трее → «Выйти».'),
      h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.notifications !== false, onchange: (e) => set({ notifications: e.target.checked }).then(() => viewSettings()) }), h('b', {}, 'Уведомления')),
      h('div.notify-list', {},
        [['launcher', 'Обновления лаунчера'], ['pack', 'Обновления сборки сервера'], ['news', 'Новости и ивенты сервера'], ['devlog', 'Посты о разработке']].map(([k, label]) =>
          h('label.check', {}, h('input', { type: 'checkbox', disabled: cfg.notifications === false, checked: cfg.notify?.[k] !== false, onchange: (e) => set({ notify: { ...cfg.notify, [k]: e.target.checked } }).then(() => (cfg.notify = S.config.notify)) }), label)),
      ),
      h('div.actions', {}, h('button.btn', { disabled: cfg.notifications === false, onclick: () => act(() => call('testNotification')) }, icon('bell', 16), 'Показать пример уведомления')),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Диагностика и кэш'),
      h('div.actions', {},
        h('button.btn.primary', { onclick: runCheckup }, 'Проверить всё'),
        h('button.btn', { onclick: () => act(async () => { const r = await call('cleanCache'); toast(r.files ? `Удалено файлов: ${r.files}, освобождено ${mb(r.bytes)}` : 'Чистить нечего — кэш в порядке'); }) }, 'Очистить кэш'),
        h('label.check', {}, h('input', { type: 'checkbox', checked: cfg.autoClean, onchange: (e) => set({ autoClean: e.target.checked }) }), 'Чистить кэш при каждом запуске'),
      ),
      h('p.muted', {}, 'Чистка убирает недокачанные файлы, журналы игры старше недели и отчёты о вылетах старше месяца. Миры, моды, скриншоты и настройки не трогает.'),
      h('div.rows', { id: 'checkup' }),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Поддержать лаунчер'),
      h('p.muted', {}, 'Поддержка идёт не серверу, а лаунчеру: все деньги — на развитие ShizoLauncher.'),
      h('div.actions', {}, h('button.btn.primary', { onclick: supportDialog }, icon('heart', 16), 'Поддержать')),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Скрытые предупреждения'),
      h('p.muted', {}, cfg.modWarn === false ? 'Окно «Есть вероятность, что сборка не запустится» скрыто.' : 'Скрытых предупреждений нет.'),
      h('div.actions', {}, h('button.btn', { disabled: cfg.modWarn !== false, onclick: () => set({ modWarn: true }).then(() => (toast('Предупреждения снова будут показываться'), viewSettings())) }, 'Показывать снова')),
    ),
    h('section.panel.glass', {},
      h('h3', {}, 'Данные'),
      h('p.muted', { style: 'user-select:text' }, S.dataDir),
      h('div.actions', {}, h('button.btn', { onclick: () => act(() => call('openFolder')) }, icon('folder', 16), 'Открыть папку лаунчера')),
    ),
  );
  const labels = new Map(Object.entries(SETTINGS_OF).map(([label, section]) => [t(label), section]));
  const pages = Array.from(view.querySelectorAll(':scope > section.panel'));
  for (const sec of pages) sec.hidden = (labels.get(sec.querySelector('h3')?.textContent) ?? 'about') !== settingsTab;
  const nav = view.querySelector('.settings-nav');
  nav.replaceWith(h('div.settings-layout', {}, h('div.settings-slot'), h('div.settings-pages', {}, pages)));
  view.querySelector('.settings-slot').replaceWith(nav);
}

// ---------- события из главного процесса ----------
api.on('progress', (p) => {
  const upd = p.id === 'update' && $('#upd-status');
  if (upd && !p.done && p.totalBytes) upd.textContent = `Скачиваю: ${mb(p.bytes)} из ${mb(p.totalBytes)}`;
  if (p.done) {
    delete progress[p.id];
    S.busy = S.busy.filter((id) => id !== p.id);
    if (tab === 'home') render();
    else renderSide();
  } else {
    progress[p.id] = p;
    if (!S.busy.includes(p.id)) S.busy.push(p.id);
    paintProgress();
  }
});

api.on('game', (g) => {
  S.running = S.running.filter((id) => id !== g.id);
  const selected = tab === 'home' && cur()?.id === g.id;
  if (g.running) {
    S.running.push(g.id);
    if (selected && S.config.consoleStart) (classicOpen = true), (sub = 'console');
  } else if (!stopping.delete(g.id) && g.code && S.config.consoleCrash) {
    if (selected) (classicOpen = true), (sub = 'console');
    crashReport(g);
  } else if (selected && sub === 'console' && S.config.consoleClose) sub = 'overview';
  if (tab === 'home') render();
  else renderSide();
});

// Клик по уведомлению или пункту меню в трее
let pendingNavigation;
api.on('navigate', (request) => {
  if (!S?.config.setupComplete) pendingNavigation = request;
  else navigate(request);
});
function navigate({ tab: to, post, action, launch } = {}) {
  if (action === 'checkUpdate') return manualUpdateCheck();
  if (launch) {
    if (!entries().some((i) => i.id === launch)) return toast('Сборка из ярлыка не найдена — возможно, её удалили', true);
    return select(launch).then(() => !S.running.includes(launch) && !S.busy.includes(launch) && play(launch));
  }
  if (to === 'home') return select(S.packId);
  if (to) go(to);
  const p = post && devlog?.posts?.find((x) => x.id === post);
  if (p) openPost(p);
  else if (to === 'dev') call('devlog').then((d) => ((devlog = d), tab === 'dev' && render(), post && d.posts.find((x) => x.id === post) && openPost(d.posts.find((x) => x.id === post))), () => {});
}

// Автодиагностика: что нашлось в журнале упавшей игры и что с этим делать
function crashReport(g) {
  if (!g.problems?.length) return toast(`Игра завершилась с ошибкой (код ${g.code}). Подробности — во вкладке «Консоль».`, true);
  dlg.classList.add('wide');
  dialog('Игра вылетела — вот что случилось',
    h('div.rows', {}, g.problems.map((p, n) => h('div.row', {}, h('span.n', {}, String(n + 1).padStart(2, '0')), h('div.body', {}, h('b', {}, p.title), h('span.wrap', {}, p.fix), p.lines.map((l) => h('span.wrap.mono', {}, l)))))),
    [
      h('button.btn', { onclick: () => (navigator.clipboard.writeText((logs[g.id] ?? []).join('\n')), toast('Журнал в буфере обмена — можно отправить админу')) }, 'Скопировать журнал'),
      h('button.btn', { onclick: () => (dlg.close(), select(g.id).then(() => ((sub = 'console'), render()))) }, 'Открыть консоль'),
      closeBtn('Понятно'),
    ]);
}

api.on('log', ({ id, text }) => {
  const lines = (logs[id] ??= []);
  const limit = S?.config.logLines ?? 5000;
  const incoming = text.split(/\r?\n/).filter(Boolean);
  const fresh = S?.config.stopFullLog ? incoming.slice(0, Math.max(0, limit - lines.length)) : incoming;
  lines.push(...fresh);
  if (lines.length > limit) lines.splice(0, lines.length - limit);
  const pre = $('#console');
  if (pre?.dataset.id !== id) return;
  // Дописываем новые строки, а не перерисовываем всё: так не сбрасывается выделение текста
  const add = pre.dataset.full ? fresh.filter(lineShown) : fresh;
  if (add.length && !pre.querySelector(':scope > div:not(.muted)')) pre.replaceChildren();
  pre.append(...add.map(logLine));
  while (pre.childElementCount > Number(pre.dataset.lines)) pre.firstElementChild.remove();
  if (!pre.dataset.full || consoleView.follow) pre.scrollTop = pre.scrollHeight;
  const count = $('#log-count');
  if (count) count.textContent = `${lines.length} строк`;
});

// ---------- старт ----------
for (let n = 0; n < 70; n++) {
  const star = h('i.star');
  star.style.left = `${Math.random() * 100}%`;
  star.style.top = `${Math.random() * 70}%`;
  star.style.opacity = (0.15 + Math.random() * 0.6).toFixed(2);
  $('#sky').append(star);
}
document.addEventListener('visibilitychange', () => {
  const v = $('#bgvideo');
  if (document.hidden) v.pause();
  else if (v.getAttribute('src')) v.play().catch(() => {});
});
$('#add').append(icon('plus'));
$('#sort').append(icon('sort'));
$('#sort').addEventListener('click', () => {
  const keys = Object.keys(SORT_BY);
  const next = keys[(keys.indexOf(S.config.sortBy) + 1) % keys.length];
  S.config.sortBy = next;
  render();
  toast(`Сортировка: ${SORT_BY[next]}`);
  act(() => call('setSettings', { sortBy: next }));
});
$('#add').addEventListener('click', newInstance);
dlg.addEventListener('click', (e) => e.target === dlg && dlg.close()); // клик по затемнению закрывает
dlg.addEventListener('close', () => dlg.classList.remove('wide'));
appearanceSetup.addEventListener('cancel', (e) => e.preventDefault());

document.addEventListener('click', () => menuOpen && ((menuOpen = false), renderTop()));
document.addEventListener('keydown', (e) => e.key === 'Escape' && menuOpen && ((menuOpen = false), renderTop()));

const checkLauncherUpdate = () => call('checkUpdate').then((u) => ((update = u ?? null), renderTop(), u));
let updateCheckedAt = 0;
function scheduledUpdateCheck() {
  if (S?.platform !== 'win32' || !S.config.launcherChecks || Date.now() - updateCheckedAt < S.config.launcherUpdateMinutes * 60_000) return;
  updateCheckedAt = Date.now();
  checkLauncherUpdate().catch(() => {});
}
function startLauncher() {
  if (pendingNavigation) {
    navigate(pendingNavigation);
    pendingNavigation = null;
  }
  scheduledUpdateCheck();
  loadRemote();
  setInterval(scheduledUpdateCheck, 60_000);
  setInterval(loadRemote, 60_000);
}
async function bootLauncher() {
  try {
    await refresh();
    if (!S.config.setupComplete) return firstRun();
    document.body.classList.remove('booting');
    startLauncher();
  } catch (error) {
    dialog('Не удалось открыть лаунчер', h('p.muted', {}, error.message), [
      h('button.btn.primary', { onclick: () => { dlg.close(); bootLauncher(); } }, 'Попробовать снова'),
    ]);
  }
}
dlg.addEventListener('cancel', (event) => {
  if (document.body.classList.contains('booting')) event.preventDefault();
});
bootLauncher();
