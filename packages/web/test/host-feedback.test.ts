// @vitest-environment happy-dom
// Feedback from a host application: landmarks, heading levels, resizer values, theme ownership, the input filter,
// load summaries, host live status, toasts the host declines, date/time columns and the interactive page from the ES module.
import { afterEach, describe, expect, it } from 'vitest';
import '@logbuch/web';
import { sharePage, isModuleBundle, type ShareData } from '../src/share';

{ const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!; Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } }); }
type V = any;
const CONFIG = {
  formats: [{ id: 'p', name: 'P', patterns: ['^(?<time>\\S+) (?<level>[A-Z]+) (?<app>0x[0-9a-f]+) (?<msg>.*)$'] }],
  facets: [{ field: 'level', label: 'Level' }, { field: 'app', label: 'App' }],
  columns: [{ field: 'time.date', label: 'Date' }, { field: 'time.clock', label: 'Time' }, { field: 'level', render: 'badge' }, { field: 'app', label: 'App' }, { field: 'msg', width: '1fr' }],
};
const LINES = ['2026-11-13T09:00:00.000Z INFO 0x310 started', '2026-11-13T09:00:01.000Z WARN 0x21 queue full'];
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
afterEach(async () => { await tick(100); for (const x of [...document.querySelectorAll('logbuch-viewer')]) x.remove(); document.body.innerHTML = ''; localStorage.clear(); });
async function viewer(lines: unknown[] = LINES, setup?: (v: V) => void, config: object = CONFIG): Promise<V> {
  const v = document.createElement('logbuch-viewer') as V;
  setup?.(v);
  document.body.appendChild(v);
  v.config = config;
  if (lines.length) await v.load(lines);
  await tick();
  return v;
}
const sr = (v: V): ShadowRoot => v.shadowRoot;
const el = (v: V, k: string) => sr(v).querySelector(`[data-k="${k}"]`) as HTMLElement;

describe('A1 – no main landmark inside the component', () => {
  it('has no <main>; landmark="main" / "region" opt in', async () => {
    const v = await viewer();
    expect(sr(v).querySelector('main')).toBeNull();
    expect(el(v, 'main').hasAttribute('role')).toBe(false);
    v.setAttribute('landmark', 'main');
    expect(el(v, 'main').getAttribute('role')).toBe('main');
    v.setAttribute('landmark', 'region');
    expect(el(v, 'main').getAttribute('role')).toBe('region');
    expect(el(v, 'main').getAttribute('aria-label')).toBe('Log');
    v.removeAttribute('landmark');
    expect(el(v, 'main').hasAttribute('role')).toBe(false);
  });
});

describe('A2 – no fixed heading levels', () => {
  it('section titles and the empty view are labels; heading-level makes them headings of that level', async () => {
    const v = await viewer();
    expect(sr(v).querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]').length).toBe(0);
    v.setAttribute('heading-level', '2');
    await tick();
    const heads = [...sr(v).querySelectorAll('aside [role="heading"]')];
    expect(heads.length).toBeGreaterThan(0);
    for (const h of heads) expect(h.getAttribute('aria-level')).toBe('2');
    v.removeAttribute('heading-level');
    await tick();
    expect(sr(v).querySelectorAll('[role="heading"]').length).toBe(0);
  });
  it('the empty view follows heading-level as well', async () => {
    const v = await viewer([], (x) => x.setAttribute('heading-level', '3'));
    v.refresh();
    const h = el(v, 'emptyView').querySelector('.hd')!;
    expect(h.getAttribute('role')).toBe('heading');
    expect(h.getAttribute('aria-level')).toBe('3');
  });
});

describe('A3 – resizers are separators with a value', () => {
  it('aria-valuenow / min / max / text and a name; arrow keys change the value', async () => {
    const v = await viewer();
    const rz = el(v, 'sideRz');
    expect(rz.getAttribute('role')).toBe('separator');
    expect(rz.getAttribute('aria-label')).toBe('Filters sidebar width');
    expect(rz.getAttribute('aria-valuemin')).toBe('180');
    expect(rz.getAttribute('aria-valuemax')).toBe('700');
    const now = +rz.getAttribute('aria-valuenow')!;
    expect(now).toBeGreaterThan(0);
    expect(rz.getAttribute('aria-valuetext')).toBe(`${now} pixels`);
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(+rz.getAttribute('aria-valuenow')!).toBe(now + 20);
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(rz.getAttribute('aria-valuenow')).toBe('290');
    for (const k of ['dockRz', 'panelsRz']) expect(el(v, k).hasAttribute('aria-valuenow'), k).toBe(true);
  });
});

describe('B3 – the host owns the theme with no-theme-toggle', () => {
  it('neither saves nor restores the theme', async () => {
    const v = await viewer(LINES, (x) => x.setAttribute('no-theme-toggle', ''));
    v.theme = 'dark';
    expect(v.getState().theme).toBeUndefined();
    v.theme = 'light';
    v.setState({ theme: 'dark' });
    expect(v.theme).toBe('light');
    const w = await viewer(LINES);
    w.setState({ theme: 'dark' });
    expect(w.theme).toBe('dark');
    expect(w.getState().theme).toBe('dark');
  });
});

describe('F1 – viewer.inputFilter on every path', () => {
  it('load, appendLines (with carriage returns), paste and files', async () => {
    const seen: string[] = [];
    const v = await viewer([], (x) => { x.inputFilter = (l: string) => { seen.push(l); return l.startsWith('#') ? null : l.replace('\r', '⏎'); }; });
    await v.load(['# comment', LINES[0]]);
    expect(v.store.entries.map((e: any) => e.fields.msg)).toEqual(['started']);
    v.appendLines('2026-11-13T09:00:02.000Z INFO 0x21 a\rb\n# x\n');
    expect(v.store.entries.at(-1).fields.msg).toBe('a⏎b');
    v.pasteLog(`# head\n${LINES[1]}\n`);
    (sr(v).querySelector('[data-replace]') as HTMLElement).click(); // a viewer with lines asks first
    await tick();
    expect(v.store.entries.map((e: any) => e.fields.msg)).toEqual(['queue full']);
    await v.loadFiles([{ name: 'a.log', data: new TextEncoder().encode(`# x\n${LINES.join('\n')}\n`) }]);
    expect(v.store.entries).toHaveLength(2);
    expect(seen).toContain('# x');
    expect(v.inputFilter).toBeTypeOf('function');
  });
});

describe('F2 – load summary and events', () => {
  it('load resolves with the summary; logbuch:loaded and logbuch:files carry it', async () => {
    const v = await viewer([]);
    const loaded: any[] = [], files: any[] = [];
    v.addEventListener('logbuch:loaded', (e: CustomEvent) => loaded.push(e.detail));
    v.addEventListener('logbuch:files', (e: CustomEvent) => files.push(e.detail));
    const sum = await v.load([...LINES, 'garbage', 'more garbage']);
    expect(sum).toMatchObject({ lines: 4, unparsed: 2, formats: { p: 2 }, dropped: 0, filtered: 0 });
    expect(loaded.at(-1)).toEqual(sum);
    expect(v.loadSummary).toEqual(sum);
    const r = await v.loadFiles([{ name: 'x.log', data: new TextEncoder().encode(`${LINES[0]}\n`) }]);
    expect(r.summary).toMatchObject({ lines: 1, unparsed: 0 });
    expect(files.at(-1).summary).toMatchObject({ lines: 1 });
  });
  it('logbuch:progress while a large log is parsed', async () => {
    const v = await viewer([]);
    const prog: any[] = [];
    v.addEventListener('logbuch:progress', (e: CustomEvent) => prog.push(e.detail));
    await v.load(Array.from({ length: 60_000 }, (_, i) => `2026-11-13T09:00:00.000Z INFO 0x21 n${i}`));
    expect(prog.length).toBeGreaterThan(0);
    expect(prog.at(-1).total).toBeGreaterThan(0);
  });
});

describe('F3 – live status of appendLines hosts', () => {
  it('the Live pill follows setSourceStatus instead of the first line', async () => {
    const v = await viewer([]);
    const st: any[] = [];
    v.addEventListener('logbuch:status', (e: CustomEvent) => st.push(e.detail));
    v.setSourceStatus('closed', 'idle · no port configured');
    v.appendLines([LINES[0]]);
    await tick();
    const pill = el(v, 'liveBtn');
    expect(pill.hidden).toBe(false);
    expect(pill.className).toContain('s-off');
    expect(pill.title).toContain('idle · no port configured');
    v.setSourceStatus('open', 'COM3');
    expect(el(v, 'liveBtn').className).toContain('s-on');
    v.setSourceStatus('error', 'port lost');
    expect(el(v, 'liveBtn').textContent).toMatch(/error/i);
    v.setSourceStatus('open', 'COM3');
    expect(st.map((s) => s.status)).toEqual(['closed', 'open', 'error', 'open']);
    v.appendLines([LINES[1]]);
    expect(v.store.entries).toHaveLength(2);
    v.setSourceStatus(null);
    expect(v.live).toBe(true);
  });
});

describe('HostUi.toast may decline', () => {
  it('false: the viewer shows that message itself; otherwise the host does', async () => {
    const got: string[] = [];
    const v = await viewer(LINES, (x) => { x.ui = { toast: (text: string, o: any) => { got.push(text); return o.undo ? false : undefined; } }; });
    v.showMessage('plain');
    expect(got).toEqual(['plain']);
    expect(el(v, 'toast').classList.contains('on')).toBe(false);
    v.toast('with undo', { undo: () => {} });
    expect(el(v, 'toast').textContent).toContain('with undo');
    expect(el(v, 'toast').querySelector('[data-undo]')).not.toBeNull();
  });
});

describe('F7 – date and time columns', () => {
  it('time.date and time.clock are columns over one timestamp', async () => {
    const v = await viewer();
    await v.whenIdle();
    const cell = (f: string) => (sr(v).querySelector(`.row[data-i="0"] [data-field="${f}"]`) as HTMLElement | null)?.textContent;
    expect(cell('time.date')).toBe('2026-11-13');
    expect(cell('time.clock')).toBe('09:00:00.000');
  });
});

describe('F6 – the interactive page from the ES module', () => {
  const data: ShareData = { title: 'T', generated: 'now', sources: [], filters: [], totals: { entries: 1, visible: 1, unparsed: 0 }, levels: [], bookmarks: [], watches: [] };
  it('embeds a module bundle as type="module" and a classic script as a script', () => {
    const esm = 'var a=1;export{a as LogbuchViewer};\n//# sourceMappingURL=logbuch.bundle.js.map\n';
    expect(isModuleBundle(esm)).toBe(true);
    expect(isModuleBundle('(()=>{var Logbuch={}})();\n//# sourceMappingURL=logbuch.iife.js.map\n')).toBe(false);
    const html = sharePage(data, { config: {}, sources: [{ text: 'x' }], state: {} }, esm);
    expect(html).toContain('<script type="module" id="logbuch-bundle">');
    expect(html).not.toContain('sourceMappingURL');
    expect((html.match(/<script type="module">/g) ?? []).length).toBe(1);
    const classic = sharePage(data, { config: {}, sources: [{ text: 'x' }], state: {} }, '(()=>{})();');
    expect(classic).toContain('<script id="logbuch-bundle">');
    expect(classic).not.toContain('type="module"');
  });
});

describe('user feedback – None, then one value', () => {
  it('checking a value after “None” keeps only that value, also for values that arrive later', async () => {
    const v = await viewer();
    v.setFacetAll('level', 'none');
    v.toggleValue('level', 'WARN');
    expect(v.getState().included).toEqual({ level: ['WARN'] });
    v.appendLines(['2026-11-13T09:00:02.000Z ERROR 0x21 new value', '2026-11-13T09:00:03.000Z WARN 0x21 also warn']);
    v.refresh();
    expect(v.result.view.map((e: any) => e.fields.msg)).toEqual(['queue full', 'also warn']);
    v.toggleValue('level', 'INFO');
    expect(v.result.view.map((e: any) => e.fields.msg)).toEqual(['started', 'queue full', 'also warn']);
  });
  it('unchecking single values still excludes them (new values stay visible)', async () => {
    const v = await viewer();
    v.toggleValue('level', 'WARN');
    expect(v.getState().excluded).toEqual({ level: ['WARN'] });
  });
});

describe('user feedback – pause markers and long lines are switchable', () => {
  it('View ▾ → Mark pauses between lines; Long lines ▸ cut / wrap / scroll (state gaps, wrap, hscroll)', async () => {
    const v = await viewer(['2026-11-13T09:00:00.000Z INFO 0x310 a', '2026-11-13T09:00:09.000Z INFO 0x310 b']);
    await v.whenIdle();
    expect(sr(v).querySelectorAll('.row.gap').length).toBe(1);
    const items = v.viewMenu();
    const gaps = items.find((i: any) => i.label === 'Mark pauses between lines');
    expect(gaps.checked).toBe(true);
    gaps.action();
    expect(sr(v).querySelectorAll('.row.gap').length).toBe(0);
    expect(v.getState().gaps).toBe(false);
    const long = items.find((i: any) => i.label === 'Long lines');
    expect(long.submenu.map((i: any) => [i.label, !!i.checked])).toEqual([['Cut off with …', true], ['Wrap (up to 3 lines)', false], ['Scroll horizontally', false]]);
    long.submenu[2].action();
    expect(el(v, 'root') ?? sr(v).querySelector('.root')).toBeTruthy();
    expect(sr(v).querySelector('.root')!.classList.contains('hscroll')).toBe(true);
    expect(v.getState()).toMatchObject({ hscroll: true });
    expect(v.getState().wrap).toBeUndefined();
    long.submenu[1].action();
    expect(v.getState()).toMatchObject({ wrap: true });
    expect(v.getState().hscroll).toBeUndefined();
    v.setState({ gaps: true });
    expect(v.getState().gaps).toBeUndefined();
  });
});
