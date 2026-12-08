// @vitest-environment happy-dom
// UX audit (app shell): journeys through app/src/main.ts – start page, opening, errors, configuration, sessions,
// share link, recent logs, live streams. The viewer is replaced by a stub that records what the user would see.
// Tests run in order and share one page (main.ts is a singleton).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const recent: Record<string, unknown>[] = [];
  return {
    recent,
    config: {} as Record<string, unknown>,
    /** The sink the app handed to the last stream source (to play connection events). */
    sink: null as null | { lines(l: string[]): void; status?(s: string): void },
    storage: {
      KEEP_BYTES: 30 * 1024 * 1024,
      listRecent: async () => [...recent].sort((a, b) => (b.openedAt as number) - (a.openedAt as number)),
      saveRecent: async (e: Record<string, unknown>) => { const i = recent.findIndex((r) => r.id === e.id); if (i >= 0) recent.splice(i, 1); recent.push(e); },
      removeRecent: async (id: string) => { const i = recent.findIndex((r) => r.id === id); if (i >= 0) recent.splice(i, 1); },
      clearRecent: async () => { recent.length = 0; },
      filesId: (files: { name: string }[]) => 'f:' + files.map((f) => f.name).sort().join('|'),
      loadConfig: () => ({}),
      storeConfig: (c: Record<string, unknown>) => { h.config = c; },
      configBackup: () => null,
    },
  };
});
vi.mock('../src/storage', () => h.storage);
vi.mock('@logbuch/web', () => ({
  webSocketSource: vi.fn((url: string) => ({ kind: 'ws', url, start: (sink: typeof h.sink) => { h.sink = sink; return () => {}; } })),
  eventSourceSource: vi.fn((url: string) => ({ kind: 'sse', url, start: (sink: typeof h.sink) => { h.sink = sink; return () => {}; } })),
}));

/* ---------- a stub <logbuch-viewer> ---------- */
interface Msg { text: string; viewerHidden: boolean; dialogOpen: boolean }
class StubViewer extends HTMLElement {
  messages: Msg[] = [];
  store = { entries: [] as { raw: string; fields: Record<string, string> }[], maxLines: 200_000 };
  state: Record<string, unknown> = {};
  config: unknown = null;
  connected: unknown = null;
  disconnects = 0;
  showMessage(text: string) { this.messages.push({ text, viewerHidden: this.hidden, dialogOpen: !!document.querySelector<HTMLDialogElement>('#dlg')?.open }); }
  setConfig(c: { formats?: { patterns?: string[] }[] }) {
    this.config = c;
    for (const f of c.formats ?? []) for (const p of f.patterns ?? []) { try { new RegExp(p); } catch (e) { return `invalid regex ${p}: ${(e as Error).message}`; } }
    return '';
  }
  disconnect() { this.disconnects++; this.connected = null; }
  connect(src: { start?(sink: unknown): unknown }) { this.connected = src; src.start?.({ lines: (l: string[]) => this.appendLines(l), text: () => {}, status: () => {} }); }

  async load(text: string | string[]) { const lines = Array.isArray(text) ? text : text.split('\n'); this.store.entries = lines.map((raw) => ({ raw, fields: {} })); }
  async loadFiles(files: File[]) { const all: { raw: string; fields: Record<string, string> }[] = []; for (const f of files) for (const raw of (await f.text()).split('\n').filter(Boolean)) all.push({ raw, fields: { origin: f.name } }); this.store.entries = all; }
  loadSources(s: { name: string; text: string }[]) { this.store.entries = s.flatMap((x) => x.text.split('\n').filter(Boolean).map((raw) => ({ raw, fields: { origin: x.name } }))); }
  appendLines(l: string[]) { this.store.entries.push(...l.map((raw) => ({ raw, fields: {} }))); }
  getState() { return this.state; }
  setState(s: Record<string, unknown>) { this.state = s; }
}
customElements.define('logbuch-viewer', StubViewer);

/* ---------- page and helpers ---------- */
const html = readFileSync(join(process.cwd(), 'app/index.html'), 'utf8');
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const viewer = () => $<StubViewer>('logbuch-viewer');
// changed on purpose: app messages no longer go to the viewer's toast (hidden on the start page, behind dialogs) but to
// the app's own live region – or into the open dialog. `logbuch-app:message` reports each one.
interface AppMsg { text: string; kind: string; where: 'page' | 'dialog' }
const appMessages: AppMsg[] = [];
document.addEventListener('logbuch-app:message', (ev) => appMessages.push((ev as CustomEvent<AppMsg>).detail));
const lastMsg = () => appMessages.at(-1);
/** The message the user sees right now: the page toast, or the message inside the open dialog. */
const visibleMsg = () => (dlg().open && !$('#dlgMsg')?.hidden ? $('#dlgMsg').textContent : $('#msg').classList.contains('on') ? $('#msgText').textContent : null);
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const dlg = () => $<HTMLDialogElement>('#dlg');
/** Answer the open dialog like a user: type into its field, press a button (value '' = Cancel). */
async function answer(value: string, text?: string) {
  if (text != null) $<HTMLInputElement>('#dlgField').value = text;
  dlg().returnValue = value;
  dlg().close(value);
  await flush();
}
const dialogButtons = () => [...document.querySelectorAll('#dlgFoot button')].map((b) => b.textContent);
async function menuItem(btn: string, label: string) {
  $(btn).click();
  const item = [...document.querySelectorAll<HTMLElement>('#menu [data-i]')].find((b) => b.textContent!.startsWith(label));
  if (!item) throw new Error(`no menu item ${label}`);
  item.click();
  await flush();
}
function paste(text: string) {
  const ev = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  Object.defineProperty(ev, 'clipboardData', { value: { getData: () => text } });
  document.body.dispatchEvent(ev);
}
function drop(files: File[]) {
  const ev = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'dataTransfer', { value: { files, items: [], types: ['Files'] } });
  document.dispatchEvent(ev);
}
const downloads: string[] = [];
let clipboardText: string | null = null;
const fetchMock = vi.fn();

beforeAll(async () => {
  document.body.innerHTML = html.replace(/^[\s\S]*<body>/, '').replace(/<script[\s\S]*$/, '');
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { clipboardText = t; }, readText: async () => '' } });
  globalThis.fetch = fetchMock as never;
  await import('../src/main');
  await flush();
});

/* ---------- journeys ---------- */

describe('first run: the start page', () => {
  it('shows the start page with one primary action, three more ways to open a log and the examples, the viewer is hidden', () => {
    expect($('#start').hidden).toBe(false);
    expect(viewer().hidden).toBe(true);
    expect([...document.querySelectorAll('.card b')].map((b) => b.textContent)).toEqual(['Open log files']);
    expect([...document.querySelectorAll('.way b')].map((b) => b.textContent)).toEqual(['Paste a log', 'From a URL…', 'Live stream…']);
    expect($('#exGateway').textContent).toBeTruthy();
    expect($('#recent').hidden).toBe(true);
  });
  it('the brand button (home, no longer a toggle) keeps the start page while no log is open', () => {
    $('#home').click();
    expect($('#start').hidden).toBe(false);
  });
  it('UX-BUG (fixed): "Share" is not offered on the start page – nothing can answer invisibly', () => {
    expect($('#shareBtn').hidden).toBe(true);
  });
  it('UX-BUG (fixed): "Save session" is no bar button of its own – it is an item of Share ▾', () => {
    expect(document.querySelector('#sessionBtn')).toBeNull();
  });
  it('UX-BUG (fixed): actions that need a log (Share, Open ▾) are not offered on the start page; Settings and Help are', () => {
    expect($('#shareBtn').hidden && $('#openBtn').hidden).toBe(true);
    expect($('#configBtn').hidden || $('#helpBtn').hidden).toBe(false);
  });
  it('a damaged stored configuration would be reported on the start page (none here)', () => {
    expect(appMessages.find((m) => /backup/.test(m.text))).toBeUndefined();
  });
});

describe('Configuration ▾', () => {
  it('offers edit, load, download and reset', () => {
    $('#configBtn').click();
    expect([...document.querySelectorAll('#menu [data-i]')].map((b) => b.firstChild!.textContent)).toEqual(['Edit configuration…', 'Load configuration file…', 'Download configuration', 'Reset configuration…']);
    expect(document.querySelector('#menu [data-i="4"]')!.classList.contains('danger')).toBe(true);
    $('#configBtn').click(); // closes again
    expect($('#menu').hidden).toBe(true);
  });
  it('UX-BUG (fixed): invalid JSON in "Edit configuration" is reported in the dialog, not in a toast behind the modal dialog', async () => {
    await menuItem('#configBtn', 'Edit configuration');
    await answer('ok', '{ "formats": [ }');
    const shownInDialog = dlg().open && /not valid json/i.test($('#dlgBody').textContent ?? '');
    await answer('');
    expect(shownInDialog).toBe(true);
  });
  it('keeps the text the user typed when the JSON is invalid (nothing is lost)', async () => {
    await menuItem('#configBtn', 'Edit configuration');
    await answer('ok', '{ "maxLines": 5, }');
    expect(dlg().open).toBe(true);
    expect($<HTMLTextAreaElement>('#dlgField').value).toBe('{ "maxLines": 5, }');
    expect(lastMsg()!.text).toMatch(/^Not valid JSON/);
    await answer('');
  });
  it('a configuration the viewer rejects (bad regex) is not saved', async () => {
    h.config = {};
    await menuItem('#configBtn', 'Edit configuration');
    await answer('ok', '{ "formats": [ { "id": "x", "patterns": ["(?<time"] } ] }');
    expect(h.config).toEqual({});
    expect(dlg().open).toBe(true);
    await answer('');
  });
  it('a valid configuration is saved and confirmed', async () => {
    await menuItem('#configBtn', 'Edit configuration');
    await answer('ok', '{ "maxLines": 1000 }');
    expect(h.config).toEqual({ maxLines: 1000 });
    expect(lastMsg()!.text).toBe('Configuration saved in this browser');
  });
  it('UX-BUG (fixed): the configuration editor\'s confirm button says what it does ("Save")', async () => {
    await menuItem('#configBtn', 'Edit configuration');
    const labels = dialogButtons();
    await answer('');
    expect(labels).toContain('Save');
  });
  it('an empty editor saves an empty configuration', async () => {
    await menuItem('#configBtn', 'Edit configuration');
    await answer('ok', '   ');
    expect(h.config).toEqual({});
  });
  it('"Reset configuration" asks first and explains what is removed', async () => {
    h.config = { maxLines: 7 };
    await menuItem('#configBtn', 'Reset configuration');
    expect(dlg().open).toBe(true);
    expect($('#dlgTitle').textContent).toBe('Reset the configuration?');
    expect($('#dlgBody').textContent).toMatch(/formats, watches, charts, state machines and views/);
    await answer('');
    expect(h.config).toEqual({ maxLines: 7 });
  });
  it('UX-BUG (fixed): "Reset configuration" confirms with "Reset", says what was removed and offers Undo', async () => {
    await menuItem('#configBtn', 'Edit configuration');
    await answer('ok', '{ "watches": [ { "name": "w", "query": "x" } ], "maxLines": 9 }');
    await menuItem('#configBtn', 'Reset configuration');
    expect(dialogButtons()).toContain('Reset');
    await answer('ok');
    expect(h.config).toEqual({});
    expect(lastMsg()!.text).toBe('Configuration reset – 1 watch removed.');
    const undo = [...document.querySelectorAll<HTMLElement>('#msgActs button')].find((b) => b.textContent === 'Undo')!;
    undo.click();
    expect(h.config).toEqual({ watches: [{ name: 'w', query: 'x' }], maxLines: 9 });
    await menuItem('#configBtn', 'Reset configuration');
    await answer('ok');
  });
  it('"Download configuration" saves logbuch.config.json', async () => {
    await menuItem('#configBtn', 'Download configuration');
    expect(downloads.at(-1)).toBe('logbuch.config.json');
  });
  it('documents: "Load configuration file" replaces the whole configuration (formats saved in the browser are gone)', async () => {
    h.config = { formats: [{ id: 'mine', patterns: ['^(?<msg>.*)$'] }] };
    let input: HTMLInputElement | null = null;
    const spy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) { input = this; });
    await menuItem('#configBtn', 'Load configuration file');
    spy.mockRestore();
    expect(input!.accept).toContain('.json');
    Object.defineProperty(input!, 'files', { value: [new File(['{"maxLines": 3}'], 'team.config.json')] });
    input!.dispatchEvent(new Event('change'));
    await flush();
    expect(h.config).toEqual({ maxLines: 3 });
    expect(lastMsg()!.text).toBe('Configuration loaded from team.config.json');
  });
});

describe('Paste a log', () => {
  it('Ctrl/⌘ V anywhere on the start page opens the pasted lines', async () => {
    paste('2024-01-01 10:00:00 INFO a\n2024-01-01 10:00:01 WARN b\n');
    await flush();
    expect($('#start').hidden).toBe(true);
    expect(viewer().hidden).toBe(false);
    expect($('#title').textContent).toBe('Pasted log');
    expect(document.title).toBe('Pasted log – Logbuch');
    expect(viewer().store.entries.map((e) => e.raw)).toEqual(['2024-01-01 10:00:00 INFO a', '2024-01-01 10:00:01 WARN b']);
    expect(h.recent.at(-1)).toMatchObject({ kind: 'paste', title: 'Pasted log' });
  });
  it('whitespace-only clipboard text is ignored', async () => {
    const n = h.recent.length;
    paste('   \n  ');
    await flush();
    expect(h.recent.length).toBe(n);
  });
  it('"Share ▾ Save session file…" downloads <title>.logbuch.json and says how to open it again', async () => {
    await menuItem('#shareBtn', 'Save session');
    expect(downloads.at(-1)).toBe('Pasted_log.logbuch.json');
    expect(lastMsg()!.text).toMatch(/^Session saved: Pasted_log\.logbuch\.json/);
  });
  it('UX-BUG (fixed): the session message names the menu item "Open a saved session…"', () => {
    expect(lastMsg()!.text).toContain('Open a saved session');
  });
  it('Share ▾ says what the other person gets with each item', () => {
    $('#shareBtn').click();
    const items = [...document.querySelectorAll('#menu [data-i]')].map((b) => b.textContent);
    $('#shareBtn').click();
    // Exports (lines, notes summary, interactive page) stay in the viewer (its honest export dialog works in VS Code too)
    expect(items).toEqual(['Copy link to this viewfilters & search – not the log', 'Save session file…log + notes, one file']);
  });
  it('"Copy link to this view" copies a link with the view', async () => {
    viewer().state = { query: 'WARN' };
    await menuItem('#shareBtn', 'Copy link');
    await flush();
    expect(clipboardText).toMatch(/#view=/);
  });
  it('UX-BUG (fixed): for a pasted log the share message does not talk about "the same file" and says how to share both', () => {
    expect(lastMsg()!.text).not.toMatch(/same file/);
    expect(lastMsg()!.text).toMatch(/Save session/);
  });
  it('the brand button goes to the start page and shows the recent logs', async () => {
    $('#home').click();
    await flush();
    expect($('#start').hidden).toBe(false);
    expect($('#recent').hidden).toBe(false);
  });
  it('UX-BUG (fixed): on the start page the bar does not show the title of the log that is still open – "← Back to …" does', () => {
    expect($('#title').textContent).toBe('');
    expect($('#back').textContent).toMatch(/Back to Pasted log/);
  });
  it('"← Back to …" brings the open log back', async () => {
    $('#back').click();
    expect($('#start').hidden).toBe(true);
    expect($('#title').textContent).toBe('Pasted log');
  });
});

describe('Open from URL – errors', () => {
  it('the URL dialog explains the cross-origin requirement and is prefilled with https://', async () => {
    await menuItem('#openBtn', 'Open from URL');
    expect($('#dlgBody').textContent).toMatch(/cross-origin/);
    expect($<HTMLInputElement>('#dlgField').value).toBe('https://');
  });
  it('UX-BUG (fixed): the URL dialog\'s button says "Open"', async () => {
    const labels = dialogButtons();
    await answer('');
    expect(labels).toContain('Open');
  });
  it('a 404 is reported with the status', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404, statusText: 'Not Found' });
    await menuItem('#openBtn', 'Open from URL');
    await answer('ok', `${location.origin}/nope.log`);
    await flush();
    expect(lastMsg()!.text).toBe(`Could not load ${location.origin}/nope.log: 404 Not Found`);
  });
  it('UX-BUG (fixed): after a failed URL the previous log stays on screen under its own name', () => {
    const title = $('#title').textContent;
    expect(title === 'nope.log' && viewer().store.entries.length > 0).toBe(false);
    expect(title).toBe('Pasted log');
    expect(document.title).toBe('Pasted log – Logbuch');
  });
  it('UX-BUG (fixed): after a failed URL the address bar has no ?src= of the failed log', () => {
    expect(new URL(location.href).searchParams.has('src')).toBe(false);
  });
  it('the failure is an error message with "Try again" and "Edit address"', () => {
    expect(lastMsg()!.kind).toBe('error');
    expect([...document.querySelectorAll('#msgActs button')].map((b) => b.textContent)).toEqual(['Try again', 'Edit address']);
  });
  it('UX-BUG (fixed): a network failure (typo, offline, DNS) is not blamed on CORS alone', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await menuItem('#openBtn', 'Open from URL');
    await answer('ok', 'https://logs.example.invalid/app.log');
    await flush();
    expect(lastMsg()!.text).toMatch(/offline|address|reach/i);
  });
  it('UX-BUG (fixed): a malformed address ("http://") is reported', async () => {
    const before = appMessages.length;
    // the error escapes as an unhandled rejection: catch it here so the test run itself stays clean
    const saved = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    const escaped: unknown[] = [];
    process.on('unhandledRejection', (e) => escaped.push(e));
    try {
      await menuItem('#openBtn', 'Open from URL');
      await answer('ok', 'http://');
      await flush(20);
    } finally {
      process.removeAllListeners('unhandledRejection');
      for (const l of saved) process.on('unhandledRejection', l as never);
    }
    expect(escaped).toEqual([]);
    expect(appMessages.length).toBeGreaterThan(before);
  });
  it('a URL log is linked with ?src= so the link opens it again', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, blob: async () => new Blob(['2024-01-01 a\n']) });
    await menuItem('#openBtn', 'Open from URL');
    await answer('ok', `${location.origin}/logs/app%20one.log`);
    await flush();
    expect($('#title').textContent).toBe('app one.log');
    expect(new URL(location.href).searchParams.get('src')).toBe(`${location.origin}/logs/app%20one.log`);
    expect(h.recent.at(-1)).toMatchObject({ kind: 'url', title: 'app one.log' });
  });
  it('"Open from URL" is prefilled with the current URL log, so a typo is easy to fix', async () => {
    await menuItem('#openBtn', 'Open from URL');
    expect($<HTMLInputElement>('#dlgField').value).toBe(`${location.origin}/logs/app%20one.log`);
    await answer('');
  });
});

describe('Live stream', () => {
  it('connects a WebSocket for ws:// and wss:// addresses, prefilled with wss://', async () => {
    await menuItem('#openBtn', 'Connect to a live stream');
    expect($<HTMLInputElement>('#dlgField').value).toBe('wss://');
    expect(dialogButtons()).toContain('Connect');
    await answer('ok', 'ws://localhost:9000/logs');
    expect(viewer().connected).toMatchObject({ kind: 'ws', url: 'ws://localhost:9000/logs' });
    // changed on purpose: the title is host and path; the full address is in the tooltip
    expect($('#title').textContent).toBe('localhost:9000/logs');
    expect($('#title').title).toBe('ws://localhost:9000/logs');
    expect(h.recent.at(-1)).toMatchObject({ id: 'c:ws://localhost:9000/logs', url: 'stream:ws://localhost:9000/logs' });
  });
  it('the bar keeps to the app\'s part of the stream (Stop); an empty stream explains itself', async () => {
    expect($('#live').hidden).toBe(false);
    expect($('#liveStop').getAttribute('aria-label')).toBe('Stop');
    // live state, Pause and Export are the viewer's – no second indicator in the bar
    expect(document.querySelector('#liveState, #livePause, #liveExport')).toBeNull();
    expect($('#waiting').hidden).toBe(false);
    expect($('#waitingText').textContent).toMatch(/Waiting for ws:\/\/localhost:9000\/logs/);
    h.sink!.status!('connecting');
    h.sink!.status!('open');
    expect($('#waitingText').textContent).toMatch(/^Connected to ws:\/\/localhost:9000\/logs – waiting for the first lines/);
    viewer().appendLines(['line 1', 'line 2']);
    await new Promise((r) => setTimeout(r, 1100));
    expect($('#waiting').hidden).toBe(true);
  });
  it('a lost connection is said out loud, and the gap after reconnecting', () => {
    h.sink!.status!('closed');
    expect(lastMsg()!.text).toBe('Connection lost – reconnecting…');
    h.sink!.status!('connecting');
    h.sink!.status!('open');
    expect(lastMsg()!.text).toMatch(/^Reconnected – lines sent between .* may be missing/);
  });
  it('going back to the start page keeps the stream running and says so on "← Back to …"', async () => {
    const d = viewer().disconnects;
    $('#home').click();
    expect(viewer().connected).not.toBeNull();
    expect(viewer().disconnects).toBe(d);
    expect($('#back').textContent).toMatch(/Back to localhost:9000\/logs.*● Live/);
    $('#back').click();
  });
  it('the app leaves exports to the viewer (no interception of its export event)', () => {
    const ev = new CustomEvent('logbuch:export', { cancelable: true, detail: { filename: 'logbuch-all-x.log', mime: 'text/plain', content: 'x\n', lines: 1 } });
    viewer().dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
  it('"Save snapshot as session…" during a stream says it is a snapshot that does not reconnect', async () => {
    await menuItem('#shareBtn', 'Save snapshot as session');
    expect(downloads.at(-1)).toBe('localhost_9000_logs.logbuch.json');
    expect(lastMsg()!.text).toMatch(/^Saved a snapshot of 2 lines as localhost_9000_logs\.logbuch\.json \(the stream is still running\)\. Reopening it shows these lines – it doesn't reconnect\./);
  });
  it('Stop ends the stream, keeps the lines and offers Reconnect', () => {
    const d = viewer().disconnects;
    $('#liveStop').click();
    expect(viewer().disconnects).toBe(d + 1);
    expect($('#liveStop').getAttribute('aria-label')).toBe('Reconnect');
    expect(lastMsg()!.text).toBe('Stopped the stream – 2 lines stay and can be exported.');
  });
  it('after five failed attempts the app stops retrying and offers Retry / Edit address', () => {
    $('#liveStop').click(); // Reconnect
    expect($('#liveStop').getAttribute('aria-label')).toBe('Stop');
    for (let i = 0; i < 5; i++) { h.sink!.status!('connecting'); h.sink!.status!('error'); h.sink!.status!('closed'); }
    expect($('#liveStop').getAttribute('aria-label')).toBe('Reconnect');
    expect(lastMsg()!.text).toMatch(/^Can't reach localhost:9000\/logs – gave up after 5 attempts/);
    expect([...document.querySelectorAll('#msgActs button')].map((b) => b.textContent)).toEqual(['Retry', 'Edit address']);
  });
  it('UX-BUG (fixed): an address without ws:// or https:// is not silently treated as Server-Sent Events', async () => {
    const before = appMessages.length;
    await menuItem('#openBtn', 'Connect to a live stream');
    await answer('ok', 'localhost:5287/fake/ws');
    expect(appMessages.length).toBeGreaterThan(before);
    expect(dlg().open).toBe(true); // asked again, with the reason in the dialog
    expect($('#dlgMsg').textContent).toMatch(/no scheme.*ws:\/\/localhost:5287\/fake\/ws/);
    await answer('');
  });
  it('a stream is listed in recent logs as a live stream (📡)', async () => {
    $('#home').click();
    await flush();
    const row = [...document.querySelectorAll('#recentList .rec')].find((b) => b.textContent!.includes('localhost:9000/logs'))!;
    expect(row.textContent).toContain('📡');
    expect(row.textContent).toContain('live stream');
    $('#back').click();
  });
});

describe('Open files / drop / sessions', () => {
  it('dropped files are merged, titled "a + b" and remembered by name', async () => {
    drop([new File(['2024-01-01 a\n'], 'app.log'), new File(['2024-01-01 b\n'], 'app.log.1')]);
    await flush();
    expect($('#title').textContent).toBe('app.log + app.log.1');
    expect(h.recent.at(-1)).toMatchObject({ id: 'f:app.log|app.log.1', kind: 'files' });
    expect(($('.follow') as HTMLElement).hidden).toBe(true); // no handle, no follow
  });
  it('a dropped .logbuch.json opens as a session with its title', async () => {
    const s = { type: 'logbuch-session', version: 1, title: 'Incident 42', savedAt: '', state: { query: 'x' }, sources: [{ name: 'a.log', text: 'l1\nl2\n' }] };
    drop([new File([JSON.stringify(s)], 'incident.logbuch.json')]);
    await flush();
    expect($('#title').textContent).toBe('Incident 42');
    expect(viewer().state).toEqual({ query: 'x' });
  });
  it('UX-BUG (fixed): a broken session file is reported as "… is not a Logbuch session file"', async () => {
    drop([new File(['{"hello":1}'], 'other.logbuch.json')]);
    await flush();
    expect(lastMsg()!.text).toMatch(/is not a Logbuch session/);
  });
  it('UX-BUG (fixed): session file names keep non-Latin titles ("日志.log" → "日志.log.logbuch.json")', async () => {
    drop([new File(['a\n'], '日志.log')]);
    await flush();
    await menuItem('#shareBtn', 'Save session');
    expect(downloads.at(-1)).toBe('日志.log.logbuch.json');
  });
});

describe('Recent logs', () => {
  it('lists the logs with size and age; a log too large to keep says to choose the file again', async () => {
    h.recent.length = 0;
    h.recent.push({ id: 'f:huge.log', title: 'huge.log', kind: 'files', openedAt: Date.now(), size: 31 * 1024 * 1024 });
    h.recent.push({ id: 'p:1', title: 'Pasted log', kind: 'paste', openedAt: Date.now() - 1000, size: 23, text: 'a' });
    h.recent.push({ id: 'p:2', title: 'Pasted log', kind: 'paste', openedAt: Date.now() - 2000, size: 81, text: 'b' });
    $('#home').click();
    await flush();
    const rows = [...document.querySelectorAll('#recentList .rec')].map((b) => b.textContent!.replace(/\s+/g, ' ').trim());
    expect(rows[0]).toMatch(/huge\.log 31\.0 MB · just now · choose the file again to reopen/);
  });
  it('UX-BUG (fixed): several pasted logs are told apart by their first line', () => {
    const names = [...document.querySelectorAll('#recentList .nm')].map((n) => n.textContent);
    expect(new Set(names).size).toBe(names.length);
  });
  it('each entry can be forgotten; the ✕ says that filters, bookmarks and notes go too', () => {
    const x = document.querySelector<HTMLElement>('#recentList .x')!;
    expect(x.title).toMatch(/filters, bookmarks and notes/);
  });
  it('UX-BUG (fixed): clicking a log that was too large to keep answers visibly on the start page, with "Choose file…"', async () => {
    document.querySelector<HTMLElement>('#recentList [data-id="f:huge.log"]')!.click();
    await flush();
    expect($('#start').hidden).toBe(false);
    expect(visibleMsg()).toMatch(/huge\.log” was too big to keep in this browser/);
    expect($('#msgActs').textContent).toBe('Choose file…');
  });
  it('UX-BUG (fixed): "Forget all" confirms with "Forget all"', async () => {
    $('#forgetAll').click();
    const labels = dialogButtons();
    await answer('');
    expect(labels).toContain('Forget all');
  });
  it('"Forget all" asks first and keeps the configuration', async () => {
    $('#forgetAll').click();
    expect($('#dlgBody').textContent).toMatch(/The configuration stays/);
    await answer('ok');
    expect(h.recent).toEqual([]);
    expect($('#recent').hidden).toBe(true);
  });
});
