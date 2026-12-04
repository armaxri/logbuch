// @vitest-environment happy-dom
/**
 * Accessibility of the log table (ARIA grid pattern): roles, row indices, selection state and keyboard movement.
 * Tests named `A11Y-BUG: …` document a known defect (see the a11y audit report) and are expected to fail until fixed.
 */
import { afterEach, describe, expect, it } from 'vitest';
import '@logbuch/web';

// happy-dom 21: ShadowRoot.activeElement throws when the focus is inside *another* shadow root (it walks past the
// document). The right answer there is null – patch the test environment, not the product.
{
  const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!;
  Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } });
}
import { STYLES } from '../src/styles';

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const LOG = Array.from({ length: 40 }, (_, i) => `2024-01-01T00:00:${String(i).padStart(2, '0')}Z ${i % 7 === 3 ? 'ERROR' : i % 5 === 1 ? 'WARN' : 'INFO'} message number ${i}`).join('\n');

type V = HTMLElement & { load(t: string): void; shadowRoot: ShadowRoot };
async function viewer(text = LOG): Promise<{ v: V; s: ShadowRoot; grid: HTMLElement }> {
  const v = document.createElement('logbuch-viewer') as V;
  v.style.height = '600px';
  document.body.appendChild(v);
  v.load(text);
  await tick(120);
  const s = v.shadowRoot;
  return { v, s, grid: s.querySelector<HTMLElement>('[role="grid"]')! };
}
const key = (t: EventTarget, k: string, o: KeyboardEventInit = {}) => t.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...o }));
const selectedIdx = (s: ShadowRoot) => [...s.querySelectorAll('.row[aria-selected="true"]')].map((r) => +r.getAttribute('aria-rowindex')!);

afterEach(() => { (document.activeElement as HTMLElement | null)?.blur?.(); document.body.innerHTML = ''; });

describe('grid structure', () => {
  it('the table is a focusable, labelled, multi-selectable grid', async () => {
    const { grid } = await viewer();
    expect(grid).toBeTruthy();
    expect(grid.getAttribute('tabindex')).toBe('0');
    expect(grid.getAttribute('aria-label')).toBe('Log lines');
    expect(grid.getAttribute('aria-multiselectable')).toBe('true');
  });

  it('announces the total row count (header + all visible lines, not just the rendered window)', async () => {
    const { grid } = await viewer();
    expect(grid.getAttribute('aria-rowcount')).toBe('41');
  });

  it('has a header row of columnheaders with names', async () => {
    const { s } = await viewer();
    const hdr = s.querySelector('.hdr')!;
    expect(hdr.getAttribute('role')).toBe('row');
    expect(hdr.getAttribute('aria-rowindex')).toBe('1');
    const heads = [...hdr.querySelectorAll('[role="columnheader"]')];
    expect(heads.length).toBeGreaterThanOrEqual(2);
    for (const h of heads) expect(h.textContent!.trim()).not.toBe('');
  });

  it('every rendered line is a row of gridcells with an aria-rowindex > 1', async () => {
    const { s } = await viewer();
    const rows = [...s.querySelectorAll('.spacer > .row')];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.getAttribute('role')).toBe('row');
      expect(+r.getAttribute('aria-rowindex')!).toBeGreaterThan(1);
      expect(['true', 'false']).toContain(r.getAttribute('aria-selected'));
      for (const c of r.children) expect(c.getAttribute('role')).toBe('gridcell');
    }
  });

  it('rows sit in a rowgroup', async () => {
    const { s } = await viewer();
    expect(s.querySelector('.spacer')!.getAttribute('role')).toBe('rowgroup');
  });

  it('row indices are unique and consecutive in the rendered window', async () => {
    const { s } = await viewer();
    const idx = [...s.querySelectorAll('.spacer > .row')].map((r) => +r.getAttribute('aria-rowindex')!).sort((a, b) => a - b);
    expect(new Set(idx).size).toBe(idx.length);
    for (let i = 1; i < idx.length; i++) expect(idx[i] - idx[i - 1]).toBe(1);
  });

  it('an unparsed line is one gridcell spanning all columns', async () => {
    const { s } = await viewer(`=== banner without a time ===\n${LOG}`);
    const heads = s.querySelectorAll('.hdr [role="columnheader"]').length;
    const un = [...s.querySelectorAll('.spacer > .row')].find((r) => r.textContent!.includes('banner'))!;
    expect(un).toBeTruthy();
    const cells = un.querySelectorAll('[role="gridcell"]');
    expect(cells.length).toBe(1);
    expect(cells[0].getAttribute('aria-colspan')).toBe(String(heads));
  });

  it('the level is conveyed by text, not only by colour (badge has the level text)', async () => {
    const { s } = await viewer();
    const err = [...s.querySelectorAll('.spacer > .row')].find((r) => r.textContent!.includes('message number 3'))!;
    const badge = err.querySelector('.badge')!;
    expect(badge).toBeTruthy();
    expect((badge.textContent + ' ' + badge.getAttribute('title')).toUpperCase()).toMatch(/ERR/);
  });

  it('the loading progress bar is hidden from assistive technology (decorative)', async () => {
    const { s } = await viewer();
    expect(s.querySelector('.progress')!.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('grid keyboard', () => {
  it('ArrowDown from nothing selects the first line; again moves aria-selected to the next', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); await tick();
    expect(selectedIdx(s)).toEqual([2]);
    key(grid, 'ArrowDown'); await tick();
    expect(selectedIdx(s)).toEqual([3]);
  });

  it('ArrowUp moves the selection back; exactly one row stays selected', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); key(grid, 'ArrowDown'); key(grid, 'ArrowDown'); key(grid, 'ArrowUp'); await tick();
    expect(selectedIdx(s)).toEqual([3]);
  });

  it('ArrowUp at the top stays on the first line', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); key(grid, 'ArrowUp'); key(grid, 'ArrowUp'); await tick();
    expect(selectedIdx(s)).toEqual([2]);
  });

  it('Shift+ArrowDown extends the selection (aria-selected on several rows)', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); key(grid, 'ArrowDown', { shiftKey: true }); key(grid, 'ArrowDown', { shiftKey: true }); await tick();
    expect(selectedIdx(s)).toEqual([2, 3, 4]);
  });

  it('Escape clears the selection', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); await tick();
    key(grid, 'Escape'); await tick();
    expect(selectedIdx(s)).toEqual([]);
  });

  it('Ctrl+A selects all visible lines', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'a', { ctrlKey: true }); await tick();
    const rows = s.querySelectorAll('.spacer > .row');
    expect(selectedIdx(s).length).toBe(rows.length);
  });

  it('the keys are handled (default prevented) so the page does not scroll as well', async () => {
    const { grid } = await viewer();
    grid.focus();
    const ev = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true, cancelable: true });
    grid.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('E jumps to the next error line (keyboard alternative to scanning colours)', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'e'); await tick();
    const sel = s.querySelector('.row[aria-selected="true"]')!;
    expect(sel.textContent).toMatch(/message number 3\b/);
  });

  it('Enter on a selected line shows it in the line details', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); key(grid, 'Enter'); await tick();
    expect(s.querySelector('[data-k="detail"]')!.textContent).toContain('message number 0');
  });

  it('focus stays on the grid while moving (no focus loss)', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); key(grid, 'PageDown'); key(grid, 'Home'); key(grid, 'End'); await tick();
    expect(s.activeElement).toBe(grid);
  });

  it('A11Y-FIXED: arrow keys move a virtual focus that screen readers can follow (aria-activedescendant on the grid)', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); await tick();
    const id = grid.getAttribute('aria-activedescendant');
    expect(id).toBeTruthy();
    expect(s.getElementById(id!)?.getAttribute('aria-selected')).toBe('true');
  });

  it('A11Y-FIXED: ArrowRight/ArrowLeft move between cells (APG grid), or the grid is a listbox/treegrid instead', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); key(grid, 'ArrowRight'); await tick();
    const active = grid.getAttribute('aria-activedescendant');
    expect(active && s.getElementById(active)?.getAttribute('role')).toBe('gridcell');
  });

  it('A11Y-FIXED: the grid only owns rows/rowgroups (no buttons, progress or empty-state box as direct children)', async () => {
    const { grid } = await viewer();
    for (const c of grid.children) expect(['row', 'rowgroup', 'presentation', 'none']).toContain(c.getAttribute('role') ?? (c.getAttribute('aria-hidden') === 'true' ? 'none' : ''));
  });

  it('A11Y-FIXED: the focused grid has a visible focus indicator (no bare `.scroller:focus{outline:none}`)', () => {
    expect(STYLES).not.toMatch(/\.scroller:focus\{outline:none\}/);
  });

  it('A11Y-FIXED: bookmarks are exposed to assistive technology, not only as a coloured stripe', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); key(grid, 'm'); await tick();
    const row = s.querySelector('.row[aria-selected="true"]')!;
    const text = (row.getAttribute('aria-label') ?? '') + (row.getAttribute('aria-description') ?? '') + row.textContent;
    expect(text.toLowerCase()).toContain('bookmark');
  });
});
