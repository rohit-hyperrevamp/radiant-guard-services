/** Minimal ZIP writer (stored, no compression — PDFs and Excel files are already compressed). Names are UTF-8. */
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A file name Windows, Mac and every ZIP tool accepts. */
export const safeFileName = (name: string) =>
  // eslint-disable-next-line no-control-regex
  name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 120) || "file";

export type ZipEntry = { path: string; bytes: Uint8Array };

export function zipStore(files: ZipEntry[], at = new Date()): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1);
  const date = ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  const entries = files.map((f) => ({ name: enc.encode(f.path), bytes: f.bytes, crc: crc32(f.bytes), at: 0 }));
  const size = entries.reduce((s, e) => s + 30 + 46 + 2 * e.name.length + e.bytes.length, 22);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  let p = 0;
  const common = (e: (typeof entries)[number]) => {
    v.setUint16(p, 20, true); v.setUint16(p + 2, 0x0800, true); v.setUint16(p + 4, 0, true);
    v.setUint16(p + 6, time, true); v.setUint16(p + 8, date, true); v.setUint32(p + 10, e.crc, true);
    v.setUint32(p + 14, e.bytes.length, true); v.setUint32(p + 18, e.bytes.length, true);
    v.setUint16(p + 22, e.name.length, true); v.setUint16(p + 24, 0, true);
    p += 26;
  };
  for (const e of entries) {
    e.at = p;
    v.setUint32(p, 0x04034b50, true); p += 4;
    common(e);
    out.set(e.name, p); p += e.name.length;
    out.set(e.bytes, p); p += e.bytes.length;
  }
  const dir = p;
  for (const e of entries) {
    v.setUint32(p, 0x02014b50, true); v.setUint16(p + 4, 20, true); p += 6;
    common(e);
    p += 10; // comment, disk, attributes: zero
    v.setUint32(p, e.at, true); p += 4;
    out.set(e.name, p); p += e.name.length;
  }
  v.setUint32(p, 0x06054b50, true);
  v.setUint16(p + 8, entries.length, true); v.setUint16(p + 10, entries.length, true);
  v.setUint32(p + 12, p - dir, true); v.setUint32(p + 16, dir, true);
  return out;
}
