import * as vscode from 'vscode';
import { promises as fs, watch, type FSWatcher } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  bytesToText, decodeFile, needsDecoder, registerDecoder, resolveExternalMappings, rotationOf,
  type FormatDefinition, type InputDecoder, type LogbuchConfig, type ViewDefinition,
} from '@logbuch/core';
import type { EntryDetail } from '@logbuch/web';
import { DetailsViewProvider } from './details';
import { mergeSources, type FileLogs } from './sources';
import { TailDecoder, encodingOf, headOf, pollAppended, type PollState } from './tail';
import { describeTarget, parseLiveTarget, rememberTarget, startLive, type LiveTarget } from './live';

const VIEW_TYPE = 'logbuch.viewer';
const WORKSPACE_CONFIG_FILES = ['logbuch.config.json', '.vscode/logbuch.json'];
const CHUNK_LINES = 20000;
const LOG_FILTERS = { Logs: ['log', 'txt', 'gz', 'zip', 'tgz', 'tar', '1', '2', '3'], All: ['*'] };

class LogDocument implements vscode.CustomDocument {
  constructor(readonly uri: vscode.Uri) {}
  dispose() {}
}

let details: DetailsViewProvider;
let activeUris: vscode.Uri[] | undefined;
/** The Logbuch panel that is active (commands and keybindings act on it); `logbuch.active` mirrors it. */
interface ActiveViewer { panel: vscode.WebviewPanel; uris: vscode.Uri[]; post(msg: unknown): void; pickCompare(): Promise<void> }
let activeViewer: ActiveViewer | undefined;
const setActive = (v: ActiveViewer | undefined) => {
  activeViewer = v;
  void vscode.commands.executeCommand('setContext', 'logbuch.active', !!v);
};

/** Commands that are forwarded to the active viewer (host → webview message `command`). */
const VIEWER_COMMANDS = ['exportVisible', 'report', 'focusSearch', 'nextError', 'previousError', 'goTo', 'toggleFollow', 'formatStudio'] as const;

export function activate(context: vscode.ExtensionContext) {
  details = new DetailsViewProvider((file, line) => openSource(file, line));
  const provider = new LogbuchEditorProvider(context);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(DetailsViewProvider.id, details),
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.commands.registerCommand('logbuch.open', (uri?: vscode.Uri, uris?: vscode.Uri[]) => {
      if (uris && uris.length > 1) { openMerged(context, uris); return; }
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) vscode.commands.executeCommand('vscode.openWith', target, VIEW_TYPE);
    }),
    vscode.commands.registerCommand('logbuch.openMerged', async (uri?: vscode.Uri, uris?: vscode.Uri[]) => {
      let picked = uris && uris.length > 1 ? uris : undefined;
      picked ??= await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Merge', title: 'Logbuch: choose log files to merge by time', filters: LOG_FILTERS });
      if (picked?.length) openMerged(context, picked);
    }),
    vscode.commands.registerCommand('logbuch.openSideBySide', async (uri?: vscode.Uri, uris?: vscode.Uri[]) => {
      let picked = uris && uris.length > 1 ? uris : undefined;
      picked ??= await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Open side by side', title: 'Logbuch: choose log files to show side by side (time stays in sync)', filters: LOG_FILTERS });
      if (picked?.length) openSplit(context, picked);
    }),
    vscode.commands.registerCommand('logbuch.openRotated', async (uri?: vscode.Uri) => {
      const target = uri ?? activeUris?.[0] ?? vscode.window.activeTextEditor?.document.uri;
      if (target) await openRotated(context, target);
    }),
    vscode.commands.registerCommand('logbuch.openFile', async () => {
      const picked = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Open in Logbuch', title: 'Logbuch: open log files (also .gz, .zip, .tar and your own formats)' });
      if (!picked?.length) return;
      if (picked.length > 1) { openMerged(context, picked); return; }
      // own panel: works for any file name, also ones the custom editor does not claim (e.g. *.lrec)
      const panel = vscode.window.createWebviewPanel(VIEW_TYPE + '.file', `⚓ ${path.basename(picked[0].fsPath)}`, vscode.ViewColumn.Active, { retainContextWhenHidden: true });
      attachViewer(context, panel, picked);
    }),
    vscode.commands.registerCommand('logbuch.toggle', () => toggleLogbuch(context)),
    vscode.commands.registerCommand('logbuch.reopenAsText', () => {
      const uri = activeUris?.[0];
      if (uri) vscode.commands.executeCommand('vscode.openWith', uri, 'default');
    }),
    ...VIEWER_COMMANDS.map((name) => vscode.commands.registerCommand(`logbuch.${name}`, (arg?: unknown) => {
      if (!activeViewer) { vscode.window.showInformationMessage('Logbuch: open a log in Logbuch first.'); return; }
      activeViewer.post({ type: 'command', name, ...(typeof arg === 'string' ? { text: arg } : {}) });
    })),
    vscode.commands.registerCommand('logbuch.compareWith', () => {
      if (!activeViewer) { vscode.window.showInformationMessage('Logbuch: open a log in Logbuch first.'); return; }
      return activeViewer.pickCompare();
    }),
    vscode.commands.registerCommand('logbuch.connect', (url?: string) => connectStream(context, typeof url === 'string' ? url : undefined)),
    vscode.commands.registerCommand('logbuch.setDefault', () => setDefault(true)),
    vscode.commands.registerCommand('logbuch.unsetDefault', () => setDefault(false)),
    vscode.commands.registerCommand('logbuch.openConfig', () => openWorkspaceConfig()),
    vscode.commands.registerCommand('logbuch.resetState', async () => {
      for (const k of context.workspaceState.keys()) if (k.startsWith('logbuch.state:')) await context.workspaceState.update(k, undefined);
      vscode.window.showInformationMessage('Logbuch: remembered filters, columns and bookmarks were reset. Reopen the log to start fresh.');
    }),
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

function configFolder(doc?: vscode.Uri): vscode.WorkspaceFolder | undefined {
  return (doc && vscode.workspace.getWorkspaceFolder(doc)) ?? vscode.workspace.workspaceFolders?.[0];
}

async function openWorkspaceConfig(doc?: vscode.Uri) {
  const folder = configFolder(doc);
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
 * (in a multi-root workspace each folder keeps its own configuration). `valuesFrom` files
 * are loaded relative to the config file that references them.
 */
async function resolveConfig(doc?: vscode.Uri): Promise<{ config: LogbuchConfig; errors: string[]; files: vscode.Uri[] }> {
  const errors: string[] = [];
  const files: vscode.Uri[] = [];
  // A plain copy: VS Code hands out settings as read-only proxies, which structuredClone (resolveExternalMappings)
  // cannot copy (DataCloneError). Settings are JSON, so a JSON round trip is lossless.
  const settings = JSON.parse(JSON.stringify(vscode.workspace.getConfiguration('logbuch', doc).get<LogbuchConfig>('config') ?? {})) as LogbuchConfig;
  const base = configFolder(doc)?.uri;
  let config = (await resolveExternalMappings(settings, (p) => readText(base ? vscode.Uri.joinPath(base, p) : vscode.Uri.file(p)))).config;
  const folder = configFolder(doc);
  if (folder) {
    for (const rel of WORKSPACE_CONFIG_FILES) {
      const uri = vscode.Uri.joinPath(folder.uri, rel);
      let raw: string;
      try { raw = await readText(uri); } catch { continue; }
      files.push(uri);
      try {
        const parsed = JSON.parse(raw) as LogbuchConfig;
        const dir = vscode.Uri.joinPath(uri, '..');
        const r = await resolveExternalMappings(parsed, (p) => readText(path.isAbsolute(p) ? vscode.Uri.file(p) : vscode.Uri.joinPath(dir, p)));
        errors.push(...r.errors.map((e) => `${rel}: ${e}`));
        errors.push(...(await loadDecoders(r.config.decoders ?? [], dir)));
        config = { ...config, ...r.config };
      } catch (e) {
        errors.push(`${rel}: ${(e as Error).message}`);
      }
    }
  }
  return { config, errors, files };
}

const loadedDecoders = new Map<string, number>();
// a real dynamic import (not rewritten by the bundler), so decoders can be ES modules
const importModule = new Function('url', 'return import(url)') as (url: string) => Promise<{ default?: InputDecoder }>;

/** Load decoder modules for own storage formats (only in trusted workspaces). Returns error messages. */
async function loadDecoders(paths: string[], dir: vscode.Uri): Promise<string[]> {
  if (!paths.length) return [];
  if (!vscode.workspace.isTrusted) return ['decoders are only loaded in trusted workspaces'];
  const errors: string[] = [];
  for (const p of paths) {
    const file = path.isAbsolute(p) ? p : vscode.Uri.joinPath(dir, p).fsPath;
    try {
      const mtime = (await fs.stat(file)).mtimeMs;
      if (loadedDecoders.get(file) === mtime) continue;
      const mod = await importModule(`${pathToFileURL(file).href}?v=${mtime}`);
      const d = mod.default;
      if (!d || typeof d.test !== 'function' || typeof d.decode !== 'function') throw new Error('the default export is not a decoder ({ id, name, test, decode })');
      registerDecoder(d);
      loadedDecoders.set(file, mtime);
    } catch (e) { errors.push(`decoder ${p}: ${(e as Error).message}`); }
  }
  return errors;
}

/** Open a log together with its rotated parts (app.log.1, app.log.2.gz, app-2026-11-12.log …). */
async function openRotated(context: vscode.ExtensionContext, uri: vscode.Uri) {
  const dir = path.dirname(uri.fsPath);
  const base = rotationOf(path.basename(uri.fsPath).replace(/\.(gz|gzip)$/i, '')).base;
  const names = (await fs.readdir(dir)).filter((n) => rotationOf(n.replace(/\.(gz|gzip)$/i, '')).base === base);
  if (names.length < 2) {
    vscode.window.showInformationMessage(`Logbuch: no rotated parts of ${base} found next to it.`);
    vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE);
    return;
  }
  // the current file first: it is the one that is followed
  const current = names.find((n) => n === base) ?? path.basename(uri.fsPath);
  const uris = [current, ...names.filter((n) => n !== current)].map((n) => vscode.Uri.file(path.join(dir, n)));
  const panel = vscode.window.createWebviewPanel(VIEW_TYPE + '.rotated', `⚓ ${base} (+${names.length - 1} rotated)`, vscode.ViewColumn.Active, { retainContextWhenHidden: true });
  attachViewer(context, panel, uris, 'rotated');
}

async function readText(uri: vscode.Uri): Promise<string> {
  return Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
}

/** Lists of logbuch.config.json that the UI can write to, with the key that identifies an item and a label. */
const CONFIG_LISTS = {
  views: { id: 'name', label: 'view' },
  formats: { id: 'id', label: 'format' },
  watches: { id: 'name', label: 'watch' },
  metrics: { id: 'name', label: 'chart' },
  stateMachines: { id: 'name', label: 'state machine' },
} as const;
type ConfigList = keyof typeof CONFIG_LISTS;

const configFileOf = (doc?: vscode.Uri) => { const f = configFolder(doc); return f && vscode.Uri.joinPath(f.uri, 'logbuch.config.json'); };

async function readConfigFile(uri: vscode.Uri): Promise<Record<string, unknown> | null> {
  let raw: string;
  try { raw = await readText(uri); } catch { return {}; } // new file
  try { return JSON.parse(raw); } catch (e) {
    vscode.window.showErrorMessage(`Logbuch: ${vscode.workspace.asRelativePath(uri)} is not valid JSON (${(e as Error).message}) – fix it first.`, 'Open config').then((a) => a && vscode.window.showTextDocument(uri));
    return null;
  }
}

/**
 * Add or update an item (view, format, watch, chart, state machine) in the workspace's logbuch.config.json
 * after asking. Returns true when it was written.
 */
async function persistItem(doc: vscode.Uri | undefined, list: ConfigList, item: Record<string, unknown>, options: { decline?: string } = {}): Promise<boolean> {
  const uri = configFileOf(doc);
  const { id, label } = CONFIG_LISTS[list];
  if (!uri) { vscode.window.showWarningMessage(`Logbuch: open a workspace folder to save a ${label} to logbuch.config.json.`); return false; }
  const cfg = await readConfigFile(uri);
  if (!cfg) return false;
  const items = Array.isArray(cfg[list]) ? [...(cfg[list] as Record<string, unknown>[])] : [];
  const i = items.findIndex((x) => x?.[id] === item[id]);
  const name = String(item.name ?? item[id]);
  const answer = await vscode.window.showInformationMessage(`${i >= 0 ? 'Update' : 'Add'} ${label} “${name}” in ${vscode.workspace.asRelativePath(uri)} so it is shared with your team?`, 'Save to config', options.decline ?? 'Only for me');
  if (answer !== 'Save to config') return false;
  if (i >= 0) items[i] = item; else if (list === 'formats') items.unshift(item); else items.push(item); // own formats are tried first
  cfg[list] = items;
  await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(cfg, null, 2) + '\n'));
  return true;
}

/** Remove an item from logbuch.config.json after asking (e.g. a deleted format). Returns true when it was removed. */
async function removeItem(doc: vscode.Uri | undefined, list: ConfigList, key: string): Promise<boolean> {
  const uri = configFileOf(doc);
  if (!uri) return false;
  const cfg = await readConfigFile(uri);
  const { id, label } = CONFIG_LISTS[list];
  const items = cfg && Array.isArray(cfg[list]) ? (cfg[list] as Record<string, unknown>[]) : [];
  if (!cfg || !items.some((x) => x?.[id] === key)) return false;
  const answer = await vscode.window.showWarningMessage(`Also remove ${label} “${key}” from ${vscode.workspace.asRelativePath(uri)}? Otherwise it comes back when the log is opened again.`, 'Remove from config', 'Only for this session');
  if (answer !== 'Remove from config') return false;
  cfg[list] = items.filter((x) => x?.[id] !== key);
  await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(cfg, null, 2) + '\n'));
  return true;
}

/** File names the Logbuch custom editor is registered for (package.json `customEditors[0].selector`). */
const CLAIMED = /\.(log|txt|gz|zip|tgz|tar)$|\.log\./i;

/**
 * Toggle Logbuch: switch the active text editor to Logbuch – any text file, also ones the custom editor does not claim
 * and untitled buffers – and Logbuch back to the text editor. The tab is replaced unless it has unsaved changes.
 */
async function toggleLogbuch(context: vscode.ExtensionContext) {
  const viewer = activeViewer?.panel.active ? activeViewer : undefined;
  if (viewer) {
    const uri = viewer.uris[0];
    if (!uri) return;
    const column = viewer.panel.viewColumn ?? vscode.ViewColumn.Active;
    if (uri.scheme === 'untitled') {
      const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
      if (doc) await vscode.window.showTextDocument(doc, { viewColumn: column, preview: false });
    } else await vscode.commands.executeCommand('vscode.openWith', uri, 'default', column);
    viewer.panel.dispose();
    return;
  }
  const editor = vscode.window.activeTextEditor;
  if (!editor) { vscode.window.showInformationMessage('Logbuch: open a text file first.'); return; }
  const { document } = editor;
  const uri = document.uri;
  const textTab = vscode.window.tabGroups.activeTabGroup.activeTab;
  const column = editor.viewColumn ?? vscode.ViewColumn.Active;
  if (uri.scheme !== 'untitled' && !document.isDirty && CLAIMED.test(path.basename(uri.path))) {
    await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE, column);
  } else {
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE + '.file', `⚓ ${path.basename(uri.path)}`, column, { retainContextWhenHidden: true });
    attachViewer(context, panel, [uri]);
  }
  // replace the text tab – but never drop unsaved changes (an untitled buffer is always unsaved)
  if (textTab && !document.isDirty && uri.scheme !== 'untitled') await Promise.resolve(vscode.window.tabGroups.close(textTab, true)).catch(() => undefined);
}

class LogbuchEditorProvider implements vscode.CustomReadonlyEditorProvider<LogDocument> {
  constructor(private readonly context: vscode.ExtensionContext) {}
  openCustomDocument(uri: vscode.Uri): LogDocument { return new LogDocument(uri); }
  async resolveCustomEditor(doc: LogDocument, panel: vscode.WebviewPanel): Promise<void> {
    attachViewer(this.context, panel, [doc.uri]);
  }
}

function openMerged(context: vscode.ExtensionContext, uris: vscode.Uri[]) {
  const title = `⚓ ${uris.map((u) => path.basename(u.fsPath)).join(' + ')}`;
  const panel = vscode.window.createWebviewPanel(VIEW_TYPE + '.merged', title, vscode.ViewColumn.Active, { retainContextWhenHidden: true });
  attachViewer(context, panel, uris);
}

function openSplit(context: vscode.ExtensionContext, uris: vscode.Uri[]) {
  const title = `⚓ ${uris.map((u) => path.basename(u.fsPath)).join(' | ')}`;
  const panel = vscode.window.createWebviewPanel(VIEW_TYPE + '.split', title, vscode.ViewColumn.Active, { retainContextWhenHidden: true });
  attachViewer(context, panel, uris, 'split');
}

/** Ask for a stream (recent ones first) and open it in a new Logbuch panel. */
async function connectStream(context: vscode.ExtensionContext, preset?: string) {
  const settings = vscode.workspace.getConfiguration('logbuch');
  const recent = settings.get<string[]>('recentStreams', []) ?? [];
  let text = preset;
  if (!text && recent.length) {
    const NEW = '$(add) Enter a URL, host:port or command…';
    const pick = await vscode.window.showQuickPick([NEW, ...recent], { title: 'Logbuch: connect to a stream', placeHolder: 'A recent stream or a new one' });
    if (!pick) return;
    if (pick !== NEW) text = pick;
  }
  text ??= await vscode.window.showInputBox({
    title: 'Logbuch: connect to a stream',
    prompt: 'ws:// or wss:// (WebSocket), http(s):// (Server-Sent Events), host:port (TCP) or $ command (trusted workspaces)',
    placeHolder: 'wss://example.org/logs',
    validateInput: (v) => { const t = parseLiveTarget(v); return typeof t === 'string' ? t : undefined; },
  });
  if (!text) return;
  const target = parseLiveTarget(text);
  if (typeof target === 'string') { vscode.window.showErrorMessage(`Logbuch: ${target}`); return; }
  if (target.kind === 'command' && !vscode.workspace.isTrusted) {
    vscode.window.showWarningMessage('Logbuch: commands are only run in trusted workspaces.');
    return;
  }
  await settings.update('recentStreams', rememberTarget(recent, text.trim()), vscode.ConfigurationTarget.Global);
  const panel = vscode.window.createWebviewPanel(VIEW_TYPE + '.live', `⚓ ${describeTarget(target)}`, vscode.ViewColumn.Active, { retainContextWhenHidden: true });
  attachViewer(context, panel, [], 'live', target);
}

type Mode = 'single' | 'merged' | 'split' | 'rotated' | 'live';

/**
 * Wire a webview panel to one log (custom editor), several logs merged by time, several logs side by side,
 * or a live stream that runs in the extension host.
 */
function attachViewer(context: vscode.ExtensionContext, panel: vscode.WebviewPanel, uris: vscode.Uri[], mode: Mode = uris.length > 1 ? 'merged' : 'single', live?: LiveTarget) {
  const webview = panel.webview;
  const dist = vscode.Uri.joinPath(context.extensionUri, 'dist');
  webview.options = { enableScripts: true, localResourceRoots: [dist] };
  webview.html = html(webview, vscode.Uri.joinPath(dist, 'webview.js'), mode === 'split', vscode.Uri.joinPath(dist, 'logbuch.iife.js'));
  const first = uris[0] as vscode.Uri | undefined;
  const merged = mode === 'merged';
  const split = mode === 'split';
  const stateKey = live ? `logbuch.state:live:${describeTarget(live)}` : `logbuch.state:${uris.map((u) => u.toString()).join('|')}`;
  /** In split mode every pane remembers its own state, keyed by its file. */
  const paneKey = (pane?: string) => {
    const u = pane ? uris.find((x) => originOf.get(keyOf(x)) === pane) ?? uris.find((x) => path.basename(x.fsPath) === pane) : undefined;
    return u ? `logbuch.state:${u.toString()}` : stateKey;
  };
  activeUris = uris;
  const me: ActiveViewer = { panel, uris, post: (msg) => webview.postMessage(msg), pickCompare: (pane?: string) => pickCompare(pane) };
  setActive(me);
  panel.onDidChangeViewState(() => {
    if (panel.active) { activeUris = uris; setActive(me); } else if (activeViewer === me) setActive(undefined);
  });

  const disposables: vscode.Disposable[] = [];
  const watchers: FSWatcher[] = [];
  const tails = new Map<string, PollState & { decoder: TailDecoder }>();
  /** Origin name of every followed file (merged and side-by-side modes). */
  let originOf = new Map<string, string>();
  const lastNotice = new Map<string, number>();
  const post = (msg: unknown) => webview.postMessage(msg);
  const keyOf = (u: vscode.Uri) => (u.scheme === 'file' ? u.fsPath : u.toString());

  const sendConfig = async () => {
    const settings = vscode.workspace.getConfiguration('logbuch', first);
    // a broken configuration must not keep the log from loading: show it with an empty config and report the error
    const { config, errors } = await resolveConfig(first).catch((e: Error) => ({ config: {} as LogbuchConfig, errors: [`cannot read the configuration: ${e.message}`] }));
    post({ type: 'config', config, errors, timeZone: settings.get<string>('timeZone') || undefined, details: settings.get<string>('details', 'panel') });
  };

  /** Read a file; compressed files, archives and own formats go through the decoders (and are not followed). */
  const readLogs = async (uri: vscode.Uri, followIt = true): Promise<FileLogs> => {
    const name = path.basename(uri.fsPath);
    // an untitled buffer exists only in the editor: show its text (nothing to follow)
    if (uri.scheme === 'untitled') {
      const text = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())?.getText() ?? '';
      return { file: keyOf(uri), logs: [{ name, text }], plain: true };
    }
    const buf = uri.scheme === 'file' ? await fs.readFile(uri.fsPath) : Buffer.from(await vscode.workspace.fs.readFile(uri));
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    if (needsDecoder(name, bytes.subarray(0, 512))) return { file: keyOf(uri), logs: await decodeFile(name, bytes) };
    // in rotated mode only the current file grows
    if (followIt && (mode !== 'rotated' || uri === first)) {
      const mtime = uri.scheme === 'file' ? undefined : await Promise.resolve(vscode.workspace.fs.stat(uri)).then((st) => st.mtime, () => undefined);
      tails.set(keyOf(uri), { offset: buf.length, mtime, head: headOf(bytes), decoder: new TailDecoder(encodingOf(bytes)) });
    }
    return { file: keyOf(uri), logs: [{ name, text: bytesToText(bytes) }], plain: true };
  };
  const postLines = (text: string) => {
    const lines = text.replace(/\r/g, '').split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (!lines.length) { post({ type: 'load', lines: [], first: true, done: true }); return; }
    for (let i = 0; i < lines.length; i += CHUNK_LINES) {
      post({ type: 'load', lines: lines.slice(i, i + CHUNK_LINES), first: i === 0, done: i + CHUNK_LINES >= lines.length });
    }
  };

  const loadAll = async () => {
    if (!first) return;
    try {
      const files = await Promise.all(uris.map((u) => readLogs(u)));
      const merge = mergeSources(files);
      originOf = merge.originOf;
      if (split) {
        post({ type: 'loadSplit', sources: merge.sources });
        for (const src of merge.sources) post({ type: 'state', pane: src.name, state: context.workspaceState.get(paneKey(src.name)) ?? null });
        return;
      }
      if (merge.sources.length > 1) post({ type: 'loadSources', sources: merge.sources });
      else postLines(merge.sources[0]?.text ?? '');
    } catch (e) {
      post({ type: 'error', message: `Cannot read ${first.fsPath}: ${(e as Error).message}` });
    }
  };

  /**
   * Lines appended to a followed file since the last read. Local files are read from the offset; on other file systems
   * (remote, virtual) `stat` decides whether anything changed – VS Code's FileSystem API has no ranged reads, so a
   * grown file is read once and only the new bytes are decoded.
   */
  /** Files being read right now: the watcher and the backup poll must not read the same bytes twice. */
  const reading = new Set<string>();
  const tail = async (uri: vscode.Uri) => {
    const t = tails.get(keyOf(uri));
    if (!t || reading.has(keyOf(uri))) return;
    reading.add(keyOf(uri));
    try {
      let chunk: Uint8Array;
      if (uri.scheme === 'file') {
        const stat = await fs.stat(uri.fsPath);
        if (stat.size < t.offset) { await loadAll(); return; } // truncated or rotated
        if (stat.size === t.offset) return;
        const fh = await fs.open(uri.fsPath, 'r');
        const len = stat.size - t.offset;
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, t.offset);
        await fh.close();
        t.offset = stat.size;
        chunk = buf;
      } else {
        const r = await pollAppended(vscode.workspace.fs, uri, t);
        if (r.kind === 'reset') { await loadAll(); return; }
        if (r.kind === 'none') return;
        chunk = r.bytes;
      }
      const lines = t.decoder.push(chunk);
      const origin = merged || split || originOf.size > 1 ? originOf.get(keyOf(uri)) ?? path.basename(uri.fsPath) : undefined;
      if (lines.length) post({ type: 'append', lines, origin });
    } catch { /* file vanished – keep what we have */ } finally { reading.delete(keyOf(uri)); }
  };

  const pickCompare = async (pane?: string) => {
    const picked = await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: 'Compare', title: 'Compare with log (A = picked file, B = this log)', defaultUri: first && vscode.Uri.joinPath(first, '..') });
    if (!picked?.[0]) return;
    const logs = await readLogs(picked[0], false);
    post({ type: 'compare', pane, name: path.basename(picked[0].fsPath), text: logs.logs.map((l) => l.text.replace(/\n$/, '')).join('\n') });
  };

  /** Live stream: lines are batched (at most every 100 ms) before they are posted to the webview. */
  let stopLive: (() => void) | undefined;
  const connectLive = () => {
    if (!live) return;
    let batch: string[] = [];
    let timer: NodeJS.Timeout | undefined;
    const flush = () => { timer = undefined; if (batch.length) post({ type: 'append', lines: batch, live: true }); batch = []; };
    const stop = startLive(live, {
      lines: (l) => { batch.push(...l); timer ??= setTimeout(flush, 100); },
      status: (status, detail) => { clearTimeout(timer); flush(); post({ type: 'live', status, detail, target: describeTarget(live) }); },
    }, {
      reconnect: vscode.workspace.getConfiguration('logbuch').get<boolean>('streamReconnect', true),
      restartCommand: vscode.workspace.getConfiguration('logbuch').get<boolean>('commandRestart', false),
      cwd: configFolder()?.uri.fsPath,
    });
    stopLive = () => { stop(); clearTimeout(timer); };
  };
  disposables.push({ dispose: () => { stopLive?.(); stopLive = undefined; } });

  /** Follow the files: fs.watch for local files (backed up by a size check), polling through workspace.fs for remote ones. */
  const follow = () => {
    if (!vscode.workspace.getConfiguration('logbuch', first).get<boolean>('follow', true)) return;
    const polled: vscode.Uri[] = [];
    for (const u of uris) {
      if (!tails.has(keyOf(u))) continue;
      if (u.scheme !== 'file') { polled.push(u); continue; }
      let timer: NodeJS.Timeout | undefined;
      try { watchers.push(watch(u.fsPath, () => { clearTimeout(timer); timer = setTimeout(() => tail(u), 100); })); } catch { /* no watcher: polled below */ }
      // fs.watch can miss changes (macOS right after the watch starts, network drives): a size check backs it up
      polled.push(u);
    }
    if (!polled.length) return;
    const ms = Math.max(500, vscode.workspace.getConfiguration('logbuch', first).get<number>('pollInterval', 2000));
    const poll = setInterval(() => { for (const u of polled) void tail(u); }, ms);
    disposables.push({ dispose: () => clearInterval(poll) });
  };

  disposables.push(webview.onDidReceiveMessage(async (m: {
    type: string; file?: string; line?: number | string; message?: string; detail?: EntryDetail; filename?: string;
    content?: string; lines?: number; state?: unknown; view?: ViewDefinition; format?: FormatDefinition | null; name?: string; pane?: string; notify?: boolean; deleted?: string; kind?: string; item?: Record<string, unknown>; rate?: number; threshold?: number;
  }) => {
    switch (m.type) {
      case 'ready': {
        await sendConfig();
        if (!split) post({ type: 'state', state: context.workspaceState.get(stateKey) ?? null });
        await loadAll();
        follow();
        if (live) connectLive();
        break;
      }
      case 'liveStop': stopLive?.(); stopLive = undefined; break;
      case 'liveReconnect': stopLive?.(); connectLive(); break;
      case 'state': await context.workspaceState.update(split ? paneKey(m.pane) : stateKey, m.state); break;
      case 'detail': if (m.detail) details.show(m.detail); break;
      case 'export': if (m.content != null) await saveExport(first, m.filename ?? 'logbuch-export.log', m.content, m.lines ?? 0); break;
      case 'openSource': if (m.file) await openSource(m.file, m.line ? +m.line : undefined, first && vscode.workspace.getWorkspaceFolder(first)); break;
      case 'configError': vscode.window.showErrorMessage(`Logbuch configuration: ${m.message}`, 'Open config').then((a) => a && openWorkspaceConfig(first)); break;
      case 'saveView': if (m.view) await persistItem(first, 'views', m.view as never); break;
      case 'saveFormat':
        if (m.format) await persistItem(first, 'formats', m.format as never, { decline: 'Only for this session' });
        else if (m.deleted) await removeItem(first, 'formats', m.deleted);
        break;
      case 'saveConfig': if (m.kind && m.kind in CONFIG_LISTS && m.item) await persistItem(first, m.kind as ConfigList, m.item); break;
      case 'pickCompare': await pickCompare(m.pane); break;
      case 'pickFiles': await vscode.commands.executeCommand('logbuch.openFile'); break;
      case 'watch': {
        const always = vscode.workspace.getConfiguration('logbuch', first).get<boolean>('notifyWatches', false);
        if (!m.notify && !always) break;
        const last = lastNotice.get(m.name!) ?? 0;
        if (Date.now() - last < 10_000) break; // at most one VS Code message per watch every 10 s
        lastNotice.set(m.name!, Date.now());
        vscode.window.showWarningMessage(`Logbuch watch “${m.name}”${m.threshold ? ` (${m.rate}/min ≥ ${m.threshold})` : ''}: ${String(m.line).slice(0, 200)}`);
        break;
      }
    }
  }));

  const folder = first && vscode.workspace.getWorkspaceFolder(first);
  const cfgWatchers = (folder ? [folder] : vscode.workspace.workspaceFolders ?? []).flatMap((f) =>
    WORKSPACE_CONFIG_FILES.map((rel) => vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(f, rel))));
  for (const w of cfgWatchers) { w.onDidChange(sendConfig); w.onDidCreate(sendConfig); w.onDidDelete(sendConfig); disposables.push(w); }
  disposables.push(vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('logbuch')) sendConfig(); }));
  panel.onDidDispose(() => { if (activeViewer === me) setActive(undefined); watchers.forEach((w) => w.close()); disposables.forEach((d) => d.dispose()); });
}

function html(webview: vscode.Webview, script: vscode.Uri, split: boolean, bundle: vscode.Uri): string {
  const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src ${webview.cspSource}; img-src data:;">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
html,body{margin:0;padding:0;height:100%;overflow:hidden}
logbuch-viewer,logbuch-split{height:100vh;
  --logbuch-bg:var(--vscode-editor-background); --logbuch-panel:var(--vscode-sideBar-background); --logbuch-panel2:var(--vscode-editorWidget-background);
  --logbuch-line:var(--vscode-panel-border); --logbuch-line2:var(--vscode-input-border, var(--vscode-panel-border));
  --logbuch-fg:var(--vscode-editor-foreground); --logbuch-muted:var(--vscode-descriptionForeground); --logbuch-dim:var(--vscode-disabledForeground);
  --logbuch-accent:var(--vscode-textLink-foreground); --logbuch-accent-strong:var(--vscode-button-background);
  --logbuch-selection:var(--vscode-list-activeSelectionBackground); --logbuch-hover:var(--vscode-list-hoverBackground);
  --logbuch-highlight:var(--vscode-editor-findMatchHighlightBackground, #f5d90a); --logbuch-row-line:transparent;
  --logbuch-font-mono:var(--vscode-editor-font-family); --logbuch-font-ui:var(--vscode-font-family);
}
</style></head><body data-bundle="${webview.asWebviewUri(bundle)}" data-vscode-context='{"preventDefaultContextMenuItems":true}'>${split ? '<logbuch-split layout="columns"></logbuch-split>' : '<logbuch-viewer></logbuch-viewer>'}<script nonce="${nonce}" src="${webview.asWebviewUri(script)}"></script></body></html>`;
}

async function saveExport(source: vscode.Uri | undefined, filename: string, content: string, lines: number) {
  const base = source?.scheme === 'file' ? vscode.Uri.joinPath(source, '..', filename) : undefined;
  const target = await vscode.window.showSaveDialog({ defaultUri: base, saveLabel: 'Export', title: filename.startsWith('logbuch-report') ? `Save report (${lines} bookmarks)` : `Export ${lines} lines` });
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
    const parts = norm.split('/').reverse(), pp = u.path.split('/').reverse();
    let s = 0;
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
