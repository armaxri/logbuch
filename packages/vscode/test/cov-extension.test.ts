/**
 * Extension host paths not covered elsewhere: side-by-side panels (per-pane state), "open source file" from a log line,
 * resetting remembered state, restoring a stream panel, decoder modules from the configuration, rotated logs without
 * parts, toggling an untitled document back, and a recording that cannot be written.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock, context, openEditor, window, workspace, Uri, type MockPanel } from './vscode-mock';
import { activate } from '../src/extension';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = f(); if (v) return v; if (Date.now() > end) throw new Error('timeout'); await wait(20); }
}
const ofType = (p: MockPanel, type: string) => p.messages.filter((m) => m.type === type);
const notices = (kind: string) => mock.notices.filter((n) => n[0] === kind);

let dir: string;
let ctx: ReturnType<typeof context>;
const orig = { findFiles: workspace.findFiles, showTextDocument: window.showTextDocument, showSaveDialog: window.showSaveDialog };
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logbuch-cov-'));
  mock.reset(dir);
  ctx = context();
  activate(ctx as never);
});
afterEach(() => {
  for (const p of mock.panels) p.dispose();
  Object.assign(workspace, { findFiles: orig.findFiles });
  Object.assign(window, { showTextDocument: orig.showTextDocument, showSaveDialog: orig.showSaveDialog });
  fs.rmSync(dir, { recursive: true, force: true });
});
const logFile = (name = 'a.log', text = 'one\ntwo\n') => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };

describe('side by side', () => {
  it('opens a split panel, loads one pane per file and remembers each pane\'s state under its own file', async () => {
    const a = Uri.file(logFile('a.log', 'a1\n')), b = Uri.file(logFile('b.log', 'b1\nb2\n'));
    await mock.commands['logbuch.openSideBySide'](undefined, [a, b]);
    const panel = mock.panels.at(-1)!;
    expect(panel.title).toBe('⚓ a.log | b.log');
    expect(panel.webview.html).toContain('logbuch-split');
    await ctx.workspaceState.update(`logbuch.state:${b.toString()}`, { query: 'remembered' });
    await panel.send({ type: 'ready' });
    const split = ofType(panel, 'loadSplit')[0];
    expect(split.sources.map((s: { name: string; text: string }) => [s.name, s.text])).toEqual([['a.log', 'a1\n'], ['b.log', 'b1\nb2\n']]);
    // no viewer-wide state in split mode: one per pane, after the panes exist
    expect(ofType(panel, 'state')).toEqual([
      { type: 'state', pane: 'a.log', state: null },
      { type: 'state', pane: 'b.log', state: { query: 'remembered' } },
    ]);
    await panel.send({ type: 'state', pane: 'a.log', state: { query: 'level:error' } });
    expect(ctx.workspaceState.get(`logbuch.state:${a.toString()}`)).toEqual({ query: 'level:error' });
    // a message without a known pane goes to the state of the whole panel
    await panel.send({ type: 'state', pane: 'nope.log', state: { x: 1 } });
    expect(ctx.workspaceState.get(`logbuch.state:${a.toString()}|${b.toString()}`)).toEqual({ x: 1 });
  });

  it('asks for the files when none are given; cancelling opens nothing', async () => {
    const a = logFile('a.log'), b = logFile('b.log');
    mock.openDialog.push(undefined);
    await mock.commands['logbuch.openSideBySide']();
    expect(mock.panels).toHaveLength(0);
    mock.openDialog.push([Uri.file(a), Uri.file(b)]);
    await mock.commands['logbuch.openSideBySide'](Uri.file(a), [Uri.file(a)]);
    expect(mock.panels.at(-1)!.title).toBe('⚓ a.log | b.log');
  });

  it('the side-by-side serializer opens the files again', async () => {
    const a = logFile('a.log'), b = logFile('b.log');
    const panel = window.createWebviewPanel('logbuch.viewer.split', 'restored') as unknown as MockPanel;
    await mock.serializers['logbuch.viewer.split'].deserializeWebviewPanel(panel, { restore: { uris: [Uri.file(a).toString(), Uri.file(b).toString()] } });
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'loadSplit')[0].sources.map((s: { name: string }) => s.name)).toEqual(['a.log', 'b.log']);
  });
});

describe('open the source file of a log line', () => {
  let shown: { uri: Uri; editor: { selection?: unknown; revealed?: unknown } }[];
  const hitsFor = (...files: string[]) => {
    const searches: unknown[] = [];
    Object.assign(workspace, { findFiles: async (include: unknown) => { searches.push(include); return files.map((f) => Uri.file(path.join(dir, f))); } });
    return searches;
  };
  beforeEach(() => {
    shown = [];
    Object.assign(window, {
      showTextDocument: async (uri: Uri) => { const editor = { selection: undefined as unknown, revealed: undefined as unknown, revealRange(r: unknown) { editor.revealed = r; } }; shown.push({ uri, editor }); return editor; },
    });
  });

  it('one hit opens at the line, selected and centred, searching the folder of the log', async () => {
    const panel = await openEditor(logFile());
    const searches = hitsFor('src/net/socket.c');
    await panel.send({ type: 'openSource', file: 'socket.c', line: '88' });
    expect(shown).toHaveLength(1);
    expect(shown[0].uri.fsPath).toBe(path.join(dir, 'src/net/socket.c'));
    const sel = shown[0].editor.selection as { active: { line: number; character: number } };
    expect(sel.active).toEqual({ line: 87, character: 0 });
    expect(shown[0].editor.revealed).toBeTruthy();
    expect(searches[0]).toMatchObject({ pattern: '**/socket.c' });
  });

  it('a path picks the hit with the longest matching tail without asking; without a line nothing is selected', async () => {
    const panel = await openEditor(logFile());
    hitsFor('test/net/socket.c', 'src/net/socket.c', 'vendor/socket.c');
    await panel.send({ type: 'openSource', file: 'src\\net\\socket.c' });
    expect(notices('pick')).toHaveLength(0);
    expect(shown[0].uri.fsPath).toBe(path.join(dir, 'src/net/socket.c'));
    expect(shown[0].editor.selection).toBeUndefined();
  });

  it('several equally good hits: the user picks one (or none)', async () => {
    const panel = await openEditor(logFile());
    hitsFor('b/util.c', 'a/util.c');
    mock.quickPicks.push(undefined);
    await panel.send({ type: 'openSource', file: 'util.c', line: 3 });
    const pick = notices('pick')[0][1] as { label: string }[];
    expect(pick.map((p) => p.label)).toEqual(['b/util.c', 'a/util.c']);
    expect(shown).toHaveLength(0);
    mock.quickPicks.push(pick[1]);
    await panel.send({ type: 'openSource', file: 'util.c', line: 3 });
    expect(shown[0].uri.fsPath).toBe(path.join(dir, 'a/util.c'));
  });

  it('no hit: offers to search with Quick Open', async () => {
    const panel = await openEditor(logFile());
    hitsFor();
    mock.answers.push('Search…');
    await panel.send({ type: 'openSource', file: 'lib/missing.c', line: 1 });
    expect(notices('info').at(-1)!.slice(1)).toEqual(['No file named "missing.c" in the workspace.', 'Search…']);
    expect(mock.executed.at(-1)).toEqual(['workbench.action.quickOpen', 'missing.c']);
    mock.answers.push(undefined);
    await panel.send({ type: 'openSource', file: 'missing.c' });
    expect(mock.executed.filter((e) => e[0] === 'workbench.action.quickOpen')).toHaveLength(1);
  });
});

describe('commands', () => {
  it('Reset State forgets remembered filters of every log, and only those', async () => {
    await ctx.workspaceState.update('logbuch.state:file:///a.log', { q: 1 });
    await ctx.workspaceState.update('logbuch.state:live:ws://x', { q: 2 });
    await ctx.workspaceState.update('logbuch.other', 'keep');
    await mock.commands['logbuch.resetState']();
    expect(ctx.workspaceState.get('logbuch.state:file:///a.log')).toBeUndefined();
    expect(ctx.workspaceState.get('logbuch.state:live:ws://x')).toBeUndefined();
    expect(ctx.workspaceState.get('logbuch.other')).toBe('keep');
    expect(notices('info').at(-1)![1]).toMatch(/remembered filters, columns and bookmarks were reset/);
  });

  it('Open with Rotated Parts without parts says so and opens the file alone', async () => {
    const f = logFile('solo.log');
    logFile('other.log');
    await mock.commands['logbuch.openRotated'](Uri.file(f));
    expect(notices('info').at(-1)![1]).toBe('Logbuch: no rotated parts of solo.log found next to it.');
    expect(mock.executed.at(-1)!.slice(0, 3)).toEqual(['vscode.openWith', Uri.file(f), 'logbuch.viewer']);
  });

  it('Open with Rotated Parts in an unreadable folder behaves like a file without parts', async () => {
    await mock.commands['logbuch.openRotated'](Uri.file(path.join(dir, 'gone', 'x.log')));
    expect(notices('info').at(-1)![1]).toBe('Logbuch: no rotated parts of x.log found next to it.');
  });

  it('Toggle Logbuch on an untitled log goes back to its text document', async () => {
    const untitled = new Uri('untitled', 'Untitled-1');
    const doc = { uri: untitled, isDirty: true, getText: () => 'x\ny\n' };
    mock.textEditor = { document: doc };
    const shown: unknown[] = [];
    Object.assign(window, { showTextDocument: async (d: unknown, o: unknown) => { shown.push([d, o]); return {}; } });
    await mock.commands['logbuch.toggle']();
    const panel = mock.panels.at(-1)!;
    await panel.send({ type: 'ready' });
    panel.activate(true);
    await mock.commands['logbuch.toggle']();
    expect(shown).toEqual([[doc, { viewColumn: -1, preview: false }]]);
  });

  it('restoring a stream panel reconnects when confirmed', async () => {
    const panel = window.createWebviewPanel('logbuch.viewer.live', 'live') as unknown as MockPanel;
    let disposed = false;
    panel.onDidDispose(() => { disposed = true; });
    mock.answers.push('Reconnect');
    await mock.serializers['logbuch.viewer.live'].deserializeWebviewPanel(panel, { restore: { uris: [], live: 'ws://127.0.0.1:9/logs' } });
    expect(disposed).toBe(false);
    expect(panel.webview.html).toContain('ws://127.0.0.1:9/logs');
  });

  it('restoring a panel without anything to restore closes it', async () => {
    for (const [type, state] of [['logbuch.viewer.live', { restore: { live: 'not a target' } }], ['logbuch.viewer.merged', undefined], ['logbuch.viewer.file', { restore: { uris: ['untitled:///Untitled-1'] } }]] as const) {
      const panel = window.createWebviewPanel(type, 'x') as unknown as MockPanel;
      let disposed = false;
      panel.onDidDispose(() => { disposed = true; });
      await mock.serializers[type].deserializeWebviewPanel(panel, state);
      expect(disposed, type).toBe(true);
    }
  });
});

describe('decoder modules from logbuch.config.json', () => {
  // Only the error path: the module import itself (a native `import()` built with new Function) does not run under
  // vitest's module runner, so loading a real decoder module is not testable here.
  it('a missing module is reported with its path as written in the configuration; the log still opens', async () => {
    fs.writeFileSync(path.join(dir, 'logbuch.config.json'), JSON.stringify({ decoders: ['decoders/missing.mjs'] }));
    const panel = await openEditor(logFile());
    await panel.send({ type: 'ready' });
    const errors: string[] = ofType(panel, 'config')[0].errors;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^decoder decoders\/missing\.mjs: ENOENT/);
    expect(ofType(panel, 'load')[0].lines).toEqual(['one', 'two']);
  });
});

describe('recording a stream', () => {
  it('a recording that cannot be written stops with an error and the stream goes on', async () => {
    const { WebSocketServer } = await import('ws');
    const wss = new WebSocketServer({ port: 0 });
    await new Promise((r) => wss.once('listening', r));
    try {
      await mock.commands['logbuch.connect'](`ws://127.0.0.1:${(wss.address() as { port: number }).port}`);
      const panel = mock.panels.at(-1)!;
      await panel.send({ type: 'ready' });
      await until(() => ofType(panel, 'live').some((m) => m.status === 'open'));
      Object.assign(window, { showSaveDialog: async () => Uri.file(path.join(dir, 'no', 'such', 'dir', 'rec.log')) });
      await mock.commands['logbuch.recordStream']();
      const err = await until(() => notices('error').find((n) => /recording to rec\.log stopped/.test(n[1] as string)));
      expect(err[1]).toMatch(/ENOENT/);
      const rec = mock.executed.filter((a) => a[0] === 'setContext' && a[1] === 'logbuch.recording').at(-1)?.[2];
      expect(rec).toBe(false);
      for (const c of wss.clients) c.send('after');
      await until(() => ofType(panel, 'append').some((m) => m.lines.includes('after')));
    } finally {
      for (const c of wss.clients) c.terminate();
      await new Promise((r) => wss.close(r));
    }
  });

  it('only files on disk can hold a recording', async () => {
    const { WebSocketServer } = await import('ws');
    const wss = new WebSocketServer({ port: 0 });
    await new Promise((r) => wss.once('listening', r));
    try {
      await mock.commands['logbuch.connect'](`ws://127.0.0.1:${(wss.address() as { port: number }).port}`);
      const panel = mock.panels.at(-1)!;
      await panel.send({ type: 'ready' });
      Object.assign(window, { showSaveDialog: async () => new Uri('vscode-vfs', '/github/rec.log') });
      await mock.commands['logbuch.recordStream']();
      expect(notices('error').at(-1)![1]).toBe('Logbuch: a stream can only be recorded to a file on disk.');
    } finally {
      for (const c of wss.clients) c.terminate();
      await new Promise((r) => wss.close(r));
    }
  });
});
