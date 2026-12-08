// @vitest-environment happy-dom
// Loading and host integration: banners (Load all, detected format, unparsed lines), paste, drop, configuration
// and log from URLs, persist-key, revealTime, storage, suggestions and the sidebar's own buttons.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, LOG, dlgOpen, dlgTitle, el, labels, menu, msgs, pick, q, rightClick, row, selMsg, sr, tick, toast, type, viewer, type V } from './cov-viewer-helpers';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const banner = (v: V) => el(v, 'banner');
const bn = (v: V, k: string) => q(v, `[data-k="banner"] [data-bn="${k}"]`);
const press = (b: Element) => b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));

describe('the line limit banner', () => {
  it('Load all n lines loads the dropped lines; the banner can be hidden', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `I I gw-01 0x21 2026-11-13T09:12:${String(i).padStart(2, '0')}.000Z <a> f.c:1 | line ${i}`);
    const v = await viewer(lines, { ...CONFIG, maxLines: 10 });
    expect(v.store.entries.length).toBe(10);
    expect(bn(v, 'loadall').textContent).toContain('30');
    rightClick(banner(v).querySelector('span')!);
    expect(labels(v)).toEqual(expect.arrayContaining(['Load all 30 lines', 'Hide this hint', 'Copy text']));
    pick(v, 'Load all 30 lines');
    await tick();
    expect(v.store.entries.length).toBe(30);
    expect(bn(v, 'loadall')).toBeNull();
    // a new load uses the configured limit again
    await v.load(lines);
    await tick();
    expect(v.store.entries.length).toBe(10);
    press(bn(v, 'closedrop'));
    expect(bn(v, 'loadall')).toBeNull();
  });

  it('works for several sources too', async () => {
    const mk = (p: string) => Array.from({ length: 8 }, (_, i) => `I I ${p} 0x21 2026-11-13T09:12:0${i}.000Z <a> f.c:1 | ${p} ${i}`).join('\n');
    const v = await viewer([], { ...CONFIG, maxLines: 5 });
    v.loadSources([{ name: 'a', text: mk('gw-01') }, { name: 'b', text: mk('gw-02') }]);
    await tick();
    expect(v.store.entries.length).toBe(5);
    await v.loadAllLines();
    await tick();
    expect(v.store.entries.length).toBe(16);
  });
});

describe('a detected format', () => {
  const UNKNOWN = Array.from({ length: 6 }, (_, i) => `[2026/11/13 09:12:0${i}] <node${i % 2}> (W) job ${i} finished`);

  it('is used at once; Keep makes it a format of the configuration', async () => {
    const v = await viewer(UNKNOWN, {});
    expect(bn(v, 'det-keep')).not.toBeNull();
    expect(v.result.unparsed).toBe(0);
    const saved: any[] = [];
    v.addEventListener('logbuch:save-format', (e: CustomEvent) => saved.push(e.detail));
    press(bn(v, 'det-keep'));
    expect(saved[0].format.id).toMatch(/^detected-/);
    expect(v.config.formats.length).toBe(1);
    expect(bn(v, 'det-keep')).toBeNull();
    expect(toast(v)).toMatch(/saved|format/i);
  });

  it('Don’t use drops it (the lines are unparsed again) and it is not detected again', async () => {
    const v = await viewer(UNKNOWN, {});
    press(bn(v, 'det-drop'));
    expect(v.result.unparsed).toBe(UNKNOWN.length);
    expect(toast(v)).not.toBe('');
    // the unparsed banner offers the studio
    expect(bn(v, 'studio')).not.toBeNull();
    press(bn(v, 'studio'));
    expect(dlgTitle(v)).toMatch(/format/i);
    v.dialogs.dismiss();
    press(bn(v, 'close'));
    expect(bn(v, 'studio')).toBeNull();
  });

  it('Edit… opens the studio with it; ✕ hides the banner only', async () => {
    const v = await viewer(UNKNOWN, {}, { 'log-name': 'jobs.log' });
    expect(v.store.compiled.slots.some((s: any) => s.def.name.includes('jobs.log'))).toBe(true);
    press(bn(v, 'det-edit'));
    expect(dlgTitle(v)).toMatch(/format/i);
    v.dialogs.dismiss();
    press(bn(v, 'det-close'));
    expect(bn(v, 'det-keep')).toBeNull();
    expect(v.result.unparsed).toBe(0);
  });

  it('the formats box menu offers a format from the unparsed lines', async () => {
    const v = await viewer([...LOG, 'x', 'y']);
    menu(v, el(v, 'fmtSum'), /^Create a format from 2 unparsed lines/);
    expect(dlgTitle(v)).toMatch(/format/i);
  });
});

describe('editing a format of the configuration from a line', () => {
  it('“Edit format …” opens the studio for it; saveFormat replaces it', async () => {
    const custom = { id: 'kv', name: 'Key value', patterns: ['^(?<time>\\S+) (?<level>\\w+) (?<msg>.*)$'] };
    const v = await viewer(['2026-01-01T00:00:00Z INFO a', '2026-01-01T00:00:01Z WARN b'], { formats: [custom], columns: [{ field: 'time', render: 'time' }, { field: 'msg' }] });
    menu(v, row(v, 0), 'More for this line', 'Edit format “Key value”…');
    expect(dlgTitle(v)).toMatch(/format/i);
    v.dialogs.dismiss();
    const saved: any[] = [];
    v.addEventListener('logbuch:save-format', (e: CustomEvent) => saved.push(e.detail));
    v.saveFormat({ ...custom, name: 'KV 2' });
    expect(saved[0].formats.map((f: any) => f.name)).toEqual(['KV 2']);
    expect(toast(v)).toContain('KV 2');
    v.saveFormat({ id: 'bad', name: 'Bad', patterns: ['('] });
    expect(toast(v)).not.toContain('KV 2');
  });
});

describe('paste', () => {
  it('an empty viewer shows pasted text at once', async () => {
    const v = await viewer([]);
    v.pasteLog('one\ntwo\n');
    await tick();
    expect(msgs(v)).toEqual(['one', 'two']);
    expect(toast(v)).toMatch(/2/);
  });

  it('a viewer with lines asks before replacing them; the paste event can be cancelled', async () => {
    const v = await viewer();
    v.pasteLog('only\nthis');
    expect(dlgTitle(v)).not.toBe('');
    q(v, '.dialog [data-replace]').click();
    await tick();
    expect(msgs(v)).toEqual(['only', 'this']);
    v.addEventListener('logbuch:paste', (e: Event) => e.preventDefault());
    v.pasteLog('ignored');
    expect(dlgOpen(v)).toBe(false);
    expect(msgs(v)).toEqual(['only', 'this']);
  });

  it('Ctrl+V outside text fields pastes', async () => {
    const v = await viewer([]);
    const ev = new Event('paste', { bubbles: true, composed: true, cancelable: true });
    Object.defineProperty(ev, 'clipboardData', { value: { getData: () => 'pasted a\npasted b' } });
    q(v, '.root').dispatchEvent(ev);
    await tick();
    expect(msgs(v)).toEqual(['pasted a', 'pasted b']);
  });
});

describe('drop files', () => {
  it('dragover marks the drop zone; dropping loads the files', async () => {
    const v = await viewer([]);
    const root = q(v, '.root');
    const files = [new File(['dropped one\ndropped two'], 'dropped.log')];
    const dt = { types: ['Files'], files };
    const ev = (type: string) => { const e = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(e, 'dataTransfer', { value: dt }); root.dispatchEvent(e); };
    ev('dragover');
    expect(root.classList.contains('filedrop')).toBe(true);
    ev('dragleave');
    ev('drop');
    expect(root.classList.contains('filedrop')).toBe(false);
    await tick(60);
    expect(msgs(v)).toEqual(['dropped one', 'dropped two']);
  });

  it('pickFiles opens a file input unless the host cancels logbuch:pick-files', async () => {
    const v = await viewer([]);
    let input: HTMLInputElement | null = null;
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => { const e = create(tag); if (tag === 'input') { input = e as HTMLInputElement; (e as HTMLInputElement).click = () => {}; } return e; }) as typeof document.createElement);
    v.pickFiles();
    Object.defineProperty(input!, 'files', { value: [new File(['picked'], 'p.log')] });
    input!.dispatchEvent(new Event('change'));
    await tick(60);
    expect(msgs(v)).toEqual(['picked']);
  });
});

describe('configuration and log from URLs', () => {
  it('loadConfig reads a configuration and its valuesFrom files relative to it', async () => {
    const fetch = vi.fn(async (u: URL | string) => {
      const url = String(u);
      if (url.endsWith('cfg.json')) return { ok: true, json: async () => ({ ...CONFIG, mappings: { '*': { app: { mode: 'replace', valuesFrom: 'apps.json' } } } }), text: async () => '' };
      return { ok: true, json: async () => ({}), text: async () => JSON.stringify({ '0x21': 'MQTT' }) };
    });
    vi.stubGlobal('fetch', fetch);
    const v = await viewer();
    expect(await v.loadConfig('https://example.test/conf/cfg.json')).toBe('');
    expect(String(fetch.mock.calls[1][0])).toBe('https://example.test/conf/apps.json');
  });

  it('a failing configuration URL is shown as an error banner', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const v = await viewer();
    const err = await v.loadConfig('https://example.test/nope.json');
    expect(err).toContain('offline');
    expect(q(v, '[data-k="banner"] .err-banner').textContent).toContain('offline');
    rightClick(q(v, '[data-k="banner"] .err-banner'));
    expect(labels(v).length).toBeGreaterThan(0);
  });

  it('the src and config-src attributes load from URLs', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => (String(u).endsWith('.json') ? { json: async () => CONFIG } : { text: async () => LOG.join('\n') })));
    const v = document.createElement('logbuch-viewer') as V;
    document.body.appendChild(v);
    v.setAttribute('config-src', 'https://example.test/c.json');
    v.setAttribute('src', 'https://example.test/app.log');
    await tick(80);
    expect(v.store.entries.length).toBe(LOG.length);
    expect(v.columns().map((c: any) => c.field)).toContain('host');
  });

  it('a failing src shows an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('gone'); }));
    const v = document.createElement('logbuch-viewer') as V;
    document.body.appendChild(v);
    v.setAttribute('src', 'https://example.test/missing.log');
    await tick(40);
    expect(el(v, 'banner').textContent).toContain('gone');
  });
});

describe('persist-key', () => {
  it('switching the key saves the state of the old log and restores the one of the new log', async () => {
    const mem = new Map<string, string>();
    const v = document.createElement('logbuch-viewer') as V;
    v.storage = { get: (k: string) => mem.get(k) ?? null, set: (k: string, val: string) => { mem.set(k, val); } };
    expect(v.storage).not.toBeNull();
    v.setAttribute('persist-key', 'a');
    document.body.appendChild(v);
    v.config = CONFIG;
    await v.load(LOG);
    type(v, 'mqtt');
    v.setSearch('mqtt');
    v.stateChanged();
    v.setAttribute('persist-key', 'b');
    expect(JSON.parse(mem.get('a')!).query).toBe('mqtt');
    expect(v.search.query).toBe('');
    v.setAttribute('persist-key', 'a');
    expect(v.search.query).toBe('mqtt');
  });

  it('async storage restores after the promise resolves', async () => {
    const mem = new Map<string, string>([['x', JSON.stringify({ v: 1, query: 'timed out' })]]);
    const v = document.createElement('logbuch-viewer') as V;
    v.storage = { get: async (k: string) => mem.get(k) ?? null, set: async (k: string, val: string) => { mem.set(k, val); } };
    document.body.appendChild(v);
    v.config = CONFIG;
    await v.load(LOG);
    v.setAttribute('persist-key', 'x');
    await tick();
    expect(v.search.query).toBe('timed out');
  });
});

describe('API odds and ends', () => {
  it('revealTime selects the closest line without logbuch:select', async () => {
    const v = await viewer();
    const sel: Event[] = [];
    v.addEventListener('logbuch:select', (e: Event) => sel.push(e));
    const k = v.store.timeKey(v.store.entries[4]) + 300;
    const e = v.revealTime(k);
    expect(e.line).toBe(4);
    expect(sel).toEqual([]);
    expect(row(v, 4).classList.contains('synced') || v.flashing.has(e.id)).toBe(true);
    const empty = await viewer(['no time here', 'nor here']);
    expect(empty.revealTime(k)).toBeNull();
  });

  it('setTimeZone, shortcuts, resolveValue, showMessage', async () => {
    const v = await viewer();
    v.setTimeZone('utc');
    expect(cellOf0(v)).toMatch(/09:12:00/);
    v.shortcuts = { find: false };
    expect(v.shortcuts).toEqual({ find: false });
    v.resolveValue = (field: string, value: string) => (field === 'host' && value === 'gw-01' ? 'Gateway one' : undefined);
    expect(typeof v.resolveValue).toBe('function');
    await tick();
    expect(v.store.display(v.store.entries[0], 'host', 'gw-01')).toContain('Gateway one');
    v.showMessage('hello there');
    expect(toast(v)).toContain('hello there');
  });

  it('stopping a live source and the status of the connection', async () => {
    const v = await viewer([]);
    const statuses: string[] = [];
    v.addEventListener('logbuch:status', (e: CustomEvent) => statuses.push(e.detail.status));
    let stopped = 0;
    const { customSource } = await import('@logbuch/web');
    let sink: any;
    v.connect(customSource((s: any) => { sink = s; return () => { stopped++; }; }), { intervalMs: 5 });
    sink.status?.('open');
    sink.push?.(['live one']);
    await tick(60);
    rightClick(el(v, 'status'));
    expect(labels(v)).toContain('Pause incoming lines');
    pick(v, 'Pause incoming lines');
    rightClick(el(v, 'status'));
    expect(labels(v).some((l) => /^Resume/.test(l))).toBe(true);
    pick(v, /^Resume/);
    v.disconnect();
    expect(stopped).toBe(1);
  });
});

function cellOf0(v: V) { return q(v, '.row[data-i="0"] [data-c="0"]').textContent ?? ''; }

describe('search suggestions', () => {
  it('values of a field are suggested and applied with Enter; recent searches with ArrowDown', async () => {
    const v = await viewer();
    const input = el(v, 'q') as HTMLInputElement;
    type(v, 'host:gw');
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new Event('input'));
    const sug = el(v, 'qsug');
    expect(sug.classList.contains('on')).toBe(true);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(input.value).toBe('host:gw-01');
    // recent searches
    v.setSearch('timed out');
    input.dispatchEvent(new Event('blur'));
    v.setSearch('');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(sug.classList.contains('on')).toBe(true);
    const li = sug.querySelector<HTMLElement>('[data-sv]')!;
    li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(input.value).toBe('timed out');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
});

describe('sidebar buttons', () => {
  const must = (v: V, sel: string) => { const b = q(v, sel); expect(b, sel).not.toBeNull(); return b; };

  it('watch buttons: next, notifications, only, edit, remove; ＋ adds', async () => {
    const v = await viewer(LOG, CONFIG);
    v.addWatch({ name: 'timeouts', regex: 'timed out|timeout' });
    await tick(150);
    const btn = (a: string) => must(v, `li[data-wi="0"] [data-wa="${a}"]`);
    press(btn('next'));
    expect(selMsg(v)).toBe('[mqtt] disconnected: keepalive timeout');
    press(btn('bell'));
    expect(v.notifyOf(v.store.watchStatus()[0])).toBe(true);
    press(btn('only'));
    expect(v.search.query).toContain('timed out');
    press(btn('edit'));
    expect(dlgTitle(v)).toContain('timeouts');
    v.dialogs.dismiss();
    press(btn('del'));
    expect(v.store.watchStatus()).toEqual([]);
    q(v, '[data-k="toast"] [data-undo]').click();
    await tick(150);
    press(must(v, '[data-wadd]'));
    expect(dlgTitle(v)).toMatch(/watch/i);
  });

  it('chart and state machine list buttons: edit, remove, show again, add', async () => {
    const T = Array.from({ length: 4 }, (_, i) => `I I gw-01 0x20 2026-11-13T09:12:0${i}.000Z <p> a.c:1 | temperature=2${i} state=${i < 2 ? 'IDLE' : 'BUSY'}`);
    const v = await viewer(T, { ...CONFIG, metrics: [{ name: 'temp', regex: 'temperature=(\\d+)' }], stateMachines: [{ name: 'st', regex: 'state=(\\w+)' }] });
    press(must(v, '[data-mname="temp"] [data-ma="edit"]'));
    expect(dlgTitle(v)).toContain('temp');
    v.dialogs.dismiss();
    press(must(v, '[data-mname="temp"] [data-ma="del"]'));
    expect(v.metrics()).toEqual([]);
    press(must(v, '[data-mname="temp"] button'));
    expect(v.metrics().map((x: any) => x.name)).toEqual(['temp']);
    press(must(v, '[data-sname="st"] [data-sa2="edit"]'));
    expect(dlgTitle(v)).toContain('st');
    v.dialogs.dismiss();
    press(must(v, '[data-sname="st"] [data-sa2="del"]'));
    expect(v.machines()).toEqual([]);
    press(must(v, '[data-sname="st"] button'));
    expect(v.machines().map((x: any) => x.name)).toEqual(['st']);
    press(must(v, '[data-madd]'));
    expect(dlgTitle(v)).toMatch(/chart/i);
    v.dialogs.dismiss();
    press(must(v, '[data-sadd]'));
    expect(dlgTitle(v)).toMatch(/state/i);
  });

  it('facet buttons, Alt+click on a value and the format variant buttons', async () => {
    const v = await viewer();
    press(must(v, 'button[data-a="none"][data-f="level"]'));
    expect(v.result.view.length).toBe(0);
    press(must(v, 'button[data-a="all"][data-f="level"]'));
    expect(v.result.view.length).toBe(LOG.length);
    q(v, 'li[data-f="host"][data-v="gw-02"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, altKey: true }));
    expect(new Set(v.result.view.map((e: any) => e.fields.host))).toEqual(new Set(['gw-02']));
    v.clearFilters(true);
    press(must(v, '[data-fid="gateway"] button[data-var="off"]'));
    expect(v.result.unparsed).toBe(v.result.total);
  });

  it('a bookmark in the sidebar: click and Enter go to the line; the export button', async () => {
    const v = await viewer();
    v.setState({ bookmarks: [{ line: 5, color: 'red' }] });
    await tick();
    press(q(v, 'li[data-bid]'));
    expect(v.store.entries.find((e: any) => e.id === v.selected).line).toBe(5);
    v.goTo('1');
    q(v, 'li[data-bid]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(v.store.entries.find((e: any) => e.id === v.selected).line).toBe(5);
    press(must(v, '[data-bexport]'));
    expect(q<HTMLSelectElement>(v, '.dialog select[data-x="kind"]').value).toBe('notes');
  });
});

describe('the table', () => {
  it('Alt+click on a cell filters by its value; a double-click on the location opens the source', async () => {
    const v = await viewer(LOG, { ...CONFIG, columns: [...CONFIG.columns, { field: 'file', label: 'Where', render: 'location' }] });
    const got: any[] = [];
    v.addEventListener('logbuch:open-source', (e: CustomEvent) => got.push(e.detail));
    const ci = v.columns().findIndex((c: any) => c.field === 'file');
    const cell = q(v, `.row[data-i="1"] [data-c="${ci}"]`);
    cell.querySelector('.cl')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(got.length).toBeGreaterThan(0);
    const host = q(v, `.row[data-i="2"] [data-c="${v.columns().findIndex((c: any) => c.field === 'host')}"]`);
    host.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true }));
    expect(new Set(v.result.view.map((e: any) => e.fields.host))).toEqual(new Set(['gw-02']));
  });

  it('a long press opens the context menu on touch screens', async () => {
    vi.useFakeTimers();
    try {
      const v = document.createElement('logbuch-viewer') as V;
      document.body.appendChild(v);
      v.config = CONFIG;
      await v.load(LOG);
      const target = q(v, '.row[data-i="2"]');
      const pe = (type: string, x = 5) => { const e = new MouseEvent(type, { bubbles: true, composed: true, clientX: x, clientY: 5 }); Object.defineProperty(e, 'pointerType', { value: 'touch' }); target.dispatchEvent(e); };
      pe('pointerdown');
      pe('pointermove', 7);
      vi.advanceTimersByTime(600);
      expect(el(v, 'ctx').classList.contains('on')).toBe(true);
      v.closeMenu();
      pe('pointerdown');
      pe('pointermove', 60); // moved: no menu
      vi.advanceTimersByTime(600);
      expect(el(v, 'ctx').classList.contains('on')).toBe(false);
    } finally { vi.useRealTimers(); }
  });
});
