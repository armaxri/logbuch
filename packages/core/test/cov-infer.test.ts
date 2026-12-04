// Inference edge cases: one field spread over several tokens, large inputs that are sampled.
import { describe, expect, it } from 'vitest';
import { LogStore, buildPattern, inferFormat, tokenizeLine } from '../src';

describe('buildPattern', () => {
  it('merges neighbouring tokens assigned to the same field into one group', () => {
    const line = 'job 42 7 done [ok] rest';
    const t = tokenizeLine(line);
    // "42 7" is one field "id"; the bracketed token after it is not merged even with the same name
    const src = buildPattern(t, { 1: 'id', 2: 'id', 3: 'state', 5: 'msg' });
    const m = new RegExp(src).exec(line)!;
    expect(m.groups).toEqual({ id: '42 7', state: 'done', msg: 'rest' });
    const t2 = tokenizeLine('job 42 [ok] x');
    const src2 = buildPattern(t2, { 1: 'id', 2: 'tag', 3: 'msg' });
    expect(new RegExp(src2).exec('job 42 [ok] x')!.groups).toEqual({ id: '42', tag: 'ok', msg: 'x' });
  });
});

describe('inferFormat on large inputs', () => {
  it('samples a long log evenly and still finds a format that reads every line', () => {
    const lv = ['INFO', 'WARN', 'ERROR'];
    const lines = Array.from({ length: 5000 }, (_, i) =>
      `2026-11-13 09:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')} ${lv[i % 3]} worker-${i % 7} request ${i} handled`);
    lines.splice(10, 0, '', '   ');
    const def = inferFormat(lines, { id: 'big', name: 'Big' })!;
    expect(def).not.toBeNull();
    expect(def.id).toBe('big');
    const s = new LogStore({ formats: [def] });
    s.load(lines.filter((l) => l.trim()));
    expect(s.entries.every((e) => e.fields.level && e.fields.msg)).toBe(true);
    expect(s.entries[4999].fields.level).toBe('WARN') // 4999 % 3 = 1;
  });
});
