import { describe, expect, it } from 'vitest';
import { LogStore } from '../src';

const config = { formats: [{ id: 'g', name: 'G', patterns: ['^(?<level>\\w+) (?<msg>.*)$'] }] };
const lines = [
  'INFO start',
  'DEBUG cache miss key=1', 'DEBUG cache miss key=2', 'DEBUG cache miss key=3',
  'INFO cache miss key=4', // other level: a new run
  'INFO tick', 'INFO tick',
  'WARN slow',
];

describe('collapse repeats', () => {
  it('collapses runs of the same pattern and level into their first line', () => {
    const s = new LogStore(config);
    s.load(lines);
    const r = s.query({ collapseRepeats: true });
    expect(r.view.map((e) => e.fields.msg)).toEqual(['start', 'cache miss key=1', 'cache miss key=4', 'tick', 'slow']);
    expect([...r.repeats.values()]).toEqual([{ count: 3, expanded: false }, { count: 2, expanded: false }]);
    expect(r.repeats.get(r.view[1].id)?.count).toBe(3);
  });

  it('keeps expanded runs open and works on the filtered view', () => {
    const s = new LogStore(config);
    s.load(lines);
    const head = s.entries[1].id;
    const r = s.query({ collapseRepeats: true, expanded: new Set([head]) });
    expect(r.view).toHaveLength(7);
    expect(r.repeats.get(head)).toEqual({ count: 3, expanded: true });
    // without the INFO line in between, both cache runs differ in level still
    const f = s.query({ collapseRepeats: true, excluded: { level: new Set(['INFO']) } });
    expect(f.view.map((e) => e.fields.msg)).toEqual(['cache miss key=1', 'slow']);
    expect(s.query({}).repeats.size).toBe(0);
  });
});
