/**
 * I18n without a viewer: overrides with placeholders, fallbacks for broken overrides and unknown keys, the
 * number locale (and a bad one), icons given as SVG text or elements, change notifications and the clock.
 */
import { describe, expect, it, vi } from 'vitest';
import { I18n, defaultI18n, markup } from '../src/i18n';

describe('I18n', () => {
  it('fills {placeholders} of string overrides; numbers use the locale, unknown placeholders stay', () => {
    const t = new I18n();
    t.locale = 'de';
    t.strings = { 'studio.unparsed': '{count} ohne Format {nope}' };
    expect(t.t('studio.unparsed', { count: 1234 })).toBe('1.234 ohne Format {nope}');
  });

  it('a broken or empty override falls back to the default text', () => {
    const t = new I18n();
    t.strings = {
      'studio.unparsed': (() => { throw new Error('bug in host strings'); }) as never,
      'studio.moreLines': (() => null) as never,
    };
    expect(t.t('studio.unparsed', { count: 2 })).toBe('2 unparsed');
    expect(t.t('studio.moreLines', { count: 3 })).toBe('… 3 more lines are counted above');
  });

  it('unknown keys come back as the key; null values become empty text', () => {
    const t = new I18n();
    expect(t.text('no.such.key')).toBe('no.such.key');
    t.strings = { 'studio.lineOf': 'line {line} of {count}' } as never;
    expect(t.text('studio.lineOf', { line: null, count: 2 })).toBe('line  of 2');
  });

  it('an invalid or empty locale falls back to English and notifies', () => {
    const t = new I18n();
    const changed = vi.fn();
    t.onChange = changed;
    t.locale = 'not a locale!!';
    expect(t.locale).toBe('en');
    expect(t.n(1234.5)).toBe('1,234.5');
    t.locale = '';
    expect(t.locale).toBe('en');
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('numbers: non-finite values, fixed digits and own formats', () => {
    const t = new I18n();
    expect(t.n(Infinity)).toBe('Infinity');
    expect(t.n(NaN)).toBe('NaN');
    expect(t.n(1.5, 2)).toBe('1.50');
    expect(t.format(-Infinity, {})).toBe('-Infinity');
    expect(t.format(12345.678, { useGrouping: false, maximumFractionDigits: 1 })).toBe('12345.7');
    // cached per option set, and the cache follows the locale
    t.locale = 'de';
    expect(t.format(12345.678, { useGrouping: false, maximumFractionDigits: 1 })).toBe('12345,7');
  });

  it('icons: SVG text or an element replace the glyph; glyph() is then empty', () => {
    const t = new I18n();
    expect(t.icon('close')).toBe('<span class="ic" aria-hidden="true">✕</span>');
    expect(t.glyph('close')).toBe('✕');
    const changed = vi.fn();
    t.onChange = changed;
    t.icons = { close: '<svg id="x"></svg>' };
    expect(t.icon('close')).toBe('<span class="ic ic-svg" aria-hidden="true"><svg id="x"></svg></span>');
    expect(t.glyph('close')).toBe('');
    t.icons = { close: { outerHTML: '<svg id="el"></svg>' } as unknown as Element };
    expect(t.icon('close')).toContain('<svg id="el"></svg>');
    t.strings = {};
    expect(changed).toHaveBeenCalledTimes(3);
    expect(t.icons).toHaveProperty('close');
  });

  it('clock gives hours and minutes', () => {
    expect(new I18n().clock(Date.UTC(2024, 0, 1, 13, 5))).toMatch(/\d{1,2}:05/);
  });

  it('html() escapes and keeps only bold and code; the default instance is shared', () => {
    expect(markup('<i>**a**</i> `b`')).toBe('&lt;i&gt;<b>a</b>&lt;/i&gt; <code>b</code>');
    expect(defaultI18n()).toBe(defaultI18n());
    expect(defaultI18n().html('studio.filterKeeps', { count: 2 })).toBe('filter keeps <b>2</b>');
  });
});
