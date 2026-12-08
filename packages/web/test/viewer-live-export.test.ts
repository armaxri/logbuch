// @vitest-environment happy-dom
// Power-user audit: live tail, pause/follow, ring buffer, and exporting while a stream is live.
import { afterEach, describe, expect, it } from 'vitest';
import { customSource, type LogSink } from '@logbuch/web';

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
const at = (s: number, msg: string, lvl = 'I') => `I ${lvl} gw-01 0x21 2026-11-13T09:13:${String(s).padStart(2, '0')}.000Z <mqtt-client> src/mqtt/client.c:1 | ${msg}`;
/** A live viewer fed by a customSource; returns the sink to push lines. */
async function live(config: object = CONFIG, initial: string[] = []): Promise<{ v: V; sink: LogSink }> {
  const v = await viewer(initial, config);
  let sink!: LogSink;
  v.connect(customSource((s) => { sink = s; }), { intervalMs: 5 });
  await tick();
  return { v, sink };
}
const flush = () => tick(200); // batching (5 ms) + debounced refresh (120 ms)

describe('live tail', () => {
  it('pushed lines appear after the batch interval; partial lines are joined', async () => {
    const { v, sink } = await live();
    sink.text(at(1, 'first') + '\n' + at(2, 'sec'));
    sink.text('ond\n');
    await flush();
    expect(msgs(v)).toEqual(['first', 'second']);
    expect(el(v, 'status').textContent).toMatch(/Live/); // human words instead of the raw “open” (VIS-07)
  });

  it('pausing buffers lines and shows the count; resuming appends them in order', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a')]); await flush();
    key(v, 'p');
    sink.lines([at(2, 'b'), at(3, 'c')]); await flush();
    expect(msgs(v)).toEqual(['a']);
    expect(el(v, 'status').textContent).toMatch(/paused · 2 buffered/);
    key(v, 'p'); await flush();
    expect(msgs(v)).toEqual(['a', 'b', 'c']);
  });

  it('clicking a line stops following so it does not scroll away', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a'), at(2, 'b')]); await flush();
    row(v, 0).querySelector('.msgc')!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(el(v, 'followBtn').classList.contains('on')).toBe(false);
  });

  it('the ring buffer drops the oldest lines and says so in the status bar', async () => {
    const { v, sink } = await live({ ...CONFIG, maxLines: 5 });
    sink.lines(Array.from({ length: 8 }, (_, i) => at(i, `m${i}`))); await flush();
    expect(msgs(v)).toEqual(['m3', 'm4', 'm5', 'm6', 'm7']);
    expect(el(v, 'status').textContent).toMatch(/dropped 3 oldest/);
  });

  it('UX-FIXED: while paused the buffer is unbounded – it keeps more lines than maxLines in memory', async () => {
    const { v, sink } = await live({ ...CONFIG, maxLines: 5 });
    key(v, 'p');
    sink.lines(Array.from({ length: 50 }, (_, i) => at(i % 60, `m${i}`))); await flush();
    expect(v.pausedBuffer.length).toBeLessThanOrEqual(5);
  });

  it('watches count live hits', async () => {
    const { v, sink } = await live({ ...CONFIG, watches: [{ name: 'timeouts', regex: 'timed out' }] });
    sink.lines([at(1, 'connect timed out'), at(2, 'ok'), at(3, 'read timed out')]); await flush();
    expect(el(v, 'status').textContent).toMatch(/timeouts\s*2/);
  });

  it('H jumps to the next hit of the watch', async () => {
    const { v, sink } = await live({ ...CONFIG, watches: [{ name: 'timeouts', regex: 'timed out' }] });
    sink.lines([at(1, 'connect timed out'), at(2, 'ok'), at(3, 'read timed out')]); await flush();
    key(v, 'h');
    expect(selMsg(v)).toBe('connect timed out');
    key(v, 'h');
    expect(selMsg(v)).toBe('read timed out');
  });

  it('removing older lines can be undone; lines that arrived meanwhile stay after them', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a'), at(2, 'b'), at(3, 'c')]); await flush();
    v.goTo('3');
    v.actionsMenu().find((i: any) => i.label === 'Remove lines').submenu[0].action();
    expect(msgs(v)).toEqual(['c']);
    sink.lines([at(4, 'd')]); await flush();
    key(v, 'z', { ctrlKey: true }); await flush();
    expect(msgs(v)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('Clear log is undoable and keeps the paused buffer', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a')]); await flush();
    v.actionsMenu().find((i: any) => i.label === 'Remove lines').submenu[1].action();
    await flush();
    expect(msgs(v)).toEqual([]);
    key(v, 'z', { ctrlKey: true }); await flush();
    expect(msgs(v)).toEqual(['a']);
  });
});

describe('export while a stream is live', () => {
  it('“Pause incoming lines” and Export are both at the top of the ⋯ menu during a stream (export needs no pause)', async () => {
    const { v } = await live();
    const labels = v.actionsMenu().map((i: any) => i.label).filter(Boolean);
    expect(labels.slice(0, 3)).toEqual(['Pause incoming lines', 'Export…', 'Copy & quick export']);
    const quick = v.actionsMenu().find((i: any) => i.label === 'Copy & quick export').submenu.map((i: any) => i.label);
    expect(quick).toContain('Export visible lines (.log)');
  });

  it('export of the whole log is a snapshot: lines pushed afterwards are not in it', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a'), at(2, 'b')]); await flush();
    const snap = v.export('raw', 'all');
    sink.lines([at(3, 'c')]); await flush();
    expect(snap.content.trim().split('\n')).toHaveLength(2);
    expect(v.export('raw', 'all').lines).toBe(3);
  });

  it('JSON and TSV exports contain the parsed fields of live lines', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'broker gone', 'E')]); await flush();
    const json = JSON.parse(v.export('json', 'visible').content);
    expect(json[0]).toMatchObject({ level: 'ERROR', host: 'gw-01', msg: 'broker gone' });
    const tsv = v.export('shown', 'visible').content.split('\n');
    expect(tsv[0]).toBe('Time\tLevel\tNode\tModule\tMessage');
  });

  it('export of selected lines', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a'), at(2, 'b'), at(3, 'c')]); await flush();
    v.goTo('2'); key(v, 'ArrowDown', { shiftKey: true });
    expect(v.export('raw', 'selected').content.trim().split('\n').map((l: string) => l.split('| ')[1])).toEqual(['b', 'c']);
  });

  it('UX-FIXED: “export visible” right after lines arrive misses them (the view is refreshed debounced) while “whole log” has them – two scopes, two different snapshots', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a')]); await flush();
    sink.lines([at(2, 'b')]); await tick(20); // batch delivered, view not refreshed yet
    expect(v.export('raw', 'all').lines).toBe(2);
    expect(v.export('raw', 'visible').lines).toBe(2);
  });

  it('UX-FIXED: lines buffered while paused are silently left out of “Export whole log” (no hint in the file or the toast)', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a')]); await flush();
    key(v, 'p');
    sink.lines([at(2, 'b')]); await flush();
    const ex = v.export('raw', 'all');
    expect(ex.lines === 2 || /buffered/.test(ex.content)).toBe(true); // the content has no hint either
  });

  it('UX-FIXED: an export after the ring buffer dropped lines says that the file is incomplete (ExportDetail.dropped)', async () => {
    const { v, sink } = await live({ ...CONFIG, maxLines: 3 });
    sink.lines(Array.from({ length: 6 }, (_, i) => at(i, `m${i}`))); await flush();
    const ex = v.export('raw', 'all'); // the host cancels the download (VS Code / app do), so only the detail can tell
    expect(JSON.stringify({ ...ex, content: '' })).toMatch(/dropped|incomplete|oldest/);
  });

  it('UX-FIXED: the export dialog offers no time-based scope (“last 5 minutes”, “since the selected line”, “current time range”)', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a')]); await flush();
    v.showExportDialog();
    const opts = [...v.dialogs.el.querySelectorAll('[data-x="scope"] option')].map((o: any) => o.value);
    expect(opts.some((o: string) => /since|last|range|time/.test(o))).toBe(true);
  });

  it('a time range with “others dimmed” is not applied to “export visible” (dimmed lines are exported too)', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a'), at(5, 'b'), at(9, 'c')]); await flush();
    const t = (s: number) => Date.parse(`2026-11-13T09:13:0${s}.000Z`);
    v.setTimeRange(t(4), t(6));
    await flush();
    expect(v.export('raw', 'visible').lines).toBe(3);
  });

  it('the notes summary works mid-stream and lists bookmarks with notes', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a'), at(2, 'broker gone', 'E')]); await flush();
    v.setNote(v.store.entries[1], 'first failure');
    sink.lines([at(3, 'c')]); await flush();
    const r = await v.exportNotes();
    expect(r.content).toContain('first failure');
    expect(r.content).toContain('broker gone');
  });

  it('UX-FIXED: the notes summary does not mention lines dropped by the ring buffer (totals look complete)', async () => {
    const { v, sink } = await live({ ...CONFIG, maxLines: 3 });
    sink.lines(Array.from({ length: 6 }, (_, i) => at(i, `m${i}`))); await flush();
    const r = await v.exportNotes();
    expect(r.content).toMatch(/dropped|oldest|incomplete/);
  });
});
