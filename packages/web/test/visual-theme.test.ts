// @vitest-environment happy-dom
// Visual design audit: colour system & theming of <logbuch-viewer> (see reports/visual.md, VIS-n ids).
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

const DARK = tokensOf(STYLES, ':host');
const LIGHT = tokensOf(STYLES, ':host([data-mode=light])');
const COLOR_TOKENS = [...DARK.keys()].filter((k) => /#/.test(DARK.get(k)!));

describe('colour tokens', () => {
  it('defines a full set of colour tokens for the dark default', () => {
    for (const t of ['--lb-bg', '--lb-panel', '--lb-panel2', '--lb-line', '--lb-line2', '--lb-fg', '--lb-muted', '--lb-dim', '--lb-accent', '--lb-accent2', '--lb-sel', '--lb-hl', '--lb-hover', '--lb-ok']) expect(DARK.has(t), t).toBe(true);
  });
  it('the light theme redefines every colour token of the dark theme', () => {
    expect(COLOR_TOKENS.length).toBeGreaterThan(15);
    for (const t of COLOR_TOKENS) expect(LIGHT.has(t), t).toBe(true);
  });
  it('every colour token can be overridden from outside via --logbuch-*', () => {
    for (const t of COLOR_TOKENS) expect(DARK.get(t), t).toMatch(/^var\(--logbuch-[\w-]+,/);
  });
  it('light and dark backgrounds really differ (no copy/paste theme)', () => {
    expect(fallback(LIGHT.get('--lb-bg')!)).not.toBe(fallback(DARK.get('--lb-bg')!));
    expect(fallback(LIGHT.get('--lb-fg')!)).not.toBe(fallback(DARK.get('--lb-fg')!));
  });
  it('body text reaches WCAG AAA (7:1) on the background in both themes', () => {
    for (const T of [DARK, LIGHT]) expect(contrast(fallback(T.get('--lb-fg')!), fallback(T.get('--lb-bg')!))).toBeGreaterThanOrEqual(7);
  });
  it('muted text reaches 4.5:1 on panels in both themes', () => {
    for (const T of [DARK, LIGHT]) expect(contrast(fallback(T.get('--lb-muted')!), fallback(T.get('--lb-panel')!))).toBeGreaterThanOrEqual(4.5);
  });
  it('UX-FIXED VIS-11: --lb-dim is used for text (.fmt .p) but is below 4.5:1 on the panel', () => {
    expect(RULES).toMatch(/\.fmt \.p\{color:var\(--lb-dim\)/);
    for (const T of [DARK, LIGHT]) expect(contrast(fallback(T.get('--lb-dim')!), fallback(T.get('--lb-panel')!))).toBeGreaterThanOrEqual(4.5);
  });
  it('the accent (links, active tabs) is readable on the background in both themes', () => {
    for (const T of [DARK, LIGHT]) expect(contrast(fallback(T.get('--lb-accent')!), fallback(T.get('--lb-bg')!))).toBeGreaterThanOrEqual(4.5);
  });
  it('white text on the strong accent (active buttons) reaches 4.5:1 in both themes', () => {
    for (const T of [DARK, LIGHT]) expect(contrast('#ffffff', fallback(T.get('--lb-accent2')!))).toBeGreaterThanOrEqual(4.5);
  });
  it('UX-FIXED VIS-04: status colours (warn/error/ok) are tokens, not hard-coded hex values in rules', () => {
    const raw = RULES.match(/#(f5a524|ff6b6b|e5484d|46c37b)\b/gi) ?? [];
    expect(raw).toEqual([]);
  });
  it('UX-FIXED VIS-04: the warning colour used for text (.paused, .dlg-warn, .rate.up) is readable on white and on panels', () => {
    for (const T of [DARK, LIGHT]) for (const bg of ['--lb-bg', '--lb-panel']) expect(contrast(fallback(T.get('--lb-warn')!), fallback(T.get(bg)!))).toBeGreaterThanOrEqual(4.5);
  });
  it('UX-FIXED VIS-04: the error colour used for text (.st-err, .search.bad .cnt) is readable on white and on panels', () => {
    for (const T of [DARK, LIGHT]) for (const bg of ['--lb-bg', '--lb-panel']) expect(contrast(fallback(T.get('--lb-err')!), fallback(T.get(bg)!))).toBeGreaterThanOrEqual(4.5);
  });
  it('the ok colour (studio “matches”, connected dot) is readable in both themes', () => {
    for (const T of [DARK, LIGHT]) expect(contrast(fallback(T.get('--lb-good')!), fallback(T.get('--lb-bg')!))).toBeGreaterThanOrEqual(4.5);
  });
  it('field borders reach 3:1 against the background (WCAG 1.4.11)', () => {
    for (const T of [DARK, LIGHT]) expect(contrast(fallback(T.get('--lb-input-border')!), fallback(T.get('--lb-bg')!))).toBeGreaterThanOrEqual(3);
  });
  it('UX-FIXED VIS-03: <mark> text colour follows a token instead of a fixed #000 (breaks with translucent VS Code highlights)', () => {
    expect(rule(RULES, 'mark')).not.toMatch(/color:#000/);
  });
});

describe('theme switching', () => {
  it('theme="light" / "dark" set data-mode on the host', async () => {
    const { v } = await mount(SAMPLE, { theme: 'light' });
    expect(v.dataset.mode).toBe('light');
    v.setAttribute('theme', 'dark');
    expect(v.dataset.mode).toBe('dark');
    v.theme = 'light';
    expect(v.dataset.mode).toBe('light');
  });
  it('an invalid theme falls back to auto', async () => {
    const { v } = await mount(SAMPLE);
    v.theme = 'purple' as never;
    expect(v.theme).toBe('auto');
    expect(['light', 'dark']).toContain(v.dataset.mode);
  });
  it('the theme is chosen in View ▾ → Theme, which shows the current mode', async () => {
    const { v } = await mount(SAMPLE, { theme: 'dark' });
    const theme = () => (v as any).viewMenu().find((i: any) => i.label === 'Theme');
    expect(theme().hint).toBe('dark');
    v.theme = 'light';
    expect(theme().hint).toBe('light');
    expect(theme().submenu.find((i: any) => i.checked).label).toBe('Theme: light');
  });
  it('no-theme-toggle (VS Code) leaves the theme out of View ▾', async () => {
    const { v } = await mount(SAMPLE, { 'no-theme-toggle': '', theme: 'dark' });
    expect((v as any).viewMenu().some((i: any) => i.label === 'Theme')).toBe(false);
  });
  it('UX-FIXED VIS-14: no theme button and no colour emoji in the toolbar', async () => {
    const { R } = await mount(SAMPLE, { theme: 'dark' });
    expect(R.querySelector('[data-k="themeBtn"]')).toBeNull();
    const t = [...R.querySelectorAll('.toolbar > button:not([hidden])')].map((b) => b.textContent).join(' ');
    expect(/\p{Extended_Pictographic}/u.test(t.replace(/[⚠✖]/g, ''))).toBe(false);
  });
});

describe('VS Code theme mapping', () => {
  const ext = readFileSync(resolve(__dirname, '../../vscode/src/extension.ts'), 'utf8');
  it('maps the core surfaces to VS Code theme variables', () => {
    for (const k of ['bg', 'panel', 'fg', 'muted', 'accent', 'selection', 'hover', 'font-mono', 'font-ui']) expect(ext).toMatch(new RegExp(`--logbuch-${k}:var\\(--vscode-`));
  });
  it('UX-FIXED VIS-05: also maps ok/unparsed/anchor colours (else they stay at the dark defaults in light/high-contrast VS Code themes)', () => {
    for (const k of ['ok', 'unparsed', 'anchor']) expect(ext).toMatch(new RegExp(`--logbuch-${k}:`));
  });
  it('UX-FIXED VIS-05: high-contrast themes get a visible border (contrastBorder / focusBorder)', () => {
    expect(ext).toMatch(/--vscode-contrastBorder|--vscode-focusBorder/);
  });
});
