import { describe, expect, it } from 'vitest';
import { addRecent, fmtMs, friendlyRegexError, nextIndex, parseGoTo, plainError, plural, recentMatches, valueFilterLabel } from '../src/util';

describe('valueFilterLabel', () => {
  const all = ['ERROR', 'WARN', 'INFO', 'DEBUG'];
  it('reads positively when only one value is left', () => {
    expect(valueFilterLabel('Level', all, new Set(['WARN', 'INFO', 'DEBUG'])).text).toBe('Level = ERROR');
    expect(valueFilterLabel('Level', all, new Set(['WARN', 'INFO', 'DEBUG']), (v) => v[0] + v.slice(1).toLowerCase()).text).toBe('Level = Error');
  });
  it('reads positively for “only this value” also with two values', () => {
    expect(valueFilterLabel('Origin', ['a.log', 'b.log'], new Set(['b.log'])).text).toBe('Origin = a.log');
    expect(valueFilterLabel('Level', ['ERROR', 'WARN', 'INFO'], new Set(['WARN', 'INFO'])).text).toBe('Level = ERROR');
  });
  it('keeps the exclusion when that is shorter', () => {
    expect(valueFilterLabel('Level', all, new Set(['DEBUG'])).text).toBe('Level ≠ DEBUG');
    expect(valueFilterLabel('Level', all, new Set(['DEBUG', 'INFO'])).text).toBe('Level ≠ 2 values');
  });
  it('says when nothing is left', () => {
    expect(valueFilterLabel('Node', ['a', 'b'], new Set(['a', 'b'])).text).toBe('Node: none');
  });
  it('does not claim a positive filter for values it does not know', () => {
    expect(valueFilterLabel('Node', ['a', 'b', 'c'], new Set(['b', 'c', 'x'])).text).toBe('Node ≠ 3 values');
  });
});

describe('plural', () => {
  it('counts', () => {
    expect(plural(1, 'line')).toBe('1 line');
    expect(plural(1077, 'line')).toBe('1,077 lines');
  });
});

describe('friendlyRegexError', () => {
  const err = (src: string) => { try { new RegExp(src); return ''; } catch (e) { return friendlyRegexError((e as Error).message); } };
  it('explains common mistakes in plain words', () => {
    expect(err('took (\\d+ ms')).toBe('a “(” has no matching “)”');
    expect(err('*x')).toMatch(/must follow something/);
    expect(err('[a-')).toBe('a “[” has no matching “]”');
    expect(friendlyRegexError('Chart “x”: Invalid regular expression: /a)/: Unmatched \')\'')).toMatch(/no opening partner/);
  });
  it('passes other messages through', () => {
    expect(friendlyRegexError('Every rule needs a state')).toBe('Every rule needs a state');
  });
});

describe('plainError', () => {
  it('turns compiler messages into plain language', () => {
    expect(plainError('state machine "x" event 2: Invalid regular expression: /a(/i: Unterminated group')).toBe('Rule 2 is not a valid regular expression: a “(” has no matching “)”.');
    expect(plainError('metric "t": Invalid regular expression: /(/: Unterminated group')).toMatch(/^The pattern is not a valid/);
    expect(plainError('state machine "x": needs "regex" or "events"')).toMatch(/Add at least one rule/);
  });
});

describe('jump helpers', () => {
  const xs = ['a', 'E', 'b', 'E', 'c'];
  it('finds the next and previous match with wrap-around', () => {
    expect(nextIndex(xs, -1, 1, (x) => x === 'E')).toBe(1);
    expect(nextIndex(xs, 1, 1, (x) => x === 'E')).toBe(3);
    expect(nextIndex(xs, 3, 1, (x) => x === 'E')).toBe(1);
    expect(nextIndex(xs, -1, -1, (x) => x === 'E')).toBe(3);
    expect(nextIndex(xs, 1, -1, (x) => x === 'E')).toBe(3);
    expect(nextIndex(xs, 0, 1, (x) => x === 'Z')).toBe(-1);
    expect(nextIndex([], -1, 1, () => true)).toBe(-1);
  });
  it('reads line numbers and times', () => {
    expect(parseGoTo('1200')).toEqual({ line: 1200 });
    expect(parseGoTo('#12')).toEqual({ line: 12 });
    expect(parseGoTo('line 7')).toEqual({ line: 7 });
    expect(parseGoTo('09:12:30')).toEqual({ time: '09:12:30' });
    expect(parseGoTo('2026-11-13T09:13')).toEqual({ time: '2026-11-13T09:13' });
    expect(parseGoTo('soon')).toBeNull();
    expect(parseGoTo('0')).toBeNull();
  });
});

describe('accessibility helpers', () => {
  it('menu items carry menu roles', async () => {
    const { menuHtml } = await import('../src/util');
    const html = menuHtml([{ heading: 'Line' }, { label: 'Copy', action() {} }, { sep: true }, { label: 'Wrap', checked: true, action() {} }, { label: 'Off', checked: false, disabled: true }, { label: 'More', submenu: [] }]);
    expect(html).toContain('role="presentation"');
    expect(html).toContain('role="menuitem" data-mi="1"');
    expect(html).toContain('role="separator"');
    expect(html).toContain('role="menuitemcheckbox" aria-checked="true"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-haspopup="menu"');
  });
  it('recognises icon-only texts', async () => {
    const { isIconText } = await import('../src/util');
    for (const t of ['✕', '✎', '🔔', '‹', '⏷', '▸', ' ']) expect(isIconText(t), t).toBe(true);
    for (const t of ['+ Add', '× 3', 'Follow', '⏱ 5']) expect(isIconText(t), t).toBe(false);
  });
});

describe('recent searches', () => {
  it('keeps the newest first, without duplicates and blanks, limited', () => {
    expect(addRecent(['b', 'a'], ['a'], 15)).toEqual(['a', 'b']);
    expect(addRecent(['b'], [' c ', '', 3, '  '], 15)).toEqual(['c', 'b']);
    expect(addRecent(['3', '2', '1'], ['4'], 3)).toEqual(['4', '3', '2']);
  });

  it('offers the searches that start with the typed text', () => {
    const list = ['level:error', 'Level:warn', 'heartbeat'];
    expect(recentMatches(list, '')).toEqual(list);
    expect(recentMatches(list, 'le')).toEqual(['level:error', 'Level:warn']);
    expect(recentMatches(list, 'heartbeat')).toEqual([]);
  });
});

describe('fmtMs', () => {
  it('formats durations without “60 s” or “60 min” after rounding', () => {
    expect(fmtMs(250)).toBe('250 ms');
    expect(fmtMs(42_380)).toBe('42.38 s');
    expect(fmtMs(119_600)).toBe('2 min 0 s');
    expect(fmtMs(3_600_000)).toBe('1 h 0 min');
    expect(fmtMs(7_199_000)).toBe('2 h 0 min');
    expect(fmtMs(75_600_000)).toBe('21 h 0 min');
  });
});
