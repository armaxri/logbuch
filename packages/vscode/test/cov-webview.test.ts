// @vitest-environment happy-dom
/**
 * The webview script (src/webview.ts) with one viewer: how it wires the viewer to the extension host and what it does
 * with each host message. The viewer is a stub that records calls; `acquireVsCodeApi` records posted messages.
 * The script is a singleton (it runs on import), so the tests share one page and run in order.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@logbuch/web', () => ({}));

type Sink = { lines(l: string[]): void; text(c: string): void; status?(s: string, d?: unknown): void };
class StubViewer extends HTMLElement {
  calls: [string, ...unknown[]][] = [];
  store = { maxLines: 1000, dropped: 0 };
  following = false;
  configError = '';
  stopSource: (() => void) | null = null;
  sink: Sink | null = null;
  liveLines: string[] = [];
  liveStatus: [string, unknown][] = [];
  private rec(name: string, ...a: unknown[]) { this.calls.push([name, ...a]); }
  named(name: string) { return this.calls.filter((c) => c[0] === name).map((c) => c.slice(1)); }
  setConfig(c: unknown) { this.rec('setConfig', c); return this.configError; }
  setTimeZone(z: string) { this.rec('setTimeZone', z); }
  showMessage(t: string, ms?: number) { this.rec('showMessage', t, ms); }
  async load(l: unknown, origin?: string) { this.rec('load', l, origin); }
  loadSources(s: unknown) { this.rec('loadSources', s); }
  appendLines(l: string[], origin?: string) { this.rec('appendLines', l, origin); }
  setState(s: unknown) { this.rec('setState', s); }
  async compareWith(text: string, name: string) { this.rec('compareWith', text, name); }
  connect(src: { start(s: Sink): () => void }) {
    this.rec('connect');
    this.stopSource = src.start({ lines: (l) => this.liveLines.push(...l), text: () => {}, status: (s, d) => this.liveStatus.push([s, d]) });
  }
  export(kind: string, scope: string, o?: unknown) { this.rec('export', kind, scope, o); }
  showExportDialog(kind?: string) { this.rec('showExportDialog', kind); }
  focusSearch() { this.rec('focusSearch'); }
  jumpLevel(l: string, d: number) { this.rec('jumpLevel', l, d); }
  goTo(t: string) { this.rec('goTo', t); return t === 'bad' ? 'Not a line or time: bad' : ''; }
  async goToPrompt() { this.rec('goToPrompt'); }
  setFollow() { this.following = !this.following; this.rec('setFollow'); }
  formatStudio() { this.rec('formatStudio'); }
}
customElements.define('logbuch-viewer', StubViewer);

const posted: Record<string, unknown>[] = [];
const vsState: unknown[] = [];
(globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
  postMessage: (m: Record<string, unknown>) => posted.push(m),
  getState: () => undefined,
  setState: (s: unknown) => vsState.push(s),
});

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
const host = (data: unknown) => window.dispatchEvent(new MessageEvent('message', { data }));
const fire = (type: string, detail?: unknown) => { const ev = new CustomEvent(type, { detail, cancelable: true }); viewer.dispatchEvent(ev); return ev; };
const lastPosted = () => posted.at(-1);
let viewer: StubViewer;

beforeAll(async () => {
  document.body.className = 'vscode-dark';
  document.body.dataset.restore = '{"uri":"file:///tmp/a.log"}';
  document.body.dataset.bundle = 'https://bundle/logbuch.js';
  document.body.innerHTML = '<logbuch-viewer></logbuch-viewer>';
  viewer = document.querySelector('logbuch-viewer') as StubViewer;
  await import('../src/webview');
});

describe('start-up', () => {
  it('remembers what is needed to restore the panel and tells the host it is ready', () => {
    expect(vsState).toEqual([{ restore: { uri: 'file:///tmp/a.log' } }]);
    expect(posted).toEqual([{ type: 'ready' }]);
  });

  it('sets the viewer up for VS Code: no own details, no theme toggle, host notifications, page bundle, config file', () => {
    expect(viewer.getAttribute('detail')).toBe('none');
    expect(viewer.hasAttribute('no-theme-toggle')).toBe(true);
    expect(viewer.getAttribute('theme')).toBe('dark');
    expect(viewer.getAttribute('notify')).toBe('host');
    expect(viewer.getAttribute('page-bundle')).toBe('https://bundle/logbuch.js');
    expect(viewer.getAttribute('config-save')).toBe('logbuch.config.json');
  });

  it('follows the VS Code theme when the body class changes', async () => {
    document.body.className = 'vscode-light';
    await flush();
    expect(viewer.getAttribute('theme')).toBe('light');
    document.body.className = 'vscode-high-contrast-light';
    await flush();
    expect(viewer.getAttribute('theme')).toBe('light');
    document.body.className = 'vscode-high-contrast';
    await flush();
    expect(viewer.getAttribute('theme')).toBe('dark');
  });

  it("suppresses VS Code's own context menu on the page", () => {
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});

describe('viewer events go to the host', () => {
  it('open source, pick compare / files, state, save view / format / config, watch', () => {
    posted.length = 0;
    fire('logbuch:open-source', { file: 'src/a.c', line: 3 });
    const pc = fire('logbuch:pick-compare');
    const pf = fire('logbuch:pick-files');
    fire('logbuch:state', { query: 'level:error' });
    fire('logbuch:save-view', { view: { name: 'v' } });
    fire('logbuch:save-format', { format: { id: 'f' }, deleted: false });
    fire('logbuch:save-config', { kind: 'watch', item: { name: 'w' } });
    fire('logbuch:watch', { watch: { name: 'Disk', threshold: 5 }, line: 'disk full', notify: true, ratePerMinute: 7 });
    expect(pc.defaultPrevented && pf.defaultPrevented).toBe(true);
    expect(posted).toEqual([
      { type: 'openSource', file: 'src/a.c', line: 3 },
      { type: 'pickCompare' },
      { type: 'pickFiles' },
      { type: 'state', state: { query: 'level:error' } },
      { type: 'saveView', view: { name: 'v' } },
      { type: 'saveFormat', format: { id: 'f' }, deleted: false },
      { type: 'saveConfig', kind: 'watch', item: { name: 'w' } },
      { type: 'watch', name: 'Disk', notify: true, line: 'disk full', rate: 7, threshold: 5 },
    ]);
  });

  it('exports go to the host with the number of lines that are not in the content', () => {
    posted.length = 0;
    viewer.store.dropped = 4;
    const ev = fire('logbuch:export', { filename: 'x.log', content: 'a\nb', lines: 2, redacted: undefined });
    expect(ev.defaultPrevented).toBe(true);
    expect(lastPosted()).toEqual({ type: 'export', filename: 'x.log', content: 'a\nb', lines: 2, redacted: false, dropped: 4, maxLines: 1000 });
    viewer.store.dropped = 0;
  });

  it('details go to the host only in "panel" mode', () => {
    posted.length = 0;
    fire('logbuch:detail', { line: 1 });
    expect(posted).toEqual([{ type: 'detail', detail: { line: 1 } }]);
    host({ type: 'config', config: {}, details: 'off' });
    posted.length = 0;
    fire('logbuch:detail', { line: 2 });
    expect(posted).toEqual([]);
  });
});

describe('host messages', () => {
  it('config: applies config and time zone; "editor" details show the viewer\'s own panel; problems are reported once', () => {
    posted.length = 0;
    viewer.configError = 'invalid regex (';
    host({ type: 'config', config: { maxLines: 5 }, timeZone: 'Europe/Berlin', details: 'editor', errors: ['bad json', 'invalid regex ('] });
    expect(viewer.named('setConfig').at(-1)).toEqual([{ maxLines: 5 }]);
    expect(viewer.named('setTimeZone').at(-1)).toEqual(['Europe/Berlin']);
    expect(viewer.getAttribute('detail')).toBe('panel');
    expect(posted).toEqual([{ type: 'configError', message: 'bad json; invalid regex (' }]);
    viewer.configError = '';
    posted.length = 0;
    host({ type: 'config', config: {} });
    expect(posted).toEqual([]);
    expect(viewer.getAttribute('detail')).toBe('none'); // default mode is "panel": the VS Code panel shows details
  });

  it('state: restores a saved state; null is ignored', () => {
    host({ type: 'state', state: null });
    host({ type: 'state', state: { query: 'x' } });
    expect(viewer.named('setState')).toEqual([[{ query: 'x' }]]);
  });

  it('load: chunks are collected until done; a large file says how many lines were not read', async () => {
    host({ type: 'load', lines: ['a', 'b'], first: true, done: false, skipped: 2500 });
    host({ type: 'load', lines: ['c'], first: false, done: false });
    host({ type: 'load', lines: ['d'], first: false, done: true });
    await flush();
    expect(viewer.named('load').at(-1)).toEqual([['a', 'b', 'c', 'd'], undefined]);
    expect(viewer.named('showMessage').at(-1)).toEqual(['Large file: showing the last 1,000 lines – 2,500 earlier lines were not read. Raise maxLines in logbuch.config.json to keep more.', 12000]);
    // exports now count the lines that were not read
    fire('logbuch:export', { filename: 'x', content: '', lines: 0 });
    expect(lastPosted()).toMatchObject({ dropped: 2500 });

    const msgs = viewer.named('showMessage').length;
    host({ type: 'load', lines: ['e'], first: true, done: true });
    await flush();
    expect(viewer.named('load').at(-1)).toEqual([['e'], undefined]);
    expect(viewer.named('showMessage')).toHaveLength(msgs);
    fire('logbuch:export', { filename: 'x', content: '', lines: 0 });
    expect(lastPosted()).toMatchObject({ dropped: 0 });
  });

  it('loadSources: several files into the one viewer', () => {
    host({ type: 'loadSources', sources: [{ name: 'a', text: '1' }], skipped: 10 });
    expect(viewer.named('loadSources').at(-1)).toEqual([[{ name: 'a', text: '1' }]]);
    expect(viewer.named('showMessage').at(-1)![0]).toContain('10 earlier lines were not read');
  });

  it('loadSplit is ignored without a split view', () => {
    const n = viewer.calls.length;
    host({ type: 'loadSplit', sources: [{ name: 'a', text: '1' }] });
    expect(viewer.calls).toHaveLength(n);
  });

  it('append: lines go to the viewer with their origin', () => {
    host({ type: 'append', lines: ['x'], origin: 'b.log' });
    expect(viewer.named('appendLines').at(-1)).toEqual([['x'], 'b.log']);
  });

  it('live: the first status connects a source; live lines and statuses go through it; stopping tells the host', () => {
    host({ type: 'live', status: 'closed', target: 'ws://h' });
    expect(viewer.named('connect')).toHaveLength(0); // nothing to close yet

    host({ type: 'live', status: 'connecting', target: 'ws://h' });
    host({ type: 'live', status: 'open', target: 'ws://h' });
    expect(viewer.named('connect')).toHaveLength(1);
    host({ type: 'append', lines: ['l1', 'l2'], live: true });
    expect(viewer.liveLines).toEqual(['l1', 'l2']);
    host({ type: 'live', status: 'error', detail: 'ECONNREFUSED', target: 'ws://h' });
    expect(viewer.liveStatus).toEqual([['connecting', undefined], ['open', undefined], ['error', 'ECONNREFUSED']]);
    expect(viewer.named('showMessage').at(-1)).toEqual(['ws://h: ECONNREFUSED', undefined]);
    host({ type: 'live', status: 'error', target: 'ws://h' });
    expect(viewer.named('showMessage').at(-1)).toEqual(['ws://h: ECONNREFUSED', undefined]);

    posted.length = 0;
    viewer.stopSource!();
    expect(posted).toEqual([{ type: 'liveStop' }]);
    // after the stream stopped, "live" lines are ordinary appends
    host({ type: 'append', lines: ['late'], live: true });
    expect(viewer.named('appendLines').at(-1)).toEqual([['late'], undefined]);
  });

  it('compare and error', async () => {
    host({ type: 'compare', name: 'other.log', text: 'o' });
    host({ type: 'error', message: 'cannot read file' });
    await flush();
    expect(viewer.named('compareWith').at(-1)).toEqual(['o', 'other.log']);
    expect(viewer.named('load').at(-1)).toEqual([['Logbuch: cannot read file'], undefined]);
  });

  it('commands from the palette run on the viewer', () => {
    const cmd = (name: string, extra: object = {}) => host({ type: 'command', name, ...extra });
    cmd('exportVisible');
    cmd('export', { kind: 'csv', scope: 'all', redact: true });
    cmd('export');
    cmd('sharePage');
    cmd('focusSearch');
    cmd('nextError');
    cmd('previousError');
    cmd('goTo', { text: '120' });
    cmd('goTo', { text: 'bad' });
    cmd('goTo');
    cmd('toggleFollow');
    cmd('toggleFollow');
    cmd('formatStudio');
    cmd('unknown');
    expect(viewer.named('export')).toEqual([['raw', 'visible', undefined], ['csv', 'all', { redact: true }], ['raw', 'visible', { redact: false }]]);
    expect(viewer.named('showExportDialog')).toEqual([['page']]);
    expect(viewer.named('focusSearch')).toHaveLength(1);
    expect(viewer.named('jumpLevel')).toEqual([['error', 1], ['error', -1]]);
    expect(viewer.named('goTo')).toEqual([['120'], ['bad']]);
    expect(viewer.named('goToPrompt')).toHaveLength(1);
    expect(viewer.named('formatStudio')).toHaveLength(1);
    const shown = viewer.named('showMessage').slice(-3).map((m) => m[0]);
    expect(shown).toEqual(['Not a line or time: bad', 'Following the end of the log', 'Not following']);
  });
});
