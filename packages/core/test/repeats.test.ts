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

  it('counts search hits hidden in folded runs and never folds with “only matches”', () => {
    const s = new LogStore(config);
    s.load(lines);
    const r = s.query({ collapseRepeats: true, search: { query: 'key=3' } });
    const head = s.entries[1];
    expect(r.repeats.get(head.id)).toEqual({ count: 3, expanded: false, hits: 1 });
    expect(r.hiddenMatches).toBe(1);
    // the folded run is a match at its first line
    expect(r.matches.map((i) => r.view[i].fields.msg)).toEqual(['cache miss key=1']);
    const open = s.query({ collapseRepeats: true, search: { query: 'key=3' }, expanded: new Set([head.id]) });
    expect(open.hiddenMatches).toBe(0);
    expect(open.matches.map((i) => open.view[i].fields.msg)).toEqual(['cache miss key=3']);
    const only = s.query({ collapseRepeats: true, onlyMatches: true, search: { query: 'cache' } });
    expect(only.view).toHaveLength(4);
    expect(only.repeats.size).toBe(0);
  });
});
