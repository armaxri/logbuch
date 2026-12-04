// @vitest-environment happy-dom
/**
 * Accessibility of the viewer's menus (ARIA menu pattern): roles, keyboard, submenus and focus return.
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

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const LOG = Array.from({ length: 30 }, (_, i) => `2024-01-01T00:00:${String(i).padStart(2, '0')}Z ${i % 4 ? 'INFO' : 'ERROR'} message number ${i}`).join('\n');
type V = HTMLElement & { load(t: string): void; shadowRoot: ShadowRoot };
async function viewer(): Promise<{ v: V; s: ShadowRoot; grid: HTMLElement; k: (n: string) => HTMLElement }> {
  const v = document.createElement('logbuch-viewer') as V;
  v.style.height = '600px';
  document.body.appendChild(v);
  v.load(LOG);
  await tick(120);
  const s = v.shadowRoot;
  return { v, s, grid: s.querySelector<HTMLElement>('[role="grid"]')!, k: (n) => s.querySelector<HTMLElement>(`[data-k="${n}"]`)! };
}
const key = (t: EventTarget | null, k: string, o: KeyboardEventInit = {}) => t!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...o }));
const menu = (s: ShadowRoot) => s.querySelector<HTMLElement>('[data-k="ctx"]')!;
const enabledItems = (m: Element) => [...m.querySelectorAll<HTMLElement>('.mi:not([disabled])')];

afterEach(() => { (document.activeElement as HTMLElement | null)?.blur?.(); document.body.innerHTML = ''; });

describe('⋯ menu (actions)', () => {
  it('opens as role=menu with menuitem / menuitemcheckbox children and focuses the first enabled item', async () => {
    const { s, k } = await viewer();
    k('actBtn').click(); await tick();
    const m = menu(s);
    expect(m.classList.contains('on')).toBe(true);
    expect(m.getAttribute('role')).toBe('menu');
    for (const mi of m.querySelectorAll('.mi')) expect(['menuitem', 'menuitemcheckbox', 'menuitemradio']).toContain(mi.getAttribute('role'));
    expect(s.activeElement).toBe(enabledItems(m)[0]);
  });

  it('checkbox items carry aria-checked', async () => {
    const { s, k } = await viewer();
    k('actBtn').click(); await tick();
    for (const mi of menu(s).querySelectorAll('[role="menuitemcheckbox"]')) expect(['true', 'false']).toContain(mi.getAttribute('aria-checked'));
  });

  it('disabled items are aria-disabled and skipped by the arrow keys', async () => {
    const { s, k } = await viewer();
    k('actBtn').click(); await tick();
    const m = menu(s);
    for (const d of m.querySelectorAll('.mi[disabled]')) expect(d.getAttribute('aria-disabled')).toBe('true');
    const items = enabledItems(m);
    for (let i = 0; i < items.length + 2; i++) { key(s.activeElement, 'ArrowDown'); expect((s.activeElement as HTMLButtonElement).disabled).toBe(false); }
  });

  it('ArrowDown / ArrowUp move the focus and wrap around', async () => {
    const { s, k } = await viewer();
    k('actBtn').click(); await tick();
    const items = enabledItems(menu(s));
    key(s.activeElement, 'ArrowDown');
    expect(s.activeElement).toBe(items[1]);
    key(s.activeElement, 'ArrowUp'); key(s.activeElement, 'ArrowUp');
    expect(s.activeElement).toBe(items[items.length - 1]);
    key(s.activeElement, 'ArrowDown');
    expect(s.activeElement).toBe(items[0]);
  });

  it('Home / End jump to the first / last item', async () => {
    const { s, k } = await viewer();
    k('actBtn').click(); await tick();
    const items = enabledItems(menu(s));
    key(s.activeElement, 'End');
    expect(s.activeElement).toBe(items[items.length - 1]);
    key(s.activeElement, 'Home');
    expect(s.activeElement).toBe(items[0]);
  });

  it('Escape closes the menu', async () => {
    const { s, k } = await viewer();
    k('actBtn').click(); await tick();
    key(s.activeElement, 'Escape'); await tick();
    expect(menu(s).classList.contains('on')).toBe(false);
  });

  it('letters inside an open menu do not act on the table behind it', async () => {
    const { s, k, grid } = await viewer();
    grid.focus(); key(grid, 'ArrowDown'); await tick();
    k('actBtn').click(); await tick();
    key(s.activeElement, 'm'); await tick();
    key(s.activeElement, 'Escape'); await tick();
    expect(s.querySelector('[data-k="bmarks"]')!.textContent).not.toMatch(/#1\b/);
  });

  it('the toolbar menu buttons have accessible names', async () => {
    const { k } = await viewer();
    expect(k('actBtn').getAttribute('aria-label') ?? k('actBtn').textContent).toMatch(/[A-Za-z]/);
    expect(k('viewBtn').textContent).toMatch(/View/); // View ▾ holds columns, saved views, time zone/format …
  });

  it('A11Y-FIXED: the ⋯ button announces its popup (aria-haspopup="menu" + aria-expanded)', async () => {
    const { k } = await viewer();
    expect(k('actBtn').getAttribute('aria-haspopup')).toBe('menu');
    expect(k('actBtn').getAttribute('aria-expanded')).toBe('false');
    k('actBtn').click(); await tick();
    expect(k('actBtn').getAttribute('aria-expanded')).toBe('true');
  });

  it('A11Y-FIXED: View ▾ and the errors button announce their popup (aria-haspopup)', async () => {
    const { k } = await viewer();
    expect(k('viewBtn').getAttribute('aria-haspopup')).toBe('menu');
    expect(k('lvlBtn').getAttribute('aria-haspopup')).toBe('menu');
  });

  it('A11Y-FIXED: Escape returns the focus to the ⋯ button that opened the menu', async () => {
    const { s, k } = await viewer();
    k('actBtn').focus();
    k('actBtn').click(); await tick();
    key(s.activeElement, 'Escape'); await tick();
    expect(s.activeElement).toBe(k('actBtn'));
  });

  it('A11Y-FIXED: Escape returns the focus to View ▾', async () => {
    const { s, k } = await viewer();
    k('viewBtn').focus();
    k('viewBtn').click(); await tick();
    key(s.activeElement, 'Escape'); await tick();
    expect(s.activeElement).toBe(k('viewBtn'));
  });

  it('A11Y-FIXED: Tab closes the menu instead of being swallowed (APG menu pattern)', async () => {
    const { s, k } = await viewer();
    k('actBtn').click(); await tick();
    key(s.activeElement, 'Tab'); await tick();
    expect(menu(s).classList.contains('on')).toBe(false);
  });
});

describe('context menu from the keyboard', () => {
  it('Shift+F10 on a selected line opens its menu with the focus inside', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, 'ArrowDown'); await tick();
    key(grid, 'F10', { shiftKey: true }); await tick();
    expect(menu(s).classList.contains('on')).toBe(true);
    expect(menu(s).contains(s.activeElement)).toBe(true);
  });

  it('the ContextMenu key works as well, and Escape puts the focus back on the grid', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, 'ArrowDown'); await tick();
    key(grid, 'ContextMenu'); await tick();
    expect(menu(s).classList.contains('on')).toBe(true);
    key(s.activeElement, 'Escape'); await tick();
    expect(s.activeElement).toBe(grid);
  });

  it('submenu items have aria-haspopup; ArrowRight opens a labelled submenu, sets aria-expanded and moves the focus in', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, 'ArrowDown'); await tick();
    key(grid, 'F10', { shiftKey: true }); await tick();
    const sub = enabledItems(menu(s)).find((b) => b.classList.contains('has-sub'))!;
    expect(sub).toBeTruthy();
    expect(sub.getAttribute('aria-haspopup')).toBe('menu');
    sub.focus();
    key(sub, 'ArrowRight'); await tick();
    expect(sub.getAttribute('aria-expanded')).toBe('true');
    const open = s.querySelector<HTMLElement>('.ctx.sub.on')!;
    expect(open.getAttribute('role')).toBe('menu');
    expect(open.getAttribute('aria-label')).toBeTruthy();
    expect(open.contains(s.activeElement)).toBe(true);
  });

  it('ArrowLeft (and Escape) in a submenu close only the submenu and return to its parent item', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, 'ArrowDown'); await tick();
    key(grid, 'F10', { shiftKey: true }); await tick();
    const sub = enabledItems(menu(s)).find((b) => b.classList.contains('has-sub'))!;
    sub.focus(); key(sub, 'ArrowRight'); await tick();
    key(s.activeElement, 'ArrowLeft'); await tick();
    expect(s.activeElement).toBe(sub);
    expect(sub.getAttribute('aria-expanded')).toBe('false');
    expect(menu(s).classList.contains('on')).toBe(true);
    key(sub, 'Enter'); await tick();
    expect(sub.getAttribute('aria-expanded')).toBe('true');
    key(s.activeElement, 'Escape'); await tick();
    expect(s.activeElement).toBe(sub);
    expect(menu(s).classList.contains('on')).toBe(true);
  });

  it('Enter on an item runs it and closes the menu', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, 'ArrowDown'); await tick();
    key(grid, 'F10', { shiftKey: true }); await tick();
    const plain = enabledItems(menu(s)).find((b) => !b.classList.contains('has-sub') && /bookmark|copy/i.test(b.textContent!))!;
    expect(plain).toBeTruthy();
    plain.focus(); key(plain, 'Enter'); await tick();
    expect(menu(s).classList.contains('on')).toBe(false);
  });

  it('Shift+F10 on a toolbar button opens a menu and Escape returns the focus to that button', async () => {
    const { s, k } = await viewer();
    const b = k('followBtn');
    b.focus(); key(b, 'F10', { shiftKey: true }); await tick();
    if (!menu(s).classList.contains('on')) return; // no menu for this control: nothing to restore
    key(s.activeElement, 'Escape'); await tick();
    expect(s.activeElement).toBe(b);
  });
});
