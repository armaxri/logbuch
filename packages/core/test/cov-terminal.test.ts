// Terminal text: erase-in-line variants, cursor-to-column, 8-bit CSI, DCS/APC strings and truncated sequences.
import { describe, expect, it } from 'vitest';
import { cleanTerminal, splitText } from '../src';

describe('cleanTerminal', () => {
  it('ESC [ 1 K blanks from the start to the cursor, ESC [ 2 K blanks the whole line but keeps the column', () => {
    expect(cleanTerminal('abcdef\x1b[3G\x1b[1KX')).toBe('  Xdef'); // cursor on "c": a..c blanked, X written there
    expect(cleanTerminal('abc\x1b[2Kd')).toBe('   d');
    expect(cleanTerminal('abcdef\r\x1b[0Kxy')).toBe('xy');
  });

  it('ESC [ n G and ESC [ n ` move the cursor to a column, padding with spaces', () => {
    expect(cleanTerminal('ab\x1b[6Gc')).toBe('ab   c');
    expect(cleanTerminal('abcdef\x1b[2`X')).toBe('aXcdef');
    expect(cleanTerminal('abc\x1b[GZ')).toBe('Zbc'); // no parameter = column 1
  });

  it('understands the 8-bit CSI and skips intermediate bytes and unknown finals', () => {
    expect(cleanTerminal('\x9b31mred\x9b0m')).toBe('red');
    expect(cleanTerminal('a\x1b[1 qb')).toBe('ab'); // DECSCUSR has an intermediate space
  });

  it('drops DCS / PM / APC strings up to ESC \\ (and to the end when unterminated)', () => {
    expect(cleanTerminal('x\x1bPq#0;2;0;0;0\x1b\\y')).toBe('xy');
    expect(cleanTerminal('x\x1b_app cmd\x1b\\y')).toBe('xy');
    expect(cleanTerminal('x\x1b^privacy message\x1b\\y')).toBe('xy');
    expect(cleanTerminal('x\x1bXsos never ends')).toBe('x');
  });

  it('truncated sequences at the end of the line are dropped', () => {
    expect(cleanTerminal('done\x1b')).toBe('done');
    expect(cleanTerminal('done\x1b[1;3')).toBe('done');
    expect(cleanTerminal('done\x1b(')).toBe('done');
    expect(cleanTerminal('done\x1b]0;title')).toBe('done');
  });

  it('keeps a lone high surrogate as it is', () => {
    expect(cleanTerminal('\x07\ud83d')).toBe('^G\ud83d');
    expect(cleanTerminal('\x07\ud83dx')).toBe('^G\ud83dx');
  });
});

describe('splitText', () => {
  it('terminal text keeps lone CRs in the line; other text treats them as line ends', () => {
    expect(splitText('﻿a\r\nb\rc\n', true)).toEqual(['a', 'b\rc']);
    expect(splitText('a\r\nb\rc\n')).toEqual(['a', 'b', 'c']);
    expect(splitText('')).toEqual([]);
  });
});
