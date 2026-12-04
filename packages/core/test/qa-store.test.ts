/**
 * QA: LogStore query state (facets, include/exclude, id and time ranges, context, unparsed lines), editing
 * (remove/restore, variants) and offsets.
 */
import { describe, expect, it } from 'vitest';
import { LogStore, type LogEntry, type QueryResult } from '../src';

const raws = (r: QueryResult) => r.view.map((e: LogEntry) => e.raw);

function store() {
  const s = new LogStore({
    formats: [{ id: 'x', name: 'x', patterns: ['^(?<time>\\d\\d:\\d\\d:\\d\\d) (?<level>[A-Z]+) (?<msg>.*)$'] }],
    facets: [{ field: 'level', label: 'Level' }, { field: 'app' }],
  });
  s.load(['09:00:00 INFO a', '09:00:01 ERROR b', 'unparsed line', '09:00:03 INFO c', '09:00:04 WARN d', '09:00:05 ERROR e']);
  return s;
}

describe('QA store query state', () => {
  it('facet counts: an excluded value still counts the lines it alone hides', () => {
    const s = store();
    const r = s.query({ excluded: { level: new Set(['INFO']) } });
    const lv = r.facets.find((f) => f.field === 'level')!;
    expect(lv.values.map((v) => [v.value, v.count, v.excluded])).toEqual([['INFO', 2, true], ['WARN', 1, false], ['ERROR', 2, false]]);
    expect(raws(r)).toEqual(['09:00:01 ERROR b', 'unparsed line', '09:00:04 WARN d', '09:00:05 ERROR e']);
  });

  it('facet values are sorted by level order and labelled with the mapping', () => {
    const lv = store().query({}).facets[0];
    expect(lv.values.map((v) => v.label)).toEqual(['Info', 'Warn', 'Error']);
    expect(lv.values[2]).toMatchObject({ badge: '🛑' });
  });

  it('included values hide unparsed lines and lines without the field', () => {
    expect(raws(store().query({ included: { level: new Set(['ERROR']) } }))).toEqual(['09:00:01 ERROR b', '09:00:05 ERROR e']);
  });

  it('excluding a non-facet field also hides unparsed lines; showUnparsed false hides them alone', () => {
    const s = store();
    expect(raws(s.query({ excluded: { msg: new Set(['a']) } }))).not.toContain('unparsed line');
    const r = s.query({ showUnparsed: false });
    expect(r.view).toHaveLength(5);
    expect(r.unparsed).toBe(1);
  });

  it('id range, also with an unknown id (ignored)', () => {
    const s = store();
    expect(raws(s.query({ fromId: 3, toId: 4 }))).toEqual(['09:00:03 INFO c', '09:00:04 WARN d']);
    expect(s.query({ fromId: 999 }).view).toHaveLength(6);
  });

  it('time range keeps untimed lines', () => {
    const s = store();
    const t = (h: string) => s.entries.find((e) => e.fields.time === h)!.tod!;
    expect(raws(s.query({ fromTime: t('09:00:01'), toTime: t('09:00:03') }))).toEqual(['09:00:01 ERROR b', 'unparsed line', '09:00:03 INFO c']);
  });

  it('context lines are marked and not duplicated when ranges overlap', () => {
    const s = store();
    const r = s.query({ included: { level: new Set(['ERROR']) }, context: 1 });
    expect(raws(r)).toEqual(['09:00:00 INFO a', '09:00:01 ERROR b', 'unparsed line', '09:00:04 WARN d', '09:00:05 ERROR e']);
    expect([...r.contextIds].sort()).toEqual([0, 2, 4]);
  });

  it('negative context is treated as none', () => {
    expect(store().query({ included: { level: new Set(['WARN']) }, context: -3 }).view).toHaveLength(1);
  });

  it('search matches are reported by view index and survive a broken regex as an error', () => {
    const s = store();
    expect(s.query({ search: { query: 'error' } }).matches).toEqual([1, 5]);
    const bad = s.query({ search: { query: '[', regex: true } });
    expect(bad.searchError).toBeTruthy();
    expect(bad.view).toHaveLength(6);
  });

  it('format counts and totals', () => {
    const r = store().query({});
    expect(r.total).toBe(6);
    expect(r.formatCounts.get('x')).toBe(5);
  });

  it('fieldsPresent and formatsPresent describe the loaded log', () => {
    const s = store();
    expect([...s.formatsPresent]).toEqual(['x']);
    expect([...s.fieldsPresent].sort()).toEqual(['fmt', 'level', 'msg', 'time']);
  });

  it('collapseRepeats never folds an unparsed line into a parsed run', () => {
    const s = new LogStore({ formats: [{ id: 'x', name: 'x', patterns: ['^(?<level>[A-Z]+) (?<msg>.*)$'] }] });
    s.load(['INFO retry 1', 'INFO retry 2', 'retry 3', 'INFO retry 4']);
    const r = s.query({ collapseRepeats: true });
    expect(raws(r)).toEqual(['INFO retry 1', 'retry 3', 'INFO retry 4']);
    expect(r.repeats.get(s.entries[0].id)).toEqual({ count: 2, expanded: false });
  });
});

describe('QA store editing', () => {
  it('removeBefore the first entry or an unknown one removes nothing', () => {
    const s = store();
    expect(s.removeBefore(s.entries[0])).toBe(0);
    expect(s.removeBefore({ ...s.entries[2] })).toBe(0);
  });

  it('remove then restore gives back the same ids and line numbers', () => {
    const s = store();
    const before = s.entries.map((e) => [e.id, e.line]);
    const removed = s.entries.slice(0, 3);
    expect(s.removeBefore(s.entries[3])).toBe(3);
    s.restore(removed);
    expect(s.entries.map((e) => [e.id, e.line])).toEqual(before);
  });

  it('a reparse after removing keeps the removal', () => {
    const s = store();
    s.removeBefore(s.entries[3]);
    s.reparse();
    expect(s.entries.map((e) => e.raw)).toEqual(['09:00:03 INFO c', '09:00:04 WARN d', '09:00:05 ERROR e']);
  });

  it('switching a format off makes its lines unparsed, switching it on parses them again', () => {
    const s = store();
    s.setVariant('x', 'off');
    expect(s.entries.every((e) => e.unparsed)).toBe(true);
    s.setVariant('x', 'plain');
    expect(s.entries.filter((e) => e.unparsed)).toHaveLength(1);
    expect(s.meta(s.entries[1], 'level')?.badge).toBe('ERR');
  });

  it('clear empties everything and notifies listeners', () => {
    const s = store();
    let n = 0;
    s.onChange(() => n++);
    s.clear();
    expect(s.entries).toHaveLength(0);
    expect(n).toBe(1);
  });

  it('runtime offsets: zero offsets are not listed, null goes back to the configured one', () => {
    const s = new LogStore({ time: { offsets: { a: '1s', b: 0 } } });
    expect(s.timeOffsets()).toEqual({ a: 1000 });
    s.setTimeOffset('a', 0);
    expect(s.timeOffsets()).toEqual({});
    expect(s.runtimeTimeOffsets).toEqual({ a: 0 });
    s.setTimeOffset('a', null);
    expect(s.timeOffset('a')).toBe(1000);
    expect(s.timeOffset(undefined)).toBe(0);
  });

  it('hidden config watches stop counting and come back', () => {
    const s = new LogStore({ formats: [{ id: 'x', name: 'x', patterns: ['^(?<msg>.*)$'] }], watches: [{ name: 'w', regex: 'boom' }] });
    s.load(['boom', 'BOOM', 'ok']);
    expect(s.watchStatus()[0].count).toBe(2); // default flag i
    s.setWatchHidden('w', true);
    expect(s.watchStatus()).toEqual([]);
    expect(s.hiddenConfigWatches.map((w) => w.name)).toEqual(['w']);
    s.setWatchHidden('w', false);
    expect(s.watchStatus()[0].count).toBe(2);
  });
});
