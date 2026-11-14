import { describe, expect, it } from 'vitest';
import { LogStore, formatOffset, parseDuration } from '../src';

const config = { formats: [{ id: 'g', name: 'G', patterns: ['^(?<time>\\S+) (?<msg>.*)$'] }] };
const a = ['2026-11-13T09:00:01.000Z a1', '2026-11-13T09:00:03.000Z a2'];
const b = ['2026-11-13T09:00:02.500Z b1', '2026-11-13T09:00:04.500Z b2']; // b's clock is 1.8 s ahead

describe('durations', () => {
  it('parses offsets and durations', () => {
    expect(parseDuration('+1.8s')).toBe(1800);
    expect(parseDuration('-250ms')).toBe(-250);
    expect(parseDuration(-250)).toBe(-250);
    expect(parseDuration('30s')).toBe(30000);
    expect(parseDuration('2m')).toBe(120000);
    expect(parseDuration('1 h')).toBe(3600000);
    expect(parseDuration('soon')).toBeNull();
    expect(formatOffset(-1800)).toBe('−1.8 s');
    expect(formatOffset(250)).toBe('+250 ms');
  });
});

describe('time offsets per origin', () => {
  const order = (s: LogStore) => s.entries.map((e) => e.fields.msg).join(' ');

  it('applies configured offsets to time keys, order and shown time', () => {
    const s = new LogStore({ ...config, time: { offsets: { 'b.log': '-1.8s' } } });
    s.loadSources([{ name: 'a.log', text: a }, { name: 'b.log', text: b }]);
    expect(order(s)).toBe('b1 a1 b2 a2');
    const b1 = s.entries[0];
    expect(b1.ts).toBe(Date.UTC(2026, 10, 13, 9, 0, 0, 700));
    expect(s.timeText(b1, 'source')).toBe('2026-11-13T09:00:00.700Z');
    expect(s.timeText(s.entries[1], 'source')).toBe('2026-11-13T09:00:01.000Z');
    expect(s.timeOffsets()).toEqual({ 'b.log': -1800 });
  });

  it('shifts at runtime without re-parsing and goes back to the configured offset', () => {
    const s = new LogStore(config);
    s.loadSources([{ name: 'a.log', text: a }, { name: 'b.log', text: b }]);
    expect(order(s)).toBe('a1 b1 a2 b2');
    s.setTimeOffset('b.log', 1000);
    expect(order(s)).toBe('a1 a2 b1 b2');
    expect(s.runtimeTimeOffsets).toEqual({ 'b.log': 1000 });
    s.setTimeOffset('b.log', null);
    expect(order(s)).toBe('a1 b1 a2 b2');
    expect(s.timeOffsets()).toEqual({});
  });

  it('keeps offsets for live lines and across a re-parse', () => {
    const s = new LogStore(config);
    s.loadSources([{ name: 'a.log', text: a }, { name: 'b.log', text: b }]);
    s.setTimeOffset('b.log', -3000);
    s.append(['2026-11-13T09:00:06.000Z b3'], 'b.log');
    s.append(['2026-11-13T09:00:04.000Z a3'], 'a.log');
    expect(order(s)).toBe('b1 a1 b2 a2 b3 a3');
    s.reparse();
    expect(order(s)).toBe('b1 a1 b2 a2 b3 a3');
  });

  it('rejects invalid offsets in the config', () => {
    expect(() => new LogStore({ ...config, time: { offsets: { x: 'later' } } })).toThrow(/time.offsets/);
  });
});
