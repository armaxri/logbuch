import { describe, expect, it } from 'vitest';
import { TailDecoder, encodingOf, headOf, pollAppended, type PollFileSystem, type PollState } from '../src/tail';

describe('TailDecoder', () => {
  it('keeps multi-byte characters split across chunks', () => {
    const bytes = new TextEncoder().encode('grüße ⚓ done\nnext\n');
    const d = new TailDecoder();
    const out: string[] = [];
    for (let i = 0; i < bytes.length; i++) out.push(...d.push(bytes.subarray(i, i + 1)));
    expect(out).toEqual(['grüße ⚓ done', 'next']);
  });

  it('keeps an unfinished line for the next chunk and drops CR', () => {
    const d = new TailDecoder();
    expect(d.push(new TextEncoder().encode('a\r\nb'))).toEqual(['a']);
    expect(d.pending).toBe('b');
    expect(d.push(new TextEncoder().encode('c\r\n'))).toEqual(['bc']);
  });

  it('decodes UTF-16 with odd chunk boundaries', () => {
    const text = 'Zeile ä\nzwei\n';
    const le = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) { le[i * 2] = text.charCodeAt(i) & 255; le[i * 2 + 1] = text.charCodeAt(i) >> 8; }
    expect(encodingOf(new Uint8Array([0xff, 0xfe, 0x41, 0]))).toBe('utf-16le');
    expect(encodingOf(new Uint8Array([0xfe, 0xff]))).toBe('utf-16be');
    expect(encodingOf(new Uint8Array([0x41]))).toBe('utf-8');
    const d = new TailDecoder('utf-16le');
    const out = [...d.push(le.subarray(0, 3)), ...d.push(le.subarray(3, 15)), ...d.push(le.subarray(15))];
    expect(out).toEqual(['Zeile ä', 'zwei']);
  });
});

describe('pollAppended (remote and virtual files)', () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  const fake = (withRange: boolean) => {
    const f = { data: enc('first line\n'), mtime: 1, reads: 0, ranges: 0 };
    const fs: PollFileSystem<string> = {
      stat: async () => ({ size: f.data.length, mtime: f.mtime }),
      readFile: async () => { f.reads++; return f.data; },
      ...(withRange ? { readRange: async (_u: string, o: number, n: number) => { f.ranges++; return f.data.slice(o, o + n); } } : {}),
    };
    const st: PollState = { offset: f.data.length, mtime: 1, head: headOf(f.data) };
    return { f, fs, st };
  };

  it('reads nothing while the file is unchanged and returns only appended bytes', async () => {
    const { f, fs, st } = fake(false);
    expect(await pollAppended(fs, 'u', st)).toEqual({ kind: 'none' });
    expect(f.reads).toBe(0);
    f.data = enc('first line\nsecond\n'); f.mtime = 2;
    const r = await pollAppended(fs, 'u', st);
    expect(r.kind === 'append' && new TextDecoder().decode(r.bytes)).toBe('second\n');
    expect(st.offset).toBe(f.data.length);
    expect(f.reads).toBe(1);
  });

  it('uses ranged reads where the file system has them', async () => {
    const { f, fs, st } = fake(true);
    f.data = enc('first line\nmore\n'); f.mtime = 2;
    const r = await pollAppended(fs, 'u', st);
    expect(r.kind === 'append' && new TextDecoder().decode(r.bytes)).toBe('more\n');
    expect([f.reads, f.ranges]).toEqual([0, 1]);
  });

  it('notices truncated and replaced files', async () => {
    const { f, fs, st } = fake(false);
    f.data = enc('x\n');
    expect(await pollAppended(fs, 'u', st)).toEqual({ kind: 'reset' });
    const b = fake(false);
    b.f.data = enc('other file!\nand more\n'); b.f.mtime = 5; // grew, but the start changed
    expect(await pollAppended(b.fs, 'u', b.st)).toEqual({ kind: 'reset' });
    const c = fake(false);
    c.f.data = enc('FIRST LINE\n'); c.f.mtime = 7; // same length, written again
    expect(await pollAppended(c.fs, 'u', c.st)).toEqual({ kind: 'reset' });
  });
});
