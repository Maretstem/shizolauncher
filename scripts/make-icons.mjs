// Рисует готовые иконки экземпляров (пиксель-арт 16×16, увеличенный до 64×64) в src/renderer/assets/icons.
// Запуск: node scripts/make-icons.mjs — PNG пишется без сторонних библиотек.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT = path.join(import.meta.dirname, '../src/renderer/assets/icons');
const N = 16;
const SCALE = 4;

// ---- PNG ----
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(pixels) {
  const size = N * SCALE;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const p = pixels[Math.floor(y / SCALE) * N + Math.floor(x / SCALE)] ?? [0, 0, 0, 0];
      raw.set(p.length === 3 ? [...p, 255] : p, y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ---- помощники рисования ----
let seed = 1;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const shade = (c, k) => c.map((v) => Math.max(0, Math.min(255, Math.round(v * k))));
const blank = () => Array(N * N).fill(null);
const set = (px, x, y, c) => x >= 0 && y >= 0 && x < N && y < N && (px[y * N + x] = c);
// Блок: шум из нескольких оттенков одного цвета
function noise(base, spread = 0.18, s = 7) {
  seed = s;
  const c = hex(base);
  return Array.from({ length: N * N }, () => shade(c, 1 - spread + rand() * spread * 2));
}
// Спрайт из строк: символ -> цвет, '.' — прозрачно
function sprite(rows, colors) {
  const px = blank();
  rows.forEach((r, y) => [...r].forEach((ch, x) => ch !== '.' && set(px, x, y, hex(colors[ch]))));
  return px;
}
function ore(base, gem, s) {
  const px = noise(base, 0.16, s);
  seed = s * 3;
  const g = hex(gem);
  for (let k = 0; k < 6; k++) {
    const cx = 2 + Math.floor(rand() * 12);
    const cy = 2 + Math.floor(rand() * 12);
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (rand() > 0.25) set(px, cx + dx, cy + dy, shade(g, 0.85 + rand() * 0.3));
  }
  return px;
}

const icons = {};
// Трава: зелёный верх с бахромой, земля ниже
icons.grass = (() => {
  const px = noise('#7a5432', 0.2, 3);
  seed = 11;
  for (let x = 0; x < N; x++) {
    const depth = 3 + Math.floor(rand() * 3);
    for (let y = 0; y < depth; y++) set(px, x, y, shade(hex('#5fa335'), 0.85 + rand() * 0.3));
  }
  return px;
})();
icons.stone = noise('#8a8a8a', 0.16, 5);
icons.diamond = ore('#7f7f7f', '#4de8e0', 9);
icons.gold = ore('#7f7f7f', '#f4cf3a', 13);
icons.emerald = ore('#7f7f7f', '#3bd16b', 17);
icons.amethyst = ore('#3b2a55', '#c27cff', 21);
icons.planks = (() => {
  const px = noise('#b08850', 0.1, 4);
  for (let x = 0; x < N; x++) for (const y of [3, 7, 11, 15]) set(px, x, y, hex('#7a5a30'));
  for (const [x, y0] of [[5, 0], [12, 4], [3, 8], [10, 12]]) for (let y = y0; y < y0 + 3; y++) set(px, x, y, hex('#7a5a30'));
  return px;
})();
icons.bricks = (() => {
  const px = noise('#9c4a3a', 0.12, 6);
  for (let y = 0; y < N; y++) {
    if (y % 4 === 3) for (let x = 0; x < N; x++) set(px, x, y, hex('#c9bfb3'));
    else for (let x = (Math.floor(y / 4) % 2) * 4; x < N; x += 8) set(px, x, y, hex('#c9bfb3'));
  }
  return px;
})();
icons.snow = noise('#eef6ff', 0.05, 8);
icons.lava = (() => {
  const px = noise('#e2571c', 0.2, 10);
  seed = 99;
  for (let k = 0; k < 30; k++) set(px, Math.floor(rand() * N), Math.floor(rand() * N), hex('#ffd04a'));
  return px;
})();
icons.water = (() => {
  const px = noise('#2f5fd8', 0.12, 12);
  for (let y = 2; y < N; y += 5) for (let x = 0; x < N; x++) if ((x + y) % 6 < 3) set(px, x, y, hex('#6f9cff'));
  return px;
})();
icons.portal = (() => {
  const px = blank();
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const edge = x < 2 || y < 2 || x > 13 || y > 13;
    set(px, x, y, edge ? shade(hex('#1b1029'), 0.9 + ((x * 7 + y * 3) % 5) / 20) : shade(hex('#8a2be2'), 0.7 + (Math.sin(x * 0.9 + y * 0.6) + 1) * 0.25));
  }
  return px;
})();

icons.sword = sprite([
  '.............ww.',
  '............wlw.',
  '...........wlw..',
  '..........wlw...',
  '.........wlw....',
  '........wlw.....',
  '.......wlw......',
  '..g...wlw.......',
  '..gg.wlw........',
  '...ggww.........',
  '....hg..........',
  '...hbhg.........',
  '..hbh.gg........',
  '.hbh............',
  '.bh.............',
  '................',
], { w: '#dff6ff', l: '#7fd9f0', g: '#c9a227', h: '#6b4423', b: '#3c2612' });
icons.pickaxe = sprite([
  '................',
  '...ccccccc......',
  '..cwwwwwwwc.....',
  '..cc....hwwc....',
  '........h.cwc...',
  '.......h...cwc..',
  '......h.....cc..',
  '.....h..........',
  '....h...........',
  '...h............',
  '..h.............',
  '.h..............',
  '................',
  '................',
  '................',
  '................',
], { c: '#2a8f8a', w: '#7ff0e8', h: '#7a5230' });
icons.heart = sprite([
  '................',
  '................',
  '..rrr.....rrr...',
  '.rwwrr...rrrrr..',
  'rrwrrrr.rrrrrrr.',
  'rrrrrrrrrrrrrrr.',
  'rrrrrrrrrrrrrrr.',
  '.rrrrrrrrrrrrr..',
  '..rrrrrrrrrrr...',
  '...rrrrrrrrr....',
  '....rrrrrrr.....',
  '.....rrrrr......',
  '......rrr.......',
  '.......r........',
  '................',
  '................',
], { r: '#e8304a', w: '#ffb3c0' });
icons.star = sprite([
  '.......y........',
  '.......y........',
  '......yyy.......',
  '......yyy.......',
  'yyyyyyywyyyyyy..',
  '.yyyyywwwyyyy...',
  '..yyyyywyyyy....',
  '...yyyyyyyy.....',
  '...yyyyyyyy.....',
  '..yyyy..yyyy....',
  '..yyy....yyy....',
  '.yyy......yyy...',
  '.yy........yy...',
  '................',
  '................',
  '................',
], { y: '#ffcc33', w: '#fff3b0' });
icons.potion = sprite([
  '......kkk.......',
  '......ccc.......',
  '......gg........',
  '......gg........',
  '.....g..g.......',
  '....g....g......',
  '...g.ww...g.....',
  '..g.w......g....',
  '..gppppppppg....',
  '..gpPPppppPg....',
  '..gppppPpppg....',
  '..gpppppppPg....',
  '...gppppppg.....',
  '....gggggg......',
  '................',
  '................',
], { k: '#6b4423', c: '#d8c3a0', g: '#bfe6ff', w: '#ffffff', p: '#b03cff', P: '#e08bff' });
icons.apple = sprite([
  '.......h........',
  '.......hll......',
  '......h.lll.....',
  '...rrr.hrrr.....',
  '..rrwrrrrrrr....',
  '.rrwrrrrrrrrr...',
  '.rrrrrrrrrrrr...',
  '.rrrrrrrrrrrr...',
  '.rrrrrrrrrrrr...',
  '.Rrrrrrrrrrrr...',
  '..RrrrrrrrrR....',
  '..RRrrrrrrRR....',
  '...RRR.RRRR.....',
  '................',
  '................',
  '................',
], { h: '#5a3a1a', l: '#4caf50', r: '#e33b2e', R: '#a8221a', w: '#ffb0a8' });
icons.book = sprite([
  '................',
  '..bbbbbbbbbb....',
  '..bBBBBBBBBpp...',
  '..bByyyyyBBpp...',
  '..bByBBByBBpp...',
  '..bByyyyyBBpp...',
  '..bBBBBBBBBpp...',
  '..bBBBBBBBBpp...',
  '..bBBBBBBBBpp...',
  '..bBBBBBBBBpp...',
  '..bBBBBBBBBpp...',
  '..bBBBBBBBBpp...',
  '..bbbbbbbbbbp...',
  '...pppppppppp...',
  '................',
  '................',
], { b: '#3a1f4d', B: '#6b3b8f', y: '#ffcc33', p: '#efe6d2' });
icons.crystal = sprite([
  '.......w........',
  '......wcc.......',
  '......wcC.......',
  '.....wccCC......',
  '..w..wccCC..c...',
  '..wc.wccCC.cC...',
  '..wcCwccCCcCC...',
  '..wcCwccCCcCC...',
  '..wcCwccCCcCC...',
  '...cCwccCCcC....',
  '...cCwccCCcC....',
  '....CwccCCC.....',
  '...ddddddddd....',
  '..ddddddddddd...',
  '................',
  '................',
], { w: '#ffd6ff', c: '#d070ff', C: '#8a2be2', d: '#4a3a5a' });
icons.chest = sprite([
  '................',
  '..oooooooooooo..',
  '.owwwwwwwwwwwwo.',
  '.owwwwwwwwwwwwo.',
  '.owwwwwwwwwwwwo.',
  '.oooooo..oooooo.',
  '.owwwwwggwwwwwo.',
  '.owwwwwggwwwwwo.',
  '.owwwwwwwwwwwwo.',
  '.owwwwwwwwwwwwo.',
  '.owwwwwwwwwwwwo.',
  '.owwwwwwwwwwwwo.',
  '.oooooooooooooo.',
  '................',
  '................',
  '................',
], { o: '#4a2f14', w: '#a0702e', g: '#d9d9d9' });
icons.slime = sprite([
  '................',
  '..gggggggggggg..',
  '.gGGGGGGGGGGGGg.',
  '.gGddGGGGGGddGg.',
  '.gGddGGGGGGddGg.',
  '.gGGGGGGGGGGGGg.',
  '.gGGGGGGGGGGGGg.',
  '.gGGGGGddGGGGGg.',
  '.gGGGGGGGGGGGGg.',
  '.gGGGGGGGGGGGGg.',
  '.gGGGGGGGGGGGGg.',
  '..gggggggggggg..',
  '................',
  '................',
  '................',
  '................',
], { g: '#3f8f3a', G: '#76c96a', d: '#1e3d1b' });
icons.moon = sprite([
  '................',
  '.....yyyy.......',
  '...yyyy.........',
  '..yyyy..........',
  '.yyyy...........',
  '.yyyy...........',
  'yyyyy...........',
  'yyyyy...........',
  'yyyyy...........',
  'yyyyyy..........',
  '.yyyyyy.........',
  '.yyyyyyy....y...',
  '..yyyyyyyyyyy...',
  '...yyyyyyyyy....',
  '.....yyyyy......',
  '................',
], { y: '#d9d4ff' });

fs.mkdirSync(OUT, { recursive: true });
for (const [name, px] of Object.entries(icons)) fs.writeFileSync(path.join(OUT, `${name}.png`), png(px));
console.log(`Иконок: ${Object.keys(icons).length} → ${OUT}`);
