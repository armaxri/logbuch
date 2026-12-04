// @vitest-environment happy-dom
// Power-user audit: search box & query language as used during incidents.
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

describe('search box – filtering and highlighting', () => {
  it('field terms filter, free text only highlights', async () => {
    const v = await viewer();
    type(v, 'level:error');
    expect(msgs(v)).toEqual(['[mqtt] disconnected: keepalive timeout', 'connect to upstream timed out']);
    type(v, 'mqtt');
    expect(msgs(v)).toHaveLength(LOG.length);
    expect(v.result.matches.length).toBe(3);
    expect(el(v, 'qmode').textContent).toMatch(/highlight/);
  });

  it('“Only matches” hides lines without the free text', async () => {
    const v = await viewer();
    type(v, 'mqtt');
    (sr(v).querySelector('[data-t="onlyMatches"]') as HTMLElement).click();
    expect(msgs(v)).toHaveLength(3);
    expect(el(v, 'chips').textContent).toContain('only matches of');
  });

  it('mapped names work in field terms (module:mqtt for 0x21)', async () => {
    const v = await viewer();
    type(v, 'module:mqtt');
    expect(msgs(v)).toHaveLength(3);
    type(v, '-module:mqtt -module:net');
    expect(msgs(v).every((m: string) => !m.includes('mqtt'))).toBe(true);
  });

  it('level:>=warn keeps warnings and errors', async () => {
    const v = await viewer();
    type(v, 'level:>=warn');
    expect(msgs(v)).toHaveLength(4);
  });

  it('OR and groups', async () => {
    const v = await viewer();
    type(v, '(level:error OR level:warn) host:gw-02');
    expect(msgs(v)).toEqual(['peer reset connection, retry 1/5', '[mqtt] disconnected: keepalive timeout']);
  });

  it('time comparisons filter by clock time', async () => {
    const v = await viewer();
    type(v, 'time:>=09:12:05');
    expect(msgs(v)).toHaveLength(3);
  });

  it('invalid syntax is shown and the query is not applied (no silent empty table)', async () => {
    const v = await viewer();
    type(v, '(level:error');
    expect(el(v, 'qerr').textContent).toMatch(/not closed|Missing/);
    expect(el(v, 'searchBox').classList.contains('bad')).toBe(true);
    expect(msgs(v)).toHaveLength(LOG.length);
  });

  it('unknown level is reported', async () => {
    const v = await viewer();
    type(v, 'level:>=bogus');
    expect(el(v, 'qerr').textContent).toMatch(/unknown level/);
  });

  it('free text that occurs nowhere marks the box “no match”', async () => {
    const v = await viewer();
    type(v, 'segfault');
    expect(el(v, 'searchBox').classList.contains('nohit')).toBe(true);
  });

  it('the empty view explains exact-value field filters and offers a contains-wildcard', async () => {
    const v = await viewer();
    type(v, 'host:gw');
    const ev = el(v, 'emptyView');
    expect(ev.classList.contains('on')).toBe(true);
    expect(ev.textContent).toMatch(/exactly/);
    expect(ev.textContent).toContain('*gw*');
    (ev.querySelector('[data-ev="*gw*"]') as HTMLElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect((el(v, 'q') as HTMLInputElement).value).toBe('host:*gw*');
    expect(msgs(v)).toHaveLength(LOG.length);
  });

  it('numeric comparison on a field without numbers explains why', async () => {
    const v = await viewer();
    type(v, 'host:>5');
    expect(el(v, 'emptyView').textContent).toMatch(/No line has a number/);
  });

  it('typing field: suggests values with counts', async () => {
    const v = await viewer();
    const i = el(v, 'q') as HTMLInputElement;
    i.value = 'host:'; i.setSelectionRange(5, 5); i.dispatchEvent(new Event('input'));
    expect(el(v, 'qsug').textContent).toContain('gw-01');
  });

  it('Enter in the search box steps through matches and selects them', async () => {
    const v = await viewer();
    type(v, 'mqtt');
    const i = el(v, 'q');
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    expect(selMsg(v)).toBe('[mqtt] connected to broker');
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    expect(selMsg(v)).toBe('[mqtt] disconnected: keepalive timeout');
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, composed: true }));
    expect(selMsg(v)).toBe('[mqtt] connected to broker');
  });

  it('searches are remembered as recent searches', async () => {
    const v = await viewer();
    type(v, 'level:error');
    el(v, 'q').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    expect(v.getState().recentSearches).toContain('level:error');
  });

  it('regex toggle and /regex/ free text', async () => {
    const v = await viewer();
    type(v, '/time[sd]? ?out/');
    expect(v.result.matches.length).toBe(2);
  });

  it('switching the query syntax off searches the literal text', async () => {
    const v = await viewer();
    v.setState({ querySyntax: false });
    type(v, 'level:error');
    expect(msgs(v)).toHaveLength(LOG.length);
    expect(v.result.matches.length).toBe(0);
  });
});

describe('search – surprises for users of Kibana / Datadog / Loki / less (UX-BUG)', () => {
  it('UX-BUG: “NOT module:mqtt” (Lucene/KQL habit) shows ONLY mqtt lines instead of excluding them', async () => {
    const v = await viewer();
    type(v, 'NOT module:mqtt');
    expect(msgs(v).some((m: string) => m.includes('mqtt'))).toBe(false);
  });

  it('“NOT module:mqtt” excludes the mqtt lines (was: kept only them and highlighted the word NOT)', async () => {
    const v = await viewer();
    type(v, 'NOT module:mqtt');
    expect(msgs(v).length).toBeGreaterThan(0);
    expect(msgs(v).some((m: string) => m.includes('[mqtt]'))).toBe(false);
    expect(el(v, 'qerr').textContent).toBe('');
  });

  it('UX-BUG: lowercase “or” is treated as free text – “level:error or level:warn” silently shows 0 lines', async () => {
    const v = await viewer();
    type(v, 'level:error or level:warn');
    expect(msgs(v).length).toBeGreaterThan(0);
  });

  it('UX-FIXED: lowercase “or” is read as OR – and a muted hint below the search box says so', async () => {
    const v = await viewer();
    type(v, 'level:error or level:warn');
    expect(el(v, 'qhint').textContent).toMatch(/OR/);
    expect(el(v, 'qerr').textContent).toBe('');
  });

  it('UX-BUG: several free words are one phrase – “mqtt timeout” finds nothing although one line has both words', async () => {
    const v = await viewer();
    type(v, 'mqtt timeout');
    expect(v.result.matches.length).toBe(1);
  });

  it('UX-BUG: “Search for selection” with a URL produces a regex error instead of searching the text', async () => {
    const v = await viewer();
    v.setSearch('http://example.org/api');
    expect(el(v, 'qerr').textContent).toBe('');
    expect(v.result.matches.length).toBe(1);
  });

  it('UX-FIXED: “Search for this value” replaces the whole query and drops the field filters already typed', async () => {
    const v = await viewer();
    type(v, 'level:error');
    rightClick(cellOf(v, 0, 'host'));
    clickMenu(v, /More for this value/);
    clickMenu(v, 'Search for this value', 'ctx2');
    expect((el(v, 'q') as HTMLInputElement).value).toContain('level:error');
  });

  it('UX-FIXED: Enter (next match) ignores the selected line – it continues from the last match, not from where the user is', async () => {
    const v = await viewer();
    type(v, 'mqtt');
    v.goTo('6'); // select line 6 (connect to upstream timed out)
    el(v, 'q').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    expect(selMsg(v)).toBe('[mqtt] connected to broker'); // the match after line 6 is line 7
    expect(v.store.entries.find((x: any) => x.id === v.selected).line).toBe(6);
  });

  it('“AND” is accepted and ignored (same as space)', async () => {
    const v = await viewer();
    type(v, 'level:error AND host:gw-02');
    expect(msgs(v)).toEqual(['[mqtt] disconnected: keepalive timeout']);
  });
});
