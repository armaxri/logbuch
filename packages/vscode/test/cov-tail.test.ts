// pollAppended edge cases: a file touched without changes, no known head or mtime, a file that shrank below its head.
import { describe, expect, it } from 'vitest';
import { headOf, pollAppended, type PollFileSystem, type PollState } from '../src/tail';

const enc = (s: string) => new TextEncoder().encode(s);
function fake(text: string, st: Partial<PollState> = {}) {
  const f = { data: enc(text), mtime: 1, reads: 0 };
  const fs: PollFileSystem<string> = { stat: async () => ({ size: f.data.length, mtime: f.mtime }), readFile: async () => { f.reads++; return f.data; } };
  const state: PollState = { offset: f.data.length, mtime: 1, head: headOf(f.data), ...st };
  return { f, fs, st: state };
}

describe('pollAppended', () => {
  it('a file written again with the same content keeps its offset and remembers the new mtime (read once)', async () => {
    const { f, fs, st } = fake('same\n');
    f.mtime = 9;
    expect(await pollAppended(fs, 'u', st)).toEqual({ kind: 'none' });
    expect(st).toMatchObject({ offset: 5, mtime: 9 });
    expect(f.reads).toBe(1);
    expect(await pollAppended(fs, 'u', st)).toEqual({ kind: 'none' });
    expect(f.reads).toBe(1);
  });

  it('without a known mtime an unchanged size reads nothing', async () => {
    const { f, fs, st } = fake('a\n', { mtime: undefined });
    f.mtime = 3;
    expect(await pollAppended(fs, 'u', st)).toEqual({ kind: 'none' });
    expect(f.reads).toBe(0);
  });

  it('without a known head any growth counts as appended', async () => {
    const { f, fs, st } = fake('a\n', { head: undefined });
    f.data = enc('ZZb\n'); f.mtime = 2;
    const r = await pollAppended(fs, 'u', st);
    expect(r.kind === 'append' && new TextDecoder().decode(r.bytes)).toBe('b\n');
    expect(st).toMatchObject({ offset: 4, mtime: 2 });
  });

  it('a file whose read is shorter than its head (replaced between stat and read) is reset', async () => {
    const { f, fs, st } = fake('0123456789\n');
    let n = 0;
    fs.stat = async () => ({ size: 20, mtime: 2 });
    fs.readFile = async () => { n++; return enc('01'); };
    expect(await pollAppended(fs, 'u', st)).toEqual({ kind: 'reset' });
    expect(n).toBe(1);
    expect(f.reads).toBe(0);
  });
});
