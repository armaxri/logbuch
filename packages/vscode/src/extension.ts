import * as vscode from 'vscode';
import { promises as fs, watch, type FSWatcher } from 'node:fs';
import * as path from 'node:path';
import type { LogbuchConfig } from '@logbuch/core';
import type { EntryDetail } from '@logbuch/web';
import { DetailsViewProvider } from './details';

const VIEW_TYPE = 'logbuch.viewer';
const WORKSPACE_CONFIG_FILES = ['logbuch.config.json', '.vscode/logbuch.json'];
const CHUNK_LINES = 20000;

class LogDocument implements vscode.CustomDocument {
  constructor(readonly uri: vscode.Uri) {}
  dispose() {}
}

export function activate(context: vscode.ExtensionContext) {
  const details = new DetailsViewProvider((file, line) => openSource(file, line));
  const provider = new LogbuchEditorProvider(context, details);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(DetailsViewProvider.id, details),
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.commands.registerCommand('logbuch.open', (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) vscode.commands.executeCommand('vscode.openWith', target, VIEW_TYPE);
    }),
    vscode.commands.registerCommand('logbuch.reopenAsText', () => {
      const uri = provider.activeUri;
      if (uri) vscode.commands.executeCommand('vscode.openWith', uri, 'default');
    }),
    vscode.commands.registerCommand('logbuch.setDefault', () => setDefault(true)),
    vscode.commands.registerCommand('logbuch.unsetDefault', () => setDefault(false)),
    vscode.commands.registerCommand('logbuch.openConfig', openWorkspaceConfig),
  );
}

export function deactivate() {}

async function setDefault(on: boolean) {
  const cfg = vscode.workspace.getConfiguration('workbench');
  const assoc = { ...(cfg.get<Record<string, string>>('editorAssociations') ?? {}) };
  if (on) assoc['*.log'] = VIEW_TYPE; else if (assoc['*.log'] === VIEW_TYPE) delete assoc['*.log'];
  await cfg.update('editorAssociations', assoc, vscode.ConfigurationTarget.Global);
  vscode.window.showInformationMessage(on ? 'Logbuch now opens .log files by default.' : '.log files open as text again.');
}

async function openWorkspaceConfig() {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) { vscode.window.showWarningMessage('Open a folder first.'); return; }
  const uri = vscode.Uri.joinPath(folder.uri, 'logbuch.config.json');
  try { await vscode.workspace.fs.stat(uri); } catch {
    const starter: LogbuchConfig = { formats: [], builtins: {}, defaultFilters: {}, time: { display: 'source' } };
    await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(starter, null, 2) + '\n'));
  }
  await vscode.window.showTextDocument(uri);
}

/**
 * Settings first, then the config files of the workspace folder that contains the log
 * (in a multi-root workspace each folder keeps its own configuration).
 */
async function resolveConfig(doc?: vscode.Uri): Promise<LogbuchConfig> {
  let config: LogbuchConfig = vscode.workspace.getConfiguration('logbuch', doc).get<LogbuchConfig>('config') ?? {};
  const own = doc && vscode.workspace.getWorkspaceFolder(doc);
  const folders = own ? [own] : (vscode.workspace.workspaceFolders ?? []).slice(0, 1);
  for (const folder of folders) {
    for (const rel of WORKSPACE_CONFIG_FILES) {
      try {
        const raw = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder.uri, rel));
        config = { ...config, ...JSON.parse(Buffer.from(raw).toString('utf8')) };
      } catch { /* not present or invalid JSON – the JSON schema reports problems */ }
    }
  }
  return config;
}

class LogbuchEditorProvider implements vscode.CustomReadonlyEditorProvider<LogDocument> {
  activeUri: vscode.Uri | undefined;
  constructor(private readonly context: vscode.ExtensionContext, private readonly details: DetailsViewProvider) {}

  openCustomDocument(uri: vscode.Uri): LogDocument { return new LogDocument(uri); }

  async resolveCustomEditor(doc: LogDocument, panel: vscode.WebviewPanel): Promise<void> {
    const webview = panel.webview;
    const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist');
    webview.options = { enableScripts: true, localResourceRoots: [dist] };
    webview.html = this.html(webview, vscode.Uri.joinPath(dist, 'webview.js'));
    this.activeUri = doc.uri;
    panel.onDidChangeViewState(() => { if (panel.active) this.activeUri = doc.uri; });

    const disposables: vscode.Disposable[] = [];
    let watcher: FSWatcher | undefined;
    let offset = 0;
    let partial = '';

    const post = (msg: unknown) => webview.postMessage(msg);
    const sendConfig = async () => {
      const settings = vscode.workspace.getConfiguration('logbuch', doc.uri);
      const tz = settings.get<string>('timeZone') || undefined;
      post({ type: 'config', config: await resolveConfig(doc.uri), timeZone: tz, details: settings.get<string>('details', 'panel') });
    };

    const loadAll = async () => {
      try {
        if (doc.uri.scheme === 'file') {
          const buf = await fs.readFile(doc.uri.fsPath);
          offset = buf.length;
          sendLines(buf.toString('utf8'));
        } else {
          const buf = await vscode.workspace.fs.readFile(doc.uri);
          sendLines(Buffer.from(buf).toString('utf8'));
        }
      } catch (e) {
        post({ type: 'error', message: `Cannot read ${doc.uri.fsPath}: ${(e as Error).message}` });
      }
    };
    const sendLines = (text: string) => {
      const lines = text.replace(/\r/g, '').split('\n');
      partial = text.endsWith('\n') ? '' : lines.pop() ?? '';
      if (lines.length && lines[lines.length - 1] === '' && partial === '') lines.pop();
      if (!lines.length && !partial) { post({ type: 'load', lines: [], first: true, done: true }); return; }
      if (partial) { lines.push(partial); partial = ''; }
      for (let i = 0; i < lines.length || i === 0; i += CHUNK_LINES) {
        post({ type: 'load', lines: lines.slice(i, i + CHUNK_LINES), first: i === 0, done: i + CHUNK_LINES >= lines.length });
      }
    };

    const tail = async () => {
      try {
        const stat = await fs.stat(doc.uri.fsPath);
        if (stat.size < offset) { await loadAll(); return; } // truncated or rotated
        if (stat.size === offset) return;
        const fh = await fs.open(doc.uri.fsPath, 'r');
        const len = stat.size - offset;
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, offset);
        await fh.close();
        offset = stat.size;
        const text = partial + buf.toString('utf8');
        const lines = text.replace(/\r/g, '').split('\n');
        partial = lines.pop() ?? '';
        if (lines.length) post({ type: 'append', lines });
      } catch { /* file vanished – keep what we have */ }
    };

    disposables.push(webview.onDidReceiveMessage(async (m: { type: string; file?: string; line?: number; message?: string; detail?: EntryDetail; filename?: string; content?: string; lines?: number }) => {
      if (m.type === 'detail' && m.detail) { this.details.show(m.detail); return; }
      if (m.type === 'export' && m.content != null) { await saveExport(doc.uri, m.filename ?? 'logbuch-export.log', m.content, m.lines ?? 0); return; }
      if (m.type === 'ready') {
        await sendConfig();
        await loadAll();
        if (doc.uri.scheme === 'file' && vscode.workspace.getConfiguration('logbuch').get<boolean>('follow', true)) {
          let timer: NodeJS.Timeout | undefined;
          watcher = watch(doc.uri.fsPath, () => { clearTimeout(timer); timer = setTimeout(tail, 100); });
        }
      } else if (m.type === 'openSource' && m.file) {
        await openSource(m.file, m.line, vscode.workspace.getWorkspaceFolder(doc.uri));
      } else if (m.type === 'configError') {
        vscode.window.showErrorMessage(`Logbuch configuration: ${m.message}`);
      }
    }));

    const docFolder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const cfgWatchers = (docFolder ? [docFolder] : vscode.workspace.workspaceFolders ?? []).flatMap((f) =>
      WORKSPACE_CONFIG_FILES.map((rel) => vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(f, rel))));
    for (const w of cfgWatchers) { w.onDidChange(sendConfig); w.onDidCreate(sendConfig); w.onDidDelete(sendConfig); disposables.push(w); }
    disposables.push(vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('logbuch')) sendConfig(); }));

    panel.onDidDispose(() => { watcher?.close(); disposables.forEach((d) => d.dispose()); });
  }

  private html(webview: vscode.Webview, script: vscode.Uri): string {
    const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
html,body{margin:0;padding:0;height:100%;overflow:hidden}
logbuch-viewer{height:100vh;
  --logbuch-bg:var(--vscode-editor-background); --logbuch-panel:var(--vscode-sideBar-background); --logbuch-panel2:var(--vscode-editorWidget-background);
  --logbuch-line:var(--vscode-panel-border); --logbuch-line2:var(--vscode-input-border, var(--vscode-panel-border));
  --logbuch-fg:var(--vscode-editor-foreground); --logbuch-muted:var(--vscode-descriptionForeground); --logbuch-dim:var(--vscode-disabledForeground);
  --logbuch-accent:var(--vscode-textLink-foreground); --logbuch-accent-strong:var(--vscode-button-background);
  --logbuch-selection:var(--vscode-list-activeSelectionBackground); --logbuch-hover:var(--vscode-list-hoverBackground);
  --logbuch-highlight:var(--vscode-editor-findMatchHighlightBackground, #f5d90a); --logbuch-row-line:transparent;
  --logbuch-font-mono:var(--vscode-editor-font-family); --logbuch-font-ui:var(--vscode-font-family);
}
</style></head><body><logbuch-viewer></logbuch-viewer><script nonce="${nonce}" src="${webview.asWebviewUri(script)}"></script></body></html>`;
  }
}

async function saveExport(source: vscode.Uri, filename: string, content: string, lines: number) {
  const base = source.scheme === 'file' ? vscode.Uri.joinPath(source, '..', filename) : undefined;
  const target = await vscode.window.showSaveDialog({ defaultUri: base, saveLabel: 'Export', title: `Export ${lines} lines` });
  if (!target) return;
  await vscode.workspace.fs.writeFile(target, Buffer.from(content, 'utf8'));
  const open = await vscode.window.showInformationMessage(`Exported ${lines} lines to ${vscode.workspace.asRelativePath(target)}`, 'Open');
  if (open) vscode.window.showTextDocument(target);
}

/** Find a source file by name and open it at the line; offer a pick list for several hits. */
async function openSource(file: string, line?: number, folder?: vscode.WorkspaceFolder) {
  const base = path.basename(file.replace(/\\/g, '/'));
  const include = folder ? new vscode.RelativePattern(folder, `**/${base}`) : `**/${base}`;
  const hits = await vscode.workspace.findFiles(include, '**/{node_modules,.git,dist,out,build}/**', 200);
  const norm = file.replace(/\\/g, '/');
  const score = (u: vscode.Uri) => {
    const p = u.path; let s = 0;
    const parts = norm.split('/').reverse(), pp = p.split('/').reverse();
    while (s < parts.length && parts[s] === pp[s]) s++;
    return s;
  };
  const sorted = hits.sort((a, b) => score(b) - score(a) || a.path.length - b.path.length);
  let target: vscode.Uri | undefined;
  if (sorted.length === 1 || (sorted.length > 1 && score(sorted[0]) > score(sorted[1]) && norm.includes('/'))) target = sorted[0];
  else if (sorted.length > 1) {
    const pick = await vscode.window.showQuickPick(sorted.map((u) => ({ label: vscode.workspace.asRelativePath(u), uri: u })), {
      placeHolder: `${sorted.length} files named ${base} – pick one`,
    });
    target = pick?.uri;
  } else {
    const choice = await vscode.window.showInformationMessage(`No file named "${base}" in the workspace.`, 'Search…');
    if (choice) vscode.commands.executeCommand('workbench.action.quickOpen', base);
    return;
  }
  if (!target) return;
  const editor = await vscode.window.showTextDocument(target, { preview: true });
  if (line && line > 0) {
    const pos = new vscode.Position(line - 1, 0);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
  }
}
