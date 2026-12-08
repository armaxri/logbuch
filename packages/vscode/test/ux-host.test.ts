/**
 * UX audit (VS Code specifics): webview HTML/CSP/theming, host ↔ webview messages, commands, notifications,
 * export (also while streaming). `it('FIXED: …')` documents a real defect.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock, context, openEditor, window, workspace, Uri, type MockPanel } from './vscode-mock';
import { activate } from '../src/extension';
import { DetailsViewProvider } from '../src/details';
import pkgJson from '../package.json';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ofType = (p: MockPanel, type: string) => p.messages.filter((m) => m.type === type);
const lastContext = () => mock.executed.filter((a) => a[0] === 'setContext' && a[1] === 'logbuch.active').at(-1)?.[2];
const notices = (kind: string) => mock.notices.filter((n) => n[0] === kind);

let dir: string;
let saveDialogs: any[];
const orig = { showSaveDialog: window.showSaveDialog, writeFile: workspace.fs.writeFile };
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logbuch-ux-'));
  mock.reset(dir);
  saveDialogs = [];
  activate(context() as never);
});
afterEach(() => {
  for (const p of mock.panels) p.dispose();
  window.showSaveDialog = orig.showSaveDialog;
  workspace.fs.writeFile = orig.writeFile;
  fs.rmSync(dir, { recursive: true, force: true });
});
const logFile = (name = 'a.log', text = 'one\ntwo\n') => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
/** Let the save dialog answer with `target` and record its options. */
const saveTo = (target: Uri | undefined) => { (window as any).showSaveDialog = async (o: unknown) => { saveDialogs.push(o); return target; }; };

/* ------------------------------------------------------------------ webview HTML */

describe('webview HTML', () => {
  let html: string;
  let panel: MockPanel;
  beforeEach(async () => { panel = await openEditor(logFile()); html = panel.webview.html; });

  const csp = () => /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1];

  it('has a strict CSP: default-src none, scripts only with a nonce, no unsafe-eval', () => {
    expect(csp()).toMatch(/default-src 'none'/);
    expect(csp()).toMatch(/script-src 'nonce-[a-z0-9]+'/);
    expect(csp()).not.toMatch(/unsafe-eval/);
    expect(csp()).not.toMatch(/script-src[^;]*unsafe-inline/);
  });

  it('every script carries the CSP nonce', () => {
    const nonce = /'nonce-([a-z0-9]+)'/.exec(csp())![1];
    const scripts = [...html.matchAll(/<script([^>]*)>/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const s of scripts) expect(s).toContain(`nonce="${nonce}"`);
  });

  it('a new nonce per panel', async () => {
    const other = await openEditor(logFile('b.log'));
    const n = (h: string) => /'nonce-([a-z0-9]+)'/.exec(h)![1];
    expect(n(other.webview.html)).not.toBe(n(html));
  });

  it('loads no remote resources', () => {
    expect(html).not.toMatch(/(src|href)="https?:/);
    expect(csp()).not.toMatch(/https?:/);
  });

  it('scripts enabled, resources limited to dist/', () => {
    const o = panel.webview.options as { enableScripts: boolean; localResourceRoots: Uri[] };
    expect(o.enableScripts).toBe(true);
    expect(o.localResourceRoots).toHaveLength(1);
    expect(o.localResourceRoots[0].path).toMatch(/\/dist$/);
  });

  it('switches off VS Code\'s own webview context menu items (Logbuch has its own menus)', () => {
    expect(html).toContain('"preventDefaultContextMenuItems":true');
  });

  it('maps the viewer theme to --vscode-* colours and fonts', () => {
    for (const v of ['--vscode-editor-background', '--vscode-editor-foreground', '--vscode-list-activeSelectionBackground', '--vscode-editor-font-family', '--vscode-font-family', '--vscode-descriptionForeground']) expect(html).toContain(v);
  });

  it('FIXED: font sizes ignore editor.fontSize (--vscode-editor-font-size is not used; the viewer hardcodes 12px)', () => {
    expect(html).toMatch(/--vscode-editor-font-size/);
  });

  it('FIXED: high-contrast themes: no --vscode-contrastBorder / --vscode-focusBorder mapping (focus and active toggles vanish in HC)', () => {
    expect(html).toMatch(/--vscode-focusBorder/);
    expect(html).toMatch(/--vscode-contrastBorder|--vscode-contrastActiveBorder/);
  });

  it('FIXED: the nonce comes from Math.random (use crypto.randomBytes / getNonce)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/extension.ts'), 'utf8');
    expect(/const nonce = Math\.random/.test(src)).toBe(false);
  });
});

/* ------------------------------------------------------------------ details view */

function fakeView() {
  const v: any = { visible: true, webview: { options: {}, html: '', onDidReceiveMessage: () => ({ dispose() {} }) }, onDidDispose: () => ({ dispose() {} }), show() {} };
  return v;
}
const detail = (raw: string, extra: object = {}) => ({ line: 7, format: 'jsonl', variant: 'plain', fields: [{ name: 'msg', value: raw, shown: raw }], resolvedTime: null, raw, continuation: 0, ...extra });

describe('Line details view', () => {
  it('shows a hint before a line is selected, with a CSP and themed by --vscode-* variables', () => {
    const view = fakeView();
    new DetailsViewProvider(() => {}).resolveWebviewView(view);
    expect(view.webview.html).toContain('Select a line in a Logbuch editor');
    expect(view.webview.html).toMatch(/Content-Security-Policy" content="default-src 'none'/);
    expect(view.webview.html).toContain('var(--vscode-foreground)');
  });

  it('escapes field values (no HTML from the log)', async () => {
    const view = fakeView();
    const p = new DetailsViewProvider(() => {});
    p.resolveWebviewView(view);
    await p.show(detail('<img src=x onerror=alert(1)>') as never);
    const body = view.webview.html.split('<script')[0];
    expect(body).toContain('&lt;img src=x');
    expect(body).not.toContain('<img src=x');
  });

  it('FIXED: a log line containing </script> breaks out of the inline script of the details view', async () => {
    const view = fakeView();
    const p = new DetailsViewProvider(() => {});
    p.resolveWebviewView(view);
    await p.show(detail('payload </script><h1>owned</h1>') as never);
    expect(view.webview.html.match(/<\/script>/g)).toHaveLength(1);
  });

  it('FIXED: the details webview does not restrict localResourceRoots (defaults to the whole workspace)', () => {
    const view = fakeView();
    new DetailsViewProvider(() => {}).resolveWebviewView(view);
    expect(view.webview.options.localResourceRoots).toEqual([]);
  });
});

/* ------------------------------------------------------------------ active viewer & commands */

describe('active viewer, context key and commands', () => {
  it('commands without an active viewer explain what to do', async () => {
    await mock.commands['logbuch.nextError']();
    expect(notices('info').at(-1)![1]).toMatch(/open a log in Logbuch first/);
  });

  it('Go to line or time forwards a string argument (for keybindings with args)', async () => {
    const panel = await openEditor(logFile());
    await mock.commands['logbuch.goTo']('12:00:01');
    expect(ofType(panel, 'command').at(-1)).toEqual({ type: 'command', name: 'goTo', text: '12:00:01' });
  });

  it('closing the active panel clears logbuch.active', async () => {
    const panel = await openEditor(logFile());
    expect(lastContext()).toBe(true);
    panel.dispose();
    expect(lastContext()).toBe(false);
  });

  it('FIXED: a Logbuch editor resolved in the background (restore, split group) sets logbuch.active although it is not active', async () => {
    const panel: any = window.createWebviewPanel('x', 'bg.log');
    panel.active = false;
    const doc = mock.provider.openCustomDocument(Uri.file(logFile('bg.log')));
    await mock.provider.resolveCustomEditor(doc, panel);
    expect(lastContext()).toBe(false);
  });

  it('FIXED: Reopen as Text from the palette after all Logbuch tabs are closed reopens the last log', async () => {
    const panel = await openEditor(logFile());
    panel.dispose();
    mock.executed = [];
    await mock.commands['logbuch.reopenAsText']();
    expect(mock.executed.filter((a) => a[0] === 'vscode.openWith')).toHaveLength(0);
  });

  it('Use Logbuch as default editor writes a global association and removes only its own', async () => {
    mock.settings['workbench.editorAssociations'] = { '*.md': 'x' };
    await mock.commands['logbuch.setDefault']();
    // also rotated parts (*.log.*), which the custom editor claims too
    expect(mock.settings['workbench.editorAssociations']).toEqual({ '*.md': 'x', '*.log': 'logbuch.viewer', '*.log.*': 'logbuch.viewer' });
    await mock.commands['logbuch.unsetDefault']();
    expect(mock.settings['workbench.editorAssociations']).toEqual({ '*.md': 'x' });
  });

  it('FIXED: “Use Logbuch as default editor” covers *.log only, not rotated *.log.* parts that the editor also claims', async () => {
    await mock.commands['logbuch.setDefault']();
    expect(mock.settings['workbench.editorAssociations']).toHaveProperty(['*.log.*']);
  });

  it('Open workspace configuration writes a starter file and opens it', async () => {
    await mock.commands['logbuch.openConfig']();
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'logbuch.config.json'), 'utf8'));
    expect(cfg).toHaveProperty('formats');
  });

  it('FIXED: “Open a folder first.” has no Logbuch prefix and no action (other messages say “Logbuch: …”)', async () => {
    mock.reset();
    activate(context() as never);
    await mock.commands['logbuch.openConfig']();
    expect(notices('warn').at(-1)![1]).toMatch(/^Logbuch/);
  });
});

/* ------------------------------------------------------------------ notifications */

describe('notifications', () => {
  it('watch hits: only notify:true watches, at most one message per watch every 10 s', async () => {
    const panel = await openEditor(logFile());
    await panel.send({ type: 'watch', name: 'w', notify: false, line: 'x' });
    expect(notices('warn')).toHaveLength(0);
    await panel.send({ type: 'watch', name: 'w', notify: true, line: 'boom' });
    await panel.send({ type: 'watch', name: 'w', notify: true, line: 'boom again' });
    expect(notices('warn')).toHaveLength(1);
    expect(notices('warn')[0][1]).toMatch(/Logbuch watch “w”: boom/);
  });

  it('FIXED: watch notifications offer no action (Show line / Mute watch) – the only way to silence them is editing the config', async () => {
    const panel = await openEditor(logFile());
    await panel.send({ type: 'watch', name: 'w', notify: true, line: 'boom' });
    expect(notices('warn')[0].length).toBeGreaterThan(2);
  });

  it('FIXED: a configuration error shows one error toast per open Logbuch panel (and again on every save)', async () => {
    const a = await openEditor(logFile('a.log'));
    const b = await openEditor(logFile('b.log'));
    await a.send({ type: 'configError', message: 'logbuch.config.json: bad regex' });
    await b.send({ type: 'configError', message: 'logbuch.config.json: bad regex' });
    expect(notices('error')).toHaveLength(1);
  });

  it('configuration errors offer “Open config”', async () => {
    const a = await openEditor(logFile());
    await a.send({ type: 'configError', message: 'x' });
    expect(notices('error')[0]).toEqual(['error', 'Logbuch configuration: x', 'Open config']);
  });

  it('a broken logbuch.config.json still loads the log and reports the error with the file name', async () => {
    fs.writeFileSync(path.join(dir, 'logbuch.config.json'), '{ nope');
    const panel = await openEditor(logFile());
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'config')[0].errors.join()).toMatch(/^logbuch\.config\.json: /);
    expect(ofType(panel, 'load')[0].lines).toEqual(['one', 'two']);
  });
});

/* ------------------------------------------------------------------ decoders & trust */

describe('decoders from the workspace', () => {
  const decoder = 'export default { id: "ux", name: "ux", test: () => false, decode: () => [] };\n';
  beforeEach(() => { fs.mkdirSync(path.join(dir, 'dec')); fs.writeFileSync(path.join(dir, 'dec/ux.mjs'), decoder); });

  it('are not loaded in untrusted workspaces – with a message', async () => {
    mock.trusted = false;
    fs.writeFileSync(path.join(dir, 'logbuch.config.json'), JSON.stringify({ decoders: ['dec/ux.mjs'] }));
    const panel = await openEditor(logFile());
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'config')[0].errors.join()).toMatch(/only loaded in trusted workspaces/);
  });

  // (vitest cannot run the dynamic import itself – the tests check that the file is found: no ENOENT)
  it('load relative to the workspace folder from logbuch.config.json', async () => {
    fs.writeFileSync(path.join(dir, 'logbuch.config.json'), JSON.stringify({ decoders: ['dec/ux.mjs'] }));
    const panel = await openEditor(logFile());
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'config')[0].errors.join()).not.toMatch(/ENOENT/);
  });

  it('FIXED: in .vscode/logbuch.json decoder paths resolve against .vscode/, not the workspace folder as the schema says', async () => {
    fs.mkdirSync(path.join(dir, '.vscode'));
    fs.writeFileSync(path.join(dir, '.vscode/logbuch.json'), JSON.stringify({ decoders: ['dec/ux.mjs'] }));
    const panel = await openEditor(logFile());
    await panel.send({ type: 'ready' });
    expect(ofType(panel, 'config')[0].errors.join()).not.toMatch(/ENOENT/);
  });
});

/* ------------------------------------------------------------------ export & live */

describe('export (save dialog in the host)', () => {
  it('a file log: the save dialog proposes a name next to the log and the file is written', async () => {
    const f = logFile();
    const target = Uri.file(path.join(dir, 'out.log'));
    saveTo(target);
    const panel = await openEditor(f);
    await panel.send({ type: 'export', filename: 'logbuch-visible-x.log', content: 'one\n', lines: 1 });
    expect(saveDialogs[0].defaultUri.fsPath).toBe(path.join(dir, 'logbuch-visible-x.log'));
    expect(saveDialogs[0].title).toBe('Export 1 line');
    expect(fs.readFileSync(target.fsPath, 'utf8')).toBe('one\n');
    expect(notices('info').at(-1)!.slice(1)).toEqual(['Exported 1 line to out.log', 'Open']);
  });

  it('cancelling the save dialog writes nothing and shows nothing', async () => {
    saveTo(undefined);
    const panel = await openEditor(logFile());
    await panel.send({ type: 'export', filename: 'x.log', content: 'one\n', lines: 1 });
    expect(notices('info')).toHaveLength(0);
  });

  it('Export visible lines (palette) asks the active viewer to export', async () => {
    const panel = await openEditor(logFile());
    await mock.commands['logbuch.exportVisible']();
    expect(ofType(panel, 'command').at(-1)).toEqual({ type: 'command', name: 'exportVisible' });
  });

  it('FIXED: “Export 1 lines” – no singular/plural and no thousands separators', async () => {
    saveTo(undefined);
    const panel = await openEditor(logFile());
    await panel.send({ type: 'export', filename: 'x.log', content: 'one\n', lines: 1 });
    expect(saveDialogs[0].title).toBe('Export 1 line');
  });

  it('FIXED: a notes summary is announced with its bookmarks, not as “Exported n lines”', async () => {
    saveTo(Uri.file(path.join(dir, 'r.md')));
    const panel = await openEditor(logFile());
    await panel.send({ type: 'export', filename: 'logbuch-notes-x.md', content: '# r', exportFormat: 'notes', lines: 3 });
    expect(saveDialogs[0].title).toBe('Save notes summary (3 bookmarks)');
    expect(notices('info').at(-1)![1]).not.toMatch(/lines/);
  });

  it('the interactive page is saved as a page, also under a custom export name, and never mentions dropped lines', async () => {
    saveTo(Uri.file(path.join(dir, 'p.html')));
    const panel = await openEditor(logFile());
    await panel.send({ type: 'export', filename: 'device_page_x.html', content: '<!DOCTYPE html>', exportFormat: 'page', lines: 2, dropped: 5, redacted: true });
    expect(saveDialogs[0].title).toBe('Save interactive page (redacted)');
    expect(notices('info').at(-1)![1]).toMatch(/^Saved interactive page \(redacted\) to /);
    expect(notices('info').at(-1)![1]).not.toMatch(/dropped/);
  });

  it('FIXED: a failed write (read-only folder, full disk) is swallowed – no error notification', async () => {
    saveTo(Uri.file(path.join(dir, 'ro.log')));
    (workspace.fs as any).writeFile = async () => { throw new Error('EACCES: permission denied'); };
    const panel = await openEditor(logFile());
    await panel.send({ type: 'export', filename: 'x.log', content: 'one\n', lines: 1 }).catch(() => undefined);
    expect(notices('error').length).toBe(1);
  });

  it('FIXED: the host drops “redacted” – the notification does not say the export was redacted', async () => {
    saveTo(Uri.file(path.join(dir, 'red.log')));
    const panel = await openEditor(logFile());
    await panel.send({ type: 'export', filename: 'x.log', content: '[ip]\n', lines: 1, redacted: true });
    expect(notices('info').at(-1)![1]).toMatch(/redact/i);
  });
});

describe('live streams', () => {
  const connect = async (url = 'ws://127.0.0.1:9') => {
    mock.inputs.push(url);
    await mock.commands['logbuch.connect']();
    return mock.panels.at(-1)!;
  };

  it('Connect opens a panel titled after the stream and remembers it globally', async () => {
    const panel = await connect();
    expect(panel.title).toBe('⚓ ws://127.0.0.1:9');
    expect(mock.settings['logbuch.recentStreams']).toEqual(['ws://127.0.0.1:9']);
  });

  it('the input box validates while typing', async () => {
    mock.inputs.push(undefined);
    await mock.commands['logbuch.connect']();
    const box = mock.notices.find((n) => n[0] === 'input')![1] as { validateInput(v: string): string | undefined };
    expect(box.validateInput('nonsense')).toMatch(/is no ws/);
    expect(box.validateInput('localhost:514')).toBeUndefined();
  });

  it('palette commands (export, follow) reach a live panel', async () => {
    const panel = await connect();
    await mock.commands['logbuch.exportVisible']();
    await mock.commands['logbuch.toggleFollow']();
    expect(ofType(panel, 'command').map((m) => m.name)).toEqual(['exportVisible', 'toggleFollow']);
  });

  it('FIXED: exporting a live stream opens the save dialog without a folder (no workspace default)', async () => {
    saveTo(undefined);
    const panel = await connect();
    await panel.send({ type: 'export', filename: 'logbuch-visible-x.log', content: 'a\n', lines: 1 });
    expect(saveDialogs[0].defaultUri).toBeDefined();
  });

  it('FIXED: no way to record a live stream to a file (all lines, beyond maxLines) – only snapshots of the ring buffer', () => {
    const cmds = (pkgJson as any).contributes.commands.map((c: any) => c.command);
    expect(cmds.some((c: string) => /record|save(Stream|Live)/i.test(c))).toBe(true);
  });

  it('closing a live panel stops the stream', async () => {
    const panel = await connect();
    await panel.send({ type: 'ready' });
    await wait(50);
    panel.dispose();
    const n = panel.messages.length;
    await wait(1200);
    expect(panel.messages.filter((m) => m.type === 'live').length).toBeLessThanOrEqual(n);
  });
});
