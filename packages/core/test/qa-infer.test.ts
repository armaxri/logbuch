/**
 * QA: format detection (inferFormat) and the studio building blocks on ambiguous inputs.
 */
import { describe, expect, it } from 'vitest';
import { buildPattern, fieldName, inferFormat, LogStore, suggestFields, tokenizeLine } from '../src';

const kinds = (line: string) => tokenizeLine(line).map((t) => `${t.kind}:${t.text}`);

describe('QA tokenizeLine', () => {
  it('empty and whitespace-only lines give no tokens', () => {
    expect(tokenizeLine('')).toEqual([]);
    expect(tokenizeLine('   \t ')).toEqual([]);
  });

  it('recognises every timestamp shape of the catalogue', () => {
    expect(kinds('13/Nov/2026:09:12:05 +0000 x')[0]).toBe('time:13/Nov/2026:09:12:05 +0000');
    expect(kinds('Nov  3 09:12:05 x')[0]).toBe('time:Nov  3 09:12:05');
    expect(kinds('2026/11/13 09:12:05.1 x')[0]).toBe('time:2026/11/13 09:12:05.1');
    expect(kinds('11-13 09:12:05.119 x')[0]).toBe('time:11-13 09:12:05.119');
    expect(kinds('E1113 09:12:05.169284 x')[0]).toBe('time:E1113 09:12:05.169284');
    expect(kinds('1794561125.041 x')[0]).toBe('time:1794561125.041');
    expect(kinds('1794561125041 x')[0]).toBe('time:1794561125041');
  });

  it('short numbers are numbers, not times', () => {
    expect(kinds('pid 4711')).toEqual(['word:pid', 'number:4711']);
    expect(kinds('-12.5')).toEqual(['number:-12.5']);
  });

  it('an unclosed bracket is a word, a long quote is not one token', () => {
    expect(kinds('[main oops')).toEqual(['word:[main', 'word:oops']);
    expect(kinds(`"${'x'.repeat(300)}" y`)[0].startsWith('word:')).toBe(true);
    expect(kinds('[] y')).toEqual(['word:[]', 'word:y']);
  });

  it('splits trailing punctuation and file:line:col', () => {
    expect(kinds('INFO: started,')).toEqual(['word:INFO', 'punct::', 'word:started', 'punct:,']);
    expect(kinds('src/a.rs:12:')).toEqual(['word:src/a.rs', 'punct::', 'number:12', 'punct::']);
    expect(kinds('host:80')).toEqual(['word:host:80']); // no path separator: not a file
  });

  it('records whether whitespace preceded a token', () => {
    expect(tokenizeLine('a [b]c').map((t) => t.spaceBefore)).toEqual([false, true, false]);
  });
});

describe('QA suggestFields and buildPattern', () => {
  it('a line with no time and no level gets no message either', () => {
    expect(suggestFields(tokenizeLine('just some words'))).toEqual({});
  });

  it('single-letter levels only count near the start', () => {
    const a = suggestFields(tokenizeLine('09:00:00 one two three four E boom'));
    expect(Object.values(a)).not.toContain('level');
  });

  it('the message starts after a separator', () => {
    const t = tokenizeLine('09:00:00 INFO main | started');
    const a = suggestFields(t);
    const m = new RegExp(buildPattern(t, a)).exec('09:00:00 INFO main | started')!.groups!;
    expect(m.msg).toBe('started');
  });

  it('generated patterns escape regex characters in literals', () => {
    const t = tokenizeLine('a.b+c (x) msg');
    const re = new RegExp(buildPattern(t, { 2: 'msg' }, new Set([0])));
    expect(re.test('a.b+c (x) msg')).toBe(true);
    expect(re.test('aXb+c (x) msg')).toBe(false);
  });

  it('fieldName makes valid group names', () => {
    expect(fieldName('my field')).toBe('my_field');
    expect(fieldName('9lives')).toBe('_9lives');
    expect(fieldName('  ')).toBe('field');
    expect(fieldName('ä-ö')).toBe('___');
    expect(() => new RegExp(`(?<${fieldName('9 x-y')}>a)`)).not.toThrow();
  });
});

describe('QA inferFormat', () => {
  it('needs at least three non-empty lines', () => {
    expect(inferFormat(['09:00:00 INFO a', '', '09:00:01 INFO b', '   '])).toBeNull();
  });

  it('detects a custom log, maps one-letter levels and parses it in the store', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `2026-11-13 09:00:${String(i).padStart(2, '0')} ${'IWED'[i % 4]} [worker-${i % 3}] job ${i} done`);
    const f = inferFormat(lines)!;
    expect(f).not.toBeNull();
    expect(f.transform).toEqual({ level: { map: { I: 'INFO', W: 'WARN', E: 'ERROR', D: 'DEBUG' } } });
    const s = new LogStore({ formats: [f] });
    s.load(lines);
    expect(s.entries.every((e) => !e.unparsed)).toBe(true);
    expect(s.entries[1].fields).toMatchObject({ level: 'WARN', thread: 'worker-1', msg: 'job 1 done' });
    expect(s.entries[0].ts).toBe(Date.UTC(2026, 10, 13, 9));
  });

  it('covers logs with several line shapes with at most three patterns', () => {
    const a = Array.from({ length: 10 }, (_, i) => `2026-11-13 09:00:0${i} INFO [main] request ${i}`);
    const b = Array.from({ length: 10 }, (_, i) => `2026-11-13 09:01:0${i} WARN slow query ${i}`);
    const f = inferFormat([...a, ...b])!;
    expect(f.patterns!.length).toBeLessThanOrEqual(3);
    const s = new LogStore({ formats: [f] });
    s.load([...a, ...b]);
    expect(s.entries.filter((e) => e.unparsed)).toHaveLength(0);
    expect(s.entries.map((e) => e.fields.level)).toEqual([...Array(10).fill('INFO'), ...Array(10).fill('WARN')]);
  });

  it('gives up when less than half of the lines fit (minShare)', () => {
    const lines = ['09:00:00 INFO a', '09:00:01 INFO b', ...Array.from({ length: 8 }, (_, i) => `free text line number ${i}`)];
    expect(inferFormat(lines)).toBeNull();
    expect(inferFormat(lines, { minShare: 0.1 })).not.toBeNull();
  });

  it('takes the id and name from the options and puts time first in the columns', () => {
    const lines = Array.from({ length: 5 }, (_, i) => `[main] 2026-11-13T09:00:0${i}Z INFO tick ${i}`);
    const f = inferFormat(lines, { id: 'mine', name: 'Mine' })!;
    expect(f).toMatchObject({ id: 'mine', name: 'Mine' });
    expect(f.columns![0].field).toBe('time');
  });

  it('BUG QA-19: plain prose where one line starts with a level word ("Error …") is detected as a format whose level is the first word of every line', () => {
    const prose = ['Starting server on port 8080', 'Error loading config, using defaults', 'Listening for connections', 'Connected to database primary', 'Serving requests now', 'Shutting down gracefully'];
    expect(inferFormat(prose)).toBeNull();
  });
});
