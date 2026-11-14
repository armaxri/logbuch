import { describe, expect, it } from 'vitest';
import { LogStore, parseQuery, parseQueryTime, queryEffect, type LogbuchConfig } from '../src';

const config: LogbuchConfig = {
  formats: [{ id: 'j', name: 'J', kind: 'json', fields: { time: ['ts'], level: ['lvl'], msg: ['msg'], host: ['host'] } }],
};
const rows = [
  { ts: '2026-11-13T09:12:00.000Z', lvl: 'info', host: 'gw-01', status: 200, durationMs: 120, msg: 'GET /a' },
  { ts: '2026-11-13T09:12:30.000Z', lvl: 'warn', host: 'gw-02', status: 404, durationMs: 250, msg: 'GET /b' },
  { ts: '2026-11-13T09:12:45.000Z', lvl: 'error', host: 'gw-02', status: 503, durationMs: 900, msg: 'GET /c' },
  { ts: '2026-11-13T09:13:10.000Z', lvl: 'info', host: 'gw-01', status: 500, durationMs: 40, value: 0.25, msg: 'GET /d' },
  { ts: '2026-11-13T09:14:00.000Z', lvl: 'debug', host: 'gw-03', status: 201, durationMs: 15, value: 0.75, msg: 'POST /e' },
];
const text = rows.map((r) => JSON.stringify(r)).join('\n');

function setup() {
  const s = new LogStore(config);
  s.load(text);
  const opts = { levels: s.compiled.levelOrder, timeZone: 'UTC' };
  const run = (q: string, timeZone = 'utc') => {
    const pq = parseQuery(q, s.fieldAliases(), opts);
    expect(pq.errors).toEqual([]);
    return s.query({ terms: pq.terms, timeZone }).view.map((e) => e.fields.msg.split(' ')[1]);
  };
  return { s, run, opts };
}

describe('query comparisons', () => {
  it('compares numbers', () => {
    const { run } = setup();
    expect(run('durationMs:>200')).toEqual(['/b', '/c']);
    expect(run('status:>=500')).toEqual(['/c', '/d']);
    expect(run('value:<0.5')).toEqual(['/d']);
    expect(run('-status:<300')).toEqual(['/b', '/c', '/d']);
  });

  it('orders levels by the level list, with aliases', () => {
    const { run } = setup();
    expect(run('level:>=warn')).toEqual(['/b', '/c']);
    expect(run('level:<info')).toEqual(['/e']);
    expect(run('lvl:>w')).toEqual(['/c']);
  });

  it('compares clock times in the display zone and dates', () => {
    const { run } = setup();
    expect(run('time:>09:12:30')).toEqual(['/c', '/d', '/e']);
    expect(run('time:<2026-11-13T09:13')).toEqual(['/a', '/b', '/c']);
    expect(run('time:>=09:12:30 time:<09:13')).toEqual(['/b', '/c']);
    // Europe/Berlin is UTC+1 in November
    expect(run('time:>10:13', 'Europe/Berlin')).toEqual(['/d', '/e']);
  });

  it('parses query times', () => {
    expect(parseQueryTime('09:12')).toEqual({ tod: (9 * 60 + 12) * 60000 });
    expect(parseQueryTime('2026-11-13T09:13Z')).toEqual({ time: Date.UTC(2026, 10, 13, 9, 13) });
    expect(parseQueryTime('2026-11-13 10:13', 'Europe/Berlin')).toEqual({ time: Date.UTC(2026, 10, 13, 9, 13) });
    expect(parseQueryTime('25:00')).toBeNull();
  });
});

describe('query OR and groups', () => {
  it('combines alternatives and groups', () => {
    const { run } = setup();
    expect(run('level:error OR status:>=500')).toEqual(['/c', '/d']);
    expect(run('(level:error OR status:>=500) -host:gw-02')).toEqual(['/d']);
    expect(run('host:gw-01 (status:404 OR durationMs:<50)')).toEqual(['/d']);
    expect(run('-(host:gw-01 OR host:gw-02)')).toEqual(['/e']);
    expect(run('POST OR /b')).toEqual(['/b', '/e']);
    expect(run('((level:warn))')).toEqual(['/b']);
  });

  it('keeps free text at the top level for highlighting', () => {
    const q = parseQuery('connect() timeout level:error');
    expect(q.free).toBe('connect() timeout');
    expect(q.terms).toHaveLength(1);
  });

  it('reports syntax errors instead of filtering silently', () => {
    const { opts } = setup();
    const err = (q: string) => parseQuery(q, {}, opts).errors[0];
    expect(err('(level:error')).toMatch(/Missing "\)"/);
    expect(err('level:error)')).toMatch(/Unexpected "\)"/);
    expect(err('level:error OR')).toMatch(/OR needs/);
    expect(err('OR level:error')).toMatch(/OR needs/);
    expect(err('status:>abc')).toMatch(/expected a number/);
    expect(err('status:>')).toMatch(/value must follow/);
    expect(err('level:>=loud')).toMatch(/unknown level/);
    expect(err('time:>9h')).toMatch(/expected a time/);
    expect(err('"open quote')).toMatch(/closing quote/);
    expect(err('()')).toMatch(/Empty group/);
    expect(err('msg:/(/')).toBeTruthy();
    expect(parseQuery('level:error,warn -"queue full" /x+/ "a b"', {}, opts).errors).toEqual([]);
  });
});

describe('times without a date in logs over several days', () => {
  const days = [
    '2026-11-13T09:00:00.000Z', '2026-11-13T10:00:00.000Z',
    '2026-11-14T09:00:00.000Z', '2026-11-14T10:00:00.000Z',
  ].map((ts, i) => JSON.stringify({ ts, lvl: 'info', msg: `m${i}` })).join('\n');

  it('compares the time of day without a reference day, and that day’s time with one', () => {
    const s = new LogStore(config);
    s.load(days);
    const run = (day?: string) => {
      const pq = parseQuery('time:>09:30', {}, { timeZone: 'UTC', day });
      return { msgs: s.query({ terms: pq.terms, timeZone: 'utc' }).view.map((e) => e.fields.msg), resolved: pq.resolvedTimes };
    };
    expect(run().msgs).toEqual(['m1', 'm3']);
    expect(run().resolved).toEqual([]);
    const d = run('2026-11-14');
    expect(d.msgs).toEqual(['m3']);
    expect(d.resolved).toEqual([{ text: 'time:>09:30', time: Date.UTC(2026, 10, 14, 9, 30) }]);
    expect(run('2026-11-13').msgs).toEqual(['m1', 'm2', 'm3']);
    // a written date wins over the reference day
    expect(parseQuery('time:<2026-11-13T09:30', {}, { timeZone: 'UTC', day: '2026-11-14' }).resolvedTimes).toEqual([]);
    expect(s.dateRange()).toEqual({ min: Date.UTC(2026, 10, 13, 9), max: Date.UTC(2026, 10, 14, 10) });
  });

  it('describes whether a query filters or highlights', () => {
    const fx = (q: string) => queryEffect(parseQuery(q));
    expect(fx('timeout')).toEqual({ filters: false, highlight: 'timeout', textFilters: [] });
    expect(fx('level:error timeout')).toEqual({ filters: true, highlight: 'timeout', textFilters: [] });
    expect(fx('timeout OR refused')).toEqual({ filters: true, highlight: '', textFilters: ['timeout', 'refused'] });
    expect(fx('(level:error OR /fail/) -"queue full"')).toEqual({ filters: true, highlight: '', textFilters: ['/fail/'] });
  });
});
