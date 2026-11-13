import { describe, expect, it } from 'vitest';
import { LogStore, collectStates, compileMachine } from '../src';

const store = new LogStore({ formats: [{ id: 'x', name: 'x', patterns: ['^(?<time>\\S+) (?<host>\\S+) (?<msg>.*)$'] }] });
store.load([
  '2026-11-13T09:00:00.000Z gw-01 boot state=INIT',
  '2026-11-13T09:00:01.000Z gw-02 boot state=INIT',
  '2026-11-13T09:00:02.000Z gw-01 state=RUNNING',
  '2026-11-13T09:00:03.000Z gw-01 state=RUNNING',
  '2026-11-13T09:00:04.000Z gw-01 state=INIT',
  '2026-11-13T09:00:05.000Z gw-02 connected to broker',
  '2026-11-13T09:00:06.000Z gw-02 peer reset connection',
  '2026-11-13T09:00:07.000Z gw-02 connect timed out',
]);
const key = (e: (typeof store.entries)[number]) => store.timeKey(e);

describe('state machines', () => {
  it('keeps machines and instances apart and reports unexpected transitions', () => {
    const service = compileMachine({ name: 'service', regex: 'state=(\\w+)', key: 'host', transitions: ['INIT->RUNNING', 'RUNNING->DEGRADED', 'DEGRADED->RUNNING'] });
    const uplink = compileMachine({
      name: 'uplink', key: 'host',
      events: [{ match: 'connected to broker', state: 'ONLINE' }, { match: 'peer reset', state: 'RECONNECTING' }, { match: 'timed out', state: 'OFFLINE' }],
      transitions: ['ONLINE->RECONNECTING', 'RECONNECTING->ONLINE', 'RECONNECTING->OFFLINE'],
    });
    const [s, u] = collectStates(store.entries, [service, uplink], key);
    expect(s.instances.map((i) => [i.key, i.segments.map((x) => x.state)])).toEqual([['gw-01', ['INIT', 'RUNNING', 'INIT']], ['gw-02', ['INIT']]]);
    expect(s.violations).toBe(1); // RUNNING->INIT
    expect(s.instances[0].segments[1]).toMatchObject({ to: s.instances[0].segments[2].from });
    expect(s.instances[0].segments[1].to - s.instances[0].segments[1].from).toBe(2000);
    expect(u.instances.map((i) => [i.key, i.segments.map((x) => x.state)])).toEqual([['gw-02', ['ONLINE', 'RECONNECTING', 'OFFLINE']]]);
    expect(u.violations).toBe(0);
    expect(u.states).toEqual(['ONLINE', 'RECONNECTING', 'OFFLINE']);
  });

  it('uses a key group and wildcards', () => {
    const m = compileMachine({ name: 'm', regex: '(?<key>gw-\\d+).*state=(?<state>\\w+)', field: 'raw', transitions: ['*->RUNNING', 'RUNNING->*'] });
    const [r] = collectStates(store.entries, [m], key);
    expect(r.instances.map((i) => i.key)).toEqual(['gw-01', 'gw-02']);
    expect(r.violations).toBe(0);
    expect(() => compileMachine({ name: 'bad' })).toThrow(/needs/);
  });
});
