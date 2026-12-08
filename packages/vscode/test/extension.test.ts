import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock, context, openEditor, Uri, type MockPanel } from './vscode-mock';
import { activate } from '../src/extension';
import pkg from '../package.json';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = f(); if (v) return v; if (Date.now() > end) throw new Error('timeout'); await wait(20); }
}
const ofType = (p: MockPanel, type: string) => p.messages.filter((m) => m.type === type);

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logbuch-vs-'));
  mock.reset(dir);
  activate(context() as never);
});
afterEach(() => { for (const p of mock.panels) p.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('package.json contributions', () => {
  const c = pkg.contributes;
  it('offers .txt in the explorer and in the custom editor selector', () => {
    expect(c.customEditors[0].selector.map((s) => s.filenamePattern)).toContain('*.txt');
    expect((c.menus['logbuch.explorer'] as { command: string; when: string }[]).find((m) => m.command === 'logbuch.open')!.when).toContain('txt');
  });
  it('offers merge and side by side for archives and rotated parts', () => {
    for (const cmd of ['logbuch.openMerged', 'logbuch.openSideBySide']) {
      const when = (c.menus['logbuch.explorer'] as { command: string; when: string }[]).find((m) => m.command === cmd)!.when;
      const rx = new RegExp(/=~ \/(.*)\/$/.exec(when)![1]);
      for (const f of ['a.log', 'a.txt', 'a.gz', 'a.zip', 'a.tgz', 'a.tar', 'app.log.1', 'app.log.2.gz']) expect(rx.test(f), `${cmd} ${f}`).toBe(true);
      expect(rx.test('a.ts')).toBe(false);
    }
  });
});

describe('configuration', () => {
  it('loads the log when logbuch.config is set in the settings (a read-only proxy in VS Code)', async () => {
    mock.settings['logbuch.config'] = { mappings: { plain: { app: { values: { '0x21': 'mqtt' } } } } };
    const file = path.join(dir, 'a.log');
    fs.writeFileSync(file, 'one\n');
    const panel = await openEditor(file);
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'config')[0].config.mappings.plain.app.values['0x21']).toBe('mqtt');
    expect(ofType(panel, 'load')[0].lines).toEqual(['one']);
  });
});

describe('Toggle Logbuch', () => {
  const openWith = () => mock.executed.filter((a) => a[0] === 'vscode.openWith').at(-1)!.slice(0, 3);
  const editorOf = (uri: Uri, text: string, isDirty = false) => { mock.textEditor = { document: { uri, isDirty, getText: () => text } }; };

  it('opens any text file in Logbuch and replaces the text tab', async () => {
    const file = path.join(dir, 'notes.md');
    fs.writeFileSync(file, 'a\nb\n');
    editorOf(Uri.file(file), 'a\nb\n');
    await mock.commands['logbuch.toggle']();
    const panel = mock.panels.at(-1)!;
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'load')[0].lines).toEqual(['a', 'b']);
    expect(mock.closedTabs).toHaveLength(1);
  });

  it('uses the custom editor for claimed files and switches back to text', async () => {
    const file = path.join(dir, 'a.log');
    fs.writeFileSync(file, 'x\n');
    editorOf(Uri.file(file), 'x\n');
    await mock.commands['logbuch.toggle']();
    expect(openWith()).toEqual(['vscode.openWith', Uri.file(file), 'logbuch.viewer']);
    mock.textEditor = undefined;
    const panel = await openEditor(file);
    let disposed = false;
    panel.onDidDispose(() => { disposed = true; });
    await mock.commands['logbuch.toggle']();
    expect(openWith()).toEqual(['vscode.openWith', Uri.file(file), 'default']);
    expect(disposed).toBe(true);
  });

  it('shows an untitled buffer and keeps its tab', async () => {
    editorOf(new Uri('untitled', 'Untitled-1'), 'pasted line\n', true);
    await mock.commands['logbuch.toggle']();
    const panel = mock.panels.at(-1)!;
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'load')[0].lines).toEqual(['pasted line']);
    expect(mock.closedTabs).toHaveLength(0);
  });
});

describe('following files', () => {
  it('decodes appended UTF-8 split inside a character', async () => {
    const file = path.join(dir, 'a.log');
    fs.writeFileSync(file, 'first\n');
    const panel = await openEditor(file);
    await panel.send({ type: 'ready' });
    const bytes = Buffer.from('grüße\n');
    fs.appendFileSync(file, bytes.subarray(0, 3)); // ends inside “ü”
    await wait(300);
    fs.appendFileSync(file, bytes.subarray(3));
    const msg = await until(() => ofType(panel, 'append')[0]);
    expect(msg.lines).toEqual(['grüße']);
  });

  it('follows UTF-16 files with a BOM', async () => {
    const file = path.join(dir, 'w.log');
    const enc = (s: string) => Buffer.from(s, 'utf16le');
    fs.writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), enc('one\n')]));
    const panel = await openEditor(file);
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'load')[0].lines).toEqual(['one']);
    fs.appendFileSync(file, enc('zwei ä\n'));
    const msg = await until(() => ofType(panel, 'append')[0]);
    expect(msg.lines).toEqual(['zwei ä']);
  });

  it('polls files on other file systems', async () => {
    mock.settings['logbuch.pollInterval'] = 500;
    const uri = Uri.parse('vscode-remote://host/logs/r.log');
    mock.remoteFiles.set(uri.toString(), Buffer.from('a\n'));
    const panel = (await import('./vscode-mock')).window.createWebviewPanel('x', 'r') as unknown as MockPanel;
    await mock.provider.resolveCustomEditor(mock.provider.openCustomDocument(uri), panel);
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'load')[0].lines).toEqual(['a']);
    mock.remoteFiles.set(uri.toString(), Buffer.from('a\nb\n'));
    const msg = await until(() => ofType(panel, 'append')[0], 2000);
    expect(msg.lines).toEqual(['b']);
  });
});

describe('merging', () => {
  it('keeps distinct origins for archives and groups rotated parts', async () => {
    const ws = path.resolve(__dirname, '../../../examples/workspaces/archives');
    const files = ['app.log', 'app.log.1', 'app.log.2.gz', 'logs-bundle.zip'].map((f) => Uri.file(path.join(ws, f)));
    await mock.commands['logbuch.openMerged'](files[0], files);
    const panel = mock.panels.at(-1)!;
    await panel.send({ type: 'ready' });
    const names: string[] = ofType(panel, 'loadSources')[0].sources.map((s: { name: string }) => s.name);
    expect(names[0]).toBe('app.log');
    expect(names).toEqual(['app.log', 'web-01/access.log', 'web-02/access.log']);
  });
});

describe('Connect to a stream', () => {
  it('runs the connection in the host, posts status and lines, remembers the URL and disconnects on close', async () => {
    const net = await import('node:net');
    const clients: import('node:net').Socket[] = [];
    let closed = 0;
    const srv = net.createServer((s) => { clients.push(s); s.on('close', () => closed++); s.write('one\ntwo\n'); });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as import('node:net').AddressInfo).port;
    try {
      await mock.commands['logbuch.connect'](`127.0.0.1:${port}`);
      const panel = mock.panels.at(-1)!;
      expect(panel.title).toBe(`⚓ tcp://127.0.0.1:${port}`);
      await panel.send({ type: 'ready' });
      const lines = await until(() => ofType(panel, 'append')[0]);
      expect(lines).toMatchObject({ lines: ['one', 'two'], live: true });
      expect(ofType(panel, 'live').map((m) => m.status)).toEqual(['connecting', 'open']);
      expect(mock.settings['logbuch.recentStreams']).toEqual([`127.0.0.1:${port}`]);
      panel.dispose();
      await until(() => closed === 1);
    } finally { srv.close(); }
  });

  it('refuses commands in untrusted workspaces', async () => {
    mock.trusted = false;
    await mock.commands['logbuch.connect']('$ echo hi');
    expect(mock.panels.length).toBe(0);
    expect(mock.notices.at(-1)![1]).toMatch(/trusted/);
  });
});

describe('commands for the active viewer', () => {
  it('sets logbuch.active and forwards commands to the active panel only', async () => {
    const file = path.join(dir, 'c.log');
    fs.writeFileSync(file, 'x\n');
    const a = await openEditor(file);
    const ctx = () => mock.executed.filter((e) => e[0] === 'setContext' && e[1] === 'logbuch.active').at(-1)?.[2];
    expect(ctx()).toBe(true);
    await mock.commands['logbuch.nextError']();
    await mock.commands['logbuch.goTo']('1200');
    expect(ofType(a, 'command')).toEqual([{ type: 'command', name: 'nextError' }, { type: 'command', name: 'goTo', text: '1200' }]);
    a.activate(false);
    expect(ctx()).toBe(false);
    await mock.commands['logbuch.focusSearch']();
    expect(ofType(a, 'command').length).toBe(2);
    expect(mock.notices.at(-1)![1]).toMatch(/open a log/);
    a.activate(true);
    a.dispose();
    expect(ctx()).toBe(false);
  });

  it('declares every forwarded command with palette entries limited to an active viewer', () => {
    const names = ['exportVisible', 'sharePage', 'focusSearch', 'compareWith', 'nextError', 'previousError', 'goTo', 'toggleFollow', 'formatStudio'];
    for (const n of names) {
      expect(mock.commands[`logbuch.${n}`], n).toBeTypeOf('function');
      expect(pkg.contributes.commands.some((c) => c.command === `logbuch.${n}`)).toBe(true);
      expect(pkg.contributes.menus.commandPalette.find((m) => m.command === `logbuch.${n}`)!.when).toBe('logbuch.active');
    }
    for (const k of pkg.contributes.keybindings) expect(k.when).toMatch(/^logbuch\.active/);
  });

  it('compare with file reads the picked file (also archives) and posts it', async () => {
    const file = path.join(dir, 'c.log'), other = path.join(dir, 'o.log');
    fs.writeFileSync(file, 'x\n'); fs.writeFileSync(other, 'y\nz\n');
    const a = await openEditor(file);
    mock.openDialog.push([Uri.file(other)]);
    await mock.commands['logbuch.compareWith']();
    expect(ofType(a, 'compare')[0]).toMatchObject({ name: 'o.log', text: 'y\nz' });
  });
});

describe('saving to logbuch.config.json', () => {
  const cfgFile = () => path.join(dir, 'logbuch.config.json');
  const readCfg = () => JSON.parse(fs.readFileSync(cfgFile(), 'utf8'));
  async function panel() {
    const file = path.join(dir, 's.log');
    fs.writeFileSync(file, 'x\n');
    return openEditor(file);
  }

  it('adds and updates charts, watches and state machines after asking', async () => {
    fs.writeFileSync(cfgFile(), JSON.stringify({ formats: [], metrics: [{ name: 'temp', regex: 't=(\\d+)' }] }));
    const p = await panel();
    mock.answers.push('Save to config', 'Save to config', 'Save to config');
    await p.send({ type: 'saveConfig', kind: 'metrics', item: { name: 'temp', regex: 'temp=(\\d+)', unit: '°C' } });
    await p.send({ type: 'saveConfig', kind: 'watches', item: { name: 'timeouts', regex: 'timeout' } });
    await p.send({ type: 'saveConfig', kind: 'stateMachines', item: { name: 'link', regex: 'link (\\w+)' } });
    const cfg = readCfg();
    expect(cfg.metrics).toEqual([{ name: 'temp', regex: 'temp=(\\d+)', unit: '°C' }]);
    expect(cfg.watches).toEqual([{ name: 'timeouts', regex: 'timeout' }]);
    expect(cfg.stateMachines[0].name).toBe('link');
    expect(mock.notices.map((n) => n[1])).toEqual([
      expect.stringMatching(/^Update chart “temp”/), expect.stringMatching(/^Add watch “timeouts”/), expect.stringMatching(/^Add state machine “link”/),
    ]);
  });

  it('writes nothing when the user keeps it for themselves, or for unknown lists', async () => {
    const p = await panel();
    mock.answers.push('Only for me');
    await p.send({ type: 'saveConfig', kind: 'watches', item: { name: 'w', regex: 'x' } });
    await p.send({ type: 'saveConfig', kind: 'columns', item: { field: 'x' } });
    expect(fs.existsSync(cfgFile())).toBe(false);
  });

  it('views and formats go through the same path (formats first in the list)', async () => {
    fs.writeFileSync(cfgFile(), JSON.stringify({ formats: [{ id: 'a', name: 'A', patterns: ['x'] }] }));
    const p = await panel();
    mock.answers.push('Save to config', 'Save to config');
    await p.send({ type: 'saveFormat', format: { id: 'b', name: 'B', patterns: ['y'] } });
    await p.send({ type: 'saveView', view: { name: 'errors', query: 'level:error' } });
    expect(readCfg().formats.map((f: { id: string }) => f.id)).toEqual(['b', 'a']);
    expect(readCfg().views).toEqual([{ name: 'errors', query: 'level:error' }]);
  });

  it('a deleted format is removed from the config only when confirmed', async () => {
    fs.writeFileSync(cfgFile(), JSON.stringify({ formats: [{ id: 'a', name: 'A', patterns: ['x'] }, { id: 'b', name: 'B', patterns: ['y'] }] }));
    const p = await panel();
    mock.answers.push('Only for this session');
    await p.send({ type: 'saveFormat', format: null, deleted: 'a' });
    expect(readCfg().formats.length).toBe(2);
    mock.answers.push('Remove from config');
    await p.send({ type: 'saveFormat', format: null, deleted: 'a' });
    expect(readCfg().formats.map((f: { id: string }) => f.id)).toEqual(['b']);
    // not in the config: no question
    const n = mock.notices.length;
    await p.send({ type: 'saveFormat', format: null, deleted: 'zzz' });
    expect(mock.notices.length).toBe(n);
  });

  it('does not overwrite a config with broken JSON', async () => {
    fs.writeFileSync(cfgFile(), '{ broken');
    const p = await panel();
    await p.send({ type: 'saveConfig', kind: 'watches', item: { name: 'w', regex: 'x' } });
    expect(fs.readFileSync(cfgFile(), 'utf8')).toBe('{ broken');
    expect(mock.notices.at(-1)![0]).toBe('error');
  });
});
