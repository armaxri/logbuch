// UX audit (app shell): reading files – large-file tail, decoder routing for archives / rotated parts, follow-file.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STREAM_BYTES, followHandle, needsDecoder, tailLines } from '../src/files';

describe('needsDecoder: which files go through the archive / compression decoders', () => {
  it('routes every format the start page advertises (.gz, .zip, .tar) to the decoders', () => {
    for (const n of ['app.log.gz', 'logs.zip', 'logs.tar', 'logs.tgz']) expect(needsDecoder(n), n).toBe(true);
  });
  it('is case-insensitive (files from Windows: APP.LOG.GZ, Logs.ZIP)', () => {
    expect(needsDecoder('APP.LOG.GZ')).toBe(true);
    expect(needsDecoder('Logs.ZIP')).toBe(true);
  });
  it('also routes the own binary record format (.lrec)', () => {
    expect(needsDecoder('trace.lrec')).toBe(true);
  });
  it('treats .tar.gz as compressed', () => {
    expect(needsDecoder('logs.tar.gz')).toBe(true);
  });
  it('reads rotated plain-text parts (app.log.1, app.log.2) as text, so they can be streamed and followed', () => {
    for (const n of ['app.log', 'app.log.1', 'app.log.2', 'syslog.0', 'app.txt', 'app.out', 'session.logbuch.json']) expect(needsDecoder(n), n).toBe(false);
  });
  it('rotated compressed parts (app.log.2.gz) are decoded', () => {
    expect(needsDecoder('app.log.2.gz')).toBe(true);
  });
  it('does not mistake a name that merely contains ".gz" for a compressed file', () => {
    expect(needsDecoder('app.gz.log')).toBe(false);
    expect(needsDecoder('zipper.log')).toBe(false);
  });
  it('streams only above 64 MB', () => {
    expect(STREAM_BYTES).toBe(64 * 1024 * 1024);
  });
});

describe('tailLines: large files keep the last lines', () => {
  it('reports the skipped line count the "Large file" message uses', async () => {
    const text = Array.from({ length: 250 }, (_, i) => `l${i}`).join('\n') + '\n';
    const r = await tailLines(new Blob([text]), 100);
    expect(r.skipped).toBe(150);
    expect(r.lines[0]).toBe('l150');
    expect(r.lines.at(-1)).toBe('l249');
  });
  it('keeps exactly one line when keep = 1', async () => {
    const r = await tailLines(new Blob(['a\nb\nc\n']), 1);
    expect(r).toEqual({ lines: ['c'], skipped: 2 });
  });
  it('returns nothing for an empty file', async () => {
    expect(await tailLines(new Blob(['']), 10)).toEqual({ lines: [], skipped: 0 });
  });
  it('keeps blank lines inside the log (they may separate stack traces)', async () => {
    const r = await tailLines(new Blob(['a\n\nb\n']), 10);
    expect(r.lines).toEqual(['a', '', 'b']);
  });
  it('strips Windows line ends (CRLF) but keeps a lone CR inside a line', async () => {
    const r = await tailLines(new Blob(['a\r\nb\rc\r\n']), 10);
    expect(r.lines).toEqual(['a', 'b\rc']);
  });
  it('decodes multi-byte characters split across chunks', async () => {
    const line = 'Ü'.repeat(70_000); // > 64 KB of UTF-8, so the stream splits it
    const r = await tailLines(new Blob([`${line}\nend\n`]), 10);
    expect(r.lines[0]).toBe(line);
    expect(r.lines[1]).toBe('end');
  });
  it('reports progress up to the full size (for the "Reading … %" status)', async () => {
    const seen: [number, number][] = [];
    const blob = new Blob(['x'.repeat(200_000) + '\n']);
    await tailLines(blob, 5, (d, t) => seen.push([d, t]));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.at(-1)![1]).toBe(blob.size);
    expect(seen.every(([d, t]) => d <= t)).toBe(true);
  });
  it('UX-BUG: "Reading … %" never reaches 100 % for non-ASCII logs (counts characters against the byte size)', async () => {
    const seen: number[] = [];
    const blob = new Blob(['€'.repeat(100_000) + '\n']);
    await tailLines(blob, 5, (d, t) => seen.push(d / t));
    expect(seen.at(-1)!).toBe(1);
  });
});

/** A file handle whose content can be changed by the test. */
function fakeHandle(initial: string) {
  let content = initial, modified = 1;
  const handle = {
    getFile: async () => { const f = new Blob([content]) as Blob & { lastModified: number }; f.lastModified = modified; return f as unknown as File; },
  } as unknown as FileSystemFileHandle;
  return {
    handle,
    start: { size: new Blob([initial]).size, lastModified: 1 },
    write(text: string) { content = text; modified++; },
    append(text: string) { content += text; modified++; },
  };
}
const tick = async (ms = 1500) => { await vi.advanceTimersByTimeAsync(ms); };

describe('followHandle: Follow file', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('hands over new complete lines', async () => {
    vi.useFakeTimers();
    const f = fakeHandle('a\n');
    const got: string[][] = [];
    const stop = followHandle(f.handle, f.start, (l) => got.push(l), () => {});
    f.append('b\nc\n');
    await tick();
    expect(got).toEqual([['b', 'c']]);
    stop();
  });
  it('waits for the end of a half-written line', async () => {
    vi.useFakeTimers();
    const f = fakeHandle('a\n');
    const got: string[][] = [];
    const stop = followHandle(f.handle, f.start, (l) => got.push(l), () => {});
    f.append('par');
    await tick();
    expect(got).toEqual([]);
    f.append('tial\r\n');
    await tick();
    expect(got).toEqual([['partial']]);
    stop();
  });
  it('does nothing while the file is unchanged', async () => {
    vi.useFakeTimers();
    const f = fakeHandle('a\n');
    const onLines = vi.fn(), onReset = vi.fn();
    const stop = followHandle(f.handle, f.start, onLines, onReset);
    await tick(6000);
    expect(onLines).not.toHaveBeenCalled();
    expect(onReset).not.toHaveBeenCalled();
    stop();
  });
  it('loads again when the file became smaller (rotated / truncated)', async () => {
    vi.useFakeTimers();
    const f = fakeHandle('aaaa\nbbbb\n');
    const onReset = vi.fn();
    const stop = followHandle(f.handle, f.start, () => {}, onReset);
    f.write('new\n');
    await tick();
    expect(onReset).toHaveBeenCalledTimes(1);
    stop();
  });
  it('stops polling after stop()', async () => {
    vi.useFakeTimers();
    const f = fakeHandle('a\n');
    const onLines = vi.fn();
    const stop = followHandle(f.handle, f.start, onLines, () => {});
    stop();
    f.append('b\n');
    await tick(5000);
    expect(onLines).not.toHaveBeenCalled();
  });
  it('keeps polling after a read error (file briefly locked or permission revoked)', async () => {
    vi.useFakeTimers();
    const f = fakeHandle('a\n');
    const real = f.handle.getFile;
    let fail = true;
    (f.handle as { getFile: () => Promise<File> }).getFile = async () => { if (fail) throw new Error('locked'); return real(); };
    const got: string[][] = [];
    const stop = followHandle(f.handle, f.start, (l) => got.push(l), () => {});
    await tick();
    fail = false;
    f.append('b\n');
    await tick();
    expect(got).toEqual([['b']]);
    stop();
  });
  it('UX-BUG: a file rotated by copy-truncate that grew past the old size before the next poll is not reloaded – the viewer appends lines from the middle of the new file', async () => {
    vi.useFakeTimers();
    const f = fakeHandle('old-1\nold-2\n');
    const onLines = vi.fn(), onReset = vi.fn();
    const stop = followHandle(f.handle, f.start, onLines, onReset);
    // within one poll interval: truncated and rewritten with more than the old size
    f.write('new-1 ....\nnew-2 ....\nnew-3\n');
    await tick();
    expect(onReset).toHaveBeenCalled();
    stop();
  });
});
