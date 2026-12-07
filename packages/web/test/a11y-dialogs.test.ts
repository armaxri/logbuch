// @vitest-environment happy-dom
/**
 * Accessibility of the viewer's modal dialogs (ARIA dialog pattern): name, modality, initial focus, focus trap,
 * Escape and focus restore – for the help, go-to, watch, export and format studio dialogs.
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
const LOG = Array.from({ length: 30 }, (_, i) => `2024-01-01T00:00:${String(i).padStart(2, '0')}Z ${i % 4 ? 'INFO' : 'ERROR'} request ${i % 2 ? 'start' : 'end'} id=${i >> 1}`).join('\n');
type V = HTMLElement & { load(t: string): void; shadowRoot: ShadowRoot; editWatch(): Promise<void>; showExportDialog(): void; showSpans(): void; formatStudio(): void; goToPrompt(): Promise<void> };
async function viewer(): Promise<{ v: V; s: ShadowRoot; grid: HTMLElement; k: (n: string) => HTMLElement }> {
  const v = document.createElement('logbuch-viewer') as V;
  v.style.height = '600px';
  document.body.appendChild(v);
  v.load(LOG);
  await tick(120);
  const s = v.shadowRoot;
  s.querySelector<HTMLElement>('[role="grid"]')!.focus(); // a realistic start (and happy-dom needs a live active element)
  return { v, s, grid: s.querySelector<HTMLElement>('[role="grid"]')!, k: (n) => s.querySelector<HTMLElement>(`[data-k="${n}"]`)! };
}
const key = (t: EventTarget | null, k: string, o: KeyboardEventInit = {}) => t!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...o }));
const dialog = (s: ShadowRoot) => s.querySelector<HTMLElement>('[role="dialog"]');
const focusables = (d: Element) => [...d.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex]:not([tabindex="-1"])')].filter((x) => !(x as HTMLButtonElement).disabled);
/** Accessible name of a button: aria-label, else its text. */
const nameOf = (b: Element) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim();
const hasWord = (t: string) => /[\p{L}\p{N}]/u.test(t);

afterEach(() => { (document.activeElement as HTMLElement | null)?.blur?.(); document.body.innerHTML = ''; });

/** Every dialog the viewer can open, with a function that opens it. */
const OPENERS: [string, (v: V, grid: HTMLElement) => void | Promise<void>][] = [
  ['keyboard shortcuts (?)', (_v, grid) => { grid.focus(); key(grid, '?'); }],
  ['go to line (Ctrl+G)', (_v, grid) => { grid.focus(); key(grid, 'g', { ctrlKey: true }); }],
  ['watch editor', (v) => { void v.editWatch(); }],
  ['export', (v) => v.showExportDialog()],
  ['format studio', (v) => v.formatStudio()],
];

describe.each(OPENERS)('dialog: %s', (_name, open) => {
  it('is role=dialog, aria-modal=true and labelled by a visible title', async () => {
    const { v, s, grid } = await viewer();
    await open(v, grid); await tick();
    const d = dialog(s)!;
    expect(d).toBeTruthy();
    expect(d.getAttribute('aria-modal')).toBe('true');
    const id = d.getAttribute('aria-labelledby')!;
    expect(s.getElementById(id)?.textContent?.trim()).toBeTruthy();
  });

  it('takes the focus when it opens', async () => {
    const { v, s, grid } = await viewer();
    await open(v, grid); await tick();
    expect(dialog(s)!.contains(s.activeElement)).toBe(true);
  });

  it('Escape closes it (a pristine dialog closes on the first press)', async () => {
    const { v, s, grid } = await viewer();
    await open(v, grid); await tick();
    key(s.activeElement, 'Escape'); await tick();
    expect(dialog(s)).toBeNull();
  });

  it('has a Close/Cancel control that is a named button', async () => {
    const { v, s, grid } = await viewer();
    await open(v, grid); await tick();
    const close = [...dialog(s)!.querySelectorAll('[data-dlg-close]')];
    expect(close.length).toBeGreaterThan(0);
    for (const b of close) expect(hasWord(nameOf(b))).toBe(true);
  });

  it('form fields inside have a label', async () => {
    const { v, s, grid } = await viewer();
    await open(v, grid); await tick();
    for (const f of dialog(s)!.querySelectorAll<HTMLElement>('input:not([type=hidden]), select, textarea')) {
      const labelled = !!f.closest('label') || !!f.getAttribute('aria-label') || !!f.getAttribute('aria-labelledby') || (!!f.id && !!s.querySelector(`label[for="${f.id}"]`));
      expect(labelled, f.outerHTML.slice(0, 120)).toBe(true);
    }
  });
});

describe('focus trap and restore', () => {
  it('Tab on the last control wraps to the first, Shift+Tab on the first wraps to the last', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, '?'); await tick();
    const d = dialog(s)!;
    const list = focusables(d);
    expect(list.length).toBeGreaterThan(1);
    list[list.length - 1].focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true, cancelable: true });
    s.activeElement!.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(s.activeElement).toBe(list[0]);
    key(s.activeElement, 'Tab', { shiftKey: true });
    expect(s.activeElement).toBe(list[list.length - 1]);
  });

  it('closing returns the focus to the grid it was opened from', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, '?'); await tick();
    key(s.activeElement, 'Escape'); await tick();
    expect(s.activeElement).toBe(grid);
  });

  it('closing with the ✕ button returns the focus as well', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, '?'); await tick();
    dialog(s)!.querySelector<HTMLButtonElement>('.dlg-t [data-dlg-close]')!.click(); await tick();
    expect(dialog(s)).toBeNull();
    expect(s.activeElement).toBe(grid);
  });

  it('the title-bar ✕ button has an accessible name', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, '?'); await tick();
    expect(dialog(s)!.querySelector('.dlg-t [data-dlg-close]')!.getAttribute('aria-label')).toBe('Close');
  });

  it('a dialog with typed changes asks for a second Escape before discarding them', async () => {
    const { v, s } = await viewer();
    void v.editWatch(); await tick();
    const input = dialog(s)!.querySelector<HTMLInputElement>('input[type=text]')!;
    input.focus(); input.value = 'x'; input.dispatchEvent(new Event('input', { bubbles: true }));
    key(input, 'Escape'); await tick();
    expect(dialog(s)).not.toBeNull();
    expect(dialog(s)!.querySelector('.dlg-warn')!.textContent).toMatch(/Esc again/);
    key(s.activeElement, 'Escape'); await tick();
    expect(dialog(s)).toBeNull();
  });

  it('keys of the table do not act while a dialog is open', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, '?'); await tick();
    key(s.activeElement, 'ArrowDown'); await tick();
    expect(s.querySelectorAll('.row[aria-selected="true"]').length).toBe(0);
  });

  it('the go-to prompt: field is labelled and Enter submits', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, 'g', { ctrlKey: true }); await tick();
    const input = dialog(s)!.querySelector<HTMLInputElement>('input')!;
    expect(s.activeElement).toBe(input);
    expect(input.closest('label')!.textContent!.trim().length).toBeGreaterThan(3);
    input.value = '5';
    key(input, 'Enter'); await tick(80);
    expect(dialog(s)).toBeNull();
  });

  it('A11Y-FIXED: the “unsaved changes” warning is announced (role=alert / live region)', async () => {
    const { v, s } = await viewer();
    void v.editWatch(); await tick();
    const input = dialog(s)!.querySelector<HTMLInputElement>('input[type=text]')!;
    input.focus(); input.value = 'x'; input.dispatchEvent(new Event('input', { bubbles: true }));
    key(input, 'Escape'); await tick();
    const warn = dialog(s)!.querySelector('.dlg-warn')!;
    expect(warn.getAttribute('role') === 'alert' || !!warn.closest('[aria-live]')).toBe(true);
  });

  it('A11Y-FIXED: the content behind a modal dialog is inert (or aria-hidden) while it is open', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, '?'); await tick();
    const root = s.querySelector<HTMLElement>('.root')!;
    const behind = root.querySelector('.main')!;
    expect(behind.hasAttribute('inert') || behind.closest('[inert],[aria-hidden="true"]') !== null).toBe(true);
  });
});

describe('format studio', () => {
  it('tokens of the sample line are buttons (reachable by Tab, activated by Enter/Space)', async () => {
    const { v, s } = await viewer();
    v.formatStudio(); await tick(80);
    const toks = dialog(s)!.querySelectorAll('.tok');
    expect(toks.length).toBeGreaterThan(0);
    for (const t of toks) expect(t.localName).toBe('button');
  });

  it('A11Y-FIXED: the ‹ / › buttons that step through the sample lines have accessible names', async () => {
    const { v, s } = await viewer();
    v.formatStudio(); await tick(80);
    for (const k of ['prev', 'next']) {
      const b = dialog(s)!.querySelector(`[data-s="${k}"]`)!;
      expect(hasWord(b.getAttribute('aria-label') ?? b.getAttribute('title') ?? b.textContent ?? '')).toBe(true);
    }
  });

  it('A11Y-FIXED: the chosen token exposes its state (aria-pressed) and the match summary is a live region', async () => {
    const { v, s } = await viewer();
    v.formatStudio(); await tick(80);
    const d = dialog(s)!;
    d.querySelector<HTMLButtonElement>('.tok')!.click(); await tick();
    expect(d.querySelector('.tok.act')!.getAttribute('aria-pressed')).toBe('true');
    expect(d.querySelector('[data-s="sum"]')!.getAttribute('aria-live') ?? d.querySelector('[data-s="sum"]')!.getAttribute('role')).toBeTruthy();
  });
});
