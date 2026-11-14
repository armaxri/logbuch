import { describe, expect, it } from 'vitest';
import { LogStore } from '../src';

const config = {
  formats: [{ id: 'g', name: 'G', patterns: ['^(?<msg>.*)$'] }],
  watches: [{ name: 'heartbeat', regex: 'heartbeat', absentFor: '30s' }, { name: 'errors', regex: 'error' }],
};

describe('watch on absence (heartbeat)', () => {
  it('reports a silence once and marks the line that ends it', () => {
    let now = 0;
    const s = new LogStore(config, { now: () => now });
    s.load(['old heartbeat']); // loaded lines do not count as live
    expect(s.checkAbsence()).toEqual([]);
    s.append(['heartbeat']);
    now = 29_000;
    s.append(['work']);
    expect(s.checkAbsence()).toEqual([]);
    now = 31_000;
    const a = s.checkAbsence();
    expect(a.map((x) => [x.watch.name, x.silentMs, x.last?.raw])).toEqual([['heartbeat', 31_000, 'heartbeat']]);
    expect(s.checkAbsence()).toEqual([]); // once per silence
    expect(s.watchStatus().find((w) => w.name === 'heartbeat')?.silentMs).toBe(31_000);
    now = 45_000;
    s.append(['heartbeat again']);
    const back = s.entries[s.entries.length - 1];
    expect(back.absence).toEqual({ watch: 'heartbeat', ms: 45_000, live: true });
    expect(s.watchStatus().find((w) => w.name === 'heartbeat')?.silentMs).toBeUndefined();
    now = 70_000;
    expect(s.checkAbsence()).toEqual([]);
    now = 76_000;
    expect(s.checkAbsence()).toHaveLength(1);
  });

  it('measures from the start of live input when nothing matched yet', () => {
    let now = 1000;
    const s = new LogStore(config, { now: () => now });
    s.append(['work']);
    now = 31_000;
    expect(s.checkAbsence().map((x) => [x.silentMs, x.last])).toEqual([[30_000, null]]);
  });

  it('rejects invalid durations', () => {
    expect(() => new LogStore({ ...config, watches: [{ name: 'x', regex: 'x', absentFor: 'soon' }] })).toThrow(/absentFor/);
  });

  const timed = {
    formats: [{ id: 't', name: 'T', patterns: ['^(?<time>\\S+) (?<msg>.*)$'] }],
    watches: [{ name: 'heartbeat', regex: 'heartbeat', absentFor: '30s' }],
  };
  const at = (s: number, msg: string) => `${new Date(Date.UTC(2026, 10, 13, 9, 0, s)).toISOString()} ${msg}`;

  it('marks gaps between matching lines of a loaded log, also after a re-parse', () => {
    let notified = 0;
    const s = new LogStore(timed);
    s.onWatch(() => notified++);
    s.load([at(0, 'heartbeat'), at(20, 'heartbeat'), at(40, 'work'), at(65, 'heartbeat'), at(80, 'heartbeat')]);
    const gaps = () => s.entries.filter((e) => e.absence).map((e) => [e.fields.msg, e.absence!.ms]);
    expect(gaps()).toEqual([['heartbeat', 45_000]]);
    expect(notified).toBe(0);
    s.setConfig({ ...timed, extraLevels: [] }); // re-parse
    expect(gaps()).toEqual([['heartbeat', 45_000]]);
    s.setConfig({ ...timed, watches: [{ name: 'heartbeat', regex: 'heartbeat', absentFor: '10s' }] });
    expect(gaps()).toEqual([['heartbeat', 20_000], ['heartbeat', 45_000], ['heartbeat', 15_000]]);
    s.setConfig({ ...timed, watches: [] });
    expect(gaps()).toEqual([]);
  });

  it('keeps silences measured during live input across a re-parse', () => {
    let now = 0;
    const s = new LogStore({ ...timed, formats: [{ id: 'g', name: 'G', patterns: ['^(?<msg>.*)$'] }] }, { now: () => now });
    s.append(['heartbeat']);
    now = 40_000;
    s.checkAbsence();
    s.append(['heartbeat']);
    expect(s.entries[1].absence).toEqual({ watch: 'heartbeat', ms: 40_000, live: true });
    s.reparse();
    expect(s.entries[1].absence).toEqual({ watch: 'heartbeat', ms: 40_000, live: true });
    expect(s.entries[0].absence).toBeUndefined();
    now = 80_000;
    expect(s.checkAbsence()).toHaveLength(1); // still measuring after the re-parse
  });
});
