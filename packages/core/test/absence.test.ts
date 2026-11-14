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
    expect(back.absence).toEqual({ watch: 'heartbeat', ms: 45_000 });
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
});
