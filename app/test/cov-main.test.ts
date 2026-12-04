// @vitest-environment happy-dom
// App shell (app/src/main.ts) in a Chromium-like browser: file pickers with handles (follow file), the launch queue,
// recording a stream to a file, install prompt; plus examples, configuration saved from the viewer, loading a
// configuration file (add / replace / undo), clipboard fallbacks and reopening recent logs with handles.
// The page starts with ?example=mixed and a damaged stored configuration. Tests share one page and run in order.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const recent: Record<string, unknown>[] = [];
  return {
    recent,
    config: {} as Record<string, unknown>,
    sink: null as null | { lines(l: string[]): void; text(t: string): void; status?(s: string): void },
    storage: {
      KEEP_BYTES: 30 * 1024 * 1024,
      listRecent: async () => [...recent].sort((a, b) => (b.openedAt as number) - (a.openedAt as number)),
      saveRecent: async (e: Record<string, unknown>) => { const i = recent.findIndex((r) => r.id === e.id); if (i >= 0) recent.splice(i, 1); recent.push(e); return { withoutCopy: false, evicted: [] }; },
      removeRecent: async (id: string) => { const i = recent.findIndex((r) => r.id === id); if (i >= 0) recent.splice(i, 1); },
      clearRecent: async () => { recent.length = 0; },
      filesId: (files: { name: string }[]) => 'f:' + files.map((f) => f.name).sort().join('|'),
      loadConfig: () => ({}),
      storeConfig: (c: Record<string, unknown>) => { h.config = c; },
      configBackup: () => '{"formats": [',
    },
  };
});
vi.mock('../src/storage', () => h.storage);
vi.mock('@logbuch/web', () => ({
  webSocketSource: vi.fn((url: string) => ({ kind: 'ws', url, start: (sink: typeof h.sink) => { h.sink = sink; return () => {}; } })),
  eventSourceSource: vi.fn((url: string) => ({ kind: 'sse', url, start: (sink: typeof h.sink) => { h.sink = sink; return () => {}; } })),
}));

class StubViewer extends HTMLElement {
  store = { entries: [] as { raw: string; fields: Record<string, string> }[], maxLines: 200_000, dropped: 0 };
  state: Record<string, unknown> = {};
  config: unknown = null;
  connected: unknown = null;
  shortcuts = 0;
  setConfig(c: { formats?: { patterns?: string[] }[] }) {
    this.config = c;
    for (const f of c.formats ?? []) for (const p of f.patterns ?? []) { try { new RegExp(p); } catch (e) { return `invalid regex ${p}: ${(e as Error).message}`; } }
    return '';
  }
  showMessage() {}
  showShortcuts() { this.shortcuts++; }
  disconnect() { this.connected = null; }
  connect(src: { start?(sink: unknown): unknown }) { this.connected = src; src.start?.({ lines: (l: string[]) => this.appendLines(l), text: () => {}, status: () => {} }); }
  async load(text: string | string[]) { const lines = Array.isArray(text) ? text : text.split('\n'); this.store.entries = lines.map((raw) => ({ raw, fields: {} })); }
  async loadFiles(files: File[]) { const all: { raw: string; fields: Record<string, string> }[] = []; for (const f of files) for (const raw of (await f.text()).split('\n').filter(Boolean)) all.push({ raw, fields: { origin: f.name } }); this.store.entries = all; }
  loadSources(s: { name: string; text: string }[]) { this.store.entries = s.flatMap((x) => x.text.split('\n').filter(Boolean).map((raw) => ({ raw, fields: { origin: x.name } }))); }
  appendLines(l: string[]) { this.store.entries.push(...l.map((raw) => ({ raw, fields: {} }))); }
  getState() { return this.state; }
  setState(s: Record<string, unknown>) { this.state = s; }
}
customElements.define('logbuch-viewer', StubViewer);

/* ---------- page, browser APIs and helpers ---------- */
const html = readFileSync(join(process.cwd(), 'app/index.html'), 'utf8');
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const viewer = () => $<StubViewer>('logbuch-viewer');
interface AppMsg { text: string; kind: string; where: 'page' | 'dialog' }
const appMessages: AppMsg[] = [];
document.addEventListener('logbuch-app:message', (ev) => appMessages.push((ev as CustomEvent<AppMsg>).detail));
const lastMsg = () => appMessages.at(-1);
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const dlg = () => $<HTMLDialogElement>('#dlg');
async function answer(value: string, text?: string) {
  if (text != null) $<HTMLInputElement>('#dlgField').value = text;
  dlg().returnValue = value;
  dlg().close(value);
  await flush();
}
const menuLabels = (btn: string) => { $(btn).click(); const l = [...document.querySelectorAll('#menu [data-i]')].map((b) => b.textContent!); $(btn).click(); return l; };
async function menuItem(btn: string, label: string) {
  $(btn).click();
  const item = [...document.querySelectorAll<HTMLElement>('#menu [data-i]')].find((b) => b.textContent!.startsWith(label));
  if (!item) throw new Error(`no menu item ${label}`);
  item.click();
  await flush();
}
const msgAction = (label: string) => [...document.querySelectorAll<HTMLElement>('#msgActs button')].find((b) => b.textContent === label);

const downloads: string[] = [];
const clipboard = { written: null as string | null, failWrite: false, read: '' as string | Error };
const fetchMock = vi.fn();
/** Files the next `<input type=file>` click "chooses". */
let nextInputFiles: File[] | null = null;
const inputs: HTMLInputElement[] = [];
let launchConsumer: ((p: { files: FileSystemFileHandle[] }) => Promise<void>) | null = null;
const picker = { open: vi.fn(), save: vi.fn() };
const opened: unknown[][] = [];

/** A file handle whose content the test can change. */
function fileHandle(name: string, text: string, permission?: PermissionState) {
  let content = text, modified = 1;
  return {
    kind: 'file' as const, name,
    getFile: async () => { const f = new File([content], name, { lastModified: modified }); return f; },
    append(t: string) { content += t; modified++; },
    ...(permission ? { requestPermission: async () => permission } : {}),
  };
}
const okResponse = (text: string, json?: unknown) => ({ ok: true, blob: async () => new Blob([text]), json: async () => { if (json instanceof Error) throw json; return json; } });

beforeAll(async () => {
  document.body.innerHTML = html.replace(/^[\s\S]*<body>/, '').replace(/<script[\s\S]*$/, '');
  history.replaceState(null, '', '/?example=mixed');
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    if (this.type !== 'file') return;
    inputs.push(this);
    const files = nextInputFiles;
    nextInputFiles = null;
    if (!files) return;
    Object.defineProperty(this, 'files', { configurable: true, value: files });
    this.dispatchEvent(new Event('change'));
  });
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (t: string) => { if (clipboard.failWrite) throw new Error('denied'); clipboard.written = t; },
      readText: async () => { if (clipboard.read instanceof Error) throw clipboard.read; return clipboard.read; },
    },
  });
  Object.assign(window, {
    showOpenFilePicker: picker.open,
    showSaveFilePicker: picker.save,
    launchQueue: { setConsumer: (f: typeof launchConsumer) => { launchConsumer = f; } },
    open: (...a: unknown[]) => { opened.push(a); return null; },
  });
  fetchMock.mockImplementation(async (url: string | URL) => okResponse(`2024-01-01 10:00:00 INFO from ${String(url).split('/').pop()}\n`, { formats: [{ id: 'gw', patterns: ['^(?<msg>.*)$'] }] }));
  globalThis.fetch = fetchMock as never;
  await import('../src/main');
  await flush(10);
});

/* ---------- journeys ---------- */

describe('start with ?example= and a damaged configuration', () => {
  it('opens the example named in the address', () => {
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/examples\/mixed\.log$/);
    expect($('#title').textContent).toBe('Example: many formats');
    expect(new URL(location.href).searchParams.get('example')).toBe('mixed');
    expect(viewer().store.entries[0].raw).toBe('2024-01-01 10:00:00 INFO from mixed.log');
  });

  it('says the stored configuration was damaged and offers its backup for download', () => {
    const m = appMessages.find((x) => /couldn't be read/.test(x.text))!;
    expect(m.kind).toBe('error');
    msgAction('Download backup')!.click();
    expect(downloads.at(-1)).toBe('logbuch.config.backup.json');
  });

  it('the IoT gateway example comes with its own configuration (not stored); without it the log still opens', async () => {
    $('#exGateway').click();
    await flush(10);
    expect($('#title').textContent).toBe('Example: IoT gateway');
    expect(new URL(location.href).searchParams.get('example')).toBe('gateway');
    expect(viewer().config).toMatchObject({ formats: [{ id: 'gw' }] });
    expect(h.config).toEqual({});
    fetchMock.mockImplementationOnce(async () => okResponse('', new SyntaxError('not json')));
    $('#exGateway').click();
    await flush(10);
    expect($('#title').textContent).toBe('Example: IoT gateway');
    expect(viewer().config).toEqual({});
  });
});

describe('configuration saved from the viewer', () => {
  it('watches, charts and state machines are saved by name, replacing one of the same name', async () => {
    const save = (kind: string, item: object) => viewer().dispatchEvent(new CustomEvent('logbuch:save-config', { detail: { kind, item } }));
    save('watches', { name: 'Disk', regex: 'disk' });
    save('watches', { name: 'Net', regex: 'net' });
    save('watches', { name: 'Disk', regex: 'disk full' });
    expect(h.config.watches).toEqual([{ name: 'Net', regex: 'net' }, { name: 'Disk', regex: 'disk full' }]);
    expect(lastMsg()!.text).toBe('Saved to the browser configuration');
    expect(viewer().config).toMatchObject({ watches: h.config.watches });
  });

  it('formats are saved by id and can be deleted; views by name', () => {
    const fmt = (detail: object) => viewer().dispatchEvent(new CustomEvent('logbuch:save-format', { detail }));
    fmt({ format: { id: 'a', patterns: ['x'] } });
    fmt({ format: { id: 'b', patterns: ['y'] } });
    fmt({ format: { id: 'a', patterns: ['z'] } });
    expect(h.config.formats).toEqual([{ id: 'b', patterns: ['y'] }, { id: 'a', patterns: ['z'] }]);
    fmt({ format: null, deleted: 'b' });
    expect(h.config.formats).toEqual([{ id: 'a', patterns: ['z'] }]);
    viewer().dispatchEvent(new CustomEvent('logbuch:save-view', { detail: { view: { name: 'errors', query: 'level:error' } } }));
    viewer().dispatchEvent(new CustomEvent('logbuch:save-view', { detail: { view: { name: 'errors', query: 'level:fatal' } } }));
    expect(h.config.views).toEqual([{ name: 'errors', query: 'level:fatal' }]);
  });
});

describe('Load configuration file…', () => {
  const cfgFile = (text: string, name = 'team.json') => new File([text], name);

  it('with a configuration of your own: "Add to mine" merges lists by name / id, the loaded file wins; Undo restores', async () => {
    const before = h.config;
    nextInputFiles = [cfgFile(JSON.stringify({ watches: [{ name: 'Disk', regex: 'theirs' }, { name: 'Cpu', regex: 'cpu' }], maxLines: 5000 }))];
    await menuItem('#configBtn', 'Load configuration file');
    await flush();
    expect(inputs.at(-1)!.accept).toBe('.json,application/json');
    expect($('#dlgTitle').textContent).toBe('Load team.json');
    expect($('#dlgBody').textContent).toMatch(/Your configuration has .*Add the items of team\.json to it, or replace it\?/);
    await answer('add');
    expect(h.config.watches).toEqual([{ name: 'Net', regex: 'net' }, { name: 'Disk', regex: 'theirs' }, { name: 'Cpu', regex: 'cpu' }]);
    expect(h.config.formats).toEqual([{ id: 'a', patterns: ['z'] }]);
    expect(h.config.maxLines).toBe(5000);
    expect(lastMsg()!.text).toBe('Configuration loaded from team.json');
    msgAction('Undo')!.click();
    expect(h.config).toEqual(before);
    expect(lastMsg()!.text).toBe('Configuration restored');
  });

  it('"Replace" takes the file as it is; "Cancel" loads nothing', async () => {
    nextInputFiles = [cfgFile('{"maxLines": 10}')];
    await menuItem('#configBtn', 'Load configuration file');
    await flush();
    await answer('');
    expect(h.config.maxLines).toBeUndefined();
    const before = h.config;
    nextInputFiles = [cfgFile('{"maxLines": 10}')];
    await menuItem('#configBtn', 'Load configuration file');
    await flush();
    await answer('replace');
    expect(h.config).toEqual({ maxLines: 10 });
    msgAction('Undo')!.click();
    expect(h.config).toEqual(before);
  });

  it('a file that is no configuration object, or that the viewer rejects, loads nothing', async () => {
    const before = h.config;
    nextInputFiles = [cfgFile('[1, 2]', 'list.json')];
    await menuItem('#configBtn', 'Load configuration file');
    await flush();
    expect(lastMsg()).toEqual({ text: 'list.json is not a Logbuch configuration – nothing was loaded.', kind: 'error', where: 'page' });
    nextInputFiles = [cfgFile('{"formats": [{"id": "bad", "patterns": ["("]}]}', 'bad.json')];
    await menuItem('#configBtn', 'Load configuration file');
    await flush();
    await answer('replace');
    expect(lastMsg()!.text).toMatch(/^bad\.json: invalid regex \(.* – nothing was loaded\.$/);
    expect(h.config).toEqual(before);
    expect(viewer().config).toMatchObject({ formats: [{ id: 'a' }] }); // the previous configuration is applied again
    // no file chosen: nothing happens
    const n = appMessages.length;
    nextInputFiles = [];
    await menuItem('#configBtn', 'Load configuration file');
    expect(appMessages).toHaveLength(n);
  });
});

describe('opening with handles (Chromium)', () => {
  let followed: ReturnType<typeof fileHandle>;

  it('Open files… uses the file picker; a single plain file can be followed while it grows', async () => {
    followed = fileHandle('svc.log', '2024-01-01 one\n');
    picker.open.mockResolvedValueOnce([followed]);
    await menuItem('#openBtn', 'Open files');
    await flush();
    expect(picker.open).toHaveBeenCalledWith({ multiple: true });
    expect($('#title').textContent).toBe('svc.log');
    expect(($('.follow') as HTMLElement).hidden).toBe(false);
    expect(h.recent.at(-1)).toMatchObject({ id: 'f:svc.log', kind: 'files', handles: [followed] });
    followed.append('2024-01-01 two\n');
    await new Promise((r) => setTimeout(r, 1700));
    expect(viewer().store.entries.map((e) => e.raw)).toEqual(['2024-01-01 one', '2024-01-01 two']);
  });

  it('unticking "Follow file" stops following; ticking it again picks up from the current end', async () => {
    const box = $<HTMLInputElement>('#follow');
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    followed.append('2024-01-01 three\n');
    await new Promise((r) => setTimeout(r, 1700));
    expect(viewer().store.entries).toHaveLength(2);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await flush();
    followed.append('2024-01-01 four\n');
    await new Promise((r) => setTimeout(r, 1700));
    expect(viewer().store.entries.map((e) => e.raw).slice(2)).toEqual(['2024-01-01 four']);
  });

  it('a cancelled picker says nothing; a failing one says why; Ctrl/⌘ O opens the picker too', async () => {
    const n = appMessages.length;
    picker.open.mockRejectedValueOnce(Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true }));
    await flush();
    expect(appMessages).toHaveLength(n);
    picker.open.mockRejectedValueOnce(new Error('Not allowed'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'O', metaKey: true, bubbles: true }));
    await flush();
    expect(lastMsg()).toMatchObject({ text: 'Not allowed', kind: 'error' });
    const calls = picker.open.mock.calls.length;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, shiftKey: true, bubbles: true }));
    expect(picker.open.mock.calls.length).toBe(calls);
  });

  it('"Open with Logbuch" from the file manager (launch queue) opens the files', async () => {
    const a = fileHandle('a.log', '2024-01-01 a\n'), b = fileHandle('b.log', '2024-01-01 b\n');
    await launchConsumer!({ files: [a, b] as never });
    await flush();
    expect($('#title').textContent).toBe('a.log + b.log');
    expect(($('.follow') as HTMLElement).hidden).toBe(true); // several files: nothing to follow
    await launchConsumer!({ files: [] });
    expect($('#title').textContent).toBe('a.log + b.log');
  });

  it('"Open a saved session…" offers .json files only and opens the chosen session', async () => {
    const session = { type: 'logbuch-session', version: 1, title: 'Incident 42', savedAt: '', state: { query: 'boom' }, sources: [{ name: 'x.log', text: '2024-01-01 boom\n' }] };
    nextInputFiles = [new File([JSON.stringify(session)], 'incident.logbuch.json')];
    await menuItem('#openBtn', 'Open a saved session');
    await flush();
    const input = inputs.at(-1)!;
    expect([input.accept, input.multiple]).toEqual(['.json,application/json', false]);
    expect($('#title').textContent).toBe('Incident 42');
    expect(viewer().state).toEqual({ query: 'boom' });
  });
});

describe('Paste a log (menu)', () => {
  it('reads the clipboard when allowed', async () => {
    clipboard.read = '2024-01-01 from clipboard\n';
    await menuItem('#openBtn', 'Paste a log');
    await flush();
    expect($('#title').textContent).toBe('Pasted log');
    expect(viewer().store.entries.map((e) => e.raw)).toEqual(['2024-01-01 from clipboard']);
  });

  it('when reading is not allowed, asks for the text; cancelling opens nothing', async () => {
    clipboard.read = new Error('NotAllowedError');
    await menuItem('#openBtn', 'Paste a log');
    expect($('#dlgTitle').textContent).toBe('Paste a log');
    await answer('ok', '2024-01-02 typed in\r\n2024-01-02 second\r\n');
    await flush();
    expect(viewer().store.entries.map((e) => e.raw)).toEqual(['2024-01-02 typed in', '2024-01-02 second']);
    const n = h.recent.length;
    clipboard.read = '   ';
    await menuItem('#openBtn', 'Paste a log');
    await answer('');
    expect(h.recent).toHaveLength(n);
  });
});

describe('Copy link without clipboard access', () => {
  it('shows the link in a dialog to copy by hand', async () => {
    clipboard.failWrite = true;
    const exec = vi.fn();
    (document as unknown as { execCommand: unknown }).execCommand = exec;
    await menuItem('#shareBtn', 'Copy link');
    expect($('#dlgTitle').textContent).toBe('Link to this view');
    const link = $<HTMLInputElement>('#dlgField').value;
    expect(link).toMatch(/#view=/);
    await answer('copy');
    expect(exec).toHaveBeenCalledWith('copy');
    expect(lastMsg()!.text).toBe('Link copied');
    await menuItem('#shareBtn', 'Copy link');
    await answer('');
    expect(lastMsg()!.text).toBe('Link copied');
    clipboard.failWrite = false;
  });
});

describe('Help ▾', () => {
  it('offers keyboard shortcuts while a log is shown, how to open a log and the documentation', async () => {
    expect(menuLabels('#helpBtn')).toEqual(['Keyboard shortcuts?', 'How to open a log', 'Configuration reference ↗', 'Documentation ↗']);
    await menuItem('#helpBtn', 'Keyboard shortcuts');
    expect(viewer().shortcuts).toBe(1);
    await menuItem('#helpBtn', 'How to open a log');
    expect($('#dlgTitle').textContent).toBe('How to open a log');
    expect($('#dlgBody').textContent).toMatch(/Nothing is uploaded/);
    await answer('');
    await menuItem('#helpBtn', 'Documentation');
    await menuItem('#helpBtn', 'Configuration reference');
    expect(opened).toEqual([
      ['https://github.com/armaxri/logbuch#readme', '_blank', 'noopener'],
      ['https://github.com/armaxri/logbuch#configuration', '_blank', 'noopener'],
    ]);
  });

  it('offers "Install as app" once the browser allows it, and only once', async () => {
    const prompt = vi.fn(async () => {});
    const ev = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await menuItem('#helpBtn', 'Install as app');
    expect(prompt).toHaveBeenCalledOnce();
    expect(menuLabels('#helpBtn')).not.toContain('Install as appworks offline');
  });

  it('on the start page there are no keyboard shortcuts to show', () => {
    $('#home').click();
    expect(menuLabels('#helpBtn')[0]).toBe('How to open a log');
    $('#back').click();
  });
});

describe('Record a stream to a file', () => {
  const writes: string[] = [];
  let failWrite: Error | null = null;
  let failClose: Error | null = null;
  const writable = {
    write: vi.fn(async (d: string) => { if (failWrite) throw failWrite; writes.push(d); }),
    close: vi.fn(async () => { if (failClose) throw failClose; }),
  };
  const recordItem = () => menuLabels('#shareBtn').find((l) => /^(Record to a file|Stop recording)/.test(l));

  it('is offered while a stream runs; the chosen file gets every new line until the recording stops', async () => {
    await menuItem('#openBtn', 'Connect to a live stream');
    await answer('ok', 'ws://dev:9000/logs');
    expect(recordItem()).toBe('Record to a file…every new line');
    picker.save.mockResolvedValueOnce({ name: 'dev.log', createWritable: async () => writable });
    await menuItem('#shareBtn', 'Record to a file');
    await flush();
    expect(picker.save.mock.calls[0][0].suggestedName).toMatch(/^dev_9000_logs-\d{4}-\d{2}-\d{2}\.log$/);
    expect(lastMsg()!.text).toMatch(/^Recording to dev\.log/);
    h.sink!.lines(['l1', 'l2']);
    h.sink!.text('t1\nt2');
    await flush();
    expect(writes).toEqual(['l1\nl2\n', 't1\nt2']);
    expect($('#liveRec').hidden).toBe(false);
    await new Promise((r) => setTimeout(r, 1100)); // the live bar refreshes once a second
    expect($('#liveRec').textContent).toBe('● Recording · 3 lines');
    expect(recordItem()).toBe('Stop recordingdev.log');
    await menuItem('#shareBtn', 'Stop recording');
    await flush();
    expect(writable.close).toHaveBeenCalledOnce();
    expect(lastMsg()!.text).toBe('Recording saved: 3 lines in dev.log.');
    expect($('#liveRec').hidden).toBe(true);
    h.sink!.lines(['after']);
    await flush();
    expect(writes).toHaveLength(2);
  });

  it('a cancelled save dialog says nothing; a refused one says why', async () => {
    const n = appMessages.length;
    picker.save.mockRejectedValueOnce(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await menuItem('#shareBtn', 'Record to a file');
    expect(appMessages).toHaveLength(n);
    picker.save.mockRejectedValueOnce(new Error('Not allowed to write there'));
    await menuItem('#shareBtn', 'Record to a file');
    expect(lastMsg()).toMatchObject({ text: 'Could not record: Not allowed to write there', kind: 'error' });
  });

  it('a write that fails stops the recording and says so; a failing close is reported', async () => {
    picker.save.mockResolvedValueOnce({ name: 'full.log', createWritable: async () => writable });
    await menuItem('#shareBtn', 'Record to a file');
    failWrite = new Error('disk full');
    h.sink!.lines(['x']);
    await flush();
    expect(lastMsg()).toMatchObject({ text: 'Recording stopped: disk full', kind: 'error' });
    expect($('#liveRec').hidden).toBe(true);
    failWrite = null;
    picker.save.mockResolvedValueOnce({ name: 'late.log', createWritable: async () => writable });
    await menuItem('#shareBtn', 'Record to a file');
    failClose = new Error('gone');
    await menuItem('#shareBtn', 'Stop recording');
    await flush();
    expect(lastMsg()).toMatchObject({ text: 'Could not finish late.log: gone', kind: 'error' });
  });

  it('a stopped stream offers no recording', () => {
    $('#liveStop').click();
    expect(recordItem()).toBeUndefined();
  });
});

describe('reopening recent logs', () => {
  const clickRecent = async (id: string) => {
    $('#home').click();
    await flush();
    $<HTMLElement>(`#recentList [data-id="${id}"]`).click();
    await flush(10);
  };

  it('a file kept only as a handle asks for permission; refused, it offers to choose the file', async () => {
    const hd = fileHandle('kept.log', '2024-01-01 kept\n', 'denied');
    h.recent.push({ id: 'f:kept.log', title: 'kept.log', kind: 'files', openedAt: Date.now() + 10, size: 10, handles: [hd] });
    await clickRecent('f:kept.log');
    expect(lastMsg()!.text).toBe('Logbuch may not read “kept.log” – allow it, or choose the file again.');
    picker.open.mockResolvedValueOnce([]);
    msgAction('Choose file…')!.click();
    await flush();
    expect(picker.open).toHaveBeenLastCalledWith({ multiple: true });
  });

  it('with permission granted the file opens again', async () => {
    const hd = fileHandle('ok.log', '2024-01-01 ok\n', 'granted');
    h.recent.push({ id: 'f:ok.log', title: 'ok.log', kind: 'files', openedAt: Date.now() + 20, size: 10, handles: [hd] });
    await clickRecent('f:ok.log');
    expect($('#title').textContent).toBe('ok.log');
    expect(viewer().store.entries.map((e) => e.raw)).toEqual(['2024-01-01 ok']);
  });

  it('a live stream asks before it reconnects', async () => {
    h.recent.push({ id: 'c:ws://old:1/x', title: 'old:1/x', kind: 'url', openedAt: Date.now() + 30, size: 0, url: 'stream:ws://old:1/x' });
    await clickRecent('c:ws://old:1/x');
    expect($('#dlgTitle').textContent).toBe('Reconnect to the live stream?');
    await answer('');
    expect($('#start').hidden).toBe(false);
    $<HTMLElement>('#recentList [data-id="c:ws://old:1/x"]').click();
    await flush();
    await answer('ok');
    expect($('#title').textContent).toBe('old:1/x');
    expect(viewer().connected).toMatchObject({ kind: 'ws', url: 'ws://old:1/x' });
  });

  it('a failure while reopening is reported with the log\'s name', async () => {
    const broken = { kind: 'file', name: 'broken.log', getFile: async () => { throw new Error('file was moved'); } };
    h.recent.push({ id: 'f:broken.log', title: 'broken.log', kind: 'files', openedAt: Date.now() + 40, size: 10, handles: [broken] });
    await clickRecent('f:broken.log');
    expect(lastMsg()).toMatchObject({ text: 'Could not reopen “broken.log”: file was moved', kind: 'error' });
  });
});
