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
    expect(c.menus['explorer/context'].find((m) => m.command === 'logbuch.open')!.when).toContain('txt');
  });
  it('offers merge and side by side for archives and rotated parts', () => {
    for (const cmd of ['logbuch.openMerged', 'logbuch.openSideBySide']) {
      const when = c.menus['explorer/context'].find((m) => m.command === cmd)!.when;
      const rx = new RegExp(/=~ \/(.*)\/$/.exec(when)![1]);
      for (const f of ['a.log', 'a.txt', 'a.gz', 'a.zip', 'a.tgz', 'a.tar', 'app.log.1', 'app.log.2.gz']) expect(rx.test(f), `${cmd} ${f}`).toBe(true);
      expect(rx.test('a.ts')).toBe(false);
    }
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
