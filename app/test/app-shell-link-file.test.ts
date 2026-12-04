// @vitest-environment happy-dom
// App shell: a Share link of a local file names the file (`&file=` in the fragment). The start page says which file
// to open, and the view is applied only to that file – not to an unrelated paste.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/storage', () => ({
  KEEP_BYTES: 30 * 1024 * 1024,
  listRecent: async () => [], saveRecent: async () => undefined, removeRecent: async () => {}, clearRecent: async () => {},
  filesId: (files: { name: string }[]) => 'f:' + files.map((f) => f.name).sort().join('|'),
  loadConfig: () => ({}), storeConfig: () => {}, configBackup: () => null,
}));
vi.mock('@logbuch/web', () => ({ webSocketSource: vi.fn(), eventSourceSource: vi.fn() }));

class StubViewer extends HTMLElement {
  store = { entries: [] as { raw: string; fields: Record<string, string> }[], maxLines: 200_000 };
  state: Record<string, unknown> = {};
  setConfig() { return ''; }
  disconnect() {}
  async load(text: string | string[]) { this.store.entries = (Array.isArray(text) ? text : text.split('\n')).map((raw) => ({ raw, fields: {} })); }
  async loadFiles(files: File[]) { this.store.entries = files.map((f) => ({ raw: f.name, fields: {} })); }
  getState() { return this.state; }
  setState(s: Record<string, unknown>) { this.state = s; }
}
customElements.define('logbuch-viewer', StubViewer);

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const viewer = () => $<StubViewer>('logbuch-viewer');
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const messages: string[] = [];

beforeAll(async () => {
  const html = readFileSync(join(process.cwd(), 'app/index.html'), 'utf8');
  document.body.innerHTML = html.replace(/^[\s\S]*<body>/, '').replace(/<script[\s\S]*$/, '');
  document.addEventListener('logbuch-app:message', (ev) => messages.push((ev as CustomEvent<{ text: string }>).detail.text));
  history.replaceState(null, '', `/#view=${btoa(JSON.stringify({ query: 'timeout' })).replace(/=+$/, '')}&file=app.log`);
  await import('../src/main');
  await flush();
});

describe('a shared view of a local file', () => {
  it('the start page says a shared view is waiting, what it holds and which file to open', () => {
    const note = $('#startNotes').textContent!.replace(/\s+/g, ' ');
    expect(note).toMatch(/A shared view is waiting: search “timeout”\. Open app\.log to apply it\./);
    expect($('#pvOpen').textContent).toBe('Open file…');
  });
  it('an unrelated paste does not take the view', async () => {
    const ev = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    Object.defineProperty(ev, 'clipboardData', { value: { getData: () => 'other\nlines' } });
    document.body.dispatchEvent(ev);
    await flush();
    expect(viewer().state).toEqual({});
  });
  it('opening app.log applies it and says so', async () => {
    const ev = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: { files: [new File(['x\n'], 'app.log')], items: [], types: ['Files'] } });
    document.dispatchEvent(ev);
    await flush();
    expect(viewer().state).toEqual({ query: 'timeout' });
    expect(messages.at(-1)).toBe('Applied the shared view: search “timeout”');
    expect(location.hash).toBe('');
  });
});
