// NBT — формат файлов Minecraft (level.dat, servers.dat). Хватает чтения всего и записи простых значений.
import zlib from 'node:zlib';

const END = 0, BYTE = 1, SHORT = 2, INT = 3, LONG = 4, FLOAT = 5, DOUBLE = 6, BYTES = 7, STRING = 8, LIST = 9, COMPOUND = 10, INTS = 11, LONGS = 12;

// -> обычный объект JS; long — BigInt. Сжатый gzip (level.dat) распаковывается сам.
export function readNbt(buf) {
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
  let p = 0;
  const str = () => {
    const n = buf.readUInt16BE(p);
    p += 2;
    const s = buf.toString('utf8', p, p + n);
    p += n;
    return s;
  };
  const value = (t) => {
    switch (t) {
      case BYTE: return buf.readInt8(p++);
      case SHORT: return ((p += 2), buf.readInt16BE(p - 2));
      case INT: return ((p += 4), buf.readInt32BE(p - 4));
      case LONG: return ((p += 8), buf.readBigInt64BE(p - 8));
      case FLOAT: return ((p += 4), buf.readFloatBE(p - 4));
      case DOUBLE: return ((p += 8), buf.readDoubleBE(p - 8));
      case BYTES: { const n = buf.readInt32BE(p); p += 4 + n; return buf.subarray(p - n, p); }
      case STRING: return str();
      case LIST: { const et = buf[p++]; const n = buf.readInt32BE(p); p += 4; return Array.from({ length: Math.max(0, n) }, () => value(et)); }
      case COMPOUND: { const o = {}; for (let tt; (tt = buf[p++]) !== END; ) { const k = str(); o[k] = value(tt); } return o; }
      case INTS: { const n = buf.readInt32BE(p); p += 4; return Array.from({ length: n }, () => ((p += 4), buf.readInt32BE(p - 4))); }
      case LONGS: { const n = buf.readInt32BE(p); p += 4; return Array.from({ length: n }, () => ((p += 8), buf.readBigInt64BE(p - 8))); }
      default: throw new Error(`Неизвестный тег NBT ${t}`);
    }
  };
  const t = buf[p++];
  if (t !== COMPOUND) throw new Error('Это не файл NBT');
  str();
  return value(COMPOUND);
}

// Запись: строки, числа (int), long (BigInt), byte (булевы), списки объектов и вложенные объекты — этого хватает для servers.dat
export function writeNbt(root) {
  const parts = [];
  const u8 = (n) => parts.push(Buffer.from([n]));
  const s = (v) => {
    const b = Buffer.from(String(v), 'utf8');
    const h = Buffer.alloc(2);
    h.writeUInt16BE(b.length);
    parts.push(h, b);
  };
  const typeOf = (v) => (typeof v === 'boolean' ? BYTE : typeof v === 'bigint' ? LONG : typeof v === 'number' ? INT : typeof v === 'string' ? STRING : Array.isArray(v) ? LIST : COMPOUND);
  const val = (v) => {
    const t = typeOf(v);
    if (t === BYTE) u8(v ? 1 : 0);
    else if (t === INT) { const b = Buffer.alloc(4); b.writeInt32BE(v); parts.push(b); }
    else if (t === LONG) { const b = Buffer.alloc(8); b.writeBigInt64BE(v); parts.push(b); }
    else if (t === STRING) s(v);
    else if (t === LIST) { u8(v.length ? typeOf(v[0]) : END); const b = Buffer.alloc(4); b.writeInt32BE(v.length); parts.push(b); for (const x of v) val(x); }
    else { for (const [k, x] of Object.entries(v)) if (x !== undefined && x !== null) (u8(typeOf(x)), s(k), val(x)); u8(END); }
  };
  u8(COMPOUND);
  s('');
  val(root);
  return Buffer.concat(parts);
}
