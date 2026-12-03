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
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    done += value.length;
    const parts = (rest + value).split('\n');
    rest = parts.pop() ?? '';
    for (const p of parts) push(p.endsWith('\r') ? p.slice(0, -1) : p);
    onProgress?.(Math.min(done, file.size), file.size);
  }
  if (rest) push(rest);
  const n = Math.min(count, keep);
  const start = count > keep ? count % keep : 0;
  const lines: string[] = [];
  for (let i = 0; i < n; i++) lines.push(ring[(start + i) % keep]);
  return { lines, skipped: count - n };
}

/**
 * Follow a file through its handle: polls size and modification time and hands over complete new lines. A file that
 * became smaller (rotated, truncated) calls `onReset`. Returns a stop function.
 */
export function followHandle(handle: FileSystemFileHandle, start: { size: number; lastModified: number }, onLines: (lines: string[]) => void, onReset: () => void, intervalMs = 1500): () => void {
  let offset = start.size, modified = start.lastModified, partial = '', busy = false, stopped = false;
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const f = await handle.getFile();
      if (f.size < offset) { offset = f.size; partial = ''; onReset(); return; }
      if (f.size === offset && f.lastModified === modified) return;
      modified = f.lastModified;
      if (f.size === offset) return;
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
