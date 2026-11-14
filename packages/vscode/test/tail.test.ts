import { describe, expect, it } from 'vitest';
import { TailDecoder, encodingOf } from '../src/tail';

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
