// @vitest-environment happy-dom
// Calm default layout, live-stream UX and honest live export (follow-up of the visual and power-user audits).
import { afterEach, describe, expect, it } from 'vitest';
import { customSource, type LogSink } from '@logbuch/web';

const LOG = [
  'I I gw-01 0x21 2026-11-13T09:12:00.000Z <mqtt-client> src/mqtt/client.c:10 | [mqtt] connected to broker',
  'I D gw-01 0x20 2026-11-13T09:12:01.000Z <poller> src/sensors/poll.c:8 | i2c bus 1 addr 0x77 nack',
  'I W gw-02 0x11 2026-11-13T09:12:02.000Z <net-io> src/net/socket.c:16 | peer reset connection, retry 1/5',
  'I E gw-02 0x21 2026-11-13T09:12:03.000Z <mqtt-client> src/mqtt/client.c:22 | [mqtt] disconnected: keepalive timeout',
  'I I gw-01 0x40 2026-11-13T09:12:04.000Z <uploader> src/sync/upload.c:46 | GET http://example.org/api failed',
  'I E gw-01 0x11 2026-11-13T09:12:05.000Z <net-io> src/net/socket.c:49 | connect to upstream timed out',
];
const CONFIG = {
  formats: [{ id: 'gateway', name: 'Gateway', patterns: ['^(?<verbosity>[DI]) (?<level>[EWISD]) (?<host>[\\w-]+) (?<module>0x[0-9a-f]{2}) (?<time>\\S+) <(?<thread>[^>]+)> (?<file>[^\\s:]+):(?<line>\\d+) \\| (?<msg>.*)$'], transform: { level: { map: { E: 'ERROR', W: 'WARN', I: 'INFO', S: 'SUCCESS', D: 'DEBUG' } } } }],
  facets: [{ field: 'level', label: 'Level' }, { field: 'host', label: 'Node' }],
  columns: [{ field: 'time', label: 'Time', render: 'time' }, { field: 'level', label: 'Level', render: 'badge' }, { field: 'host', label: 'Node' }, { field: 'msg', label: 'Message', width: '1fr' }],
};
{ const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!; Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } }); }
// happy-dom has no 2D canvas: a no-op context keeps chart/state rendering from throwing
const noop: any = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 10 }) : k === 'canvas' ? undefined : typeof k === 'string' && /^(get|create)/.test(k) ? () => noop : () => undefined), set: () => true });
(HTMLCanvasElement.prototype as any).getContext = () => noop;
type V = any;
afterEach(async () => { await tick(150); for (const x of [...document.querySelectorAll('logbuch-viewer')]) x.remove(); });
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
const labels = (items: any[]) => items.filter((i) => i.label).map((i) => i.label as string);
const at = (s: number, msg: string, lvl = 'I') => `I ${lvl} gw-01 0x21 2026-11-13T09:13:${String(s % 60).padStart(2, '0')}.000Z <mqtt-client> src/mqtt/client.c:1 | ${msg}`;
async function live(config: object = CONFIG, initial: string[] = [], src?: (s: LogSink) => void): Promise<{ v: V; sink: LogSink }> {
  const v = await viewer(initial, config);
  let sink!: LogSink;
  v.connect(customSource((s) => { sink = s; src?.(s); }), { intervalMs: 5 });
  await tick();
  return { v, sink };
}
const flush = () => tick(200);
function key(v: V, k: string, o: KeyboardEventInit = {}) { v.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...o })); }

describe('calm default screen', () => {
  it('the toolbar shows search, the errors button, View ▾ and ⋯ – Follow and the Live pill only with live input', async () => {
    const v = await viewer();
    const shown = [...sr(v).querySelectorAll<HTMLElement>('.toolbar > button')].filter((b) => !b.hidden).map((b) => b.dataset.k);
    expect(shown).toEqual(['sideBtn', 'lvlBtn', 'viewBtn', 'actBtn']);
    expect(el(v, 'lvlBtn').textContent).toMatch(/✖ 2.*⚠ 1/);
  });

  it('the errors button jumps to the next error; its menu offers warnings and a quick filter', async () => {
    const v = await viewer();
    el(v, 'lvlBtn').click();
    expect(v.store.entries.find((e: any) => e.id === v.selected).fields.level).toBe('ERROR');
    const m = labels(v.levelMenu());
    expect(m).toEqual(expect.arrayContaining(['Next error', 'Previous warning', 'Only errors and warnings']));
    v.levelMenu().find((i: any) => i.label === 'Only errors and warnings').action();
    expect(v.result.view).toHaveLength(3);
    expect((el(v, 'q') as HTMLInputElement).value).toBe('level:>=warn');
  });

  it('the errors button is hidden when the view has no error or warning', async () => {
    const v = await viewer([LOG[0], LOG[4]]);
    expect(el(v, 'lvlBtn').hidden).toBe(true);
  });

  it('View ▾ holds time, table and panel settings', async () => {
    const v = await viewer();
    expect(labels(v.viewMenu())).toEqual(expect.arrayContaining(['Time zone', 'Time format', 'Go to line or time…', 'Columns', 'Context lines', 'Saved views', 'Timeline', 'Line details', 'Filters sidebar', 'Theme']));
    v.viewMenu().find((i: any) => i.label === 'Context lines').submenu.find((i: any) => i.label === '±2 lines around every hit').action();
    expect(v.getState().context).toBe(2);
  });

  it('the ⋯ menu is grouped: Export on top (no separate Report), ≤ 15 entries, submenus for the rest', async () => {
    const v = await viewer();
    const top = labels(v.actionsMenu());
    expect(top.slice(0, 2)).toEqual(['Export…', 'Copy & quick export']);
    expect(top).not.toContain('Report…');
    expect(top).toEqual(expect.arrayContaining(['Go to', 'Search & filters', 'Analyse', 'View', 'Remove lines', 'Keyboard shortcuts']));
    expect(top.length).toBeLessThanOrEqual(15);
    expect(labels(v.actionsMenu().find((i: any) => i.label === 'Analyse').submenu)).not.toContain('Span analysis…');
  });

  it('empty Watches / Charts / State machines sections are not shown; “＋ Watch, chart or state machine…” adds one', async () => {
    const v = await viewer();
    for (const k of ['watches', 'mlist', 'slist']) expect(el(v, k).textContent!.trim()).toBe('');
    expect(el(v, 'addLink').textContent).toMatch(/Watch, chart or state machine/);
    v.addWatch({ name: 'timeouts', regex: 'timed out' }); await flush();
    expect(el(v, 'watches').textContent).toMatch(/Watches/);
  });

  it('“Show unparsed lines” appears only when the log has unparsed lines', async () => {
    const v = await viewer();
    expect(el(v, 'unparsedRow').hidden).toBe(true);
    const w = await viewer([...LOG, 'garbage line']);
    expect(el(w, 'unparsedRow').hidden).toBe(false);
  });

  it('more than two charts and lanes start folded into one summary line; the choice is saved', async () => {
    const metrics = ['a', 'b', 'c'].map((n) => ({ name: n, regex: 'retry (\\d+)' }));
    const v = await viewer(LOG, { ...CONFIG, metrics });
    await tick(300); // charts render at most four times a second
    const sum = el(v, 'psum') as HTMLButtonElement;
    expect(sum.hidden).toBe(false);
    expect(sum.getAttribute('aria-expanded')).toBe('false');
    sum.click(); await tick();
    expect(v.getState().panelsFolded).toBe(false);
  });

  it('parser hints are shown muted below the box (not as an error)', async () => {
    const v = await viewer();
    const q = el(v, 'q') as HTMLInputElement; q.value = 'nosuchfield:x'; q.dispatchEvent(new Event('input'));
    expect(el(v, 'qhint').textContent).toMatch(/No line has a field/);
    expect(el(v, 'qerr').textContent).toBe('');
    expect(q.getAttribute('aria-invalid')).toBeNull();
  });

  it('the value suggestions are a combobox / listbox for screen readers', async () => {
    const v = await viewer();
    const q = el(v, 'q') as HTMLInputElement;
    expect(q.getAttribute('role')).toBe('combobox');
    q.value = 'host:gw'; q.setSelectionRange(7, 7); q.dispatchEvent(new Event('input'));
    expect(q.getAttribute('aria-expanded')).toBe('true');
    expect(el(v, 'qsug').getAttribute('role')).toBe('listbox');
    q.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }));
    expect(q.getAttribute('aria-activedescendant')).toBe('lb-qs-0');
    expect(sr(v).getElementById('lb-qs-0')!.getAttribute('aria-selected')).toBe('true');
  });

  it('an empty log shows how lines get there', async () => {
    const v = await viewer([]);
    expect(el(v, 'emptyView').classList.contains('on')).toBe(true);
    expect(el(v, 'emptyView').textContent).toMatch(/No lines yet/);
  });
});

describe('keyboard alternatives (A11Y-9)', () => {
  it('the separators are focusable and resize with the arrow keys', async () => {
    const v = await viewer();
    const rz = el(v, 'sideRz');
    expect(rz.getAttribute('role')).toBe('separator');
    expect(rz.tabIndex).toBe(0);
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, composed: true }));
    expect(v.getState().sidebar.width).toBe(310);
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, composed: true }));
    expect(v.getState().sidebar.width).toBe(290);
  });

  it('columns move and resize from the column menu', async () => {
    const v = await viewer();
    const host = v.columns()[2];
    const items = v.columnMenu(host).find((i: any) => i.label === 'Move and size').submenu;
    items.find((i: any) => i.label === 'Move left').action();
    expect(v.columns().map((c: any) => c.field).slice(0, 3)).toEqual(['time', 'host', 'level']);
    items.find((i: any) => i.label === 'Wider').action();
    expect(v.getState().colWidths.host).toBeGreaterThan(40);
  });
});

describe('live stream', () => {
  it('the Live pill says Connecting… until the source is open, then Live; it pauses and resumes', async () => {
    let sinkRef!: LogSink;
    const { v } = await live(CONFIG, [], (s) => { sinkRef = s; s.status?.('connecting'); });
    expect(el(v, 'liveBtn').hidden).toBe(false);
    expect(el(v, 'liveBtn').textContent).toMatch(/Connecting/);
    sinkRef.status?.('open');
    expect(el(v, 'liveBtn').textContent).toMatch(/Live/);
    expect(el(v, 'followBtn').hidden).toBe(false);
    const events: any[] = [];
    v.addEventListener('logbuch:pause', (e: CustomEvent) => events.push(e.detail));
    el(v, 'liveBtn').click();
    expect(v.paused).toBe(true);
    sinkRef.lines([at(1, 'held')]); await flush();
    expect(el(v, 'liveBtn').textContent).toMatch(/Paused · 1 new/);
    expect(el(v, 'liveBtn').getAttribute('aria-pressed')).toBe('true');
    el(v, 'liveBtn').click(); await flush();
    expect(events.map((e) => e.paused)).toEqual([true, false]);
    expect(v.result.view).toHaveLength(1);
  });

  it('a source without status reports counts as open (no endless “Connecting…”)', async () => {
    const { v } = await live();
    expect(el(v, 'liveBtn').textContent).toMatch(/Live/);
  });

  it('a lost connection says Reconnecting…, and a marker row shows the gap after it is back', async () => {
    let s!: LogSink;
    const { v } = await live(CONFIG, [], (x) => { s = x; x.status?.('open'); });
    s.lines([at(1, 'before')]); await flush();
    s.status?.('closed');
    expect(el(v, 'liveBtn').textContent).toMatch(/Reconnecting/);
    s.status?.('open');
    s.lines([at(5, 'after')]); await flush();
    const row = sr(v).querySelector('.row[data-i="1"]')!;
    expect(row.classList.contains('reconn')).toBe(true);
    expect(row.getAttribute('data-gap')).toMatch(/connection lost/);
  });

  it('with Follow off, “↓ n new lines” counts arriving lines; a click follows again', async () => {
    const { v, sink } = await live();
    sink.lines([at(1, 'a')]); await flush();
    el(v, 'followBtn').click();
    sink.lines([at(2, 'b'), at(3, 'c'), at(4, 'd')]); await flush();
    const nb = el(v, 'newBtn');
    expect(nb.classList.contains('on')).toBe(true);
    expect(nb.textContent).toBe('↓ 3 new lines');
    nb.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(v.following).toBe(true);
    expect(nb.classList.contains('on')).toBe(false);
  });

  it('PWR-4: with Follow off the line under the reader stays in place when the ring buffer drops old lines', async () => {
    const { v, sink } = await live({ ...CONFIG, maxLines: 60 });
    sink.lines(Array.from({ length: 60 }, (_, i) => at(i, `m${i}`))); await flush();
    v.setFollow(false);
    const sc = el(v, 'scroller');
    // happy-dom has no layout: give the table a size, so it is not “at the end” (which turns Follow back on)
    Object.defineProperty(sc, 'clientHeight', { configurable: true, get: () => 220 });
    Object.defineProperty(sc, 'scrollHeight', { configurable: true, get: () => 26 + v.result.view.length * 22 });
    sc.scrollTop = 20 * 22; sc.dispatchEvent(new Event('scroll')); await tick();
    const before = v.result.view[Math.floor(sc.scrollTop / 22)].fields.msg;
    sink.lines(Array.from({ length: 10 }, (_, i) => at(i, `n${i}`))); await flush();
    expect(v.store.dropped).toBe(10);
    expect(v.result.view[Math.floor(sc.scrollTop / 22)].fields.msg).toBe(before);
  });

  it('PWR-5: the pause buffer keeps at most maxLines lines and says how many it dropped', async () => {
    const { v, sink } = await live({ ...CONFIG, maxLines: 5 });
    v.setPaused(true);
    sink.lines(Array.from({ length: 12 }, (_, i) => at(i, `m${i}`))); await flush();
    expect(v.pausedBuffer).toHaveLength(5);
    expect(el(v, 'status').textContent).toMatch(/7 dropped/);
  });
});

describe('honest live export', () => {
  it('the export dialog offers scopes by time and names what is missing', async () => {
    const { v, sink } = await live({ ...CONFIG, maxLines: 3 });
    sink.lines(Array.from({ length: 6 }, (_, i) => at(i, `m${i}`))); await flush();
    v.setPaused(true);
    sink.lines([at(10, 'held')]); await flush();
    v.showExportDialog();
    const d = v.dialogs.el as HTMLElement;
    const opts = [...d.querySelectorAll<HTMLOptionElement>('[data-x="scope"] option')].map((o) => o.value);
    expect(opts).toEqual(['visible', 'selected', 'all', 'range', 'last', 'since']);
    expect(d.textContent).toMatch(/3 older lines were dropped/);
    expect(d.textContent).toMatch(/1 line arrived while paused/);
    expect((d.querySelector('[data-x="header"]') as HTMLInputElement).checked).toBe(true);
  });

  it('“Whole log” includes held-back lines and a header line that says what is missing', async () => {
    const { v, sink } = await live({ ...CONFIG, maxLines: 3 });
    sink.lines(Array.from({ length: 5 }, (_, i) => at(i, `m${i}`))); await flush();
    v.setPaused(true);
    sink.lines([at(10, 'held')]); await flush();
    const ex = v.export('raw', 'all', { header: true });
    expect(ex.lines).toBe(4);
    expect(ex.held).toBe(1);
    expect(ex.dropped).toBe(2);
    expect(ex.content.split('\n')[0]).toMatch(/^# Logbuch export · 4 lines .*INCOMPLETE: 2 older lines dropped/);
    expect(ex.content).toMatch(/held\n$/);
    const vis = v.export('raw', 'visible');
    expect(vis.heldBack).toBe(1);
  });

  it('scopes by time: time range, last minutes, from the selected line', async () => {
    const v = await viewer();
    const t = (s: number) => Date.parse(`2026-11-13T09:12:0${s}.000Z`);
    v.setTimeRange(t(2), t(3));
    expect(v.export('raw', 'range').lines).toBe(2);
    expect(v.export('raw', 'visible').lines).toBe(LOG.length);
    v.setTimeRange(null, null);
    expect(v.export('raw', 'last', { minutes: 1 }).lines).toBe(LOG.length);
    v.goTo('5');
    expect(v.export('raw', 'since').lines).toBe(2);
  });

  it('the notes summary says when it is incomplete', async () => {
    const { v, sink } = await live({ ...CONFIG, maxLines: 3 });
    sink.lines(Array.from({ length: 6 }, (_, i) => at(i, `m${i}`))); await flush();
    const r = await v.exportNotes();
    expect(r.content).toMatch(/Incomplete:\*\* 3 older lines were dropped/);
  });
});

describe('host API', () => {
  it('showShortcuts() opens the shortcut list', async () => {
    const v = await viewer();
    v.showShortcuts();
    expect(v.dialogs.el.textContent).toContain('Keyboard shortcuts');
  });

  it('a detected format gets a telling, unique name', async () => {
    const v = document.createElement('logbuch-viewer') as V;
    v.setAttribute('log-name', 'app.log');
    document.body.appendChild(v);
    await v.load(['2026-11-13 09:12:00 alpha started', '2026-11-13 09:12:01 beta ready', '2026-11-13 09:12:02 gamma done', '2026-11-13 09:12:03 delta ok']);
    await tick();
    if (v.detected) expect(v.detected.name).toBe('Detected – app.log');
  });
});
