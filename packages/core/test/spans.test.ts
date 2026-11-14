import { describe, expect, it } from 'vitest';
import { LogStore } from '../src';

const config = {
  formats: [{ id: 'g', name: 'G', patterns: ['^(?<time>\\S+) (?<req>\\S+) (?<msg>.*)$'] }],
  spans: [
    { name: 'req', key: 'req', start: { regex: '^start' }, end: { regex: '^done' } },
    { name: 'boot', start: { regex: '^boot begin' }, end: { regex: '^boot end' } },
  ],
};
const t = (ms: number) => new Date(Date.UTC(2026, 10, 13, 9) + ms).toISOString();

describe('span analysis', () => {
  it('reports count, percentiles, slowest and open spans', () => {
    const lines: string[] = [];
    // 10 requests with durations 100..1000 ms, plus two that never finish
    for (let i = 1; i <= 10; i++) { lines.push(`${t(i * 2000)} r${i} start`); lines.push(`${t(i * 2000 + i * 100)} r${i} done`); }
    lines.push(`${t(30000)} r11 start`, `${t(31000)} r12 start`);
    const s = new LogStore(config);
    s.load(lines);
    const [req, boot] = s.spanStats({ slowest: 3 });
    expect(req).toMatchObject({ name: 'req', count: 10, p50: 500, p95: 1000, max: 1000, mean: 550 });
    expect(req.slowest.map((e) => e.fields.req)).toEqual(['r10', 'r9', 'r8']);
    expect(req.open.map((e) => e.fields.req)).toEqual(['r11', 'r12']);
    expect(s.spanStartOf(req.slowest[0])?.fields.msg).toBe('start');
    expect(boot).toMatchObject({ count: 0, p50: null, max: null, open: [] });
    expect(s.spanStats({ name: 'boot' })).toHaveLength(1);
  });

  it('forgets open spans whose start line was removed', () => {
    const s = new LogStore(config);
    s.load([`${t(0)} a start`, `${t(1000)} b start`, `${t(2000)} b done`]);
    expect(s.spanStats()[0].open).toHaveLength(1);
    s.removeBefore(s.entries[1]);
    expect(s.spanStats()[0].open).toHaveLength(0);
  });

  it('can be limited to the visible lines', () => {
    const s = new LogStore(config);
    s.load([`${t(0)} a start`, `${t(100)} a done`, `${t(1000)} b start`, `${t(1500)} b done`, `${t(2000)} c start`]);
    const view = s.query({ terms: [{ text: 'b', negate: true }] }).view;
    const [req] = s.spanStats({ within: view });
    expect(req).toMatchObject({ count: 1, max: 100 });
    expect(req.open.map((e) => e.fields.req)).toEqual(['c']);
    expect(s.spanStats({ within: [] })[0]).toMatchObject({ count: 0, open: [] });
  });
});
