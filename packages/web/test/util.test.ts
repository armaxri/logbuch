import { describe, expect, it } from 'vitest';
import { friendlyRegexError, plainError, plural, valueFilterLabel } from '../src/util';

describe('valueFilterLabel', () => {
  const all = ['ERROR', 'WARN', 'INFO', 'DEBUG'];
  it('reads positively when only one value is left', () => {
    expect(valueFilterLabel('Level', all, new Set(['WARN', 'INFO', 'DEBUG'])).text).toBe('Level = ERROR');
    expect(valueFilterLabel('Level', all, new Set(['WARN', 'INFO', 'DEBUG']), (v) => v[0] + v.slice(1).toLowerCase()).text).toBe('Level = Error');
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
