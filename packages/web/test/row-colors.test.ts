// @vitest-environment happy-dom
// Row tints from `highlights`: they never hide the (multi-)selection, name their rule, and can be switched off.
import { describe, expect, it } from 'vitest';
import { row, sr, viewer, type V } from './cov-viewer-helpers';

const LINES = [
  '2026-01-01T00:00:00Z INFO start',
  '2026-01-01T00:00:01Z ERROR boom',
  '2026-01-01T00:00:02Z ERROR again',
  '2026-01-01T00:00:03Z INFO fine',
];
const CONFIG = {
  formats: [{ id: 't', patterns: ['^(?<time>\\S+) (?<level>\\w+) (?<msg>.*)$'] }],
  highlights: [{ field: 'level', regex: '^ERROR$', background: 'rgba(255,107,107,.08)' }],
};
const CONFIG2 = {
  formats: CONFIG.formats,
  highlights: [{ field: 'level', regex: '^ERROR$', background: 'rgba(255,107,107,.08)' }, { field: 'msg', regex: 'quota', background: 'rgba(245,165,36,.09)' }],
};
const LINES2 = [
  '2026-01-01T00:00:00Z INFO start',
  '2026-01-01T00:00:01Z ERROR boom',
  '2026-01-01T00:00:02Z ERROR quota exceeded',
  '2026-01-01T00:00:03Z INFO quota at 87%',
];
const rowMenu = (v: V) => v.viewMenu().find((m: any) => m.label === 'Colour rows by highlight rules').submenu;
const css = (v: V) => [...(sr(v).adoptedStyleSheets ?? [])].flatMap((s) => [...s.cssRules].map((r) => r.cssText)).join('\n') + [...sr(v).querySelectorAll('style')].map((s) => s.textContent).join('\n');

describe('row colours from highlights', () => {
  it('the tint is a CSS variable, so the selection classes win over it; marked rows get the full selection colour', async () => {
    const v = await viewer(LINES, CONFIG);
    const r = row(v, 1);
    expect(r.style.cssText).toContain('--lb-rowbg');
    expect(r.style.cssText).not.toMatch(/(^|;)\s*background:/);
    expect(css(v)).toMatch(/\.row\.multi\s*\{[^}]*background:\s*var\(--lb-sel\)\s*!important/);
    v.clickSelect(1, { shiftKey: false } as MouseEvent);
    v.clickSelect(2, { shiftKey: true } as MouseEvent);
    v.renderRows();
    expect(row(v, 1).classList.contains('multi') || row(v, 1).classList.contains('sel')).toBe(true);
    expect(row(v, 2).classList.contains('multi') || row(v, 2).classList.contains('sel')).toBe(true);
  });

  it('a tinted row names the rule in its tooltip and description', async () => {
    const v = await viewer(LINES, CONFIG);
    expect(row(v, 1).getAttribute('title')).toContain('level matches /^ERROR$/');
    expect(row(v, 1).getAttribute('aria-description')).toContain('level matches /^ERROR$/');
    expect(row(v, 0).getAttribute('title')).toBeNull();
  });

  it('View ▾ › Colour rows: the master switch turns the tints off, and the state remembers it', async () => {
    const v = await viewer(LINES, CONFIG);
    const sub = rowMenu(v);
    const master = sub.find((m: any) => m.label === 'Colour rows');
    expect(master.checked).toBe(true);
    master.action();
    expect(row(v, 1).style.cssText).not.toContain('--lb-rowbg');
    expect(row(v, 1).getAttribute('title')).toBeNull();
    expect(v.getState().rowColors).toBe(false);
    expect(v.viewMenu().find((m: any) => m.label === 'Colour rows by highlight rules').hint).toBe('off');
    v.setState({ ...v.getState(), rowColors: undefined });
    v.renderRows();
    expect(row(v, 1).style.cssText).toContain('--lb-rowbg');
  });

  it('lists every rule with its colour at full strength and the lines it colours; rules switch off one by one', async () => {
    const v = await viewer(LINES2, CONFIG2);
    const rules = () => rowMenu(v).filter((m: any) => /matches/.test(m.label ?? ''));
    expect(rules().map((m: any) => [m.label, m.swatch, m.hint, m.checked])).toEqual([
      ['level matches /^ERROR$/', 'rgb(255, 107, 107)', '2 lines', true],
      ['msg matches /quota/', 'rgb(245, 165, 36)', '1 line', true],
    ]);
    expect(v.viewMenu().find((m: any) => m.label === 'Colour rows by highlight rules').hint).toBe('all 2');
    // the ERROR rule off: the error line about the quota now gets the quota colour, the other error none
    rules()[0].action();
    expect(row(v, 1).style.cssText).not.toContain('--lb-rowbg');
    expect(row(v, 2).style.cssText).toContain('rgba(245,165,36');
    expect(rules().map((m: any) => [m.hint, m.checked])).toEqual([['0 lines', false], ['2 lines', true]]);
    expect(v.viewMenu().find((m: any) => m.label === 'Colour rows by highlight rules').hint).toBe('1 of 2');
    expect(v.getState().hiddenHighlights).toEqual(['level=^ERROR$']);
    rules()[0].action();
    expect(v.getState().hiddenHighlights).toBeUndefined();
    expect(row(v, 2).style.cssText).toContain('rgba(255,107,107');
  });

  it('without rules the submenu says so and nothing can be switched', async () => {
    const v = await viewer(LINES, { formats: CONFIG.formats, highlights: [] });
    const sub = rowMenu(v);
    expect(sub.find((m: any) => m.label === 'Colour rows').disabled).toBe(true);
    expect(sub.some((m: any) => m.heading === 'No highlight rules in the configuration')).toBe(true);
  });
});
