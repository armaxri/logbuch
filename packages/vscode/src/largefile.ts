/**
 * Large local files: only the last `maxLines` lines are kept (the viewer's ring buffer would drop the rest anyway),
 * so a huge log is streamed through a ring buffer instead of being read into one string and posted line by line
 * to the webview. Same strategy as the web app (`app/src/files.ts`).
 */
import { createReadStream, promises as fs } from 'node:fs';
import { TailDecoder, encodingOf, type TailEncoding } from './tail';

/** Plain-text files above this size are streamed and only their last `maxLines` lines are shown. */
export const STREAM_BYTES = 64 * 1024 * 1024;
/** Most bytes read from a followed file in one go (a big copy into a followed log must not allocate it at once). */
export const TAIL_READ_BYTES = 16 * 1024 * 1024;

export interface TailResult {
  lines: string[];
  /** Lines before the kept ones. */
  skipped: number;
  /** Bytes read (the follow offset). */
  bytes: number;
  encoding: TailEncoding;
  /** First bytes of the file (to notice a replaced file while following). */
  head: Uint8Array;
}

/** The last `keep` lines of a file, read as a stream. */
export async function tailFile(file: string, keep: number): Promise<TailResult> {
  keep = Math.max(1, Math.floor(keep));
  const ring: string[] = new Array(keep);
  let count = 0, bytes = 0;
  let dec: TailDecoder | undefined;
  let head = new Uint8Array(0);
  const push = (l: string) => {
    if (count === 0 && l.charCodeAt(0) === 0xfeff) l = l.slice(1);
    ring[count % keep] = l;
    count++;
  };
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
    if (!dec) { head = new Uint8Array(chunk.subarray(0, 64)); dec = new TailDecoder(encodingOf(chunk)); }
    bytes += chunk.length;
    for (const l of dec.push(chunk)) push(l);
  }
  if (dec?.pending) push(dec.pending);
  const n = Math.min(count, keep);
  const start = count > keep ? count % keep : 0;
  const lines: string[] = new Array(n);
  for (let i = 0; i < n; i++) lines[i] = ring[(start + i) % keep];
  return { lines, skipped: count - n, bytes, encoding: dec?.encoding ?? 'utf-8', head };
}

/** Read `length` bytes at `offset` in slices of at most `TAIL_READ_BYTES`; `onSlice` gets each slice. */
export async function readRangeSliced(file: string, offset: number, length: number, onSlice: (bytes: Buffer) => void): Promise<number> {
  const fh = await fs.open(file, 'r');
  let done = 0;
  try {
    while (done < length) {
      const len = Math.min(TAIL_READ_BYTES, length - done);
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh.read(buf, 0, len, offset + done);
      if (!bytesRead) break;
      done += bytesRead;
      onSlice(bytesRead === len ? buf : buf.subarray(0, bytesRead));
    }
  } finally { await fh.close(); }
  return done;
}
