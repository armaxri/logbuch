import { describe, expect, it } from 'vitest';
import { LogStore, collectMetrics, compileMetric, suggestMetrics, parseMetricValue } from '../src';

const cfg = {
  formats: [{ id: 'gw', name: 'gw', patterns: ['^(?<time>\\S+) (?<host>\\S+) \\| (?<msg>.*)$'] }],
};
const lines = [
  '2026-11-13T09:00:00.000Z gw-01 | read temperature=21.4C humidity=48%',
  '2026-11-13T09:00:01.000Z gw-02 | read temperature=24.0C humidity=41%',
  '2026-11-13T09:00:02.000Z gw-01 | read temperature=21.9C humidity=47%',
  '2026-11-13T09:00:02.500Z gw-01 | upload rejected: HTTP 503',
  '2026-11-13T09:00:03.000Z gw-02 | upload took 312 ms',
];

describe('metrics', () => {
  const store = new LogStore(cfg);
  store.load(lines);
  const key = (e: Parameters<typeof store.timeKey>[0]) => store.timeKey(e);

  it('extracts values per key (parallel series) and counts lines without a capture group', () => {
    const ms = [
      compileMetric({ name: 'temperature', regex: 'temperature=(-?\\d+(?:\\.\\d+)?)', by: 'host', unit: '°C' }),
      compileMetric({ name: '503', regex: 'HTTP 503' }),
    ];
    const s = collectMetrics(store.entries, ms, key);
    expect(s.map((x) => `${x.metric}/${x.key}/${x.kind}`)).toEqual(['temperature/gw-01/value', 'temperature/gw-02/value', '503//count']);
    expect(s[0].v).toEqual([21.4, 21.9]);
    expect(s[1].v).toEqual([24]);
    expect(s[0].t[1] - s[0].t[0]).toBe(2000);
    expect(s[2].v).toEqual([1]);
  });

  it('uses the named group value and validates regexes', () => {
    const s = collectMetrics(store.entries, [compileMetric({ name: 'h', regex: '(read) .*humidity=(?<value>\\d+)' })], key);
    expect(s[0].v).toEqual([48, 41, 47]);
    expect(() => compileMetric({ name: 'bad', regex: '(' })).toThrow(/metric "bad"/);
  });

  it('parses numbers loosely', () => {
    expect(parseMetricValue('21.4C')).toBe(21.4);
    expect(parseMetricValue('1,5')).toBe(1.5);
    expect(parseMetricValue('n/a')).toBeNull();
  });

  it('suggests metrics for numbers in a message', () => {
    expect(suggestMetrics('read temperature=21.4C humidity=48%').map((s) => [s.name, s.unit])).toEqual([['temperature', 'C'], ['humidity', '%']]);
    const took = suggestMetrics('uploaded batch of 64 records, took 312 ms');
    expect(took.map((s) => s.name)).toEqual(['records', 'took']);
    expect(took[1].unit).toBe('ms');
    const re = new RegExp(took[1].regex);
    expect(re.exec('uploaded batch of 64 records, took 1400 ms')![1]).toBe('1400');
    expect(suggestMetrics('i2c bus 1 addr 0x77 nack').map((s) => s.name)).toEqual(['bus']);
  });
});
