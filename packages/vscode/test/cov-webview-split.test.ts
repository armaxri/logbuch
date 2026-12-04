// @vitest-environment happy-dom
/**
 * The webview script (src/webview.ts) in side-by-side mode: one `<logbuch-split>` with a viewer per file.
 * Panes are wired like the single viewer, messages carry the pane name, commands act on the focused pane.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@logbuch/web', () => ({}));

class StubViewer extends HTMLElement {
  calls: [string, ...unknown[]][] = [];
  store = { maxLines: 500, dropped: 1 };
  following = false;
  named(name: string) { return this.calls.filter((c) => c[0] === name).map((c) => c.slice(1)); }
  setConfig(c: unknown) { this.calls.push(['setConfig', c]); return ''; }
  setTimeZone(z: string) { this.calls.push(['setTimeZone', z]); }
  showMessage(t: string) { this.calls.push(['showMessage', t]); }
  async load(l: unknown, origin?: string) { this.calls.push(['load', l, origin]); }
  appendLines(l: string[], origin?: string) { this.calls.push(['appendLines', l, origin]); }
  setState(s: unknown) { this.calls.push(['setState', s]); }
  async compareWith(text: string, name: string) { this.calls.push(['compareWith', text, name]); }
  focusSearch() { this.calls.push(['focusSearch']); }
}
customElements.define('logbuch-viewer', StubViewer);

class StubSplit extends HTMLElement {
  panes = new Map<string, StubViewer>();
  addOpts: unknown[] = [];
  get names() { return [...this.panes.keys()]; }
  viewer(n: string) { return this.panes.get(n); }
  addPane(name: string, opts: unknown) {
    this.addOpts.push(opts);
    const v = document.createElement('logbuch-viewer') as StubViewer;
    this.append(v);
    this.panes.set(name, v);
    return v;
  }
  removePane(name: string) { this.panes.get(name)?.remove(); this.panes.delete(name); }
}
customElements.define('logbuch-split', StubSplit);

const posted: Record<string, unknown>[] = [];
const vsState: unknown[] = [];
(globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
  postMessage: (m: Record<string, unknown>) => posted.push(m),
  getState: () => undefined,
  setState: (s: unknown) => vsState.push(s),
});

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
const host = (data: unknown) => window.dispatchEvent(new MessageEvent('message', { data }));
let split: StubSplit;
const pane = (n: string) => split.viewer(n)!;

beforeAll(async () => {
  document.body.className = 'vscode-light';
  document.body.dataset.restore = '{not json';
  document.body.innerHTML = '<logbuch-split></logbuch-split>';
  split = document.querySelector('logbuch-split') as StubSplit;
  await import('../src/webview');
});

describe('side by side', () => {
  it('a broken restore payload is ignored; the split follows the theme; the host hears "ready"', () => {
    expect(vsState).toEqual([]);
    expect(split.getAttribute('theme')).toBe('light');
    expect(posted).toEqual([{ type: 'ready' }]);
  });

  it('commands before any pane exists do nothing; single-viewer messages are ignored', () => {
    host({ type: 'command', name: 'focusSearch' });
    host({ type: 'live', status: 'open', target: 'ws://x' });
    host({ type: 'loadSources', sources: [] });
    host({ type: 'load', lines: ['x'], first: true, done: true });
    expect(split.names).toEqual([]);
  });

  it('loadSplit: one wired pane per file with the last config, loaded under its name; a large file says so', async () => {
    host({ type: 'config', config: { maxLines: 500 }, timeZone: 'UTC' });
    host({ type: 'loadSplit', sources: [{ name: 'a.log', text: 'A' }, { name: 'b.log', text: 'B' }], skipped: 42 });
    await flush();
    expect(split.names).toEqual(['a.log', 'b.log']);
    expect(split.addOpts[0]).toEqual({ attributes: { detail: 'none' } });
    for (const [n, t] of [['a.log', 'A'], ['b.log', 'B']]) {
      expect(pane(n).named('setConfig')).toEqual([[{ maxLines: 500 }]]);
      expect(pane(n).named('setTimeZone')).toEqual([['UTC']]);
      expect(pane(n).named('load')).toEqual([[t, n]]);
      expect(pane(n).getAttribute('theme')).toBe('light');
      expect(pane(n).getAttribute('notify')).toBe('host');
    }
    expect(pane('a.log').named('showMessage')[0][0]).toContain('42 earlier lines were not read');
    expect(pane('b.log').named('showMessage')).toEqual([]);
  });

  it('events from a pane carry its name', () => {
    posted.length = 0;
    pane('b.log').dispatchEvent(new CustomEvent('logbuch:open-source', { detail: { file: 'x.c', line: 1 } }));
    const ev = new CustomEvent('logbuch:export', { detail: { filename: 'b.csv', content: 'c', lines: 1, redacted: true }, cancelable: true });
    pane('b.log').dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(posted).toEqual([
      { type: 'openSource', file: 'x.c', line: 1, pane: 'b.log' },
      { type: 'export', filename: 'b.csv', content: 'c', lines: 1, redacted: true, dropped: expect.any(Number), maxLines: 500, pane: 'b.log' },
    ]);
  });

  // BUG: the host sends one `skipped` total for all files of a split (extension.ts: files.reduce(…skipped)), and the
  // webview keeps it in one page-wide `skippedOnLoad`. So every pane's export claims the lines that were not read from
  // the large file (here: b.log, read in full, reports 1 + 42 dropped lines), and the "Large file" message always lands
  // in the first pane, whichever file was large.
  it('an export from a pane counts only the lines missing from that pane', () => {
    posted.length = 0;
    pane('b.log').dispatchEvent(new CustomEvent('logbuch:export', { detail: { filename: 'b.csv', content: 'c', lines: 1 }, cancelable: true }));
    expect(posted[0]).toMatchObject({ dropped: 1 });
  });

  it('state, append and compare address a pane by name', async () => {
    host({ type: 'state', state: { q: 1 }, pane: 'b.log' });
    host({ type: 'state', state: { q: 2 } }); // no pane: nobody
    host({ type: 'append', lines: ['n'], origin: 'a.log' });
    host({ type: 'compare', name: 'c.log', text: 'C', pane: 'a.log' });
    await flush();
    expect(pane('b.log').named('setState')).toEqual([[{ q: 1 }]]);
    expect(pane('a.log').named('setState')).toEqual([]);
    expect(pane('a.log').named('appendLines')).toEqual([[['n'], undefined]]);
    expect(pane('a.log').named('compareWith')).toEqual([['C', 'c.log']]);
  });

  it('commands act on the pane that had the focus last (the first one before that), or on a named pane', () => {
    host({ type: 'command', name: 'focusSearch' });
    expect(pane('a.log').named('focusSearch')).toHaveLength(1);
    pane('b.log').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    host({ type: 'command', name: 'focusSearch' });
    expect(pane('b.log').named('focusSearch')).toHaveLength(1);
    host({ type: 'command', name: 'focusSearch', pane: 'a.log' });
    expect(pane('a.log').named('focusSearch')).toHaveLength(2);
    host({ type: 'command', name: 'focusSearch', pane: 'gone.log' });
    expect(pane('a.log').named('focusSearch')).toHaveLength(2);
  });

  it('a new loadSplit replaces the panes; the theme follows the body class in every pane; errors go to the first pane', async () => {
    const oldA = pane('a.log');
    host({ type: 'loadSplit', sources: [{ name: 'c.log', text: 'C' }] });
    await flush();
    expect(split.names).toEqual(['c.log']);
    expect(oldA.isConnected).toBe(false);
    document.body.className = 'vscode-dark';
    await flush();
    expect(pane('c.log').getAttribute('theme')).toBe('dark');
    expect(split.getAttribute('theme')).toBe('dark');
    host({ type: 'error', message: 'oops' });
    await flush();
    expect(pane('c.log').named('load').at(-1)).toEqual([['Logbuch: oops'], undefined]);
  });
});
