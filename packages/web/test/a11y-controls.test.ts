// @vitest-environment happy-dom
/**
 * Accessibility of the viewer's controls outside the table: toolbar toggles and names, search field, live regions,
 * sidebar sections and facets, charts/timeline, split view, styles (focus, motion, contrast).
 * Tests named `A11Y-BUG: …` document a known defect (see the a11y audit report) and are expected to fail until fixed.
 */
import { afterEach, describe, expect, it } from 'vitest';
import '@logbuch/web';
import { STYLES } from '../src/styles';

// happy-dom 21: ShadowRoot.activeElement throws when the focus is inside *another* shadow root (it walks past the
// document). The right answer there is null – patch the test environment, not the product.
{
  const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!;
  Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } });
}

// happy-dom has no 2D canvas: a no-op context lets the timeline and charts render their DOM
{
  const noop = () => undefined;
  const ctx: unknown = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 0 }) : k === 'createLinearGradient' ? () => ({ addColorStop: noop }) : k === 'getImageData' ? () => ({ data: [] }) : noop), set: () => true });
  (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => ctx;
}

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const LOG = Array.from({ length: 40 }, (_, i) => `2024-01-01T00:00:${String(i).padStart(2, '0')}Z ${i % 7 === 3 ? 'ERROR' : i % 5 === 1 ? 'WARN' : 'INFO'} temperature=${20 + (i % 6)} message number ${i}`).join('\n');
type V = HTMLElement & { load(t: string): void; config: unknown; shadowRoot: ShadowRoot; setFollow(on?: boolean): void };
async function viewer(config?: unknown): Promise<{ v: V; s: ShadowRoot; grid: HTMLElement; k: (n: string) => HTMLElement }> {
  const v = document.createElement('logbuch-viewer') as V;
  v.style.height = '600px';
  document.body.appendChild(v);
  if (config) { v.config = config; await tick(60); }
  v.load(LOG);
  await tick(config ? 350 : 150);
  const s = v.shadowRoot;
  return { v, s, grid: s.querySelector<HTMLElement>('[role="grid"]')!, k: (n) => s.querySelector<HTMLElement>(`[data-k="${n}"]`)! };
}
const key = (t: EventTarget | null, k: string, o: KeyboardEventInit = {}) => t!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...o }));
const nameOf = (b: Element) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim();
const hasWord = (t: string) => /[\p{L}\p{N}]{2,}/u.test(t);
const visible = (el: Element) => !el.closest('[hidden]');

afterEach(() => { (document.activeElement as HTMLElement | null)?.blur?.(); document.body.innerHTML = ''; });

describe('names of buttons and fields', () => {
  it('every button in the toolbar, sidebar, dock and panels has a name with words (icon buttons get aria-label)', async () => {
    const { s } = await viewer({ metrics: [{ name: 'temperature', regex: 'temperature=(\\d+)' }] });
    const bad = [...s.querySelectorAll('.toolbar button, aside button, .dock button, .panels button, .chips button')]
      .filter((b) => visible(b) && !hasWord(nameOf(b)) && !hasWord(b.getAttribute('title') ?? ''));
    expect(bad.map((b) => b.outerHTML.slice(0, 80))).toEqual([]);
  });

  it('the regex toggle (.*) is named “Regular expression” from its tooltip', async () => {
    const { s } = await viewer();
    expect(s.querySelector('[data-t="regex"]')!.getAttribute('aria-label')).toBe('Regular expression');
  });

  it('the ⋯ button is named from its tooltip', async () => {
    const { k } = await viewer();
    expect(k('actBtn').getAttribute('aria-label')).toBe('More actions');
  });

  it('context lines, time zone and time format moved into View ▾ (named menu items instead of unlabelled selects)', async () => {
    const { k, v } = await viewer();
    for (const n of ['ctxSel', 'tz', 'tfmt']) expect(k(n)).toBeNull();
    const labels = (v as any).viewMenu().map((i: any) => i.label).filter(Boolean);
    expect(labels).toEqual(expect.arrayContaining(['Time zone', 'Time format', 'Context lines']));
  });

  it('facet checkboxes are labelled with field, value and count', async () => {
    const { s } = await viewer();
    const boxes = [...s.querySelectorAll<HTMLInputElement>('[data-k="facets"] li input[type=checkbox]')];
    expect(boxes.length).toBeGreaterThan(0);
    for (const b of boxes) expect(b.getAttribute('aria-label')).toMatch(/: .+\(\d/);
  });

  it('the “Show unparsed lines” checkbox is labelled by its wrapping label', async () => {
    const { k } = await viewer();
    expect(k('unparsed').closest('label')!.textContent).toMatch(/Show unparsed lines/);
  });

  it('A11Y-FIXED: the search field has a programmatic label (not only a placeholder)', async () => {
    const { k } = await viewer();
    const q = k('q');
    expect(q.getAttribute('aria-label') ?? q.getAttribute('aria-labelledby') ?? q.closest('label')).toBeTruthy();
  });

  it('A11Y-FIXED: “Aa” and “\\b” toggles have descriptive names (Match case / Whole word), not just their glyphs', async () => {
    const { s } = await viewer();
    expect(nameOf(s.querySelector('[data-t="caseSensitive"]')!)).toMatch(/case/i);
    expect(nameOf(s.querySelector('[data-t="wholeWord"]')!)).toMatch(/word/i);
  });
});

describe('toggle states', () => {
  it('A11Y-FIXED: search toggles (Aa, \\b, .*, Only matches) expose their state with aria-pressed', async () => {
    const { s } = await viewer();
    for (const b of s.querySelectorAll('[data-t]')) expect(['true', 'false']).toContain(b.getAttribute('aria-pressed'));
  });

  it('A11Y-FIXED: Follow exposes its on/off state with aria-pressed', async () => {
    const { k } = await viewer();
    expect(k('followBtn').getAttribute('aria-pressed')).toBe('true');
  });

  it('A11Y-FIXED: the ☰ Filters button exposes whether the sidebar is shown (aria-expanded / aria-pressed)', async () => {
    const { k } = await viewer();
    expect(k('sideBtn').getAttribute('aria-expanded') ?? k('sideBtn').getAttribute('aria-pressed')).toBeTruthy();
  });

  it('span scope buttons and colour swatches do expose aria-pressed (the pattern exists in the code base)', async () => {
    const { s } = await viewer();
    void (s.host as unknown as { editWatch(): Promise<void> }).editWatch(); await tick();
    const sw = [...s.querySelectorAll('.swb')];
    expect(sw.length).toBeGreaterThan(0);
    for (const b of sw) { expect(b.getAttribute('aria-label')).toMatch(/^Colour /); expect(['true', 'false']).toContain(b.getAttribute('aria-pressed')); }
    (sw[1] as HTMLElement).click(); await tick();
    expect(sw.filter((b) => b.getAttribute('aria-pressed') === 'true')).toEqual([sw[1]]);
  });
});

describe('sidebar sections', () => {
  it('section titles have their name (headings only with heading-level, see a11y-landmarks)', async () => {
    const { s } = await viewer();
    const heads = [...s.querySelectorAll('aside .hd[data-sec]')];
    expect(heads.length).toBeGreaterThan(0); // empty Watches/Charts/State machines sections are no longer rendered (VIS-01)
    for (const h of heads) expect(h.textContent!.trim()).toBeTruthy();
  });

  it('A11Y-FIXED: collapsing a sidebar section is possible from the keyboard (a button with aria-expanded)', async () => {
    const { s } = await viewer();
    const h = s.querySelector<HTMLElement>('aside .hd[data-sec]')!;
    const toggle = h.querySelector<HTMLElement>('button[aria-expanded]') ?? (h.getAttribute('tabindex') === '0' && h.getAttribute('aria-expanded') ? h : null);
    expect(toggle).not.toBeNull();
  });

  it('bookmark entries are focusable and Enter reveals the line', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, 'ArrowDown'); key(grid, 'ArrowDown'); key(grid, 'ArrowDown'); key(grid, 'm'); await tick();
    key(grid, 'Home'); await tick();
    const li = s.querySelector<HTMLElement>('li[data-bid]')!;
    expect(li).toBeTruthy();
    expect(li.getAttribute('tabindex')).toBe('0');
    li.focus(); key(li, 'Enter'); await tick();
    expect(s.querySelector('.row[aria-selected="true"]')!.textContent).toContain('message number 2');
  });

  it('A11Y-FIXED: bookmark entries have a widget role (button/link), not a bare focusable <li>', async () => {
    const { s, grid } = await viewer();
    grid.focus(); key(grid, 'ArrowDown'); key(grid, 'm'); await tick();
    expect(s.querySelector('li[data-bid]')!.getAttribute('role') ?? '').toMatch(/button|link|option/);
  });
});

describe('live regions and status messages', () => {
  it('an invalid query is shown in a role=alert element', async () => {
    const { k } = await viewer();
    const q = k('q') as HTMLInputElement;
    q.value = 'level:error (';
    q.dispatchEvent(new Event('input', { bubbles: true })); await tick(120);
    expect(k('qerr').getAttribute('role')).toBe('alert');
    expect(k('qerr').textContent!.trim()).not.toBe('');
  });

  it('query help (qinfo) is a polite live region', async () => {
    const { k } = await viewer();
    expect(k('qinfo').getAttribute('aria-live')).toBe('polite');
  });

  it('A11Y-FIXED: the match count next to the search (“n matches” / no hits) is announced – through the polite announcer, after typing stops', async () => {
    const { k } = await viewer();
    expect(k('announce').getAttribute('role')).toBe('status');
    const q = k('q') as HTMLInputElement;
    q.value = 'number 1'; q.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(900);
    expect(k('announce').textContent).toMatch(/\d+ match/);
    q.value = 'zzzz-nothing'; q.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(900);
    expect(k('announce').textContent).toMatch(/No match/);
  });

  it('A11Y-FIXED: the status bar is not one chatty live region; its transitions (connection, loading, dropped lines) are announced', async () => {
    const { v, k } = await viewer();
    expect(k('status').getAttribute('aria-live')).toBeNull();
    let sink!: { lines(l: string[]): void; status(s: string): void };
    (v as unknown as { connect(src: unknown): void }).connect({ start(s: typeof sink) { sink = s; return () => {}; } });
    await tick(80);
    expect(k('announce').textContent).toMatch(/connected/i);
    void sink;
  });

  it('live lines alone do not re-announce the match count (no chatter during streams)', async () => {
    const { v, k } = await viewer();
    const q = k('q') as HTMLInputElement;
    q.value = 'number'; q.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(900);
    k('announce').textContent = '';
    (v as unknown as { appendLines(l: string[]): void }).appendLines(['2024-01-01T00:01:00Z INFO message number 99']);
    await tick(900);
    expect(k('announce').textContent).toBe('');
  });

  it('A11Y-FIXED: toasts (“Paused”, “Log cleared … Undo”) are announced (role=status / aria-live)', async () => {
    const { k, grid, v } = await viewer();
    (v as any).appendLines(['2024-01-01T00:02:00Z INFO live line']); // P only pauses a live log (PWR-23)
    grid.focus(); key(grid, 'p'); await tick();
    expect(k('toast').textContent).toMatch(/Paused/);
    expect(k('toast').getAttribute('role') ?? k('toast').getAttribute('aria-live')).toBeTruthy();
  });

  it('A11Y-FIXED: watch notification cards are announced (container is a live region / log)', async () => {
    const { k } = await viewer();
    expect(k('notices').getAttribute('aria-live') ?? k('notices').getAttribute('role')).toBeTruthy();
  });

  it('pausing shows a text state in the status bar (not only a colour)', async () => {
    const { k, grid, v } = await viewer();
    (v as any).appendLines(['2024-01-01T00:02:00Z INFO live line']);
    grid.focus(); key(grid, 'p'); await tick();
    expect(k('status').textContent).toMatch(/paused/i);
  });
});

describe('timeline and charts', () => {
  it('A11Y-FIXED: the error/warning timeline canvas has a text alternative (role=img + aria-label, or a summary)', async () => {
    const { s } = await viewer();
    const tl = s.querySelector('.timeline')!;
    expect(tl).toBeTruthy();
    const c = tl.querySelector('canvas')!;
    expect(c.getAttribute('aria-label') ?? tl.getAttribute('aria-label') ?? c.textContent!.trim()).toBeTruthy();
  });

  it('A11Y-FIXED: the timeline can be operated from the keyboard (focusable)', async () => {
    const { s } = await viewer();
    const tl = s.querySelector<HTMLElement>('.timeline')!;
    expect(tl.tabIndex >= 0 || tl.querySelector('[tabindex="0"], button') !== null).toBe(true);
  });

  it('a value chart shows its name and current values as text in the legend', async () => {
    const { s } = await viewer({ metrics: [{ name: 'temperature', regex: 'temperature=(\\d+)', unit: '°C' }] });
    const ch = s.querySelector('.chart')!;
    expect(ch).toBeTruthy();
    expect(ch.querySelector('.legend')!.textContent).toMatch(/temperature/);
  });

  it('A11Y-FIXED: chart canvases have a text alternative (role=img + aria-label with range / last value)', async () => {
    const { s } = await viewer({ metrics: [{ name: 'temperature', regex: 'temperature=(\\d+)', unit: '°C' }] });
    const c = s.querySelector('.chart canvas')!;
    expect(c.getAttribute('role')).toBe('img');
    expect(c.getAttribute('aria-label')).toBeTruthy();
  });
});

describe('styles', () => {
  it('A11Y-FIXED: animations and transitions are switched off for prefers-reduced-motion', () => {
    expect(STYLES).toMatch(/prefers-reduced-motion/);
  });

  it('A11Y-FIXED: the search box shows focus (outline:0 on the input needs a :focus-within ring on .search)', () => {
    expect(STYLES).toMatch(/\.search:focus-within\{[^}]*(outline|box-shadow|border-color)/);
  });

  it('menu items show focus with a strong background change', () => {
    expect(STYLES).toMatch(/\.mi:focus\{background:var\(--lb-accent2\);color:var\(--lb-on-accent\)/);
  });

  // WCAG 1.4.3 – the hard-coded status colours were picked for the dark theme and are reused in the light one
  const lum = (h: string) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const lightBg = /:host\(\[data-mode=light\]\)\{[^}]*--lb-bg:var\(--logbuch-bg,(#[0-9a-f]{6})\)/.exec(STYLES)![1];
  const darkBg = /--lb-bg:var\(--logbuch-bg,(#[0-9a-f]{6})\)/.exec(STYLES)![1];

  it('default text colours reach 4.5:1 in both themes (fg and muted on bg)', () => {
    const dark = { fg: /--lb-fg:var\(--logbuch-fg,(#\w+)/.exec(STYLES)![1], muted: /--lb-muted:var\(--logbuch-muted,(#\w+)/.exec(STYLES)![1] };
    const light = /:host\(\[data-mode=light\]\)\{([^}]*)\}/.exec(STYLES)![1];
    const lfg = /--lb-fg:var\(--logbuch-fg,(#\w+)/.exec(light)![1], lmuted = /--lb-muted:var\(--logbuch-muted,(#\w+)/.exec(light)![1];
    expect(ratio(dark.fg, darkBg)).toBeGreaterThan(4.5);
    expect(ratio(dark.muted, darkBg)).toBeGreaterThan(4.5);
    expect(ratio(lfg, lightBg)).toBeGreaterThan(4.5);
    expect(ratio(lmuted, lightBg)).toBeGreaterThan(4.5);
  });

  it('error/warn colours as text are fine on the dark background', () => {
    expect(ratio('#ff6b6b', darkBg)).toBeGreaterThan(4.5);
    expect(ratio('#f5a524', darkBg)).toBeGreaterThan(4.5);
  });

  // light-theme status colours are tokens (--lb-err / --lb-warn) with their own values
  const tok = (block: string, name: string) => new RegExp(`${name}:var\\(--logbuch-[\\w-]+,(?:var\\(--vscode-[\\w-]+,)?(#[0-9a-f]{6})`).exec(block)![1];
  const lightBlock = /:host\(\[data-mode=light\]\)\{([^}]*)\}/.exec(STYLES)![1];
  const lightPanel = /--lb-panel:var\(--logbuch-panel,(#[0-9a-f]{6})\)/.exec(lightBlock)![1];
  it('A11Y-FIXED: error text reaches 4.5:1 in the light theme (--lb-err) and error texts use the token', () => {
    expect(ratio(tok(lightBlock, '--lb-err'), lightBg)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(tok(lightBlock, '--lb-err'), lightPanel)).toBeGreaterThanOrEqual(4.5);
    expect(STYLES).toMatch(/\.st-err\{[^}]*color:var\(--lb-err\)/);
  });

  it('A11Y-FIXED: warning text (pause gaps, “paused”, unsaved-changes warning) reaches 4.5:1 in the light theme (--lb-warn)', () => {
    expect(ratio(tok(lightBlock, '--lb-warn'), lightBg)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(tok(lightBlock, '--lb-warn'), lightPanel)).toBeGreaterThanOrEqual(4.5);
    for (const sel of ['\\.paused', '\\.dlg-warn', '\\.status \\.dropped']) expect(STYLES).toMatch(new RegExp(`${sel}\\{[^}]*color:var\\(--lb-warn\\)`));
  });

  it('A11Y-FIXED: context lines (±N) stay readable – opacity .5 drops them below 4.5:1', () => {
    const m = /\.row\.ctxline\{opacity:([\d.]+)\}/.exec(STYLES);
    expect(!m || +m[1] >= 0.75).toBe(true);
  });
});

describe('split view', () => {
  async function split() {
    const sp = document.createElement('logbuch-split') as HTMLElement & { addPane(n: string): { load(t: string): void }; layout: string };
    sp.style.height = '600px';
    document.body.appendChild(sp);
    sp.addPane('a.log').load(LOG);
    sp.addPane('b.log').load(LOG);
    sp.layout = 'tabs';
    await tick(150);
    return { sp, s: sp.shadowRoot! };
  }

  it('tabs are buttons with the log name', async () => {
    const { s } = await split();
    const tabs = [...s.querySelectorAll('.tab')];
    expect(tabs.map((t) => t.localName)).toEqual(['button', 'button']);
    expect(tabs[0].textContent).toContain('a.log');
  });

  it('Shift+F10 on a tab opens a role=menu with “Close pane” (keyboard alternative to the ✕)', async () => {
    const { s } = await split();
    const tab = s.querySelector<HTMLElement>('.tab')!;
    tab.focus(); key(tab, 'F10', { shiftKey: true }); await tick();
    const m = s.querySelector('.ctx.on')!;
    expect(m.getAttribute('role')).toBe('menu');
    expect(m.textContent).toMatch(/Close pane/);
    expect(m.contains(s.activeElement)).toBe(true);
    key(s.activeElement, 'Escape'); await tick();
    expect(s.activeElement).toBe(tab);
  });

  it('A11Y-FIXED: tabs use the tab pattern (role=tablist/tab, aria-selected) or at least aria-pressed/aria-current', async () => {
    const { s } = await split();
    const tab = s.querySelector('.tab.on')!;
    expect(tab.getAttribute('aria-selected') ?? tab.getAttribute('aria-pressed') ?? tab.getAttribute('aria-current')).toBe('true');
  });

  it('A11Y-FIXED: the layout buttons (Tabs / Side by side / Stacked) expose which one is active', async () => {
    const { s } = await split();
    expect(s.querySelector('[data-l].on')!.getAttribute('aria-pressed')).toBe('true');
  });
});
