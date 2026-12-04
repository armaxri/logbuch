/**
 * Host behaviour added with the VS Code UX fixes: large files, recording streams, honest exports, Export…,
 * panel restore, trust, notifications and the active viewer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { mock, context, openEditor, window, Uri, type MockPanel } from './vscode-mock';
import { activate } from '../src/extension';
import { STREAM_BYTES, tailFile } from '../src/largefile';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = f(); if (v) return v; if (Date.now() > end) throw new Error('timeout'); await wait(20); }
}
const ofType = (p: MockPanel, type: string) => p.messages.filter((m) => m.type === type);
const ctx = (key: string) => mock.executed.filter((a) => a[0] === 'setContext' && a[1] === key).at(-1)?.[2];
const notices = (kind: string) => mock.notices.filter((n) => n[0] === kind);
const saveTo = (target: Uri | undefined) => { (window as any).showSaveDialog = async () => target; };
const origSave = window.showSaveDialog;

let dir: string;
let wss: WebSocketServer | undefined;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logbuch-hux-'));
  mock.reset(dir);
  activate(context() as never);
});
afterEach(async () => {
  for (const p of mock.panels) p.dispose();
  window.showSaveDialog = origSave;
  vi.useRealTimers();
  if (wss) { for (const c of wss.clients) c.terminate(); await new Promise((r) => wss!.close(r)); wss = undefined; }
  fs.rmSync(dir, { recursive: true, force: true });
});
const logFile = (name = 'a.log', text = 'one\ntwo\n') => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };

/** A WebSocket server; `send` goes to every client. */
async function server(): Promise<{ url: string; send(text: string): void; clients: Set<WebSocket> }> {
  wss = new WebSocketServer({ port: 0 });
  await new Promise((r) => wss!.once('listening', r));
  const s = wss;
  return { url: `ws://127.0.0.1:${(s.address() as AddressInfo).port}`, send: (t) => { for (const c of s.clients) c.send(t); }, clients: s.clients };
}
async function connect(url: string): Promise<MockPanel> {
  await mock.commands['logbuch.connect'](url);
  const panel = mock.panels.at(-1)!;
  await panel.send({ type: 'ready' });
  await until(() => ofType(panel, 'live').some((m) => m.status === 'open'));
  return panel;
}

describe('large files (PERF-6)', () => {
  it('tailFile keeps the last lines, counts the skipped ones and handles CRLF, a BOM and an unfinished last line', async () => {
    const f = logFile('t.log', '﻿a\r\nb\nc\nd');
    expect(await tailFile(f, 2)).toMatchObject({ lines: ['c', 'd'], skipped: 2 });
    expect((await tailFile(f, 10)).lines).toEqual(['a', 'b', 'c', 'd']);
    const w = path.join(dir, 'w.log');
    fs.writeFileSync(w, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('x\ny\n', 'utf16le')]));
    expect(await tailFile(w, 5)).toMatchObject({ lines: ['x', 'y'], skipped: 0, encoding: 'utf-16le' });
  });

  it('a log above the threshold is read from the end: only maxLines lines are posted, with the number skipped; following continues', async () => {
    const f = path.join(dir, 'big.log');
    const line = 'x'.repeat(1000) + '\n';
    const n = Math.ceil(STREAM_BYTES / line.length) + 10;
    const fd = fs.openSync(f, 'w');
    const block = line.repeat(1000);
    for (let i = 0; i < n; i += 1000) fs.writeSync(fd, block);
    fs.writeSync(fd, 'last\n');
    fs.closeSync(fd);
    const total = Math.ceil(n / 1000) * 1000 + 1;
    fs.writeFileSync(path.join(dir, 'logbuch.config.json'), JSON.stringify({ maxLines: 500 }));
    const panel = await openEditor(f);
    await panel.send({ type: 'ready' });
    const loads = ofType(panel, 'load');
    expect(loads).toHaveLength(1);
    expect(loads[0].lines).toHaveLength(500);
    expect(loads[0].lines.at(-1)).toBe('last');
    expect(loads[0].skipped).toBe(total - 500);
    fs.appendFileSync(f, 'more\n');
    const msg = await until(() => ofType(panel, 'append')[0]);
    expect(msg.lines).toEqual(['more']);
  }, 30_000);

  it('side by side: only the pane of the large file is told how many lines were not read', async () => {
    const big = path.join(dir, 'big.log');
    const block = ('x'.repeat(1000) + '\n').repeat(1000);
    const fd = fs.openSync(big, 'w');
    for (let written = 0; written <= STREAM_BYTES; written += block.length) fs.writeSync(fd, block);
    fs.closeSync(fd);
    const small = path.join(dir, 'small.log');
    fs.writeFileSync(small, 'a\nb\n');
    fs.writeFileSync(path.join(dir, 'logbuch.config.json'), JSON.stringify({ maxLines: 500 }));
    await mock.commands['logbuch.openSideBySide'](undefined, [Uri.file(small), Uri.file(big)]);
    const panel = mock.panels.at(-1)!;
    await panel.send({ type: 'ready' });
    const msg = await until(() => ofType(panel, 'loadSplit')[0]);
    expect(msg.skipped).toBeUndefined(); // no total for the whole split
    const byName = Object.fromEntries(msg.sources.map((s: { name: string; skipped?: number }) => [s.name, s.skipped]));
    expect(byName['small.log']).toBeUndefined();
    expect(byName['big.log']).toBeGreaterThan(0);
  }, 30_000);
});

describe('live streams: big deliveries, status bar and recording', () => {
  it('one message with 150,000 lines reaches the webview (no RangeError from spreading into push – PERF-3)', async () => {
    const s = await server();
    const panel = await connect(s.url);
    s.send(Array.from({ length: 150_000 }, (_, i) => `l${i}`).join('\n'));
    const got = await until(() => { const n = ofType(panel, 'append').reduce((k, m) => k + m.lines.length, 0); return n >= 150_000 ? n : undefined; });
    expect(got).toBe(150_000);
  });

  it('a status bar entry shows the stream while its panel is active', async () => {
    const s = await server();
    const panel = await connect(s.url);
    s.send('a\nb');
    await until(() => ofType(panel, 'append')[0]);
    await wait(150);
    const item = mock.statusItems.at(-1)!;
    expect(item.visible).toBe(true);
    expect(item.text).toMatch(/connected · 2 lines/);
    panel.activate(false);
    expect(item.visible).toBe(false);
    expect(ctx('logbuch.activeLive')).toBe(false);
  });

  it('Record Stream to File writes every new line to the file until it is stopped', async () => {
    const s = await server();
    const panel = await connect(s.url);
    expect(ctx('logbuch.activeLive')).toBe(true);
    const target = Uri.file(path.join(dir, 'rec.log'));
    saveTo(target);
    await mock.commands['logbuch.recordStream']();
    expect(ctx('logbuch.recording')).toBe(true);
    s.send('r1\nr2');
    s.send('r3');
    await until(() => (mock.statusItems.at(-1)!.text.includes('REC 3 lines') ? true : undefined));
    expect(mock.statusItems.at(-1)!.command).toBe('logbuch.stopRecording');
    await mock.commands['logbuch.stopRecording']();
    expect(ctx('logbuch.recording')).toBe(false);
    await until(() => (fs.existsSync(target.fsPath) && fs.readFileSync(target.fsPath, 'utf8') === 'r1\nr2\nr3\n' ? true : undefined));
    expect(notices('info').at(-1)!.slice(1)).toEqual(['Logbuch: recorded 3 lines to rec.log.', 'Open']);
    // lines after the stop are not written
    s.send('r4');
    await until(() => ofType(panel, 'append').some((m) => m.lines.includes('r4')));
    expect(fs.readFileSync(target.fsPath, 'utf8')).toBe('r1\nr2\nr3\n');
  });

  it('Record Stream to File without a stream explains what to do', async () => {
    await openEditor(logFile());
    await mock.commands['logbuch.recordStream']();
    expect(notices('info').at(-1)![1]).toMatch(/connect to a stream first/);
  });
});

describe('honest exports', () => {
  it('says how many lines the line limit dropped and offers recording for a stream', async () => {
    const s = await server();
    const panel = await connect(s.url);
    saveTo(Uri.file(path.join(dir, 'x.log')));
    await panel.send({ type: 'export', filename: 'logbuch-all-x.log', content: 'a\n', lines: 200000, dropped: 12345, maxLines: 200000 });
    const n = notices('info').at(-1)!;
    expect(n[1]).toBe('Exported 200,000 lines to x.log. 12,345 older lines were dropped by the line limit (maxLines 200,000) and are not included.');
    expect(n.slice(2)).toEqual(['Open', 'Record Stream…']);
  });

  it('selected lines and file logs without drops stay short', async () => {
    const panel = await openEditor(logFile());
    saveTo(Uri.file(path.join(dir, 'x.log')));
    await panel.send({ type: 'export', filename: 'logbuch-selected-x.log', content: 'a\n', lines: 2, dropped: 9, maxLines: 10 });
    expect(notices('info').at(-1)!.slice(1)).toEqual(['Exported 2 lines to x.log', 'Open']);
  });

  it('Export… asks for the lines and the form and forwards the choice to the viewer', async () => {
    const panel = await openEditor(logFile());
    mock.quickPicks.push({ label: 'All lines', value: 'all' }, { label: 'JSON, redacted', value: { kind: 'json', redact: true } });
    await mock.commands['logbuch.export']();
    expect(ofType(panel, 'command').at(-1)).toEqual({ type: 'command', name: 'export', scope: 'all', kind: 'json', redact: true });
    const forms = mock.notices.filter((n) => n[0] === 'pick')[1][1] as { label: string; kind?: number }[];
    expect(forms.filter((f) => f.kind === undefined).map((f) => f.label)).toEqual(['Raw lines', 'As shown', 'JSON', 'Raw lines, redacted', 'As shown, redacted', 'JSON, redacted']);
  });

  it('Export… cancelled at the first step posts nothing', async () => {
    const panel = await openEditor(logFile());
    mock.quickPicks.push(undefined);
    await mock.commands['logbuch.export']();
    expect(ofType(panel, 'command')).toHaveLength(0);
  });
});

describe('panels come back after a reload', () => {
  it('an own panel carries what is needed to restore it; the serializer opens the logs again', async () => {
    const a = logFile('a.log', 'one\n'), b = logFile('b.log', 'two\n');
    mock.openDialog.push([Uri.file(a), Uri.file(b)]);
    await mock.commands['logbuch.openMerged']();
    const html = mock.panels.at(-1)!.webview.html;
    const restore = JSON.parse(/data-restore="([^"]+)"/.exec(html)![1].replace(/&quot;/g, '"'));
    expect(restore.uris).toHaveLength(2);
    const panel = window.createWebviewPanel('logbuch.viewer.merged', 'restored') as unknown as MockPanel;
    await mock.serializers['logbuch.viewer.merged'].deserializeWebviewPanel(panel, { restore });
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'loadSources')[0].sources.map((x: { name: string }) => x.name)).toEqual(['a.log', 'b.log']);
  });

  it('custom editors are restored by VS Code (no restore data); every own panel type has a serializer', async () => {
    const panel = await openEditor(logFile());
    expect(panel.webview.html).not.toContain('data-restore');
    expect(Object.keys(mock.serializers).sort()).toEqual(['file', 'live', 'merged', 'rotated', 'split'].map((m) => `logbuch.viewer.${m}`));
  });

  it('a restored stream reconnects only when confirmed', async () => {
    const panel = window.createWebviewPanel('logbuch.viewer.live', 'live') as unknown as MockPanel;
    let disposed = false;
    panel.onDidDispose(() => { disposed = true; });
    mock.answers.push('Close');
    await mock.serializers['logbuch.viewer.live'].deserializeWebviewPanel(panel, { restore: { uris: [], live: '$ tail -f x.log' } });
    expect(notices('info').at(-1)![1]).toMatch(/reconnect to \$ tail -f x\.log/);
    expect(disposed).toBe(true);
  });

  it('a restored command stream in an untrusted workspace is not offered', async () => {
    mock.trusted = false;
    const panel = window.createWebviewPanel('logbuch.viewer.live', 'live') as unknown as MockPanel;
    let disposed = false;
    panel.onDidDispose(() => { disposed = true; });
    await mock.serializers['logbuch.viewer.live'].deserializeWebviewPanel(panel, { restore: { uris: [], live: '$ rm -rf /' } });
    expect(notices('info')).toHaveLength(0);
    expect(disposed).toBe(true);
  });
});

describe('trust, notifications and the active viewer', () => {
  it('granting trust sends the configuration again (decoders can load now)', async () => {
    const panel = await openEditor(logFile());
    await panel.send({ type: 'ready' });
    const before = ofType(panel, 'config').length;
    for (const h of mock.trustHandlers) h();
    await until(() => (ofType(panel, 'config').length > before ? true : undefined));
  });

  it('a muted watch stays silent', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const panel = await openEditor(logFile());
    mock.answers.push('Mute');
    await panel.send({ type: 'watch', name: 'w', notify: true, line: 'boom' });
    await wait(0);
    vi.setSystemTime(Date.now() + 60_000);
    await panel.send({ type: 'watch', name: 'w', notify: true, line: 'boom again' });
    expect(notices('warn')).toHaveLength(1);
    expect(notices('warn')[0].slice(2)).toEqual(['Show', 'Mute']);
  });

  it('a panel resolved in the background becomes the active viewer once it is focused', async () => {
    const panel = window.createWebviewPanel('x', 'bg.log') as unknown as MockPanel;
    panel.active = false;
    await mock.provider.resolveCustomEditor(mock.provider.openCustomDocument(Uri.file(logFile('bg.log'))), panel);
    expect(ctx('logbuch.active')).toBe(false);
    panel.activate(true);
    expect(ctx('logbuch.active')).toBe(true);
  });

  it('Reopen as Text from an own panel opens the text editor and closes the panel', async () => {
    mock.openDialog.push([Uri.file(logFile('p.lrec'))]);
    await mock.commands['logbuch.openFile']();
    const panel = mock.panels.at(-1)!;
    let disposed = false;
    panel.onDidDispose(() => { disposed = true; });
    await mock.commands['logbuch.reopenAsText']();
    expect(mock.executed.find((a) => a[0] === 'vscode.openWith')![2]).toBe('default');
    expect(disposed).toBe(true);
  });

  it('Open with Rotated Parts lists the folder through workspace.fs', async () => {
    const f = logFile('app.log', 'a\n');
    logFile('app.log.1', 'b\n');
    await mock.commands['logbuch.openRotated'](Uri.file(f));
    expect(mock.panels.at(-1)!.title).toBe('⚓ app.log (+1 rotated)');
  });

  it('Open in Log View without a file says what to do', async () => {
    await mock.commands['logbuch.open']();
    expect(notices('info').at(-1)![1]).toMatch(/open a log file first/);
  });
});
