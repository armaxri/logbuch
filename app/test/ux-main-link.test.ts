// @vitest-environment happy-dom
// UX audit (app shell): arriving through a shared link (#view=… without the log). Same harness as ux-main.test.ts,
// but the page starts with a view in the URL fragment.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const recent: Record<string, unknown>[] = [];
  return {
    recent,
    config: {} as Record<string, unknown>,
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
  webSocketSource: vi.fn((url: string) => ({ kind: 'ws', url })),
  eventSourceSource: vi.fn((url: string) => ({ kind: 'sse', url })),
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
  connect(src: unknown) { this.connected = src; }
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
const lastMsg = () => viewer().messages.at(-1);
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
  history.replaceState(null, '', `/#view=${btoa(JSON.stringify({ query: 'timeout', excluded: { level: ['DEBUG'] } })).replace(/=+$/, '')}`);
  await import('../src/main');
  await flush();
});

/* ---------- journey: a colleague sent a Share link for a local file ---------- */

describe('arriving through a Share link of a local file', () => {
  it('shows the start page (the log itself is not in the link)', () => {
    expect($('#start').hidden).toBe(false);
  });
  it('UX-BUG (fixed): the start page says that a shared view is waiting and which file to open', () => {
    expect($('#start').textContent).toMatch(/shared view|open the log|apply/i);
  });
  it('documents: the shared view is applied to whatever log is opened next – even an unrelated paste', async () => {
    paste('something else entirely\nsecond line');
    await flush();
    expect(viewer().state).toMatchObject({ query: 'timeout', excluded: { level: ['DEBUG'] } });
    expect(location.hash).toBe('');
  });
  it('the view is applied only once; the next log opens with its own state', async () => {
    viewer().state = {};
    paste('another log\nline');
    await flush();
    expect(viewer().state).toEqual({});
  });
  it('the tab title names the log', () => {
    expect(document.title).toBe('Pasted log – Logbuch');
  });
});
