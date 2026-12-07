// @vitest-environment happy-dom
// Visual design audit: layout, density, controls, empty states and narrow widths (see reports/visual.md, VIS-n ids).
import { describe, expect, it, afterEach } from 'vitest';
import '@logbuch/web';
// Helpers for the visual/UI design tests (visual-*.test.ts).
import { STYLES } from '../src/styles';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SAMPLE = [
  '2026-11-13T09:12:30.000Z INFO  boot  service starting',
  '2026-11-13T09:12:31.000Z WARN  net   retry 1/3 connecting',
  '2026-11-13T09:12:32.000Z ERROR net   connection refused',
  '2026-11-13T09:12:33.000Z INFO  api   request completed',
  '2026-11-13T09:12:34.000Z DEBUG api   cache hit',
].join('\n');

type Viewer = HTMLElement & {
  load(t: string): void; config: unknown; theme: 'auto' | 'light' | 'dark';
  connect(src: unknown, o?: unknown): () => void; setPaused(p: boolean): void; appendLines(d: string | string[]): void;
};

async function mount(text: string | null = SAMPLE, attrs: Record<string, string> = {}, config?: unknown): Promise<{ v: Viewer; R: ShadowRoot }> {
  const v = document.createElement('logbuch-viewer') as Viewer;
  for (const [k, val] of Object.entries(attrs)) v.setAttribute(k, val);
  document.body.appendChild(v);
  if (config) v.config = config;
  if (text != null) v.load(text);
  await sleep(60);
  return { v, R: v.shadowRoot! };
}

/** CSS custom properties declared inside the first rule whose selector equals `sel`. */
function tokensOf(css: string, sel: string): Map<string, string> {
  const i = css.indexOf(sel + '{');
  if (i < 0) return new Map();
  const body = css.slice(i + sel.length + 1, css.indexOf('}', i));
  const m = new Map<string, string>();
  for (const d of body.split(';')) { const mm = /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(d); if (mm) m.set(mm[1], mm[2]); }
  return m;
}

/** Fallback colour of `var(--logbuch-x,#abc)` or the literal value. */
function fallback(v: string): string { const m = /#[0-9a-fA-F]{3,8}/.exec(v); return m ? m[0] : v; }

function rule(css: string, sel: string): string | undefined {
  const re = new RegExp('(^|\\})\\s*' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}');
  return re.exec(css)?.[2];
}

function lum(hex: string): number {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }

/** The component styles without the two theme token blocks. */
const RULES = STYLES.replace(/:host\{[^}]*\}/, '').replace(/:host\(\[data-mode=light\]\)\{[^}]*\}/, '');

afterEach(() => { document.body.innerHTML = ''; });

describe('control consistency', () => {
  it('toolbar buttons share the .btn class (same height, radius, font size)', async () => {
    const { R } = await mount();
    const btns = [...R.querySelectorAll('.toolbar > button')];
    expect(btns.length).toBeGreaterThan(4);
    for (const b of btns) expect(b.classList.contains('btn'), b.outerHTML.slice(0, 80)).toBe(true);
  });
  it('.btn and .ib have the same 24px height and 6px radius', () => {
    for (const sel of ['.btn', '.ib']) { const r = rule(RULES, sel)!; expect(r).toMatch(/height:24px/); expect(r).toMatch(/border-radius:6px/); }
  });
  it('every toolbar button has a tooltip', async () => {
    const { R } = await mount();
    for (const b of R.querySelectorAll<HTMLElement>('.toolbar button')) expect(b.title || b.getAttribute('aria-label'), b.outerHTML.slice(0, 80)).toBeTruthy();
  });
  it('dock head buttons pair an icon with a text label', async () => {
    const { R } = await mount();
    for (const k of ['dockFold', 'dockClose']) expect(R.querySelector(`[data-k="${k}"]`)!.textContent!.trim()).toMatch(/\S\s+\w+/);
  });
  it('the "on" state of buttons always uses the strong accent with white text', () => {
    for (const sel of ['.btn.on', '.seg button.on', '.tg.on']) { const r = rule(RULES, sel)!; expect(r).toMatch(/var\(--lb-accent2\)/); expect(r).toMatch(/color:var\(--lb-on-accent\)/); }
    expect(STYLES).toMatch(/--lb-on-accent:var\(--logbuch-on-accent,#ffffff\)/);
  });
  it('menus highlight hovered items with the strong accent', () => {
    expect(RULES).toMatch(/\.mi:hover:not\(\[disabled\]\),\.mi:focus\{background:var\(--lb-accent2\)/);
  });
  it('dialogs have a title bar, a scrolling body and a footer', () => {
    expect(rule(RULES, '.dialog .dlg-t')).toMatch(/border-bottom/);
    expect(rule(RULES, '.dialog .body')).toMatch(/overflow:auto/);
    expect(rule(RULES, '.dialog .foot')).toMatch(/justify-content:flex-end/);
  });
  it('UX-FIXED VIS-09: shortcut keys in the help grid are not stretched to the column width', () => {
    expect(rule(RULES, '.help kbd')).toMatch(/justify-self:start|width:fit-content|justify-items/);
  });
  it('UX-FIXED VIS-10: menu hints that are descriptions ("own formats", "clears filters") are not styled like key shortcuts (monospace)', async () => {
    const { R } = await mount();
    R.querySelector<HTMLButtonElement>('[data-k="actBtn"]')!.click(); await sleep(30);
    const mono = [...R.querySelectorAll('[data-k="ctx"] .mh')].map((e) => e.textContent!.trim()).filter((t) => t.includes(' '));
    expect(rule(RULES, '.mh')).toMatch(/--lb-mono/);
    expect(mono).toEqual([]);
  });
  it('UX-FIXED VIS-15: the search placeholder fits the box (short, e.g. "Search or filter…  ?")', async () => {
    const { R } = await mount();
    expect(R.querySelector<HTMLInputElement>('[data-k="q"]')!.placeholder.length).toBeLessThanOrEqual(32);
  });
});

describe('empty, loading and error states', () => {
  it('the line details pane explains itself before a line is selected', async () => {
    const { R } = await mount();
    expect(R.querySelector('[data-k="detail"] .empty')!.textContent).toMatch(/Select a line/);
  });
  it('a filter without hits shows a "No line matches" box with ways out', async () => {
    const { R } = await mount();
    const q = R.querySelector<HTMLInputElement>('[data-k="q"]')!; q.value = 'level:fatal'; q.dispatchEvent(new Event('input', { bubbles: true })); await sleep(400);
    const ev = R.querySelector('[data-k="emptyView"]')!;
    expect(ev.classList.contains('on')).toBe(true);
    expect(ev.querySelector('.hd')!.textContent).toBe('No line matches');
    expect([...ev.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Clear search', 'Clear all filters']);
    for (const b of ev.querySelectorAll('button')) expect(b.classList.contains('btn')).toBe(true);
  });
  it('the empty-view box is centred and width-limited', () => {
    const r = rule(RULES, '.ev-box')!; expect(r).toMatch(/max-width:640px/); expect(r).toMatch(/margin:0 auto/);
  });
  it('UX-FIXED VIS-12: an empty log (0 lines) shows an empty state instead of a blank table', async () => {
    const { R } = await mount('');
    expect(R.querySelector('[data-k="emptyView"]')!.classList.contains('on')).toBe(true);
  });
  it('the error banner and the warning banner are tinted, not plain', () => {
    expect(rule(RULES, '.err-banner')).toMatch(/color-mix/);
    expect(rule(RULES, '.warn-banner')).toMatch(/color-mix/);
  });
  it('UX-FIXED VIS-13: error toasts look different from info toasts (there is no error variant)', () => {
    expect(RULES).toMatch(/\.toast\.(err|error|bad)/);
  });
  it('a progress bar exists for loading', async () => {
    const { R } = await mount();
    expect(R.querySelector('[data-k="progress"]')).not.toBeNull();
    expect(rule(RULES, '.progress')).toMatch(/background:var\(--lb-accent\)/);
  });
});

describe('narrow widths', () => {
  it('container queries shorten the calm toolbar at 620/420 px (labels and secondary counts go)', () => {
    expect(RULES).toMatch(/@container lbtb \(max-width:620px\)\{\.toolbar \.lvlbtn \.lv-w\{display:none\}/);
    expect(RULES).toMatch(/@container lbtb \(max-width:420px\)/);
  });
  it('rarely used controls are no toolbar buttons at all (View ▾ / ⋯), and the ⋯ button never hides', async () => {
    const { R } = await mount();
    for (const k of ['ctxSel', 'tz', 'tfmt', 'colBtn', 'themeBtn']) expect(R.querySelector(`.toolbar [data-k="${k}"]`)).toBeNull();
    const act = R.querySelector('[data-k="actBtn"]')!;
    expect(act.className).not.toMatch(/tb-opt/);
    expect(R.querySelector('[data-k="viewBtn"]')!.textContent).toMatch(/View/);
  });
  it('the narrow sidebar becomes an overlay with a shadow', () => {
    expect(RULES).toMatch(/\.narrow \.side-wrap\{position:absolute;[^}]*box-shadow/);
  });
  it('UX-FIXED VIS-06: the narrow sidebar overlay dims the log behind it (scrim)', () => {
    expect(RULES).toMatch(/\.narrow\.side-open[^{]*(::before|::after|\.scrim)\{[^}]*background/);
  });
  it('compact columns exist for split panes (compact-columns attribute)', async () => {
    const { v } = await mount(SAMPLE, { 'compact-columns': '' });
    Object.defineProperty(v, 'clientWidth', { get: () => 400 });
    const set = (v as unknown as { compactColumns(): Set<string> | null }).compactColumns();
    expect(set).not.toBeNull();
  });
  it('UX-FIXED VIS-02: below 760 px the message column stays visible without opting in (compact columns by default)', async () => {
    const { v } = await mount(SAMPLE);
    Object.defineProperty(v, 'clientWidth', { get: () => 400 });
    expect((v as unknown as { compactColumns(): Set<string> | null }).compactColumns()).not.toBeNull();
  });
  it('toasts never exceed the viewer width', () => { expect(rule(RULES, '.toast')).toMatch(/max-width:80%/); });
  it('context menus scroll instead of running off-screen', () => { const r = rule(RULES, '.ctx')!; expect(r).toMatch(/max-height:80vh/); expect(r).toMatch(/overflow:auto/); });
});

describe('density and typography', () => {
  it('rows are compact (22px) and use the monospace font', () => {
    // 22 px at the default 12 px table font; rows follow the font (and --logbuch-row-height)
    expect(rule(RULES, '.row')).toMatch(/height:var\(--lb-row-h\)/);
    expect(STYLES).toMatch(/--lb-row-h:var\(--logbuch-row-height,calc\(var\(--lb-fs-table\) \* 1\.84\)\)/);
    expect(Math.round(12 * 1.84)).toBe(22);
    expect(rule(RULES, '.scroller')).toMatch(/font-family:var\(--lb-mono\)/);
  });
  it('numbers in counts use tabular figures', () => {
    expect(rule(RULES, 'li .c')).toMatch(/tabular-nums/);
    expect(rule(RULES, '.diff td.num')).toMatch(/tabular-nums/);
  });
  it('UX-FIXED VIS-16: the type scale stays small (≤ 8 distinct font sizes; was 13)', () => {
    // (the size is the number right before px – `font:600 10px` is 10, not 600)
    const sizes = new Set(RULES.match(/(?:font-size:|font:(?:\d+ )?)(\d+(?:\.\d+)?)px/g)!.map((s) => /(\d+(?:\.\d+)?)px$/.exec(s)![1]));
    expect(sizes.size).toBeLessThanOrEqual(8);
  });
  it('UX-FIXED VIS-16: the type scale avoids half-pixel sizes (10.5/11.5/12.5 px) next to whole sizes', () => {
    expect(RULES).not.toMatch(/(?:font-size:|font:(?:\d+ )?)\d+\.5px/);
  });
});
