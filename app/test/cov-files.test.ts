// followHandle edge cases: a File as the start (its first bytes identify the file), touched without growth,
// overlapping polls while a read is slow, CRLF lines.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { followHandle } from '../src/files';

function fakeHandle(initial: string) {
  let content = initial, modified = 1, delay = 0, reads = 0;
  const file = () => { const f = new Blob([content]) as Blob & { lastModified: number }; f.lastModified = modified; return f as unknown as File; };
  const handle = {
    getFile: async () => { reads++; if (delay) await new Promise((r) => setTimeout(r, delay)); return file(); },
  } as unknown as FileSystemFileHandle;
  return {
    handle, file,
    get reads() { return reads; },
    slow(ms: number) { delay = ms; },
    write(text: string) { content = text; modified++; },
    append(text: string) { content += text; modified++; },
    touch() { modified++; },
  };
}
const tick = async (ms = 1500) => { await vi.advanceTimersByTimeAsync(ms); };
afterEach(() => { vi.useRealTimers(); });

describe('followHandle', () => {
  it('started from the File itself: a rewrite with other first bytes is a new file, even when it grew', async () => {
    vi.useFakeTimers();
    const f = fakeHandle('2026-11-13 first line\n');
    const got: string[][] = [];
    const onReset = vi.fn();
    const stop = followHandle(f.handle, f.file(), (l) => got.push(l), onReset);
    await tick(0); // the head of the start file is read
    f.append('second\r\nthird\n');
    await tick();
    expect(got).toEqual([['second', 'third']]);
    f.write('2026-11-14 other file, already longer than the first one was\n');
    await tick();
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(got).toHaveLength(1);
    stop();
  });

  it('a file that was only touched (same size, new time) hands over nothing', async () => {
    vi.useFakeTimers();
    const f = fakeHandle('a\n');
    const onLines = vi.fn(), onReset = vi.fn();
    const stop = followHandle(f.handle, { size: 2, lastModified: 1 }, onLines, onReset);
    f.touch();
    await tick();
    await tick();
    expect(onLines).not.toHaveBeenCalled();
    expect(onReset).not.toHaveBeenCalled();
    stop();
  });

  it('does not start a poll while the previous one is still reading', async () => {
    vi.useFakeTimers();
    const f = fakeHandle('a\n');
    const got: string[][] = [];
    const stop = followHandle(f.handle, { size: 2, lastModified: 1 }, (l) => got.push(l), () => {}, 100);
    f.slow(1000);
    f.append('b\n');
    await tick(100);   // first poll starts and waits for the slow read
    await tick(500);   // five more intervals: all skipped
    expect(f.reads).toBe(1);
    await tick(600);
    expect(got).toEqual([['b']]);
    stop();
  });
});
