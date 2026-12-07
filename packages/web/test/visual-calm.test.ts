// @vitest-environment happy-dom
// Visual design audit: calm default & progressive disclosure, live streams (see reports/visual.md, VIS-n ids).
import { describe, expect, it, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
// happy-dom has no 2D canvas: a no-op context keeps chart/state rendering from throwing.
const noop = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 10 }) : k === 'canvas' ? undefined : typeof k === 'string' && /^(get|create)/.test(k) ? () => noop : () => undefined), set: () => true });
(HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => noop;
/** The web app's examples, read from their sources (site/ is a build output and not in the repository). */
const EXAMPLES: Record<string, string> = { 'gateway.log': 'custom-format/gateway.log', 'gateway.config.json': 'custom-format/logbuch.config.json', 'mixed.log': 'builtin-formats/mixed.log' };
const ex = (f: string) => readFileSync(resolve(__dirname, '../../../examples/workspaces', EXAMPLES[f]), 'utf8');

describe('progressive disclosure: only show what is configured or relevant', () => {
  it('chart and state panels are not shown when none are configured', async () => {
    const { R } = await mount();
    expect(R.querySelector('[data-k="panels"]')!.classList.contains('off')).toBe(true);
    expect(R.querySelector('[data-k="panelsRz"]')!.classList.contains('off')).toBe(true);
  });
  it('chart and state panels appear when the configuration defines them', async () => {
    const { R } = await mount(ex('gateway.log'), {}, JSON.parse(ex('gateway.config.json')));
    await sleep(200);
    // more than two charts/lanes start folded into one summary line; a click shows them
    const sum = R.querySelector<HTMLButtonElement>('[data-k="psum"]')!;
    expect(sum.hidden).toBe(false);
    expect(sum.textContent).toMatch(/5 charts · 🚦 2 state machines/);
    expect(R.querySelector('.charts')!.classList.contains('off')).toBe(true);
    sum.click(); await sleep(50);
    expect(R.querySelector('.charts')!.classList.contains('off')).toBe(false);
    expect(sum.getAttribute('aria-expanded')).toBe('true');
  });
  it('the timeline is hidden for logs without timestamps', async () => {
    const { R } = await mount('just text\nno time here\n');
    expect(R.querySelector('.timeline')!.classList.contains('off')).toBe(true);
  });
  it('the chips row takes no space without filters', () => { expect(RULES).toMatch(/\.chips:empty\{display:none\}/); });
  it('the query error and info popovers take no space while empty', () => {
    expect(RULES).toMatch(/\.search \.qerr\{display:none/);
    expect(RULES).toMatch(/\.search \.qinfo\{display:none/);
  });
  it('the status bar only lists bookmarks/anchors/selection when there are some', async () => {
    const { R } = await mount();
    expect(R.querySelector('[data-k="status"]')!.textContent).not.toMatch(/bookmarks|anchors|selected/);
  });
  it('Export lives in the ⋯ menu, not as a toolbar button', async () => {
    const { R } = await mount();
    expect([...R.querySelectorAll('.toolbar button')].some((b) => /export/i.test(b.textContent!))).toBe(false);
    R.querySelector<HTMLButtonElement>('[data-k="actBtn"]')!.click(); await sleep(30);
    const labels = [...R.querySelectorAll('[data-k="ctx"] .ml')].map((e) => e.textContent);
    expect(labels.slice(0, 3)).toEqual(['Export…', 'Report…', 'Copy & quick export']);
  });
  it('UX-FIXED VIS-01: the sidebar hides sections of unconfigured features (Watches/Charts/State machines with 0 entries)', async () => {
    const { R } = await mount();
    const heads = [...R.querySelectorAll('aside .facet .hd')].map((e) => e.textContent!.replace(/\s+/g, ' '));
    expect(heads.filter((h) => /\(0\)/.test(h))).toEqual([]);
  });
  it('UX-FIXED VIS-01: "Show unparsed lines" is only offered when the log has unparsed lines', async () => {
    const { R } = await mount();
    const chk = R.querySelector('[data-k="unparsed"]')!.closest('label')!;
    expect(chk.hidden || (chk as HTMLElement).style.display === 'none').toBe(true);
  });
  it('UX-FIXED VIS-01: the default toolbar has at most 9 controls (today: 14 incl. ±context, time zone, time format, views, columns, theme)', async () => {
    const { R } = await mount();
    // hidden controls (Live pill and Follow without live input) do not count
    const n = R.querySelectorAll('.toolbar > button:not([hidden]), .toolbar > select, .toolbar .search input, .toolbar .search button').length;
    expect(n).toBeLessThanOrEqual(9);
  });
  it('UX-FIXED VIS-01: the context-lines select (±0) is not part of the default toolbar', async () => {
    const { R } = await mount();
    expect(R.querySelector('.toolbar [data-k="ctxSel"]')).toBeNull();
  });
  it('UX-FIXED VIS-08: the level column uses one visual language (all emoji or all text badges) in a mixed log', async () => {
    const lines = ex('mixed.log').split('\n');
    const { R } = await mount([lines[6], lines[33], lines[13], lines[54]].join('\n'));
    await sleep(100);
    const kinds = new Set([...R.querySelectorAll('.row')].map((r) => {
      const html = (r.children[1] as HTMLElement | undefined)?.innerHTML ?? '';
      return /\p{Extended_Pictographic}/u.test(html) ? 'emoji' : /badge/.test(html) ? 'text' : 'other';
    }).filter((k) => k !== 'other'));
    expect(kinds.size).toBe(1);
  });
});

describe('live streams', () => {
  async function live() {
    let sink!: { lines(l: string[]): void };
    const m = await mount();
    m.v.connect({ start(s: typeof sink) { sink = s; return () => {}; } });
    await sleep(30);
    sink.lines(['2026-11-13T09:12:40.000Z INFO live one']);
    await sleep(250);
    return { ...m, push: async (l: string[]) => { sink.lines(l); await sleep(250); } };
  }
  it('the status bar shows the connection state with a coloured dot', async () => {
    const { R } = await live();
    expect(R.querySelector('[data-k="status"] .dot.open')).not.toBeNull();
    expect(rule(RULES, '.dot.open')).toMatch(/background/);
  });
  it('follow is switched on and highlighted when a stream connects', async () => {
    const { R } = await live();
    expect(R.querySelector('[data-k="followBtn"]')!.classList.contains('on')).toBe(true);
  });
  it('pausing shows "paused · N buffered" in the status bar', async () => {
    const { v, R, push } = await live();
    v.setPaused(true);
    await push(['2026-11-13T09:12:41.000Z INFO buffered']);
    expect(R.querySelector('[data-k="status"] .paused')!.textContent).toMatch(/paused · 1 buffered/);
  });
  it('the ⋯ menu offers Pause during a stream', async () => {
    const { R } = await live();
    R.querySelector<HTMLButtonElement>('[data-k="actBtn"]')!.click(); await sleep(30);
    expect(R.querySelector('[data-k="ctx"]')!.textContent).toMatch(/Pause incoming lines/);
  });
  it('Export stays out of the toolbar while streaming', async () => {
    const { R } = await live();
    expect(R.querySelector('.toolbar')!.textContent).not.toMatch(/Export/);
  });
  it('UX-FIXED VIS-07: a visible Pause/Resume control appears in the toolbar while a stream is connected', async () => {
    const { R } = await live();
    expect([...R.querySelectorAll('.toolbar button')].some((b) => /pause|⏸/i.test(b.textContent! + b.title))).toBe(true);
  });
  it('UX-FIXED VIS-07: with Follow off, new lines are announced ("↓ N new lines")', async () => {
    const { R, push } = await live();
    R.querySelector<HTMLButtonElement>('[data-k="followBtn"]')!.click();
    await push(['2026-11-13T09:12:42.000Z INFO a', '2026-11-13T09:12:43.000Z INFO b']);
    const txt = [...R.querySelectorAll('button, .status span')].map((e) => e.textContent).join(' ');
    expect(txt).toMatch(/\b2 new lines?\b/);
  });
  it('UX-FIXED VIS-07: the connection state is labelled for humans ("Live", "Reconnecting…"), not the raw "open"', async () => {
    const { R } = await live();
    expect(R.querySelector('[data-k="status"] .dot')!.parentElement!.textContent!.trim()).not.toBe('open');
  });
});
