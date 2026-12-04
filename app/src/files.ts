/**
 * Reading log files in the browser: large plain-text files are read as a stream and only the last `maxLines` lines
 * are kept (the viewer's ring buffer would drop the rest anyway), and a file opened with a handle can be followed
 * while it grows.
 */

/** Plain-text files above this size are streamed instead of being read at once. */
export const STREAM_BYTES = 64 * 1024 * 1024;

/** Compressed files, archives and own binary formats go through the viewer's decoders. */
export function needsDecoder(name: string): boolean {
  return /\.(gz|tgz|zip|tar|lrec)$/i.test(name);
}

/**
 * The last `keep` lines of a large text file, read in chunks. `onProgress(done, total)` reports the bytes read.
 * Returns the lines and how many lines were skipped at the start.
 */
export async function tailLines(file: Blob, keep: number, onProgress?: (done: number, total: number) => void): Promise<{ lines: string[]; skipped: number }> {
  const ring: string[] = new Array(keep);
  let count = 0, rest = '', done = 0;
  const push = (l: string) => { ring[count % keep] = l; count++; };
  const take = (text: string) => {
    const parts = (rest + text).split('\n');
    rest = parts.pop() ?? '';
    for (const p of parts) push(p.endsWith('\r') ? p.slice(0, -1) : p);
  };
  // count bytes (not decoded characters), so the progress reaches 100 % for non-ASCII logs too
  const decoder = new TextDecoder();
  const reader = file.stream().getReader();
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    done += value.byteLength;
    take(decoder.decode(value, { stream: true }));
    onProgress?.(Math.min(done, file.size), file.size);
  }
  take(decoder.decode());
  if (rest) push(rest);
  const n = Math.min(count, keep);
  const start = count > keep ? count % keep : 0;
  const lines: string[] = [];
  for (let i = 0; i < n; i++) lines.push(ring[(start + i) % keep]);
  return { lines, skipped: count - n };
}

/**
 * Follow a file through its handle: polls size and modification time and hands over complete new lines. A file that
 * became smaller, or was replaced by different content (rotated, copy-truncate – also when the new file already grew
 * past the old size), calls `onReset`. Returns a stop function.
 */
export function followHandle(handle: FileSystemFileHandle, start: { size: number; lastModified: number }, onLines: (lines: string[]) => void, onReset: () => void, intervalMs = 1500): () => void {
  let offset = start.size, modified = start.lastModified, partial = '', busy = false, stopped = false;
  /** The first bytes of the followed file: different first bytes mean a different file. */
  let head: string | null = null;
  const HEAD = 256;
  const headOf = async (b: Blob) => b.slice(0, Math.min(HEAD, offset)).text();
  if (start instanceof Blob) void headOf(start).then((h) => { head ??= h; }).catch(() => {});
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const f = await handle.getFile();
      if (f.size < offset) { offset = f.size; partial = ''; head = null; onReset(); return; }
      if (f.size === offset && f.lastModified === modified) return;
      modified = f.lastModified;
      if (f.size === offset) return;
      // replaced and already longer than before: other first bytes, or no line end where the old content ended
      const now = await headOf(f);
      const n = Math.min(now.length, head?.length ?? 0);
      const replaced = head != null ? now.slice(0, n) !== head.slice(0, n)
        : offset > 0 && !partial && (await f.slice(offset - 1, offset).text()) !== '\n';
      if (replaced) { offset = f.size; partial = ''; head = null; onReset(); return; }
      if (now.length > (head?.length ?? -1)) head = now;
      const text = partial + await f.slice(offset).text();
      offset = f.size;
      const lines = text.split('\n');
      partial = lines.pop() ?? '';
      if (lines.length) onLines(lines.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l)));
    } catch { /* file gone or permission revoked: try again later */ } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  return () => { stopped = true; clearInterval(timer); };
}
