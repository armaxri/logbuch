// @vitest-environment happy-dom
/**
 * Behaviour behind the accessibility fixes (see the a11y audit, A11Y-n): active descendant and cell cursor, menu
 * buttons, keyboard section folding, inert background, timeline keyboard, split tabs, row descriptions, tokens.
 */
import { afterEach, describe, expect, it } from 'vitest';
import '@logbuch/web';
import { STYLES } from '../src/styles';

{
  const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!;
  Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } });
}
{
  const noop = () => undefined;
  const ctx: unknown = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 0 }) : k === 'createLinearGradient' ? () => ({ addColorStop: noop }) : k === 'getImageData' ? () => ({ data: [] }) : noop), set: () => true });
  (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => ctx;
}

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const LOG = Array.from({ length: 40 }, (_, i) => `2024-01-01T00:00:${String(i).padStart(2, '0')}Z ${i % 7 === 3 ? 'ERROR' : i % 5 === 1 ? 'WARN' : 'INFO'} message number ${i}`).join('\n');
type V = HTMLElement & { load(t: string): void; shadowRoot: ShadowRoot; editWatch(): Promise<void> };
async function viewer() {
  const v = document.createElement('logbuch-viewer') as V;
  v.style.height = '600px';
  document.body.appendChild(v);
  v.load(LOG);
  await tick(150);
  const s = v.shadowRoot;
  return { v, s, grid: s.querySelector<HTMLElement>('[role="grid"]')!, k: (n: string) => s.querySelector<HTMLElement>(`[data-k="${n}"]`)! };
}
const key = (t: EventTarget | null, k: string, o: KeyboardEventInit = {}) => t!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...o }));

afterEach(() => { (document.activeElement as HTMLElement | null)?.blur?.(); document.body.innerHTML = ''; });

describe('grid: active descendant and cell cursor', () => {
  it('follows ↓ / ↑ with a new id each time, and is removed when the selection is cleared', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); await tick();
    const a = grid.getAttribute('aria-activedescendant')!;
    key(grid, 'ArrowDown'); await tick();
    const b = grid.getAttribute('aria-activedescendant')!;
    expect(b).not.toBe(a);
    expect(s.getElementById(b)!.textContent).toContain('message number 1');
    expect(s.getElementById(a)).toBeNull(); // only the active element carries an id
    key(grid, 'Escape'); await tick();
    expect(grid.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('→ moves into the cells, ← back to the whole row; the cursor column stays when moving rows', async () => {
    const { s, grid } = await viewer();
    grid.focus();
    key(grid, 'ArrowDown'); key(grid, 'ArrowRight'); key(grid, 'ArrowRight'); await tick();
    const cell = s.getElementById(grid.getAttribute('aria-activedescendant')!)!;
    expect(cell.getAttribute('role')).toBe('gridcell');
    expect(cell.classList.contains('acell')).toBe(true);
    key(grid, 'ArrowDown'); await tick();
    const next = s.getElementById(grid.getAttribute('aria-activedescendant')!)!;
    expect(next.getAttribute('role')).toBe('gridcell');
    expect([...next.parentElement!.children].indexOf(next)).toBe([...cell.parentElement!.children].indexOf(cell));
    key(grid, 'ArrowLeft'); key(grid, 'ArrowLeft'); await tick();
    expect(s.getElementById(grid.getAttribute('aria-activedescendant')!)!.getAttribute('role')).toBe('row');
  });

  it('rows describe their markers (bookmark, note, search match) for assistive technology', async () => {
    const { s, grid, k } = await viewer();
    const q = k('q') as HTMLInputElement;
    q.value = 'number 2'; q.dispatchEvent(new Event('input', { bubbles: true })); await tick(120);
    grid.focus(); key(grid, 'ArrowDown'); key(grid, 'ArrowDown'); key(grid, 'ArrowDown'); key(grid, 'm'); await tick();
    const row = s.querySelector('.row[aria-selected="true"]')!;
    expect(row.textContent).toContain('message number 2');
    expect(row.getAttribute('aria-description')).toMatch(/bookmarked/);
    expect(row.getAttribute('aria-description')).toMatch(/search match/);
  });
});

describe('menu buttons', () => {
  it('aria-expanded follows the menu, and Tab closes it with the focus back on the button', async () => {
    const { s, k } = await viewer();
    const b = k('viewBtn'); // Columns ▾ moved into View ▾
    b.focus(); b.click(); await tick();
    expect(b.getAttribute('aria-expanded')).toBe('true');
    key(s.activeElement, 'Tab'); await tick();
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(s.activeElement).toBe(b);
  });
});

describe('sidebar sections from the keyboard', () => {
  it('Enter on the section title folds it, flips aria-expanded and keeps the focus on the title', async () => {
    const { s } = await viewer();
    const t = s.querySelector<HTMLButtonElement>('aside .hd[data-sec] .sec-t[aria-expanded="true"]')!;
    const id = t.closest<HTMLElement>('.hd')!.dataset.sec!;
    expect(t.getAttribute('aria-expanded')).toBe('true');
    t.focus(); t.click(); await tick(); // keyboard activation: a click with detail 0
    const t2 = s.querySelector<HTMLButtonElement>(`aside .hd[data-sec="${id}"] .sec-t`)!;
    expect(t2.getAttribute('aria-expanded')).toBe('false');
    expect(t2.closest('.facet')!.classList.contains('closed')).toBe(true);
    expect(s.activeElement).toBe(t2);
  });
});

describe('modal dialogs', () => {
  it('the background is inert while open and usable again after closing', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, '?'); await tick();
    const main = s.querySelector('.main')!;
    expect(main.hasAttribute('inert')).toBe(true);
    expect(s.querySelector('[data-k="toast"]')!.hasAttribute('inert')).toBe(false); // toasts stay audible
    key(s.activeElement, 'Escape'); await tick();
    expect(main.hasAttribute('inert')).toBe(false);
  });
});

describe('timeline from the keyboard', () => {
  it('is a slider: → moves the cursor (time and counts as value text), Enter jumps to that time', async () => {
    const { s } = await viewer();
    const tl = s.querySelector<HTMLElement>('.timeline')!;
    expect(tl.getAttribute('role')).toBe('slider');
    expect(tl.getAttribute('aria-label')).toMatch(/errors/);
    tl.focus(); key(tl, 'End'); await tick();
    expect(tl.getAttribute('aria-valuetext')).toMatch(/\d+ lines?/);
    key(tl, 'Enter'); await tick();
    expect(s.querySelector('.row[aria-selected="true"]')).not.toBeNull();
  });
});

describe('split view tabs', () => {
  it('← / → switch the tab and move the focus (tab pattern)', async () => {
    const sp = document.createElement('logbuch-split') as HTMLElement & { addPane(n: string): { load(t: string): void }; layout: string };
    sp.style.height = '600px';
    document.body.appendChild(sp);
    sp.addPane('a.log').load(LOG); sp.addPane('b.log').load(LOG);
    sp.layout = 'tabs'; await tick(150);
    const s = sp.shadowRoot!;
    expect(s.querySelector('.tabs')!.getAttribute('role')).toBe('tablist');
    const first = s.querySelector<HTMLElement>('.tab[aria-selected="true"]')!;
    first.focus(); key(first, 'ArrowRight'); await tick();
    const now = s.querySelector<HTMLElement>('.tab[aria-selected="true"]')!;
    expect(now.textContent).toContain('b.log');
    expect(s.activeElement).toBe(now);
    sp.layout = 'columns'; await tick();
    expect(s.querySelector('.tab[role="tab"]')).toBeNull();
  });
});

describe('styles', () => {
  it('a focus ring for every focusable element, high-contrast borders for active toggles, forced colours', () => {
    expect(STYLES).toMatch(/(^|\n):focus-visible\{outline:2px solid var\(--lb-focus\)/);
    expect(STYLES).toMatch(/\.btn\.on[^{]*\{box-shadow:inset 0 0 0 2px var\(--lb-contrast-active\)\}/);
    expect(STYLES).toMatch(/--lb-contrast-active:var\(--logbuch-contrast-active,var\(--vscode-contrastActiveBorder,transparent\)\)/);
    expect(STYLES).toMatch(/@media \(forced-colors:active\)/);
  });
  it('dimmed content does not use low opacity for text (zero-count facets, context lines)', () => {
    expect(STYLES).not.toMatch(/li\.zero[^{]*\{opacity:\.4/);
    expect(STYLES).toMatch(/\.row\.ctxline\{color:var\(--lb-muted\)\}/);
  });
});
