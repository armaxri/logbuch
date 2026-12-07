// @vitest-environment happy-dom
// Power-user audit: context menus (length, grouping), time anchors / formats / ranges, and progressive disclosure.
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
const actionLabels = (v: V) => v.actionsMenu().filter((i: any) => i.label).map((i: any) => i.label as string);
const flat = (items: any[]): number => items.reduce((n, i) => n + (i.label ? 1 : 0) + (i.submenu ? flat(i.submenu) : 0), 0);

describe('line context menu', () => {
  it('is short and grouped: value / message, line, log', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 0, 'host'));
    const heads = [...el(v, 'ctx').querySelectorAll('.mhead')].map((h) => h.textContent);
    expect(heads).toEqual(['Node: gw-01', 'Line', 'Log']);
    expect(menuLabels(v).length).toBeLessThanOrEqual(14);
  });

  it('the message cell offers pattern actions', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 0, 'msg'));
    expect(menuLabels(v)).toEqual(expect.arrayContaining(['Show only similar messages', 'Hide similar messages', 'Copy line', 'Add note…', 'More for this line']));
  });

  it('“Show this line in context” only appears when something is filtered', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 0, 'msg'));
    expect(menuLabels(v)).not.toContain('Show this line in context');
    v.closeMenu();
    type(v, 'level:error');
    rightClick(cellOf(v, 0, 'msg'));
    expect(menuLabels(v)).toContain('Show this line in context');
  });

  it('right-click selects the line under the pointer', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 3, 'msg'));
    expect(selMsg(v)).toBe('[mqtt] disconnected: keepalive timeout');
  });

  it('bookmark via the menu colour submenu', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 3, 'msg'));
    clickMenu(v, 'Bookmark');
    clickMenu(v, /red/i, 'ctx2');
    expect(v.getState().bookmarks).toEqual([{ line: 3, color: 'red' }]);
  });

  it('“Show only lines containing selection” style action: hide lines containing a text', async () => {
    const v = await viewer();
    v.store; // the selection menu is built from selected text; use the item directly
    const items = v.selectionItems('mqtt');
    items.find((i: any) => i.label === 'Hide lines containing selection').action();
    expect(msgs(v).some((m: string) => m.includes('mqtt'))).toBe(false);
    expect(el(v, 'chips').textContent).toContain('without "mqtt"');
  });

  it('“Hide lines before / after this” are in the line menu itself; “More for this line” holds the rarely used actions', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 3, 'msg'));
    expect(menuLabels(v, 'ctx')).toEqual(expect.arrayContaining(['Hide lines before this', 'Hide lines after this']));
    clickMenu(v, 'More for this line');
    const sub = menuLabels(v, 'ctx2');
    expect(sub).toContain('Set time anchor');
    expect(sub).not.toContain('Hide lines before this');
  });
});

describe('⋯ menu – cognitive load', () => {
  it('the ⋯ menu still holds more than 40 actions – grouped into submenus', async () => {
    const v = await viewer();
    expect(flat(v.actionsMenu())).toBeGreaterThan(40);
  });

  it('UX-FIXED: the ⋯ menu has over 40 top-level entries – Export and View options should be submenus (≤ 20 top-level items)', async () => {
    const v = await viewer();
    expect(actionLabels(v).length).toBeLessThanOrEqual(20);
  });

  it('UX-FIXED: export appears twice in the ⋯ menu (Copy + Export: 11 items) and again in every line menu', async () => {
    const v = await viewer();
    expect(actionLabels(v).filter((l: string) => /^(Export|Copy|Report)/.test(l)).length).toBeLessThanOrEqual(4);
  });

  it('the line menu, flattened with all submenus, has many actions – but only ~12 at the top level', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 0, 'host'));
    expect(flat(v.menuItems)).toBeGreaterThan(30);
  });

  it('UX-FIXED: “Span analysis…” is shown (disabled) in the ⋯ menu although no span is configured – irrelevant features should be hidden, not greyed', async () => {
    const v = await viewer();
    expect(actionLabels(v)).not.toContain('Span analysis…');
  });
});

describe('progressive disclosure of the panels', () => {
  it('without metrics or state machines no chart/state lanes are rendered', async () => {
    const v = await viewer();
    expect(v.metrics()).toEqual([]);
    expect(v.machines()).toEqual([]);
  });

  it('watches, charts and state machines start folded in the sidebar', async () => {
    const v = await viewer();
    expect(v.getState().collapsed).toEqual(expect.arrayContaining(['watches', 'charts', 'states']));
  });

  it('UX-FIXED: empty Watches / Charts / State machines sections are listed in the sidebar of every log (noise before the filters)', async () => {
    const v = await viewer();
    expect(el(v, 'watches').textContent!.trim()).toBe('');
  });
});

describe('time anchors and formats', () => {
  it('the ⚓ handle of a time cell sets an anchor; later times show the difference', async () => {
    const v = await viewer();
    row(v, 1).querySelector('.ct .anc-h')!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(v.getState().anchors).toEqual([1]);
    expect(row(v, 4).querySelector('.ct')!.textContent).toMatch(/\+3(\.000)?\s?s/);
  });

  it('UX-FIXED: clicking the time cell just to select a line (the most common click target) silently turns the whole time column into relative times', async () => {
    const v = await viewer();
    row(v, 1).querySelector('.ct')!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(row(v, 4).querySelector('.ct')!.textContent).toContain('09:12:04');
  });

  it('clicking the anchor number again removes the anchor; “Clear time anchors” is offered while there is one', async () => {
    const v = await viewer();
    expect(actionLabels(v)).not.toContain('Clear time anchors');
    row(v, 1).querySelector('.ct .anc-h')!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(actionLabels(v)).toContain('Clear time anchors');
    expect(el(v, 'chips').textContent).toMatch(/Δ from/);
    row(v, 1).querySelector('.ct .anc')!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(v.getState().anchors).toBeUndefined();
  });

  it('time formats: time-only and since-first-line', async () => {
    const v = await viewer();
    v.setTimeFormat('time');
    expect(row(v, 3).querySelector('.ct')!.textContent).toBe('09:12:03.000');
    v.setTimeFormat('start');
    expect(row(v, 3).querySelector('.ct')!.textContent).toMatch(/\+?3/);
  });

  it('setTimeRange dims lines outside, shows a chip, and “others hidden” removes them', async () => {
    const v = await viewer();
    const t = (s: number) => Date.parse(`2026-11-13T09:12:0${s}.000Z`);
    v.setTimeRange(t(2), t(4));
    expect(el(v, 'chips').textContent).toMatch(/time/);
    expect(msgs(v)).toHaveLength(LOG.length);
    expect(row(v, 0).classList.contains('outrange')).toBe(true);
    (sr(v).querySelector('[data-tmode]') as HTMLElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(msgs(v)).toHaveLength(3);
  });

  it('pause markers show gaps between lines (≥ 2 s by default)', async () => {
    const v = await viewer([LOG[0], LOG[5]]);
    expect(row(v, 1).getAttribute('data-gap')).toMatch(/5\.0 s/);
  });

  it('UX-FIXED: no “± N minutes around this line” action – the only context tools are ±N lines and “show in context” (clears all filters)', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 3, 'msg'));
    clickMenu(v, 'More for this line');
    expect(menuLabels(v, 'ctx2').some((l: string) => /around|minutes|seconds/.test(l))).toBe(true);
  });
});

describe('state round trip (handover to a colleague)', () => {
  it('getState / setState keep query, bookmarks with notes, anchors and time format', async () => {
    const v = await viewer();
    type(v, 'level:error');
    v.setNote(v.store.entries[3], 'here');
    v.setTimeFormat('time');
    const st = v.getState();
    const w = await viewer();
    w.setState(st);
    await w.load(LOG); await tick();
    expect((el(w, 'q') as HTMLInputElement).value).toBe('level:error');
    expect(w.getState().bookmarks).toEqual([{ line: 3, note: 'here' }]);
    expect(w.getState().timeFormat).toBe('time');
  });
});
