// @vitest-environment happy-dom
// Power-user audit: facets, chips, clearing/undo, "why is this line hidden?", context.
import { afterEach, describe, expect, it } from 'vitest';
import '@logbuch/web';

const LOG = [
  'I I gw-01 0x21 2026-11-13T09:12:00.000Z <mqtt-client> src/mqtt/client.c:10 | [mqtt] connected to broker',
  'I D gw-01 0x20 2026-11-13T09:12:01.000Z <poller> src/sensors/poll.c:8 | i2c bus 1 addr 0x77 nack',
  'I W gw-02 0x11 2026-11-13T09:12:02.000Z <net-io> src/net/socket.c:16 | peer reset connection, retry 1/5',
  'I E gw-02 0x21 2026-11-13T09:12:03.000Z <mqtt-client> src/mqtt/client.c:22 | [mqtt] disconnected: keepalive timeout',
  'I I gw-01 0x40 2026-11-13T09:12:04.000Z <uploader> src/sync/upload.c:46 | GET http://example.org/api failed',
  'I E gw-01 0x11 2026-11-13T09:12:05.000Z <net-io> src/net/socket.c:49 | connect to upstream timed out',
  'I I gw-02 0x21 2026-11-13T09:12:06.000Z <mqtt-client> src/mqtt/client.c:10 | [mqtt] connected to broker',
  'D W gw-01 0x20 2026-11-13T09:12:07.000Z <poller> src/sensors/poll.c:31 | read temperature=22.4C humidity=52%',
];
const CONFIG = {
  formats: [{ id: 'gateway', name: 'Gateway', patterns: ['^(?<verbosity>[DI]) (?<level>[EWISD]) (?<host>[\\w-]+) (?<module>0x[0-9a-f]{2}) (?<time>\\S+) <(?<thread>[^>]+)> (?<file>[^\\s:]+):(?<line>\\d+) \\| (?<msg>.*)$'], transform: { level: { map: { E: 'ERROR', W: 'WARN', I: 'INFO', S: 'SUCCESS', D: 'DEBUG' } } }, compose: { app: '{module}' } }],
  mappings: { '*': { app: { mode: 'append', values: { '0x21': 'mqtt', '0x11': 'net', '0x20': 'sensors', '0x40': 'sync' } } } },
  facets: [{ field: 'level', label: 'Level' }, { field: 'host', label: 'Node' }, { field: 'app', label: 'Module' }],
  columns: [{ field: 'time', label: 'Time', render: 'time' }, { field: 'level', label: 'Level', render: 'badge' }, { field: 'host', label: 'Node' }, { field: 'app', label: 'Module' }, { field: 'msg', label: 'Message', width: '1fr' }],
};
// happy-dom 21 throws in ShadowRoot.activeElement when the focused node was re-rendered away – shim for the tests only
{ const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!; Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } }); }
if (!(globalThis as any).Option) (globalThis as any).Option = function (text = '', value = '') { const o = document.createElement('option'); o.textContent = text; o.value = value; return o; };
type V = any;
afterEach(async () => { await new Promise((r) => setTimeout(r, 150)); for (const x of [...document.querySelectorAll('logbuch-viewer')]) { (x.shadowRoot!.activeElement as HTMLElement | null)?.blur?.(); x.remove(); } });
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function viewer(lines: string[] = LOG, config: object = CONFIG): Promise<V> {
  const v = document.createElement('logbuch-viewer') as V;
  document.body.appendChild(v);
  v.addEventListener('logbuch:export', (e: Event) => e.preventDefault());
  v.config = config;
  await v.load(lines);
  await tick();
  return v;
}
const sr = (v: V): ShadowRoot => v.shadowRoot;
const el = (v: V, k: string) => sr(v).querySelector(`[data-k="${k}"]`) as HTMLElement;
function type(v: V, text: string) { const i = el(v, 'q') as HTMLInputElement; i.value = text; i.dispatchEvent(new Event('input')); }
const msgs = (v: V): string[] => v.result.view.map((e: any) => e.fields.msg ?? e.raw);
const visibleRaw = (v: V): string[] => v.export('raw', 'visible').content.split('\n').filter(Boolean);
function key(v: V, k: string, o: KeyboardEventInit = {}) { v.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...o })); }
const selMsg = (v: V): string | undefined => { const e = v.store.entries.find((x: any) => x.id === v.selected); return e?.fields.msg ?? e?.raw; };
const row = (v: V, i: number) => sr(v).querySelector(`.row[data-i="${i}"]`) as HTMLElement;
function rightClick(target: Element) { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, button: 2, clientX: 10, clientY: 10 })); }
const menuLabels = (v: V, k = 'ctx') => [...el(v, k).querySelectorAll('.mi')].map((b) => b.querySelector('.ml')!.textContent!);
function clickMenu(v: V, label: string | RegExp, k = 'ctx') {
  const b = [...el(v, k).querySelectorAll<HTMLButtonElement>('.mi')].find((x) => (typeof label === 'string' ? x.querySelector('.ml')!.textContent === label : label.test(x.querySelector('.ml')!.textContent!)));
  if (!b) throw new Error(`menu item ${label} not found in ${menuLabels(v, k).join(' | ')}`);
  b.click();
}
const toast = (v: V) => el(v, 'toast').textContent ?? '';
function cellOf(v: V, i: number, field: string) { const cols = v.columns(); const ci = cols.findIndex((c: any) => c.field === field); return row(v, i).querySelector(`[data-c="${ci}"]`) as HTMLElement; }




const facetLi = (v: V, f: string, val: string) => sr(v).querySelector(`li[data-f="${f}"][data-v="${val}"]`) as HTMLElement;
const press = (t: Element, o: MouseEventInit = {}) => t.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, button: 0, ...o }));

describe('facets and chips', () => {
  it('clicking a facet value excludes it and shows a chip', async () => {
    const v = await viewer();
    press(facetLi(v, 'level', 'DEBUG'));
    expect(msgs(v)).toHaveLength(7);
    expect(el(v, 'chips').textContent).toMatch(/Level/);
  });

  it('Alt+click a facet value shows only this value', async () => {
    const v = await viewer();
    press(facetLi(v, 'host', 'gw-02'), { altKey: true });
    expect(msgs(v)).toHaveLength(3);
    expect(el(v, 'chips').textContent).toContain('Node = gw-02');
  });

  it('defaultFilters are applied and visible as a chip', async () => {
    const v = await viewer(LOG, { ...CONFIG, defaultFilters: { level: { exclude: ['DEBUG'] } } });
    expect(msgs(v)).toHaveLength(7);
    expect(el(v, 'chips').textContent).toMatch(/Level ≠ (DEBUG|Debug)/i);
  });

  it('✕ on a chip removes only that filter', async () => {
    const v = await viewer();
    press(facetLi(v, 'level', 'DEBUG'));
    press(facetLi(v, 'host', 'gw-02'), { altKey: true });
    expect(msgs(v)).toHaveLength(3);
    press(sr(v).querySelector('[data-chip="inc:host"]')!); // “only gw-02” is an inclusion now (PWR-19)
    expect(msgs(v)).toHaveLength(7);
  });

  it('Alt+click a table cell filters by its value', async () => {
    const v = await viewer();
    cellOf(v, 0, 'host').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, altKey: true }));
    expect(msgs(v).length).toBe(5);
  });

  it('right-click a value → Exclude this value', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 0, 'app'));
    expect(menuLabels(v).slice(0, 2)).toEqual(['Filter by this value', 'Exclude this value']);
    clickMenu(v, 'Exclude this value');
    expect(msgs(v).some((m: string) => m.startsWith('[mqtt]'))).toBe(false);
  });

  it('“Hide similar messages” hides by message pattern (numbers masked)', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 0, 'msg'));
    clickMenu(v, 'Hide similar messages');
    expect(msgs(v)).not.toContain('[mqtt] connected to broker');
    expect(el(v, 'chips').textContent).toMatch(/Pattern|pattern/);
  });

  it('“Hide lines before this” / after this show as chips and can be removed', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 2, 'msg'));
    clickMenu(v, 'More for this line');
    clickMenu(v, 'Hide lines before this', 'ctx2');
    expect(msgs(v)[0]).toBe('peer reset connection, retry 1/5');
    expect(el(v, 'chips').textContent).toContain('from line 3');
    press(sr(v).querySelector('[data-chip="from"]')!);
    expect(msgs(v)).toHaveLength(LOG.length);
  });

  it('Clear filters (chip bar) removes facet filters and query terms', async () => {
    const v = await viewer();
    press(facetLi(v, 'level', 'DEBUG'));
    type(v, 'host:gw-01');
    press(sr(v).querySelector('[data-clear]')!);
    expect(msgs(v)).toHaveLength(LOG.length);
    expect((el(v, 'q') as HTMLInputElement).value).toBe('');
  });

  it('UX-FIXED: “Clear filters” cannot be undone (Ctrl+Z / toast) although the filter set may have taken minutes to build', async () => {
    const v = await viewer();
    press(facetLi(v, 'level', 'DEBUG'));
    press(facetLi(v, 'host', 'gw-02'), { altKey: true });
    expect(msgs(v)).toHaveLength(3); // gw-02 without DEBUG: W, E, I
    press(sr(v).querySelector('[data-clear]')!);
    expect(msgs(v)).toHaveLength(LOG.length);
    key(v, 'z', { ctrlKey: true });
    expect(msgs(v)).toHaveLength(3);
  });

  it('query terms are not shown as chips – the "why hidden" picture is split between the box and the chip bar', async () => {
    const v = await viewer();
    type(v, 'host:gw-01');
    expect(el(v, 'chips').textContent).toBe('');
    expect(msgs(v)).toHaveLength(5);
  });

  it('UX-FIXED: “Show only this” on a facet is stored as exclusions – a new value arriving live (gw-03) is shown although the user chose only gw-02', async () => {
    const v = await viewer();
    press(facetLi(v, 'host', 'gw-02'), { altKey: true });
    v.appendLines(['I E gw-03 0x21 2026-11-13T09:12:09.000Z <mqtt-client> src/mqtt/client.c:22 | [mqtt] gw-03 down']);
    await tick(200);
    expect(msgs(v)).not.toContain('[mqtt] gw-03 down');
  });
});

describe('why is this line hidden / show in context', () => {
  it('Ctrl+G to a hidden line shows it in context and offers undo', async () => {
    const v = await viewer();
    type(v, 'level:error');
    expect(v.goTo('2')).toBe('');
    expect(selMsg(v)).toBe('i2c bus 1 addr 0x77 nack');
    expect(msgs(v)).toHaveLength(LOG.length);
    expect(toast(v)).toMatch(/Filters cleared/);
    key(v, 'z', { ctrlKey: true });
    expect(msgs(v)).toHaveLength(2);
    expect((el(v, 'q') as HTMLInputElement).value).toBe('level:error');
  });

  it('“Show this line in context” in the line menu clears filters and keeps the line selected', async () => {
    const v = await viewer();
    type(v, 'level:error');
    rightClick(cellOf(v, 1, 'msg'));
    clickMenu(v, 'Show this line in context');
    expect(msgs(v)).toHaveLength(LOG.length);
    expect(selMsg(v)).toBe('connect to upstream timed out');
  });

  it('context lines (±N) add neighbours of every hit, marked as context', async () => {
    const v = await viewer();
    type(v, 'level:error');
    v.setContext(2); // the ±N select moved from the toolbar into View ▾ → Context lines
    expect(msgs(v).length).toBeGreaterThan(2);
    expect(v.result.contextIds.size).toBeGreaterThan(0);
    expect(el(v, 'chips').textContent).toContain('±2 context lines');
  });

  it('UX-FIXED: no per-line "why is this line hidden?" – a bookmarked line that a filter hides gives no reason, only a toast', async () => {
    const v = await viewer();
    v.goTo('2'); key(v, 'm');
    type(v, 'level:error');
    key(v, 'F2');
    expect(toast(v)).toMatch(/level/i); // e.g. “hidden by level:error”
  });

  it('the empty view lists what hides the lines', async () => {
    const v = await viewer();
    press(facetLi(v, 'host', 'gw-02'), { altKey: true });
    type(v, 'host:gw-01');
    expect(el(v, 'emptyView').textContent).toMatch(/hidden by: .*Node = gw-02/);
  });
});

describe('views', () => {
  it('applyView sets query and context', async () => {
    const v = await viewer();
    v.applyView({ name: 'Errors with context', query: 'level:error', context: 1 });
    expect((el(v, 'q') as HTMLInputElement).value).toBe('level:error');
    expect(msgs(v).length).toBeGreaterThan(2);
  });

  it('saveView captures the current filters', async () => {
    const v = await viewer();
    type(v, 'level:error');
    const view = v.saveView('mine');
    expect(view.query).toBe('level:error');
  });
});
