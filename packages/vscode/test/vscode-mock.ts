/**
 * A small stand-in for the `vscode` module, enough to run the extension host code in vitest
 * (aliased as `vscode` in vitest.config.ts). `mock` gives access to what the extension did.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export class Uri {
  constructor(readonly scheme: string, readonly path: string, readonly authority = '') {}
  get fsPath() { return this.path; }
  static file(p: string) { return new Uri('file', path.resolve(p)); }
  static parse(s: string) { const m = /^([\w+.-]+):\/\/([^/]*)(.*)$/.exec(s); return m ? new Uri(m[1], m[3] || '/', m[2]) : Uri.file(s); }
  static joinPath(u: Uri, ...ps: string[]) { return new Uri(u.scheme, path.posix.resolve(u.path, ...ps), u.authority); }
  with(c: { scheme?: string; path?: string }) { return new Uri(c.scheme ?? this.scheme, c.path ?? this.path, this.authority); }
  toString() { return `${this.scheme}://${this.authority}${this.path}`; }
}

type Handler = (m: any) => unknown;
export interface MockPanel {
  webview: { options: unknown; html: string; cspSource: string; asWebviewUri(u: Uri): Uri; postMessage(m: unknown): Promise<boolean>; onDidReceiveMessage(h: Handler): { dispose(): void } };
  title: string; active: boolean; visible: boolean;
  onDidChangeViewState(h: Handler): { dispose(): void };
  onDidDispose(h: () => void): { dispose(): void };
  reveal(): void; dispose(): void;
  /** Send a message from the webview to the host. */
  send(m: unknown): Promise<unknown>;
  /** Messages the host posted to the webview. */
  messages: any[];
  /** Pretend the panel became active (or inactive). */
  activate(active?: boolean): void;
}

const disposable = { dispose() {} };
const noop = () => disposable;

export const mock = {
  provider: undefined as any,
  commands: {} as Record<string, (...a: any[]) => any>,
  executed: [] as unknown[][],
  panels: [] as MockPanel[],
  /** Notifications: [kind, message, ...buttons]. */
  notices: [] as unknown[][],
  /** Answer for the next showInformation/Warning message (button label) – a queue. */
  answers: [] as (string | undefined)[],
  quickPicks: [] as unknown[],
  inputs: [] as (string | undefined)[],
  openDialog: [] as (Uri[] | undefined)[],
  settings: {} as Record<string, unknown>,
  workspaceFolder: undefined as { uri: Uri; name: string; index: number } | undefined,
  trusted: true,
  remoteFiles: new Map<string, Uint8Array>(),
  /** The active text editor (`window.activeTextEditor`) and the tabs closed through `tabGroups.close`. */
  textEditor: undefined as { document: { uri: Uri; isDirty: boolean; getText(): string }; viewColumn?: number } | undefined,
  closedTabs: [] as unknown[],
  /** Webview panel serializers by view type. */
  serializers: {} as Record<string, { deserializeWebviewPanel(panel: unknown, state: unknown): Promise<void> }>,
  /** Status bar items created by the extension. */
  statusItems: [] as { text: string; tooltip?: string; command?: string; visible: boolean; disposed: boolean }[],
  /** Handlers of workspace.onDidGrantWorkspaceTrust. */
  trustHandlers: [] as (() => void)[],
  reset(ws?: string) {
    this.serializers = {}; this.statusItems = []; this.trustHandlers = [];
    this.textEditor = undefined; this.closedTabs = [];
    this.provider = undefined; this.commands = {}; this.executed = []; this.panels = []; this.notices = [];
    this.answers = []; this.quickPicks = []; this.inputs = []; this.openDialog = []; this.settings = {}; this.trusted = true;
    this.remoteFiles = new Map();
    this.workspaceFolder = ws ? { uri: Uri.file(ws), name: path.basename(ws), index: 0 } : undefined;
  },
};

function makePanel(title = ''): MockPanel {
  const handlers: Handler[] = [], view: Handler[] = [], gone: (() => void)[] = [];
  const p: MockPanel = {
    webview: {
      options: {}, html: '', cspSource: 'vscode-resource:', asWebviewUri: (u) => u,
      postMessage: (m) => { p.messages.push(m); return Promise.resolve(true); },
      onDidReceiveMessage: (h) => { handlers.push(h); return disposable; },
    },
    title, active: true, visible: true, messages: [],
    onDidChangeViewState: (h) => { view.push(h); return disposable; },
    onDidDispose: (h) => { gone.push(h); return disposable; },
    reveal() {},
    dispose() { gone.forEach((h) => h()); },
    send: (m) => Promise.all(handlers.map((h) => h(m))),
    activate(active = true) { p.active = active; view.forEach((h) => h({ webviewPanel: p })); },
  };
  mock.panels.push(p);
  return p;
}

const readAny = async (u: Uri): Promise<Uint8Array> => {
  if (u.scheme !== 'file') { const b = mock.remoteFiles.get(u.toString()); if (!b) throw new Error('ENOENT'); return b; }
  return new Uint8Array(fs.readFileSync(u.fsPath));
};

const ask = async (kind: string, msg: string, ...rest: unknown[]) => {
  const buttons = rest.filter((x) => typeof x === 'string');
  mock.notices.push([kind, msg, ...buttons]);
  return mock.answers.shift();
};

export const ViewColumn = { Active: -1, Beside: -2 };
export const ConfigurationTarget = { Global: 1, Workspace: 2 };
export const TextEditorRevealType = { InCenter: 2 };
export const StatusBarAlignment = { Left: 1, Right: 2 };
export const QuickPickItemKind = { Separator: -1, Default: 0 };
export const FileType = { File: 1, Directory: 2 };
export class RelativePattern { constructor(readonly base: unknown, readonly pattern: string) {} }
export class Position { constructor(readonly line: number, readonly character: number) {} }
export class Selection { constructor(readonly anchor: Position, readonly active: Position) {} }
export class Range { constructor(readonly start: Position, readonly end: Position) {} }
export class EventEmitter<T> { private l: ((e: T) => void)[] = []; event = (h: (e: T) => void) => { this.l.push(h); return disposable; }; fire(e: T) { this.l.forEach((h) => h(e)); } dispose() {} }

const readOnly = (v: unknown): unknown => (v && typeof v === 'object'
  ? new Proxy(v, { get: (t, k) => readOnly(Reflect.get(t, k)), set: () => { throw new Error('read-only setting'); } })
  : v);

export const workspace = {
  get isTrusted() { return mock.trusted; },
  get workspaceFolders() { return mock.workspaceFolder ? [mock.workspaceFolder] : undefined; },
  getWorkspaceFolder: (u: Uri) => (mock.workspaceFolder && u?.scheme === 'file' && u.fsPath.startsWith(mock.workspaceFolder.uri.fsPath) ? mock.workspaceFolder : undefined),
  getConfiguration: (section = '') => ({
    // like VS Code: object values come back as read-only proxies (structuredClone cannot copy them)
    get: (k: string, d?: unknown) => { const key = section ? `${section}.${k}` : k; return readOnly(key in mock.settings ? mock.settings[key] : d); },
    update: async (k: string, v: unknown) => { mock.settings[section ? `${section}.${k}` : k] = v; },
  }),
  fs: {
    readFile: readAny,
    writeFile: async (u: Uri, b: Uint8Array) => { if (u.scheme !== 'file') { mock.remoteFiles.set(u.toString(), b); return; } fs.mkdirSync(path.dirname(u.fsPath), { recursive: true }); fs.writeFileSync(u.fsPath, b); },
    readDirectory: async (u: Uri) => fs.readdirSync(u.fsPath, { withFileTypes: true }).map((d) => [d.name, d.isDirectory() ? 2 : 1]),
    stat: async (u: Uri) => { if (u.scheme !== 'file') { const b = mock.remoteFiles.get(u.toString()); if (!b) throw new Error('ENOENT'); return { size: b.length, mtime: 0, ctime: 0, type: 1 }; } const s = fs.statSync(u.fsPath); return { size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs, type: 1 }; },
  },
  createFileSystemWatcher: () => ({ onDidChange: noop, onDidCreate: noop, onDidDelete: noop, dispose() {} }),
  onDidChangeConfiguration: noop,
  onDidGrantWorkspaceTrust: (h: () => void) => { mock.trustHandlers.push(h); return disposable; },
  asRelativePath: (u: Uri | string) => (typeof u === 'string' ? u : mock.workspaceFolder ? path.relative(mock.workspaceFolder.uri.fsPath, u.fsPath) : u.fsPath),
  findFiles: async () => [],
  get textDocuments() { return mock.textEditor ? [mock.textEditor.document] : []; },
};

export const window = {
  registerWebviewViewProvider: noop,
  registerCustomEditorProvider: (_id: string, p: unknown) => { mock.provider = p; return disposable; },
  registerWebviewPanelSerializer: (id: string, s: any) => { mock.serializers[id] = s; return disposable; },
  createStatusBarItem: () => {
    const item = { text: '', tooltip: undefined as string | undefined, command: undefined as string | undefined, visible: false, disposed: false, show() { item.visible = true; }, hide() { item.visible = false; }, dispose() { item.disposed = true; item.visible = false; } };
    mock.statusItems.push(item);
    return item;
  },
  setStatusBarMessage: () => disposable,
  showInformationMessage: (m: string, ...r: unknown[]) => ask('info', m, ...r),
  showWarningMessage: (m: string, ...r: unknown[]) => ask('warn', m, ...r),
  showErrorMessage: (m: string, ...r: unknown[]) => ask('error', m, ...r),
  showQuickPick: async (items: unknown) => { mock.notices.push(['pick', items]); return mock.quickPicks.shift(); },
  showInputBox: async (o: unknown) => { mock.notices.push(['input', o]); return mock.inputs.shift(); },
  showOpenDialog: async () => mock.openDialog.shift(),
  showSaveDialog: async () => undefined,
  showTextDocument: async () => ({ selection: undefined, revealRange() {} }),
  createWebviewPanel: (_t: string, title: string) => makePanel(title),
  createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }),
  get activeTextEditor() { return mock.textEditor; },
  tabGroups: {
    activeTabGroup: { get activeTab() { return mock.textEditor && { label: path.basename(mock.textEditor.document.uri.path) }; } },
    close: async (t: unknown) => { mock.closedTabs.push(t); return true; },
  },
};

export const commands = {
  registerCommand: (n: string, f: (...a: any[]) => any) => { mock.commands[n] = f; return disposable; },
  executeCommand: async (...a: unknown[]) => { mock.executed.push(a); },
};

/** Clipboard of `vscode.env` (what the extension copied is kept in `env.clipboard.text`). */
export const env = {
  clipboard: { text: '', writeText: async (t: string) => { env.clipboard.text = t; }, readText: async () => env.clipboard.text },
};

/** A custom editor panel for one file, as VS Code would open it. */
export async function openEditor(file: string): Promise<MockPanel> {
  const panel = makePanel(path.basename(file));
  const doc = mock.provider.openCustomDocument(Uri.file(file));
  await mock.provider.resolveCustomEditor(doc, panel);
  return panel;
}

export function context() {
  const store = new Map<string, unknown>();
  const memento = { get: (k: string, d?: unknown) => (store.has(k) ? store.get(k) : d), update: async (k: string, v: unknown) => { store.set(k, v); }, keys: () => [...store.keys()] };
  return { subscriptions: [] as unknown[], extensionUri: Uri.file(path.resolve(__dirname, '..')), workspaceState: memento, globalState: memento };
}
