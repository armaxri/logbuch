/**
 * Turning files into log text: compressed files, archives, rotated files and your own storage formats.
 *
 * Decoders are tried in registration order (your own first, then gzip, zip and tar); a file no decoder
 * claims is read as text (UTF-8, or UTF-16 with BOM). Works in browsers, VS Code webviews and Node 18+.
 */

/** A log produced by a decoder. */
export interface DecodedLog {
  /** File name (inside an archive: the path in the archive). */
  name: string;
  text: string;
}

export interface DecodeContext {
  /** Decode nested data (e.g. the content of an archive entry) with all registered decoders. */
  decode(name: string, data: Uint8Array): Promise<DecodedLog[]>;
  /** UTF-8/UTF-16 text of bytes. */
  text(data: Uint8Array): string;
  /** gzip / deflate decompression (DecompressionStream). */
  inflate(data: Uint8Array, format: 'gzip' | 'deflate' | 'deflate-raw'): Promise<Uint8Array>;
}

/**
 * A decoder for one kind of file. Register it with `registerDecoder`. Example:
 * ```js
 * registerDecoder({
 *   id: 'my-format', name: 'My record files',
 *   test: (name, head) => name.endsWith('.rec') || String.fromCharCode(...head.slice(0, 4)) === 'REC1',
 *   decode: async (name, data, ctx) => [{ name, text: myRecordsToLines(data).join('\n') }],
 * });
 * ```
 */
export interface InputDecoder {
  id: string;
  name: string;
  /** Claim a file by name and/or its first bytes (up to 512). */
  test(name: string, head: Uint8Array): boolean;
  /** One log, or several for archives. Returned names may again be decoded (e.g. `app.log.gz` → `app.log`). */
  decode(name: string, data: Uint8Array, ctx: DecodeContext): Promise<DecodedLog[]> | DecodedLog[];
}

export interface InputFile {
  name: string;
  data: Uint8Array | ArrayBuffer | string;
}

const u8 = (d: Uint8Array | ArrayBuffer | string): Uint8Array =>
  typeof d === 'string' ? new TextEncoder().encode(d) : d instanceof Uint8Array ? d : new Uint8Array(d);
const ascii = (d: Uint8Array, from: number, to: number) => String.fromCharCode(...d.subarray(from, to));
const baseName = (n: string) => n.split(/[\\/]/).pop() ?? n;

export async function inflate(data: Uint8Array, format: 'gzip' | 'deflate' | 'deflate-raw'): Promise<Uint8Array> {
  const DS = (globalThis as { DecompressionStream?: new (f: string) => TransformStream<Uint8Array, Uint8Array> }).DecompressionStream;
  if (!DS) throw new Error(`${format} decompression is not available in this environment`);
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DS(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Text of bytes: UTF-8 (default, BOM removed) or UTF-16 LE/BE with BOM. */
export function bytesToText(d: Uint8Array): string {
  if (d[0] === 0xff && d[1] === 0xfe) return new TextDecoder('utf-16le').decode(d.subarray(2));
  if (d[0] === 0xfe && d[1] === 0xff) return new TextDecoder('utf-16be').decode(d.subarray(2));
  if (d[0] === 0xef && d[1] === 0xbb && d[2] === 0xbf) return new TextDecoder().decode(d.subarray(3));
  return new TextDecoder().decode(d);
}

/** Heuristic: many NUL or control bytes at the start (and no UTF-16 BOM) means binary data. */
export function looksBinary(d: Uint8Array): boolean {
  if ((d[0] === 0xff && d[1] === 0xfe) || (d[0] === 0xfe && d[1] === 0xff)) return false;
  const n = Math.min(d.length, 4096);
  let bad = 0;
  for (let i = 0; i < n; i++) { const c = d[i]; if (c === 0 || (c < 8) || (c > 13 && c < 32 && c !== 27)) bad++; }
  return n > 0 && bad / n > 0.02;
}

/* ---------------- built-in decoders ---------------- */

export const gzipDecoder: InputDecoder = {
  id: 'gzip', name: 'gzip (.gz)',
  test: (_n, h) => h[0] === 0x1f && h[1] === 0x8b,
  decode: async (name, data, ctx) => ctx.decode(name.replace(/\.(gz|gzip)$/i, '') || `${name}.out`, await ctx.inflate(data, 'gzip')),
};

/** ZIP archives (stored and deflated entries; no encryption, no ZIP64). */
export const zipDecoder: InputDecoder = {
  id: 'zip', name: 'ZIP archive (.zip)',
  test: (_n, h) => h[0] === 0x50 && h[1] === 0x4b && h[2] === 0x03 && h[3] === 0x04,
  async decode(name, data, ctx) {
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let eocd = -1;
    for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error(`${name}: not a readable ZIP archive`);
    const count = v.getUint16(eocd + 10, true);
    let p = v.getUint32(eocd + 16, true);
    if (p === 0xffffffff) throw new Error(`${name}: ZIP64 archives are not supported`);
    const out: DecodedLog[] = [];
    for (let k = 0; k < count; k++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error(`${name}: damaged ZIP directory`);
      const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
      const size = v.getUint32(p + 20, true);
      const nLen = v.getUint16(p + 28, true), xLen = v.getUint16(p + 30, true), cLen = v.getUint16(p + 32, true);
      const local = v.getUint32(p + 42, true);
      const entry = new TextDecoder().decode(data.subarray(p + 46, p + 46 + nLen));
      p += 46 + nLen + xLen + cLen;
      if (entry.endsWith('/') || entry.startsWith('__MACOSX/') || baseName(entry).startsWith('.')) continue;
      if (flags & 1) throw new Error(`${name}: ${entry} is encrypted`);
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const raw = data.subarray(start, start + size);
      const bytes = method === 0 ? raw : method === 8 ? await ctx.inflate(raw, 'deflate-raw') : null;
      if (!bytes) throw new Error(`${name}: ${entry} uses an unsupported compression method (${method})`);
      out.push(...(await ctx.decode(entry, bytes)));
    }
    return out;
  },
};

/** tar archives (ustar; usually after gzip: .tar.gz / .tgz). */
export const tarDecoder: InputDecoder = {
  id: 'tar', name: 'tar archive (.tar)',
  test: (n, h) => h.length > 262 && ascii(h, 257, 262) === 'ustar' || /\.tar$/i.test(n),
  async decode(_name, data, ctx) {
    const out: DecodedLog[] = [];
    let p = 0, longName: string | null = null;
    while (p + 512 <= data.length) {
      const h = data.subarray(p, p + 512);
      if (h.every((b) => b === 0)) break;
      const str = (a: number, b: number) => { const s = ascii(h, a, b); const z = s.indexOf('\0'); return z < 0 ? s : s.slice(0, z); };
      let entry = str(0, 100);
      const prefix = str(345, 500);
      if (prefix) entry = `${prefix}/${entry}`;
      const size = parseInt(str(124, 136).trim() || '0', 8);
      const type = String.fromCharCode(h[156] || 48);
      const body = data.subarray(p + 512, p + 512 + size);
      p += 512 + Math.ceil(size / 512) * 512;
      if (type === 'L') { longName = new TextDecoder().decode(body).replace(/\0+$/, ''); continue; }
      if (longName) { entry = longName; longName = null; }
      if ((type === '0' || type === '\0') && !baseName(entry).startsWith('.')) out.push(...(await ctx.decode(entry, body)));
    }
    return out;
  },
};

const BUILTIN_DECODERS = [gzipDecoder, zipDecoder, tarDecoder];
let custom: InputDecoder[] = [];

/** Register a decoder; it is tried before the built-in ones (and before decoders registered earlier). */
export function registerDecoder(decoder: InputDecoder): void {
  custom = [decoder, ...custom.filter((d) => d.id !== decoder.id)];
}

export function unregisterDecoder(id: string): void {
  custom = custom.filter((d) => d.id !== id);
}

/** All decoders in the order they are tried. */
export function inputDecoders(): InputDecoder[] {
  return [...custom, ...BUILTIN_DECODERS];
}

/** Would `decodeFile` use a decoder (rather than read the file as text)? */
export function needsDecoder(name: string, head: Uint8Array): boolean {
  return inputDecoders().some((d) => d.test(name, head));
}

/** Decode one file into one or more logs. Throws for binary data that no decoder claims. */
export async function decodeFile(name: string, data: Uint8Array | ArrayBuffer | string, depth = 0): Promise<DecodedLog[]> {
  const bytes = u8(data);
  if (depth > 8) throw new Error(`${name}: nested too deeply`);
  const head = bytes.subarray(0, 512);
  const ctx: DecodeContext = { decode: (n, d) => decodeFile(n, d, depth + 1), text: bytesToText, inflate };
  for (const d of inputDecoders()) if (d.test(name, head)) return d.decode(name, bytes, ctx);
  if (looksBinary(bytes)) throw new Error(`${name}: binary data that no decoder understands – register one with registerDecoder()`);
  return [{ name, text: bytesToText(bytes) }];
}

/** Decode several files; errors are collected instead of stopping the others. */
export async function decodeFiles(files: InputFile[]): Promise<{ logs: DecodedLog[]; errors: string[] }> {
  const logs: DecodedLog[] = [], errors: string[] = [];
  for (const f of files) {
    try { logs.push(...(await decodeFile(f.name, f.data))); } catch (e) { errors.push((e as Error).message); }
  }
  return { logs, errors };
}

/* ---------------- rotated files ---------------- */

/**
 * Where a file belongs in a rotation set: `app.log.3` → base `app.log`, age 3; `app-2026-11-12.log` → base
 * `app.log`, age by date. The current file (`app.log`) has age 0.
 */
export function rotationOf(name: string): { base: string; age: number } {
  const file = baseName(name), dir = name.slice(0, name.length - file.length);
  // a base of digits and dots only is an address or a version (`10.0.0.1.log`), not a rotation
  const numeric = (base: string) => /^[\d.]+$/.test(base);
  let m = /^(.+?\.\w+)\.(\d{1,4})$/.exec(file);
  if (m && !numeric(m[1])) return { base: dir + m[1], age: +m[2] };
  m = /^(.+?)\.(\d{1,4})(\.\w+)$/.exec(file);
  if (m && !numeric(m[1])) return { base: dir + m[1] + m[3], age: +m[2] };
  m = /^(.+?)[-_.](\d{4})-?(\d{2})-?(\d{2})(?:[-_T.]?(\d{2})(\d{2})?(\d{2})?)?(\.\w+)?$/.exec(file);
  if (m) {
    const t = Date.UTC(+m[2], +m[3] - 1, +m[4], +(m[5] ?? 0), +(m[6] ?? 0), +(m[7] ?? 0));
    return { base: dir + m[1] + (m[8] ?? ''), age: 1e15 - t }; // older date = larger age
  }
  return { base: name, age: 0 };
}

/**
 * Join rotated parts of the same log, oldest first: `app.log.2`, `app.log.1`, `app.log` → one `app.log`.
 * Logs without siblings are returned unchanged.
 */
export function groupRotated(logs: DecodedLog[]): (DecodedLog & { parts: string[] })[] {
  const groups = new Map<string, { log: DecodedLog; age: number }[]>();
  for (const log of logs) {
    const r = rotationOf(log.name);
    let g = groups.get(r.base);
    if (!g) groups.set(r.base, (g = []));
    g.push({ log, age: r.age });
  }
  const out: (DecodedLog & { parts: string[] })[] = [];
  for (const [base, g] of groups) {
    if (g.length === 1) { out.push({ ...g[0].log, parts: [g[0].log.name] }); continue; }
    g.sort((a, b) => b.age - a.age);
    out.push({ name: baseName(base), text: g.map((x) => x.log.text.replace(/\n$/, '')).join('\n'), parts: g.map((x) => x.log.name) });
  }
  return out;
}
