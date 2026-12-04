/**
 * QA: message patterns, metrics, state machines, spans and the store's time helpers.
 */
import { describe, expect, it } from 'vitest';
import {
  collectMetrics, collectStates, compileMachine, compileMetric, LogStore, normalizePattern,
  parseMetricValue, stateOf, suggestMetrics, type LogEntry,
} from '../src';

const entry = (i: number, msg: string, fields: Record<string, string> = {}, ts: number | null = i * 1000): LogEntry =>
  ({ id: i, line: i, raw: msg, fields: { msg, ...fields }, ts, tod: null } as LogEntry);

describe('QA normalizePattern', () => {
  it('masks uuids, IPs with ports, ISO and clock times, hex, numbers with units', () => {
    expect(normalizePattern('req 123e4567-e89b-12d3-a456-426614174000 from 10.0.0.1:443 at 2026-11-13T09:12:05.1Z took 12ms (0x1F, deadbeefcafe12)'))
      .toBe('req <uuid> from <ip> at <time> took <n> (<hex>, <hex>)');
    expect(normalizePattern('at 09:12:05,123 value -3.5% done')).toBe('at <time> value <n>% done');
  });

  it('keeps numbers glued to letters, masks dashed numbers, collapses whitespace', () => {
    expect(normalizePattern('worker-2   v2.4  gw01')).toBe('worker-<n> v2.4 gw01');
  });

  it('masks quoted strings and cuts at 200 characters', () => {
    expect(normalizePattern('user "bob" said \'hi\'')).toBe('user "…" said "…"');
    expect(normalizePattern('x'.repeat(300))).toHaveLength(200);
  });

  it('BUG QA-22: an apostrophe in a contraction starts a quoted string – "Couldn\'t open \'a\'" and "… \'b\'" get different patterns', () => {
    expect(normalizePattern("Couldn't open file 'a.txt'")).toBe(normalizePattern("Couldn't open file 'b.txt'"));
  });
});

describe('QA metrics', () => {
  it('counts lines without a capture group; non-capturing groups do not count as value', () => {
    expect(compileMetric({ name: 'm', regex: 'HTTP (?:503|504)' }).kind).toBe('count');
    expect(compileMetric({ name: 'm', regex: 'took (\\d+)' }).kind).toBe('value');
  });

  it('reports bad regexes with the metric name', () => {
    expect(() => compileMetric({ name: 'temp', regex: '(' })).toThrow(/metric "temp"/);
  });

  it('skips entries without a time or without a number; field raw and per key series', () => {
    const m = compileMetric({ name: 't', regex: 't=(\\S+)', by: 'host', field: 'raw' });
    const es = [entry(1, 't=1', { host: 'b' }), entry(2, 't=x', { host: 'a' }), entry(3, 't=3', { host: 'a' }, null), entry(4, 't=4', { host: 'a' })];
    const s = collectMetrics(es, [m], (e) => e.ts);
    expect(s.map((x) => [x.key, x.v])).toEqual([['a', [4]], ['b', [1]]]);
  });

  it('sorts out-of-order points by time and keeps ids aligned', () => {
    const m = compileMetric({ name: 'v', regex: 'v=(\\d+)' });
    const es = [entry(1, 'v=1', {}, 3000), entry(2, 'v=2', {}, 1000), entry(3, 'v=3', {}, 2000)];
    const [s] = collectMetrics(es, [m], (e) => e.ts);
    expect([s.t, s.v, s.ids]).toEqual([[1000, 2000, 3000], [2, 3, 1], [2, 3, 1]]);
  });

  it('parseMetricValue: decimal comma, exponent, units, junk', () => {
    expect(parseMetricValue('1,5')).toBe(1.5);
    expect(parseMetricValue('2.5e3ms')).toBe(2500);
    expect(parseMetricValue('-21.4C')).toBe(-21.4);
    expect(parseMetricValue('n/a')).toBeNull();
    expect(parseMetricValue(undefined)).toBeNull();
  });

  it('suggestMetrics skips ids and versions and keeps units', () => {
    expect(suggestMetrics('gw-01 v2.4 0x77 queue=12 took 30 ms').map((x) => [x.name, x.value, x.unit])).toEqual([['queue', 12, undefined], ['took', 30, 'ms']]);
  });

  it('BUG QA-23: a "g" flag on a metric makes the regex stateful – every other line is skipped', () => {
    const m = compileMetric({ name: 'x', regex: 'v=(\\d+)', flags: 'g' });
    const [s] = collectMetrics([1, 2, 3].map((i) => entry(i, `v=${i}`)), [m], (e) => e.ts);
    expect(s.v).toEqual([1, 2, 3]);
  });

  it('BUG QA-24: numbers with thousands separators are read as decimals (1,234,567 → 1.234)', () => {
    expect(parseMetricValue('1,234,567')).toBe(1234567);
  });
});

describe('QA state machines', () => {
  it('needs regex or events; bad regexes name the rule', () => {
    expect(() => compileMachine({ name: 'm' })).toThrow(/needs "regex" or "events"/);
    expect(() => compileMachine({ name: 'm', events: [{ match: 'ok', state: 'A' }, { match: '(', state: 'B' }] })).toThrow(/event 2/);
  });

  it('regex without groups uses the whole match; events are a fallback when the regex does not match', () => {
    const m = compileMachine({ name: 'm', regex: 'ONLINE|OFFLINE', events: [{ match: 'timed out', state: 'LOST' }] });
    expect(stateOf(m, entry(1, 'now ONLINE'))).toEqual({ state: 'ONLINE', key: '' });
    expect(stateOf(m, entry(2, 'request timed out'))).toEqual({ state: 'LOST', key: '' });
    expect(stateOf(m, entry(3, 'nothing'))).toBeNull();
  });

  it('unparsed lines are searched in the raw text; missing field gives no state', () => {
    const m = compileMachine({ name: 'm', regex: 'state=(\\w+)', field: 'app' });
    expect(stateOf(m, { ...entry(1, 'x'), unparsed: true, raw: 'state=UP' } as LogEntry)).toEqual({ state: 'UP', key: '' });
    expect(stateOf(m, entry(2, 'state=UP'))).toBeNull();
  });

  it('wildcard transitions and an end time closing the last segments', () => {
    const m = compileMachine({ name: 'm', regex: 'state=(\\w+)', transitions: ['*->OFFLINE', 'OFFLINE->*'] });
    const [r] = collectStates([entry(1, 'state=A'), entry(2, 'state=OFFLINE'), entry(3, 'state=B'), entry(4, 'state=C')], [m], (e) => e.ts, 10_000);
    expect(r.instances[0].transitions.map((t) => t.allowed)).toEqual([true, true, false]);
    expect(r.violations).toBe(1);
    expect(r.instances[0].segments.at(-1)).toMatchObject({ state: 'C', from: 4000, to: 10_000 });
  });

  it('configured states come first in the legend', () => {
    const m = compileMachine({ name: 'm', regex: 'state=(\\w+)', states: ['Z', 'A'] });
    expect(collectStates([entry(1, 'state=B')], [m], (e) => e.ts)[0].states).toEqual(['Z', 'A', 'B']);
  });

  it('BUG QA-25: the same state in different case ("running" then "RUNNING") counts as a transition and as an unexpected one', () => {
    const m = compileMachine({ name: 'm', regex: 'state=(\\w+)', transitions: ['RUNNING->STOPPED'] });
    const [r] = collectStates([entry(1, 'state=running'), entry(2, 'state=RUNNING'), entry(3, 'state=stopped')], [m], (e) => e.ts);
    expect(r.violations).toBe(0);
  });
});

describe('QA spans', () => {
  const fmt = { formats: [{ id: 't', name: 't', patterns: ['^(?<time>\\S+) (?<job>\\S+) (?<msg>.*)$'] }] };

  it('spans are keyed: interleaved instances are measured separately', () => {
    const s = new LogStore({ ...fmt, spans: [{ name: 'job', key: 'job', start: { regex: 'start' }, end: { regex: 'done' } }] });
    s.load(['2026-11-13T09:00:00Z a start', '2026-11-13T09:00:01Z b start', '2026-11-13T09:00:05Z a done', '2026-11-13T09:00:03Z b done']);
    expect(s.entries.map((e) => e.fields.duration)).toEqual([undefined, undefined, '5000', '2000']);
    expect(s.spanStartOf(s.entries[2])?.fields.job).toBe('a');
  });

  it('an end without a start is ignored; a restart replaces the open start', () => {
    const s = new LogStore({ ...fmt, spans: [{ name: 'x', start: { regex: 'start' }, end: { regex: 'done' } }] });
    s.load(['2026-11-13T09:00:00Z a done', '2026-11-13T09:00:01Z a start', '2026-11-13T09:00:04Z a start', '2026-11-13T09:00:05Z a done']);
    expect(s.entries.map((e) => e.fields.duration)).toEqual([undefined, undefined, undefined, '1000']);
  });

  it('spanStats with no instances returns nulls', () => {
    const s = new LogStore({ ...fmt, spans: [{ name: 'x', start: { regex: 'start' }, end: { regex: 'done' } }] });
    s.load(['2026-11-13T09:00:00Z a nothing']);
    expect(s.spanStats()).toEqual([{ name: 'x', count: 0, p50: null, p95: null, max: null, mean: null, slowest: [], open: [] }]);
  });

  it('a span may start and end on lines from unparsed text (msg = raw)', () => {
    const s = new LogStore({ ...fmt, spans: [{ name: 'x', start: { regex: 'BEGIN' }, end: { regex: 'END' } }] });
    s.load(['2026-11-13T09:00:00Z a BEGIN', 'END without time']);
    expect(s.entries[1].fields.span).toBeUndefined(); // no time on the end line: no duration
  });

  it('BUG QA-26: a span across midnight in a log with clock times only gets duration 0', () => {
    const s = new LogStore({ formats: [{ id: 'x', name: 'x', patterns: ['^(?<time>\\d\\d:\\d\\d:\\d\\d) (?<msg>.*)$'] }], spans: [{ name: 's', start: { regex: 'begin' }, end: { regex: 'end' } }] });
    s.load(['23:59:59 begin', '00:00:01 end']);
    expect(s.entries[1].fields.duration).toBe('2000');
  });
});

describe('QA store time helpers', () => {
  const s = new LogStore({ formats: [{ id: 't', name: 't', patterns: ['^(?<time>\\S+) (?<msg>.*)$'] }] });

  it('timeText in a time format, falling back to the logged text without a time', () => {
    s.load(['2026-11-13T09:00:00.5Z a', 'nope b', '2026-11-13T09:00:02Z c']);
    expect(s.timeText(s.entries[0], 'Europe/Berlin', 'time')).toBe('10:00:00.500');
    expect(s.entries[1].ts).toBeNull();
    expect(s.timeText(s.entries[1], 'UTC', 'iso')).toBe('nope'); // the logged text
    expect(s.timeText(s.entries[2], 'UTC', 'previous')).toBe('+1.500s');
    expect(s.timeText(s.entries[2], 'UTC', 'start')).toBe('+1.500s');
  });

  it('dateRange and hasDates', () => {
    expect(s.hasDates).toBe(true);
    expect(s.dateRange()).toEqual({ min: Date.UTC(2026, 10, 13, 9, 0, 0, 500), max: Date.UTC(2026, 10, 13, 9, 0, 2) });
  });

  it('timeOfDayIn: source, utc and a named zone', () => {
    const e = s.entries[0];
    expect(s.timeOfDayIn('source')(e)).toBe(9 * 3600000 + 500);
    expect(s.timeOfDayIn('UTC')(e)).toBe(9 * 3600000 + 500);
    expect(s.timeOfDayIn('Asia/Tokyo')(e)).toBe(18 * 3600000 + 500);
  });

  it('BUG QA-5: an invalid display zone throws from timeText instead of falling back', () => {
    expect(() => s.timeText(s.entries[0], 'Europe/Berln')).not.toThrow();
  });
});
