// comparePatterns: every status (new, gone, more, fewer, same), the ratio option and the order of the result.
import { describe, expect, it } from 'vitest';
import { LogStore, comparePatterns } from '../src';

const log = (lines: string[]) => { const s = new LogStore(); s.load(lines); return s.entries; };
const times = (n: number, line: string) => Array.from({ length: n }, (_, i) => line.replace('#', String(i)));

describe('comparePatterns', () => {
  const a = log([...times(2, 'disk full on #'), ...times(8, 'retry #'), ...times(3, 'tick #'), 'old feature used']);
  const b = log([...times(6, 'disk full on #'), ...times(2, 'retry #'), ...times(4, 'tick #'), 'brand new error']);

  it('reports new, gone, more, fewer and same patterns in that order, with an example line', () => {
    const d = comparePatterns(a, b);
    expect(d.map((p) => [p.pattern, p.a, p.b, p.status])).toEqual([
      ['brand new error', 0, 1, 'new'],
      ['old feature used', 1, 0, 'gone'],
      ['disk full on <n>', 2, 6, 'more'],
      ['retry <n>', 8, 2, 'fewer'],
      ['tick <n>', 3, 4, 'same'],
    ]);
    // the example comes from the second log when it has the pattern, else from the first
    expect(d.find((p) => p.status === 'gone')!.example.raw).toBe('old feature used');
    expect(d.find((p) => p.status === 'more')!.example.raw).toMatch(/^disk full on \d$/);
    expect(b).toContain(d.find((p) => p.status === 'more')!.example);
  });

  it('a larger ratio turns small changes into "same"; equal statuses sort by the size of the change', () => {
    const d = comparePatterns(a, b, 5);
    expect(d.filter((p) => p.status === 'same').map((p) => p.pattern)).toEqual(['retry <n>', 'disk full on <n>', 'tick <n>']);
  });
});
