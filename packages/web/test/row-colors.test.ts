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

  it('View ▾ switches the tints off, and the state remembers it', async () => {
    const v = await viewer(LINES, CONFIG);
    const item = v.viewMenu().find((m: any) => m.label === 'Colour rows by highlight rules');
    expect(item.checked).toBe(true);
    item.action();
    expect(row(v, 1).style.cssText).not.toContain('--lb-rowbg');
    expect(row(v, 1).getAttribute('title')).toBeNull();
    expect(v.getState().rowColors).toBe(false);
    v.setState({ ...v.getState(), rowColors: undefined });
    v.renderRows();
    expect(row(v, 1).style.cssText).toContain('--lb-rowbg');
  });
});
