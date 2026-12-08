import * as vscode from 'vscode';
import { promises as fs, watch, createWriteStream, type FSWatcher, type WriteStream } from 'node:fs';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  bytesToText, decodeFile, needsDecoder, registerDecoder, resolveExternalMappings, rotationOf,
  type FormatDefinition, type InputDecoder, type LogbuchConfig, type ViewDefinition,
} from '@logbuch/core';
import type { EntryDetail, ExportKind, ExportScope } from '@logbuch/web';
import { DetailsViewProvider } from './details';
import { mergeSources, type FileLogs } from './sources';
import { TailDecoder, encodingOf, headOf, pollAppended, type PollState } from './tail';
import { describeTarget, parseLiveTarget, rememberTarget, startLive, type LiveStatus, type LiveTarget } from './live';
import { STREAM_BYTES, readRangeSliced, tailFile } from './largefile';

const VIEW_TYPE = 'logbuch.viewer';
const WORKSPACE_CONFIG_FILES = ['logbuch.config.json', '.vscode/logbuch.json'];
const CHUNK_LINES = 20000;
const DEFAULT_MAX_LINES = 200000;
const LOG_FILTERS = { Logs: ['log', 'txt', 'gz', 'zip', 'tgz', 'tar', '1', '2', '3'], All: ['*'] };
/** Webview panels (not custom editors) that are restored after a reload: view type suffix → mode. */
const PANEL_MODES = { file: 'single', merged: 'merged', split: 'split', rotated: 'rotated', live: 'live' } as const;
/** File name patterns the “default editor” association covers (the custom editor claims rotated parts too). */
const DEFAULT_PATTERNS = ['*.log', '*.log.*'];

class LogDocument implements vscode.CustomDocument {
  constructor(readonly uri: vscode.Uri) {}
  dispose() {}
}

let details: DetailsViewProvider;
/** A Logbuch panel: commands and keybindings act on the active one; `logbuch.active` mirrors it. */
interface Viewer {
  panel: vscode.WebviewPanel;
  uris: vscode.Uri[];
  live?: LiveTarget;
  /** Opened through the custom editor (the tab is VS Code's), not as an own webview panel. */
  custom: boolean;
  post(msg: unknown): void;
  pickCompare(): Promise<void>;
  sendConfig(): Promise<void>;
  record(): Promise<void>;
  stopRecording(): void;
  readonly recording: boolean;
}
let activeViewer: Viewer | undefined;
/** Every open Logbuch panel (configuration reloads, recordings). */
const viewers = new Set<Viewer>();
const setContext = (key: string, value: unknown) => void vscode.commands.executeCommand('setContext', key, value);
const setActive = (v: Viewer | undefined) => {
  activeViewer = v;
  setContext('logbuch.active', !!v);
  setContext('logbuch.activeLive', !!v?.live);
};
const updateRecording = () => setContext('logbuch.recording', [...viewers].some((v) => v.recording));

/** “1 line”, “12,345 lines”. */
const count = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const nonce = () => randomBytes(16).toString('hex');
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

/** Commands that are forwarded to the active viewer (host → webview message `command`). */
const VIEWER_COMMANDS = ['exportVisible', 'sharePage', 'focusSearch', 'nextError', 'previousError', 'goTo', 'toggleFollow', 'formatStudio'] as const;

/** Configuration errors already shown (message → time): one toast per distinct message, not one per panel. */
const shownErrors = new Map<string, number>();
/** Watches muted from their notification (this window, until VS Code restarts). */
const mutedWatches = new Set<string>();
let lastWatchNotice = 0;

export function activate(context: vscode.ExtensionContext) {
  details = new DetailsViewProvider((file, line) => openSource(file, line));
  const provider = new LogbuchEditorProvider(context);
  const noViewer = () => { vscode.window.showInformationMessage('Logbuch: open a log in Logbuch first.'); };
  setActive(undefined);
  shownErrors.clear(); mutedWatches.clear(); lastWatchNotice = 0;
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(DetailsViewProvider.id, details),
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    ...Object.entries(PANEL_MODES).map(([suffix, mode]) => vscode.window.registerWebviewPanelSerializer(`${VIEW_TYPE}.${suffix}`, {
      deserializeWebviewPanel: (panel: vscode.WebviewPanel, state: unknown) => restorePanel(context, panel, mode, state),
    })),
    vscode.commands.registerCommand('logbuch.open', (uri?: vscode.Uri, uris?: vscode.Uri[]) => {
      if (uris && uris.length > 1) { openMerged(context, uris); return; }
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) vscode.commands.executeCommand('vscode.openWith', target, VIEW_TYPE);
      else vscode.window.showInformationMessage('Logbuch: open a log file first, or use “Logbuch: Open Log Files…”.');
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
      const target = uri ?? activeViewer?.uris[0] ?? vscode.window.activeTextEditor?.document.uri;
      if (target) await openRotated(context, target);
    }),
    vscode.commands.registerCommand('logbuch.openFile', async () => {
      const picked = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Open in Logbuch', title: 'Logbuch: open log files (also .gz, .zip, .tar and your own formats)' });
      if (!picked?.length) return;
      if (picked.length > 1) { openMerged(context, picked); return; }
      openFilePanel(context, picked[0]);
    }),
    vscode.commands.registerCommand('logbuch.toggle', () => toggleLogbuch(context)),
    vscode.commands.registerCommand('logbuch.reopenAsText', async () => {
      const v = activeViewer;
      const uri = v?.uris[0];
      if (!v || !uri) return;
      const column = v.panel.viewColumn ?? vscode.ViewColumn.Active;
      await vscode.commands.executeCommand('vscode.openWith', uri, 'default', column);
      // an own panel is not replaced by VS Code (a custom editor tab is)
      if (!v.custom) v.panel.dispose();
    }),
    ...VIEWER_COMMANDS.map((name) => vscode.commands.registerCommand(`logbuch.${name}`, (arg?: unknown) => {
      if (!activeViewer) return noViewer();
      activeViewer.post({ type: 'command', name, ...(typeof arg === 'string' ? { text: arg } : {}) });
    })),
    vscode.commands.registerCommand('logbuch.export', async () => {
      const v = activeViewer;
      if (!v) return noViewer();
      const choice = await pickExport();
      if (choice) v.post({ type: 'command', name: 'export', ...choice });
    }),
    vscode.commands.registerCommand('logbuch.compareWith', () => {
      if (!activeViewer) return noViewer();
      return activeViewer.pickCompare();
    }),
    vscode.commands.registerCommand('logbuch.connect', (url?: string) => connectStream(context, typeof url === 'string' ? url : undefined)),
    vscode.commands.registerCommand('logbuch.recordStream', () => {
      if (!activeViewer?.live) { vscode.window.showInformationMessage('Logbuch: connect to a stream first (Logbuch: Connect to Stream…).'); return; }
      return activeViewer.record();
    }),
    vscode.commands.registerCommand('logbuch.stopRecording', () => {
      const v = activeViewer?.recording ? [activeViewer] : [...viewers].filter((x) => x.recording);
      for (const x of v) x.stopRecording();
    }),
    vscode.commands.registerCommand('logbuch.setDefault', () => setDefault(true)),
    vscode.commands.registerCommand('logbuch.unsetDefault', () => setDefault(false)),
    vscode.commands.registerCommand('logbuch.openConfig', () => openWorkspaceConfig()),
    vscode.commands.registerCommand('logbuch.resetState', async () => {
      for (const k of context.workspaceState.keys()) if (k.startsWith('logbuch.state:')) await context.workspaceState.update(k, undefined);
      vscode.window.showInformationMessage('Logbuch: remembered filters, columns and bookmarks were reset. Reopen the log to start fresh.');
    }),
    // decoders are only loaded in trusted workspaces: load them as soon as the workspace is trusted
    vscode.workspace.onDidGrantWorkspaceTrust(() => { for (const v of viewers) void v.sendConfig(); }),
    { dispose: () => { for (const v of viewers) v.stopRecording(); } },
  );
}

/** Export… from the palette: which lines, in which form, redacted or not. */
async function pickExport(): Promise<{ scope: ExportScope; kind: ExportKind; redact: boolean } | undefined> {
  type Item<T> = vscode.QuickPickItem & { value?: T };
  const scopes: Item<ExportScope>[] = [
    { label: 'Visible lines', description: 'what the filters and the search show', value: 'visible' },
    { label: 'Selected lines', value: 'selected' },
    { label: 'All lines', description: 'every line Logbuch holds, without filters', value: 'all' },
  ];
  const scope = (await vscode.window.showQuickPick(scopes, { title: 'Logbuch: Export (1/2)', placeHolder: 'Which lines?' }))?.value;
  if (!scope) return undefined;
  const kinds: Item<{ kind: ExportKind; redact: boolean }>[] = [];
  const forms: [ExportKind, string, string][] = [['raw', 'Raw lines', '.log, as in the source'], ['shown', 'As shown', '.tsv with the visible columns'], ['json', 'JSON', '.json with all parsed fields']];
  for (const redact of [false, true]) {
    if (redact) kinds.push({ label: 'Redacted: IP and e-mail addresses, tokens and your redact rules are replaced', kind: vscode.QuickPickItemKind.Separator });
    for (const [kind, label, description] of forms) kinds.push({ label: redact ? `${label}, redacted` : label, description, value: { kind, redact } });
  }
  const form = (await vscode.window.showQuickPick(kinds, { title: 'Logbuch: Export (2/2)', placeHolder: 'Which form?' }))?.value;
  return form && { scope, ...form };
}

/** Open one file in an own Logbuch panel: works for any file name, also ones the custom editor does not claim. */
function openFilePanel(context: vscode.ExtensionContext, uri: vscode.Uri, column: vscode.ViewColumn = vscode.ViewColumn.Active) {
  const panel = vscode.window.createWebviewPanel(VIEW_TYPE + '.file', `⚓ ${path.basename(uri.path)}`, column, { retainContextWhenHidden: true });
  attachViewer(context, panel, [uri]);
}

/** Restore a Logbuch panel after a reload (merged, side by side, file, rotated or live). */
async function restorePanel(context: vscode.ExtensionContext, panel: vscode.WebviewPanel, mode: Mode, state: unknown): Promise<void> {
  const r = (state as { restore?: { uris?: string[]; live?: string } } | undefined)?.restore;
  const uris = (r?.uris ?? []).map((u) => vscode.Uri.parse(u)).filter((u) => u.scheme !== 'untitled');
  if (mode === 'live') {
    const target = r?.live ? parseLiveTarget(r.live) : undefined;
    if (!target || typeof target === 'string') { panel.dispose(); return; }
    // a restored stream reconnects only when asked (a $ command runs again, a server is contacted again)
    const allowed = target.kind !== 'command' || vscode.workspace.isTrusted;
    const answer = allowed ? await vscode.window.showInformationMessage(`Logbuch: reconnect to ${describeTarget(target)}?`, 'Reconnect', 'Close') : undefined;
    if (answer !== 'Reconnect') { panel.dispose(); return; }
    attachViewer(context, panel, [], 'live', target);
    return;
  }
  if (!uris.length) { panel.dispose(); return; }
  attachViewer(context, panel, uris, mode);
}

export function deactivate() {}

async function setDefault(on: boolean) {
  const cfg = vscode.workspace.getConfiguration('workbench');
  const assoc = { ...(cfg.get<Record<string, string>>('editorAssociations') ?? {}) };
  for (const p of DEFAULT_PATTERNS) {
    if (on) assoc[p] = VIEW_TYPE; else if (assoc[p] === VIEW_TYPE) delete assoc[p];
  }
  await cfg.update('editorAssociations', assoc, vscode.ConfigurationTarget.Global);
  vscode.window.showInformationMessage(on ? 'Logbuch now opens .log files (and rotated parts like app.log.1) by default.' : 'Logbuch: .log files open as text again.');
}

function configFolder(doc?: vscode.Uri): vscode.WorkspaceFolder | undefined {
  return (doc && vscode.workspace.getWorkspaceFolder(doc)) ?? vscode.workspace.workspaceFolders?.[0];
}

async function openWorkspaceConfig(doc?: vscode.Uri) {
  const folder = configFolder(doc);
  if (!folder) {
    const open = await vscode.window.showWarningMessage('Logbuch: open a folder to create a logbuch.config.json in it.', 'Open Folder…');
    if (open) await vscode.commands.executeCommand('workbench.action.files.openFolder');
    return;
  }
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
        // decoder paths are relative to the workspace folder (also in .vscode/logbuch.json)
        errors.push(...(await loadDecoders(r.config.decoders ?? [], folder.uri)));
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
  const dir = vscode.Uri.joinPath(uri, '..');
  const base = rotationOf(path.basename(uri.path).replace(/\.(gz|gzip)$/i, '')).base;
  // workspace.fs: also on remote and virtual file systems
  const entries = await Promise.resolve(vscode.workspace.fs.readDirectory(dir)).catch(() => [] as [string, vscode.FileType][]);
  const names = entries.map(([n]) => n).filter((n) => rotationOf(n.replace(/\.(gz|gzip)$/i, '')).base === base);
  if (names.length < 2) {
    vscode.window.showInformationMessage(`Logbuch: no rotated parts of ${base} found next to it.`);
    vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE);
    return;
  }
  // the current file first: it is the one that is followed
  const current = names.find((n) => n === base) ?? path.basename(uri.path);
  const uris = [current, ...names.filter((n) => n !== current)].map((n) => vscode.Uri.joinPath(dir, n));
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
  highlights: { id: 'name', label: 'row colour rule' },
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
    openFilePanel(context, uri, column);
  }
  // replace the text tab – but never drop unsaved changes (an untitled buffer is always unsaved)
  if (textTab && !document.isDirty && uri.scheme !== 'untitled') await Promise.resolve(vscode.window.tabGroups.close(textTab, true)).catch(() => undefined);
}

class LogbuchEditorProvider implements vscode.CustomReadonlyEditorProvider<LogDocument> {
  constructor(private readonly context: vscode.ExtensionContext) {}
  openCustomDocument(uri: vscode.Uri): LogDocument { return new LogDocument(uri); }
  async resolveCustomEditor(doc: LogDocument, panel: vscode.WebviewPanel): Promise<void> {
    attachViewer(this.context, panel, [doc.uri], 'single', undefined, true);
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

/** What a webview sends to the host. */
interface WebviewMessage {
  type: string; file?: string; line?: number | string; message?: string; detail?: EntryDetail; filename?: string;
  content?: string; lines?: number; state?: unknown; view?: ViewDefinition; format?: FormatDefinition | null; name?: string; pane?: string; exportFormat?: string;
  notify?: boolean; deleted?: string; kind?: string; item?: Record<string, unknown>; rate?: number; threshold?: number;
  redacted?: boolean; dropped?: number; maxLines?: number; live?: boolean;
}

const LIVE_LABEL: Record<LiveStatus, string> = { connecting: 'connecting', open: 'connected', closed: 'disconnected', error: 'error' };

/**
 * Wire a webview panel to one log (custom editor), several logs merged by time, several logs side by side,
 * or a live stream that runs in the extension host.
 */
function attachViewer(context: vscode.ExtensionContext, panel: vscode.WebviewPanel, uris: vscode.Uri[], mode: Mode = uris.length > 1 ? 'merged' : 'single', live?: LiveTarget, custom = false) {
  const webview = panel.webview;
  const dist = vscode.Uri.joinPath(context.extensionUri, 'dist');
  webview.options = { enableScripts: true, localResourceRoots: [dist] };
  // restored after a reload by the panel serializer (custom editors are restored by VS Code itself)
  const restore = custom ? undefined : { uris: uris.map((u) => u.toString()), live: live && describeTarget(live) };
  webview.html = html(webview, vscode.Uri.joinPath(dist, 'webview.js'), mode === 'split', vscode.Uri.joinPath(dist, 'logbuch.iife.js'), restore);
  const first = uris[0] as vscode.Uri | undefined;
  const merged = mode === 'merged';
  const split = mode === 'split';
  const stateKey = live ? `logbuch.state:live:${describeTarget(live)}` : `logbuch.state:${uris.map((u) => u.toString()).join('|')}`;
  /** In split mode every pane remembers its own state, keyed by its file. */
  const paneKey = (pane?: string) => {
    const u = pane ? uris.find((x) => originOf.get(keyOf(x)) === pane) ?? uris.find((x) => path.basename(x.fsPath) === pane) : undefined;
    return u ? `logbuch.state:${u.toString()}` : stateKey;
  };

  const disposables: vscode.Disposable[] = [];
  const watchers: FSWatcher[] = [];
  const tails = new Map<string, PollState & { decoder: TailDecoder }>();
  /** Origin name of every followed file (merged and side-by-side modes). */
  let originOf = new Map<string, string>();
  const lastNotice = new Map<string, number>();
  const post = (msg: unknown) => webview.postMessage(msg);
  const keyOf = (u: vscode.Uri) => (u.scheme === 'file' ? u.fsPath : u.toString());
  /** Ring buffer size of the configuration (large files are read only up to it). */
  let maxLines = DEFAULT_MAX_LINES;

  /** Live stream: status bar item while the panel is active or records, and the recording itself. */
  let liveStatus: LiveStatus = 'connecting';
  let liveLines = 0;
  let rec: { stream: WriteStream; uri: vscode.Uri; lines: number; failed?: boolean } | undefined;
  const item = live ? vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50) : undefined;
  const updateItem = () => {
    if (!item || !live) return;
    if (rec) {
      item.text = `$(record) REC ${count(rec.lines, 'line')}`;
      item.tooltip = `Logbuch: recording ${describeTarget(live)} to ${vscode.workspace.asRelativePath(rec.uri)} – click to stop`;
      item.command = 'logbuch.stopRecording';
    } else {
      item.text = `$(radio-tower) ${LIVE_LABEL[liveStatus]} · ${count(liveLines, 'line')}`;
      item.tooltip = `Logbuch: ${describeTarget(live)}`;
      item.command = undefined;
    }
    if (rec || panel.active) item.show(); else item.hide();
  };

  const me: Viewer = {
    panel, uris, live, custom,
    post: (msg) => { void post(msg); },
    pickCompare: (pane?: string) => pickCompare(pane),
    sendConfig: () => sendConfig(),
    record: () => record(),
    stopRecording: () => stopRecording(),
    get recording() { return !!rec; },
  };
  viewers.add(me);
  // a panel resolved in the background (restore, another editor group) must not take the keybindings
  if (panel.active) setActive(me);
  panel.onDidChangeViewState(() => {
    if (panel.active) setActive(me); else if (activeViewer === me) setActive(undefined);
    updateItem();
  });

  const sendConfig = async () => {
    const settings = vscode.workspace.getConfiguration('logbuch', first);
    // a broken configuration must not keep the log from loading: show it with an empty config and report the error
    const { config, errors } = await resolveConfig(first).catch((e: Error) => ({ config: {} as LogbuchConfig, errors: [`cannot read the configuration: ${e.message}`] }));
    maxLines = config.maxLines && config.maxLines > 0 ? config.maxLines : DEFAULT_MAX_LINES;
    post({ type: 'config', config, errors, timeZone: settings.get<string>('timeZone') || undefined, details: settings.get<string>('details', 'panel') });
  };

  type Read = FileLogs & { lines?: string[]; skipped?: number };
  /** Read a file; compressed files, archives and own formats go through the decoders (and are not followed). */
  const readLogs = async (uri: vscode.Uri, followIt = true): Promise<Read> => {
    const name = path.basename(uri.path);
    // an untitled buffer exists only in the editor: show its text (nothing to follow)
    if (uri.scheme === 'untitled') {
      const text = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())?.getText() ?? '';
      return { file: keyOf(uri), logs: [{ name, text }], plain: true };
    }
    const followed = followIt && (mode !== 'rotated' || uri === first); // in rotated mode only the current file grows
    // a large local log: only its last maxLines lines are read (the viewer would drop the others anyway)
    if (uri.scheme === 'file') {
      const size = (await fs.stat(uri.fsPath)).size;
      if (size > STREAM_BYTES) {
        const fh = await fs.open(uri.fsPath, 'r');
        const head = Buffer.alloc(512);
        try { await fh.read(head, 0, 512, 0); } finally { await fh.close(); }
        if (!needsDecoder(name, new Uint8Array(head))) {
          const t = await tailFile(uri.fsPath, maxLines);
          if (followed) tails.set(keyOf(uri), { offset: t.bytes, head: t.head, decoder: new TailDecoder(t.encoding) });
          return { file: keyOf(uri), logs: [{ name, text: t.lines.join('\n') }], plain: true, lines: t.lines, skipped: t.skipped };
        }
      }
    }
    const buf = uri.scheme === 'file' ? await fs.readFile(uri.fsPath) : Buffer.from(await vscode.workspace.fs.readFile(uri));
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    if (needsDecoder(name, bytes.subarray(0, 512))) return { file: keyOf(uri), logs: await decodeFile(name, bytes) };
    if (followed) {
      const mtime = uri.scheme === 'file' ? undefined : await Promise.resolve(vscode.workspace.fs.stat(uri)).then((st) => st.mtime, () => undefined);
      tails.set(keyOf(uri), { offset: buf.length, mtime, head: headOf(bytes), decoder: new TailDecoder(encodingOf(bytes)) });
    }
    return { file: keyOf(uri), logs: [{ name, text: bytesToText(bytes) }], plain: true };
  };
  const postLines = (lines: string[], skipped = 0) => {
    if (!lines.length) { post({ type: 'load', lines: [], first: true, done: true, skipped }); return; }
    for (let i = 0; i < lines.length; i += CHUNK_LINES) {
      post({ type: 'load', lines: lines.slice(i, i + CHUNK_LINES), first: i === 0, done: i + CHUNK_LINES >= lines.length, ...(i === 0 && skipped ? { skipped } : {}) });
    }
  };
  const splitLines = (text: string) => {
    const lines = text.replace(/\r/g, '').split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines;
  };

  const loadAll = async () => {
    if (!first) return;
    try {
      const files = await Promise.all(uris.map((u) => readLogs(u)));
      const merge = mergeSources(files);
      originOf = merge.originOf;
      const skipped = files.reduce((n, f) => n + (f.skipped ?? 0), 0);
      if (split) {
        // each pane says how many lines of its own file were not read
        const skippedOf = new Map<string, number>();
        for (const f of files) {
          const name = f.skipped ? merge.originOf.get(f.file) : undefined;
          if (name) skippedOf.set(name, (skippedOf.get(name) ?? 0) + f.skipped!);
        }
        post({ type: 'loadSplit', sources: merge.sources.map((s) => (skippedOf.has(s.name) ? { ...s, skipped: skippedOf.get(s.name) } : s)) });
        for (const src of merge.sources) post({ type: 'state', pane: src.name, state: context.workspaceState.get(paneKey(src.name)) ?? null });
        return;
      }
      if (merge.sources.length > 1) post({ type: 'loadSources', sources: merge.sources, ...(skipped ? { skipped } : {}) });
      else if (files.length === 1 && files[0].lines) postLines(files[0].lines, skipped);
      else postLines(splitLines(merge.sources[0]?.text ?? ''));
    } catch (e) {
      post({ type: 'error', message: `Cannot read ${first.fsPath}: ${(e as Error).message}` });
    }
  };

  /** Files being read right now: the watcher and the backup poll must not read the same bytes twice. */
  const reading = new Set<string>();
  /**
   * Lines appended to a followed file since the last read. Local files are read from the offset (in slices, so a big
   * copy into the log is not read at once); on other file systems (remote, virtual) `stat` decides whether anything
   * changed – VS Code's FileSystem API has no ranged reads, so a grown file is read once and only the new bytes are
   * decoded.
   */
  const tail = async (uri: vscode.Uri) => {
    const t = tails.get(keyOf(uri));
    if (!t || reading.has(keyOf(uri))) return;
    reading.add(keyOf(uri));
    const origin = merged || split || originOf.size > 1 ? originOf.get(keyOf(uri)) ?? path.basename(uri.fsPath) : undefined;
    const send = (lines: string[]) => {
      for (let i = 0; i < lines.length; i += CHUNK_LINES) post({ type: 'append', lines: i === 0 && lines.length <= CHUNK_LINES ? lines : lines.slice(i, i + CHUNK_LINES), origin });
    };
    try {
      if (uri.scheme === 'file') {
        const stat = await fs.stat(uri.fsPath);
        if (stat.size < t.offset) { await loadAll(); return; } // truncated or rotated
        if (stat.size === t.offset) return;
        const len = stat.size - t.offset;
        t.offset += await readRangeSliced(uri.fsPath, t.offset, len, (bytes) => send(t.decoder.push(bytes)));
      } else {
        const r = await pollAppended(vscode.workspace.fs, uri, t);
        if (r.kind === 'reset') { await loadAll(); return; }
        if (r.kind === 'none') return;
        send(t.decoder.push(r.bytes));
      }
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
    const flush = () => { timer = undefined; if (batch.length) post({ type: 'append', lines: batch, live: true }); batch = []; updateItem(); };
    const stop = startLive(live, {
      lines: (l) => {
        // no spread: one delivery can hold more lines than a call accepts arguments
        if (!batch.length) batch = l.slice(); else for (const x of l) batch.push(x);
        liveLines += l.length;
        if (rec && !rec.failed) { rec.stream.write(l.join('\n') + '\n'); rec.lines += l.length; }
        timer ??= setTimeout(flush, 100);
      },
      status: (status, detail) => { clearTimeout(timer); flush(); liveStatus = status; updateItem(); post({ type: 'live', status, detail, target: describeTarget(live) }); },
    }, {
      reconnect: vscode.workspace.getConfiguration('logbuch').get<boolean>('streamReconnect', true),
      restartCommand: vscode.workspace.getConfiguration('logbuch').get<boolean>('commandRestart', false),
      cwd: configFolder()?.uri.fsPath,
    });
    stopLive = () => { stop(); clearTimeout(timer); };
  };
  disposables.push({ dispose: () => { stopLive?.(); stopLive = undefined; } });

  /** Record every line of the stream to a file – independent of the line limit (maxLines) of the viewer. */
  const record = async () => {
    if (!live) return;
    if (rec) {
      const a = await vscode.window.showInformationMessage(`Logbuch: already recording to ${vscode.workspace.asRelativePath(rec.uri)}.`, 'Stop Recording');
      if (a) stopRecording();
      return;
    }
    const name = `logbuch-${describeTarget(live).replace(/^[a-z]+:\/\//i, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'stream'}-${stamp()}.log`;
    const target = await vscode.window.showSaveDialog({ defaultUri: exportUri(undefined, name), saveLabel: 'Record', title: `Record ${describeTarget(live)} to a file` });
    if (!target) return;
    if (target.scheme !== 'file' && target.scheme !== 'vscode-remote') { vscode.window.showErrorMessage('Logbuch: a stream can only be recorded to a file on disk.'); return; }
    const stream = createWriteStream(target.fsPath, { flags: 'w' });
    const r = { stream, uri: target, lines: 0, failed: false };
    stream.on('error', (e) => {
      r.failed = true;
      vscode.window.showErrorMessage(`Logbuch: recording to ${path.basename(target.fsPath)} stopped: ${e.message}`);
      if (rec === r) { rec = undefined; updateItem(); updateRecording(); }
    });
    rec = r;
    updateItem(); updateRecording();
    vscode.window.showInformationMessage(`Logbuch: recording new lines of ${describeTarget(live)} to ${vscode.workspace.asRelativePath(target)}. Lines that are already shown are not included (use Export… for them).`);
  };
  const stopRecording = (quiet = false) => {
    const r = rec;
    if (!r) return;
    rec = undefined;
    r.stream.end();
    updateItem(); updateRecording();
    if (quiet || r.failed) return;
    void vscode.window.showInformationMessage(`Logbuch: recorded ${count(r.lines, 'line')} to ${vscode.workspace.asRelativePath(r.uri)}.`, 'Open').then((a) => { if (a) void vscode.window.showTextDocument(r.uri); });
  };
  disposables.push({ dispose: () => stopRecording() });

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

  disposables.push(webview.onDidReceiveMessage(async (m: WebviewMessage) => {
    switch (m.type) {
      case 'ready': {
        if (panel.active && activeViewer !== me) setActive(me);
        await sendConfig();
        if (!split) post({ type: 'state', state: context.workspaceState.get(stateKey) ?? null });
        await loadAll();
        follow();
        if (live) connectLive();
        updateItem();
        break;
      }
      case 'liveStop': stopLive?.(); stopLive = undefined; break;
      case 'liveReconnect': stopLive?.(); connectLive(); break;
      case 'state': await context.workspaceState.update(split ? paneKey(m.pane) : stateKey, m.state); break;
      case 'detail': if (m.detail) details.show(m.detail); break;
      case 'export':
        if (m.content != null) {
          await saveExport(first, m.filename ?? 'logbuch-export.log', m.content, {
            format: m.exportFormat, lines: m.lines ?? 0, redacted: !!m.redacted, dropped: m.dropped ?? 0, maxLines: m.maxLines ?? maxLines, live: !!live,
          });
        }
        break;
      case 'openSource': if (m.file) await openSource(m.file, m.line ? +m.line : undefined, first && vscode.workspace.getWorkspaceFolder(first)); break;
      case 'configError': {
        // several panels report the same broken configuration: one toast per distinct message
        const msg = m.message ?? '';
        if (Date.now() - (shownErrors.get(msg) ?? -Infinity) < 30_000) break;
        shownErrors.set(msg, Date.now());
        void vscode.window.showErrorMessage(`Logbuch configuration: ${msg}`, 'Open config').then((a) => a && openWorkspaceConfig(first));
        break;
      }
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
        const name = m.name ?? '';
        if ((!m.notify && !always) || mutedWatches.has(name)) break;
        const now = Date.now();
        // at most one VS Code message per watch every 10 s, and one every 3 s overall
        if (now - (lastNotice.get(name) ?? -Infinity) < 10_000 || now - lastWatchNotice < 3_000) break;
        lastNotice.set(name, now);
        lastWatchNotice = now;
        void vscode.window.showWarningMessage(`Logbuch watch “${name}”${m.threshold ? ` (${m.rate}/min ≥ ${m.threshold})` : ''}: ${String(m.line).slice(0, 200)}`, 'Show', 'Mute').then((a) => {
          if (a === 'Show') panel.reveal();
          else if (a === 'Mute') { mutedWatches.add(name); vscode.window.setStatusBarMessage(`Logbuch: watch “${name}” muted until VS Code restarts`, 4000); }
        });
        break;
      }
    }
  }));

  const folder = first && vscode.workspace.getWorkspaceFolder(first);
  const cfgWatchers = (folder ? [folder] : vscode.workspace.workspaceFolders ?? []).flatMap((f) =>
    WORKSPACE_CONFIG_FILES.map((rel) => vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(f, rel))));
  for (const w of cfgWatchers) { w.onDidChange(sendConfig); w.onDidCreate(sendConfig); w.onDidDelete(sendConfig); disposables.push(w); }
  disposables.push(vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('logbuch')) sendConfig(); }));
  panel.onDidDispose(() => {
    viewers.delete(me);
    if (activeViewer === me) setActive(undefined);
    watchers.forEach((w) => w.close());
    disposables.forEach((d) => d.dispose());
    item?.dispose();
    updateRecording();
  });
}

const escAttr = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function html(webview: vscode.Webview, script: vscode.Uri, split: boolean, bundle: vscode.Uri, restore?: unknown): string {
  const n = nonce();
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${n}'; connect-src ${webview.cspSource}; img-src data:;">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
html,body{margin:0;padding:0;height:100%;overflow:hidden}
logbuch-viewer,logbuch-split{height:100vh;
  --logbuch-bg:var(--vscode-editor-background); --logbuch-panel:var(--vscode-sideBar-background, var(--vscode-editor-background)); --logbuch-panel2:var(--vscode-editorWidget-background);
  --logbuch-line:var(--vscode-panel-border, var(--vscode-contrastBorder)); --logbuch-line2:var(--vscode-input-border, var(--vscode-panel-border));
  --logbuch-fg:var(--vscode-editor-foreground); --logbuch-muted:var(--vscode-descriptionForeground); --logbuch-dim:var(--vscode-disabledForeground);
  --logbuch-accent:var(--vscode-textLink-foreground); --logbuch-accent-strong:var(--vscode-button-background);
  --logbuch-selection:var(--vscode-list-activeSelectionBackground, var(--vscode-editor-selectionBackground)); --logbuch-hover:var(--vscode-list-hoverBackground);
  --logbuch-highlight:var(--vscode-editor-findMatchHighlightBackground, #f5d90a); --logbuch-row-line:transparent;
  --logbuch-ok:var(--vscode-testing-iconPassed); --logbuch-unparsed:var(--vscode-terminal-ansiMagenta);
  --logbuch-anchor:var(--vscode-badge-background); --logbuch-anchor-fg:var(--vscode-badge-foreground);
  --logbuch-font-mono:var(--vscode-editor-font-family); --logbuch-font-ui:var(--vscode-font-family);
  --logbuch-font-size:var(--vscode-editor-font-size); --logbuch-font-size-ui:var(--vscode-font-size);
  --logbuch-focus:var(--vscode-focusBorder);
  --logbuch-contrast:var(--vscode-contrastBorder, transparent); --logbuch-contrast-active:var(--vscode-contrastActiveBorder, transparent);
  --logbuch-error:var(--vscode-errorForeground); --logbuch-warn:var(--vscode-editorWarning-foreground);
}
/* high contrast: the button colour is black (HC dark) – active toggles use the contrast outline colour instead */
body.vscode-high-contrast logbuch-viewer,body.vscode-high-contrast logbuch-split{
  --logbuch-accent-strong:var(--vscode-contrastActiveBorder, var(--vscode-focusBorder));
  --logbuch-row-line:var(--vscode-contrastBorder, transparent);
}
/* light themes: editorWarning.foreground is only ~3:1 on white – leave the viewer's own accessible warn colour */
body.vscode-light logbuch-viewer,body.vscode-light logbuch-split{--logbuch-warn:initial}
</style></head><body data-bundle="${webview.asWebviewUri(bundle)}"${restore ? ` data-restore="${escAttr(JSON.stringify(restore))}"` : ''} data-vscode-context='{"preventDefaultContextMenuItems":true}'>${split ? '<logbuch-split layout="columns"></logbuch-split>' : '<logbuch-viewer landmark="main"></logbuch-viewer>'}<script nonce="${n}" src="${webview.asWebviewUri(script)}"></script></body></html>`;
}

/** Where the save dialog of an export starts: next to the log, else in the (first) workspace folder. */
function exportUri(source: vscode.Uri | undefined, filename: string): vscode.Uri | undefined {
  if (source && source.scheme !== 'untitled') return vscode.Uri.joinPath(source, '..', filename);
  const ws = vscode.workspace.workspaceFolders?.[0];
  return ws && vscode.Uri.joinPath(ws.uri, filename);
}

interface ExportInfo { format?: string; lines: number; redacted: boolean; dropped: number; maxLines: number; live: boolean }

async function saveExport(source: vscode.Uri | undefined, filename: string, content: string, info: ExportInfo) {
  // the notes summary and the interactive page count bookmarks, not lines, and are never cut by the line limit
  const shared = info.format === 'notes' || info.format === 'page';
  const red = info.redacted ? ' (redacted)' : '';
  const what = info.format === 'page' ? `interactive page${red}` : `notes summary (${count(info.lines, 'bookmark')})${red}`;
  const target = await vscode.window.showSaveDialog({
    defaultUri: exportUri(source, filename), saveLabel: shared ? 'Save' : 'Export',
    title: shared ? `Save ${what}` : `Export ${count(info.lines, 'line')}${red}`,
  });
  if (!target) return;
  try {
    await vscode.workspace.fs.writeFile(target, Buffer.from(content, 'utf8'));
  } catch (e) {
    vscode.window.showErrorMessage(`Logbuch: could not write ${vscode.workspace.asRelativePath(target)}: ${(e as Error).message}`);
    return;
  }
  const where = vscode.workspace.asRelativePath(target);
  // honest about what is missing: lines the line limit dropped are not in the file (selected lines are what they are)
  const dropped = !shared && info.dropped > 0 && !/^logbuch-selected-/.test(filename)
    ? ` ${count(info.dropped, 'older line')} ${info.dropped === 1 ? 'was' : 'were'} dropped by the line limit (maxLines ${info.maxLines.toLocaleString('en-US')}) and ${info.dropped === 1 ? 'is' : 'are'} not included.`
    : '';
  const msg = shared ? `Saved ${what} to ${where}` : `Exported ${count(info.lines, 'line')}${info.redacted ? ' (redacted)' : ''} to ${where}.${dropped}`;
  const buttons = dropped && info.live ? ['Open', 'Record Stream…'] : ['Open'];
  const a = await vscode.window.showInformationMessage(dropped ? msg : msg.replace(/\.$/, ''), ...buttons);
  if (a === 'Open') vscode.window.showTextDocument(target);
  else if (a === 'Record Stream…') void vscode.commands.executeCommand('logbuch.recordStream');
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
