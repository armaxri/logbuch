import { describe, expect, it } from 'vitest';
import { LogStore } from '../src';

const lines = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `2026-11-13T09:00:00.000Z INFO line ${from + i}`);
const config = { maxLines: 100, formats: [{ id: 'g', name: 'G', patterns: ['^(?<time>\\S+) (?<level>\\S+) (?<msg>.*)$'] }] };

describe('ring buffer limits', () => {
  it('counts lines dropped while loading separately from live input', () => {
    const s = new LogStore(config);
    s.load(lines(250));
    expect(s.entries).toHaveLength(100);
    expect(s.loadDropped).toBe(150);
    expect(s.dropped).toBe(150);
    expect(s.entries[0].fields.msg).toBe('line 150');
    s.append(lines(20, 250));
    expect(s.dropped).toBe(170);
    expect(s.loadDropped).toBe(150);
  });

  it('keeps the counts across a re-parse', () => {
    const s = new LogStore(config);
    s.load(lines(250));
    s.reparse();
    expect(s.loadDropped).toBe(150);
  });

  it('loads everything with a raised limit', () => {
    const s = new LogStore(config);
    s.maxLinesOverride = 250;
    s.load(lines(250));
    expect(s.entries).toHaveLength(250);
    expect(s.loadDropped).toBe(0);
    expect(s.maxLines).toBe(250);
  });

  it('does not drop within the 10 % slack', () => {
    const s = new LogStore(config);
    s.load(lines(105));
    expect(s.entries).toHaveLength(105);
    expect(s.loadDropped).toBe(0);
  });
});
