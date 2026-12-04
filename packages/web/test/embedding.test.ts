// @vitest-environment happy-dom
// Embedding in a host application: line records, host hooks, feature switches, shortcuts, storage, re-parenting.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { customSource, migrateState, VIEWER_STATE_VERSION, type LogSink } from '@logbuch/web';

// happy-dom 21 throws in ShadowRoot.activeElement when the focused node was re-rendered away – shim for the tests only
{ const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!; Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } }); }
type V = any;
const CONFIG = {
  formats: [{ id: 'p', name: 'P', patterns: ['^(?<level>[A-Z]+) (?<host>\\S+) (?<msg>.*)$'] }],
  facets: [{ field: 'level', label: 'Level' }, { field: 'bench', label: 'Bench' }],
  columns: [{ field: 'level', label: 'Level', render: 'badge' }, { field: 'seq', label: 'Seq', align: 'right' }, { field: 'host', label: 'Host' }, { field: 'msg', label: 'Message', width: '1fr' }],
  watches: [{ name: 'boom', regex: 'boom' }],
};
afterEach(async () => { await tick(150); for (const x of [...document.querySelectorAll('logbuch-viewer')]) x.remove(); document.body.innerHTML = ''; });
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function viewer(lines: unknown[] = [], config: object = CONFIG, setup?: (v: V) => void): Promise<V> {
  const v = document.createElement('logbuch-viewer') as V;
  setup?.(v);
  document.body.appendChild(v);
  v.addEventListener('logbuch:export', (e: Event) => e.preventDefault());
  v.config = config;
  if (lines.length) await v.load(lines);
  await tick();
  return v;
}
const sr = (v: V): ShadowRoot => v.shadowRoot;
const el = (v: V, k: string) => sr(v).querySelector(`[data-k="${k}"]`) as HTMLElement;
const toast = (v: V) => el(v, 'toast').textContent ?? '';
const menuLabels = (v: V, k = 'ctx') => [...el(v, k).querySelectorAll('.mi')].map((b) => b.querySelector('.ml')!.textContent!);
const rows = (v: V) => v.result.view.map((e: any) => e.fields.msg ?? e.raw);
function key(v: V, k: string, o: KeyboardEventInit = {}) { v.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...o })); }
const recs = (from: number, n: number, msg = 'line') => Array.from({ length: n }, (_, i) => ({ seq: from + i, text: `INFO dev ${msg} ${from + i}` }));

describe('line records (P0-2)', () => {
  it('appendLines takes { text, seq, fields }; seq reaches entries, events and columns; export uses the text only', async () => {
    const v = await viewer();
    const seen: any[] = [];
    v.addEventListener('logbuch:select', (e: CustomEvent) => seen.push(e.detail.entry));
    v.appendLines([{ text: 'INFO dev hello', seq: 17, fields: { bench: 'A' } }, 'WARN dev plain']);
    await v.whenIdle();
    v.refresh();
    expect(v.store.entries[0].seq).toBe(17);
    expect(v.describe(v.store.entries[0]).fields.find((f: any) => f.name === 'seq')?.value).toBe('17');
    expect(v.result.facets.find((f: any) => f.field === 'bench').values.map((x: any) => x.value)).toEqual(['A']);
    const cell = sr(v).querySelector('.row[data-i="0"] [data-field="seq"]') as HTMLElement;
    expect(cell.textContent).toBe('17');
    (sr(v).querySelector('.row[data-i="0"] [data-field="msg"]') as HTMLElement).click();
    expect(seen[0].seq).toBe(17);
    expect(v.export('raw', 'all').content).toBe('INFO dev hello\nWARN dev plain\n');
  });

  it('dedupe: "seq" drops the overlap of a reconnect backlog, also through Pause', async () => {
    const v = await viewer([], { ...CONFIG, dedupe: 'seq' });
    v.appendLines(recs(1, 5));
    v.appendLines(recs(3, 5)); // backlog after a reconnect: 3..7
    v.setPaused(true);
    v.appendLines(recs(6, 4)); // 6..9 while paused
    v.setPaused(false);
    v.refresh();
    expect(v.store.entries.map((e: any) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // a new epoch: the host clears, numbering starts again
    v.clear();
    v.appendLines(recs(1, 2));
    expect(v.store.entries.map((e: any) => e.seq)).toEqual([1, 2]);
  });
});

describe('“Remove older lines” handled by the host (P0-3)', () => {
  async function withHook(hook: (e: any, n: number) => any) {
    const v = await viewer();
    v.appendLines(recs(100, 10));
    v.refresh();
    v.onRemoveBefore = vi.fn(hook);
    return v;
  }
  const confirmDialog = (v: V) => sr(v).querySelector('.dialog') as HTMLElement | null;

  it('asks first, then awaits the hook; resolved true removes without Undo', async () => {
    let release!: (b: boolean) => void;
    const v = await withHook(() => new Promise<boolean>((r) => { release = r; }));
    const e = v.store.entries[4];
    const p = v.removeOlder(e);
    await tick();
    const dlg = confirmDialog(v)!;
    expect(dlg.textContent).toContain('cannot be undone');
    expect(dlg.querySelector('.btn.danger')).not.toBeNull();
    (dlg.querySelector('[data-ok]') as HTMLElement).click();
    await tick();
    expect(v.onRemoveBefore).toHaveBeenCalledWith(e, 4);
    expect(v.onRemoveBefore.mock.calls[0][0].seq).toBe(104);
    // pending: the entry is disabled and nothing is removed yet
    v.openMenu(v.removeMenu(e).submenu, { x: 1, y: 1 });
    expect([...el(v, 'ctx').querySelectorAll<HTMLButtonElement>('.mi')][0].disabled).toBe(true);
    v.closeMenu();
    expect(v.store.entries).toHaveLength(10);
    release(true);
    await p;
    expect(v.store.entries.map((x: any) => x.seq)[0]).toBe(104);
    expect(el(v, 'toast').querySelector('[data-undo]')).toBeNull();
  });

  it('Cancel in the confirmation calls nothing; false keeps the lines; a rejection keeps them with an error toast', async () => {
    const v = await withHook(() => false);
    let p = v.removeOlder(v.store.entries[3]);
    await tick();
    (confirmDialog(v)!.querySelector('[data-cancel]') as HTMLElement).click();
    await p;
    expect(v.onRemoveBefore).not.toHaveBeenCalled();
    p = v.removeOlder(v.store.entries[3]);
    await tick();
    (confirmDialog(v)!.querySelector('[data-ok]') as HTMLElement).click();
    await p;
    expect(v.store.entries).toHaveLength(10);
    v.onRemoveBefore = () => Promise.reject(new Error('server busy'));
    p = v.removeOlder(v.store.entries[3]);
    await tick();
    (confirmDialog(v)!.querySelector('[data-ok]') as HTMLElement).click();
    await p;
    expect(v.store.entries).toHaveLength(10);
    expect(toast(v)).toContain('server busy');
    expect(el(v, 'toast').classList.contains('err')).toBe(true);
  });

  it('the host can confirm with its own dialog (ui.confirm)', async () => {
    const v = await withHook(() => true);
    v.ui = { confirm: vi.fn(async (o: any) => { expect(o.danger).toBe(true); return true; }) };
    await v.removeOlder(v.store.entries[2]);
    expect(v.ui.confirm).toHaveBeenCalledTimes(1);
    expect(confirmDialog(v)).toBeNull();
    expect(v.store.entries).toHaveLength(8);
  });

  it('a log opened from files removes locally with Undo, without the hook', async () => {
    const v = await viewer();
    v.onRemoveBefore = vi.fn(() => true);
    await v.loadFiles([{ name: 'a.log', data: new TextEncoder().encode('INFO a 1\nINFO a 2\nINFO a 3\n') }]);
    v.refresh();
    await v.removeOlder(v.store.entries[2]);
    expect(v.onRemoveBefore).not.toHaveBeenCalled();
    expect(v.store.entries).toHaveLength(1);
    expect(el(v, 'toast').querySelector('[data-undo]')).not.toBeNull();
  });

  it('onClear decides about “Clear log”', async () => {
    const v = await viewer();
    v.appendLines(recs(1, 3));
    v.ui = { confirm: () => true };
    v.onClear = vi.fn(() => false);
    await v.clearWithUndo();
    expect(v.store.entries).toHaveLength(3);
    v.onClear = vi.fn(() => true);
    await v.clearWithUndo();
    expect(v.onClear).toHaveBeenCalledWith(3);
    expect(v.store.entries).toHaveLength(0);
  });
});

describe('features and shortcuts (P0-4, P2-1)', () => {
  it('a switched-off feature leaves menus, sidebar, keys and help', async () => {
    const v = await viewer(['INFO dev boom 1', 'WARN dev boom 2']);
    v.features = { watches: false, charts: false, stateMachines: false, bookmarks: false, compare: false, timeline: false, formatStudio: false };
    v.refresh();
    expect(el(v, 'watches').innerHTML).toBe('');
    expect(v.store.watchStatus()).toEqual([]);
    expect(el(v, 'addLink').hidden).toBe(true);
    const all = JSON.stringify(v.actionsMenu(), (k, x) => (k === 'action' ? undefined : x));
    for (const word of ['Add watch', 'Add chart', 'Add state machine', 'Compare with', 'Format studio']) expect(all).not.toContain(word);
    const row = JSON.stringify(v.rowMenu(v.store.entries[0]), (k, x) => (k === 'action' ? undefined : x));
    for (const word of ['Bookmark', 'Add note', 'Chart a number', 'Track as a state']) expect(row).not.toContain(word);
    v.selectEntry(v.result.view[0]);
    key(v, 'm');
    expect(v.bookmarks.size).toBe(0);
    expect(v.shortcutRows().map((r: any) => r.keys)).not.toContain('M');
    expect(v.timeline.el.classList.contains('off')).toBe(true);
    expect(v.features.watches).toBe(false);
    expect(v.features.paste).toBe(true);
  });

  it('the old no-* attributes still switch their feature off', async () => {
    const v = await viewer([], CONFIG, (x) => { x.setAttribute('no-drop', ''); x.setAttribute('no-theme-toggle', ''); });
    expect(v.features.dropFiles).toBe(false);
    expect(JSON.stringify(v.viewMenu(), (k, x) => (k === 'action' ? undefined : x))).not.toContain('Theme');
  });

  it('shortcuts can be switched off one by one', async () => {
    const v = await viewer(['INFO dev a', 'ERROR dev b']);
    v.shortcuts = { nextError: false };
    key(v, 'e');
    expect(v.selected).toBeNull();
    v.shortcuts = {};
    key(v, 'e');
    expect(v.selected).toBe(v.store.entries[1].id);
  });

  it('page-wide Ctrl/⌘+F goes to the viewer used last; find: false leaves it to the host', async () => {
    const a = await viewer(['INFO dev a']), b = await viewer(['INFO dev b']);
    for (const x of [a, b]) x.getClientRects = () => [{}] as any;
    b.dispatchEvent(new Event('pointerdown'));
    (document.activeElement as HTMLElement | null)?.blur?.();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true }));
    expect(sr(b).activeElement).toBe(el(b, 'q'));
    expect(sr(a).activeElement).not.toBe(el(a, 'q'));
    (sr(b).activeElement as HTMLElement).blur();
    b.shortcuts = { find: false };
    const ev = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true });
    document.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe('host storage, dialogs, export name, test hooks (P2-2 … P2-6)', () => {
  it('persist-key goes through viewer.storage, state carries a version and old states are migrated', async () => {
    const mem = new Map<string, string>([['bench-1', JSON.stringify({ query: 'boom', hiddenColumns: ['host'] })]]);
    const v = await viewer(['INFO dev boom'], CONFIG, (x) => { x.config = CONFIG; x.storage = { get: (k: string) => mem.get(k) ?? null, set: (k: string, s: string) => mem.set(k, s) }; x.setAttribute('persist-key', 'bench-1'); });
    v.setState(v.persistedState());
    expect(v.getState().query).toBe('boom');
    expect(v.getState().hiddenColumns).toEqual(['host']);
    expect(v.getState().v).toBe(VIEWER_STATE_VERSION);
    v.setSearch('other');
    await tick(500);
    expect(JSON.parse(mem.get('bench-1')!)).toMatchObject({ v: VIEWER_STATE_VERSION, query: 'other' });
    expect(globalThis.localStorage?.getItem?.('logbuch:bench-1') ?? null).toBeNull();
    expect(migrateState({ bookmarks: 'x', excluded: [], wrap: true, future: 1 })).toEqual({ v: VIEWER_STATE_VERSION, wrap: true, future: 1 });
    expect(migrateState(null)).toEqual({ v: VIEWER_STATE_VERSION });
  });

  it('an asynchronous storage restores the state when it answers', async () => {
    const v = await viewer([], CONFIG, (x) => { x.storage = { get: async () => JSON.stringify({ query: 'later' }), set: () => {} }; x.setAttribute('persist-key', 'k'); });
    await tick();
    expect(v.getState().query).toBe('later');
  });

  it('ui.toast receives the messages as text, with Undo', async () => {
    const msgs: any[] = [];
    const v = await viewer(['INFO dev a', 'INFO dev b', 'INFO dev c']);
    v.ui = { toast: (text: string, o: any) => msgs.push({ text, ...o }) };
    await v.removeOlder(v.store.entries[1]);
    expect(msgs.at(-1).text).toMatch(/Removed 1 older line/);
    expect(typeof msgs.at(-1).undo).toBe('function');
    msgs.at(-1).undo();
    expect(v.store.entries).toHaveLength(3);
  });

  it('export-name names exported files', async () => {
    const v = await viewer(['INFO dev a'], CONFIG, (x) => x.setAttribute('export-name', 'device-a_serial'));
    expect(v.export('raw', 'visible').filename).toMatch(/^device-a_serial_filtered_\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d\.log$/);
    expect(v.export('json', 'all').filename).toMatch(/^device-a_serial_all_.*\.json$/);
    v.removeAttribute('export-name');
    expect(v.export('raw', 'visible').filename).toMatch(/^logbuch-visible-/);
  });

  it('stable test hooks: parts, data-field, whenIdle', async () => {
    const v = await viewer(['INFO dev a']);
    expect(el(v, 'q').getAttribute('part')).toBe('search');
    expect(sr(v).querySelector('[part="row"] [part="cell"][data-field="msg"]')!.textContent).toBe('a');
    expect(sr(v).querySelector('[part="facet"]')).not.toBeNull();
    v.appendLines(['INFO dev b']);
    await v.whenIdle();
    expect(rows(v)).toEqual(['a', 'b']);
    await expect(v.whenIdle()).resolves.toBeUndefined();
  });
});

describe('mapping names from the host (P1-2)', () => {
  it('resolveValue names values; refreshMappings shows renames without parsing again', async () => {
    const names: Record<string, string> = { gw1: 'Gateway 1' };
    const v = await viewer(['INFO gw1 a'], { ...CONFIG, facets: [{ field: 'host', label: 'Host' }] });
    v.resolveValue = (f: string, x: string) => (f === 'host' ? names[x] : undefined);
    v.refresh();
    const label = () => v.result.facets[0].values[0].label;
    expect(label()).toBe('gw1 · Gateway 1');
    const entry = v.store.entries[0];
    names.gw1 = 'Bench gateway';
    v.refreshMappings();
    v.refresh();
    expect(label()).toBe('gw1 · Bench gateway');
    expect(v.store.entries[0]).toBe(entry);
    expect((sr(v).querySelector('[data-field="host"]') as HTMLElement).textContent).toBe('gw1 · Bench gateway');
  });
});

describe('moving the element in the DOM (P0-5)', () => {
  it('a re-parented viewer keeps its live source, selection, filters and scroll position', async () => {
    const paneA = document.createElement('div'), paneB = document.createElement('div');
    document.body.append(paneA, paneB);
    const v = document.createElement('logbuch-viewer') as V;
    paneA.appendChild(v);
    v.config = CONFIG;
    let sink!: LogSink;
    let stopped = 0;
    v.connect(customSource((s) => { sink = s; return () => { stopped++; }; }), { intervalMs: 5 });
    sink.lines(['INFO dev one', 'WARN dev two']);
    await tick();
    v.setFilter('level', ['DEBUG']);
    v.selectEntry(v.result.view[1]);
    v.els.scroller.scrollTop = 0;
    paneB.appendChild(v); // a split: the pane moves
    await tick();
    expect(stopped).toBe(0);
    sink.lines(['INFO dev three']);
    await tick(60);
    v.refresh();
    expect(rows(v)).toEqual(['one', 'two', 'three']);
    expect(v.selected).toBe(v.store.entries[1].id);
    expect(v.getState().excluded).toEqual({ level: ['DEBUG'] });
    expect(v.live).toBe(true);
    // listeners are not doubled by the second connectedCallback
    const spy = vi.spyOn(v, 'focusSearch');
    v.getClientRects = () => [{}] as any;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true }));
    expect(spy).toHaveBeenCalledTimes(1);
    // really removed: the source stops
    v.remove();
    await tick();
    expect(stopped).toBe(1);
  });
});
