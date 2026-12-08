import '@logbuch/web';
import { customSource, type LogSink, type LogbuchConfig, type SourceStatus, type WatchDefinition } from '@logbuch/core';
import type { EntryDetail, ExportDetail, ExportKind, ExportScope, LogbuchSplit, LogbuchViewer, OpenSourceDetail, ViewerState } from '@logbuch/web';

declare function acquireVsCodeApi(): { postMessage(msg: unknown): void; getState(): unknown; setState(s: unknown): void };

type HostMessage =
  | { type: 'config'; config: LogbuchConfig; timeZone?: string; details?: 'panel' | 'editor' | 'off'; errors?: string[] }
  | { type: 'state'; state: ViewerState | null; pane?: string }
  | { type: 'load'; lines: string[]; done: boolean; first: boolean; skipped?: number }
  | { type: 'loadSources'; sources: { name: string; text: string }[]; skipped?: number }
  | { type: 'loadSplit'; sources: { name: string; text: string; skipped?: number }[]; skipped?: number }
  | { type: 'append'; lines: string[]; origin?: string; live?: boolean }
  | { type: 'live'; status: SourceStatus; detail?: string; target: string }
  | { type: 'compare'; name: string; text: string; pane?: string }
  | { type: 'command'; name: string; text?: string; pane?: string; scope?: ExportScope; kind?: ExportKind; redact?: boolean }
  | { type: 'error'; message: string };

const vscode = acquireVsCodeApi();
// what the host needs to open this panel again after a reload (see registerWebviewPanelSerializer)
if (document.body.dataset.restore) {
  try { vscode.setState({ restore: JSON.parse(document.body.dataset.restore) }); } catch { /* not restorable */ }
}
/** Side-by-side mode: the page holds a `<logbuch-split>` and one viewer per file. */
const split = document.querySelector('logbuch-split') as LogbuchSplit | null;
const single = document.querySelector('logbuch-viewer') as LogbuchViewer | null;
const viewers = (): LogbuchViewer[] => (split ? split.names.map((n) => split.viewer(n)!) : single ? [single] : []);
/** The viewer a command acts on: the single one, or the split pane that has (or last had) the focus. */
let focusedPane: string | undefined;
const current = (): LogbuchViewer | undefined => (split ? (focusedPane ? split.viewer(focusedPane) : undefined) ?? viewers()[0] : single ?? undefined);
const target = (pane?: string): LogbuchViewer | undefined => (split ? (pane ? split.viewer(pane) : undefined) : single ?? undefined);

let buffer: string[] = [];
/** Per viewer: lines of a large file the host did not read (only the last maxLines lines are loaded). */
const skippedOnLoad = new WeakMap<LogbuchViewer, number>();
const fmtN = (n: number) => n.toLocaleString('en-US');
const sayLarge = (v: LogbuchViewer | undefined, skipped?: number) => {
  if (v) skippedOnLoad.set(v, skipped ?? 0);
  if (v && skipped) v.showMessage(`Large file: showing the last ${fmtN(v.store.maxLines)} lines – ${fmtN(skipped)} earlier lines were not read. Raise maxLines in logbuch.config.json to keep more.`, 12000);
};
let skippedFirst = 0;
let detailsMode: 'panel' | 'editor' | 'off' = 'panel';
let lastConfig: Extract<HostMessage, { type: 'config' }> | undefined;
let theme = 'dark';
/** Live stream of the extension host, fed into the viewer like any other source (batching, status, pause). */
let liveSink: LogSink | null = null;

const syncTheme = () => {
  theme = /vscode-(light|high-contrast-light)/.test(document.body.className) ? 'light' : 'dark';
  for (const v of viewers()) v.setAttribute('theme', theme);
  split?.setAttribute('theme', theme);
};
new MutationObserver(syncTheme).observe(document.body, { attributes: true, attributeFilter: ['class'] });

function applyConfig(viewer: LogbuchViewer, m: Extract<HostMessage, { type: 'config' }>): string | undefined {
  const err = viewer.setConfig(m.config);
  if (m.timeZone) viewer.setTimeZone(m.timeZone);
  viewer.setAttribute('detail', detailsMode === 'editor' ? 'panel' : 'none');
  return err || undefined;
}

/** Hook one viewer up to the extension host; `pane` tags every message in side-by-side mode. */
function wire(viewer: LogbuchViewer, pane?: string) {
  viewer.setAttribute('detail', 'none');
  // follow the VS Code theme (light, dark, high contrast); the toggle is hidden in VS Code
  viewer.setAttribute('no-theme-toggle', '');
  viewer.setAttribute('theme', theme);
  // watch notifications are shown by VS Code itself
  viewer.setAttribute('notify', 'host');
  // the interactive page (Export) embeds the standalone viewer
  if (document.body.dataset.bundle) viewer.setAttribute('page-bundle', document.body.dataset.bundle);
  if (pane) viewer.addEventListener('focusin', () => { focusedPane = pane; });
  const send = (msg: Record<string, unknown>) => vscode.postMessage(pane ? { ...msg, pane } : msg);
  viewer.addEventListener('logbuch:open-source', (ev) => {
    const d = (ev as CustomEvent<OpenSourceDetail>).detail;
    send({ type: 'openSource', file: d.file, line: d.line });
  });
  viewer.addEventListener('logbuch:detail', (ev) => {
    if (detailsMode !== 'panel') return;
    send({ type: 'detail', detail: (ev as CustomEvent<EntryDetail>).detail });
  });
  // Downloads and file inputs do not work inside webviews: the extension shows native dialogs.
  viewer.addEventListener('logbuch:export', (ev) => {
    ev.preventDefault();
    const d = (ev as CustomEvent<ExportDetail>).detail;
    // honest exports: lines dropped by the line limit (or not read from a large file) are not in the content
    const dropped = viewer.store.dropped + (skippedOnLoad.get(viewer) ?? 0);
    send({ type: 'export', filename: d.filename, content: d.content, exportFormat: d.format, lines: d.lines, redacted: !!d.redacted, dropped, maxLines: viewer.store.maxLines });
  });
  viewer.addEventListener('logbuch:pick-compare', (ev) => { ev.preventDefault(); send({ type: 'pickCompare' }); });
  viewer.addEventListener('logbuch:pick-files', (ev) => { ev.preventDefault(); send({ type: 'pickFiles' }); });
  viewer.addEventListener('logbuch:state', (ev) => send({ type: 'state', state: (ev as CustomEvent<ViewerState>).detail }));
  viewer.addEventListener('logbuch:save-view', (ev) => send({ type: 'saveView', view: (ev as CustomEvent).detail.view }));
  viewer.addEventListener('logbuch:save-format', (ev) => { const d = (ev as CustomEvent).detail; send({ type: 'saveFormat', format: d.format, deleted: d.deleted }); });
  viewer.addEventListener('logbuch:save-config', (ev) => { const d = (ev as CustomEvent).detail; send({ type: 'saveConfig', kind: d.kind, item: d.item }); });
  // watches, charts and state machines offer “Save to logbuch.config.json”
  viewer.setAttribute('config-save', 'logbuch.config.json');
  viewer.addEventListener('logbuch:watch', (ev) => {
    const d = (ev as CustomEvent<{ watch: WatchDefinition; line: string; notify: boolean; ratePerMinute: number }>).detail;
    send({ type: 'watch', name: d.watch.name, notify: d.notify, line: d.line, rate: d.ratePerMinute, threshold: d.watch.threshold });
  });
}

syncTheme();
if (single) wire(single);
// Logbuch shows its own context menus; VS Code's webview menu (Cut/Copy/Paste) must not open on top of them.
// The viewer and the split view prevent the default themselves – this covers the rest of the page.
document.addEventListener('contextmenu', (ev) => ev.preventDefault());

window.addEventListener('message', (ev: MessageEvent<HostMessage>) => {
  const m = ev.data;
  switch (m.type) {
    case 'config': {
      lastConfig = m;
      detailsMode = m.details ?? 'panel';
      const problems = new Set<string>(m.errors ?? []);
      for (const v of viewers()) { const err = applyConfig(v, m); if (err) problems.add(err); }
      if (problems.size) vscode.postMessage({ type: 'configError', message: [...problems].join('; ') });
      break;
    }
    case 'state':
      if (m.state) target(m.pane)?.setState(m.state);
      break;
    case 'load':
      if (m.first) { buffer = []; skippedFirst = m.skipped ?? 0; }
      // no spread: a chunk may hold more lines than a call accepts arguments
      buffer = buffer.length ? buffer.concat(m.lines) : m.lines;
      if (m.done) { const lines = buffer, skipped = skippedFirst; buffer = []; void single?.load(lines).then(() => sayLarge(single ?? undefined, skipped)); }
      break;
    case 'loadSources':
      single?.loadSources(m.sources);
      sayLarge(single ?? undefined, m.skipped);
      break;
    case 'loadSplit':
      if (!split) break;
      for (const name of split.names) split.removePane(name);
      for (const src of m.sources) {
        const v = split.addPane(src.name, { attributes: { detail: 'none' } });
        wire(v, src.name);
        if (lastConfig) applyConfig(v, lastConfig);
        void v.load(src.text, src.name); // origin = pane name, so time.offsets can address it
        if (src.skipped) sayLarge(v, src.skipped);
      }
      // older hosts send one total for all files: it can only be shown once
      if (m.skipped && !m.sources.some((src) => src.skipped)) sayLarge(split.viewer(split.names[0]) ?? undefined, m.skipped);
      break;
    case 'live': {
      if (!single) break;
      if (!liveSink && m.status !== 'closed') {
        single.connect(customSource((sink) => {
          liveSink = sink;
          return () => { liveSink = null; vscode.postMessage({ type: 'liveStop' }); };
        }));
      }
      liveSink?.status?.(m.status, m.detail);
      if (m.status === 'error' && m.detail) single.showMessage(`${m.target}: ${m.detail}`);
      break;
    }
    case 'append':
      if (m.live && liveSink) { liveSink.lines(m.lines); break; }
      (split ? target(m.origin) : single)?.appendLines(m.lines, split ? undefined : m.origin);
      break;
    case 'compare':
      void target(m.pane)?.compareWith(m.text, m.name);
      break;
    case 'command': {
      const v = m.pane ? target(m.pane) : current();
      if (v) runCommand(v, m.name, m.text, m);
      break;
    }
    case 'error':
      void (single ?? viewers()[0])?.load([`Logbuch: ${m.message}`]);
      break;
  }
});

/** Commands from the command palette and keybindings of VS Code. */
function runCommand(v: LogbuchViewer, name: string, text?: string, m: { scope?: ExportScope; kind?: ExportKind; redact?: boolean } = {}) {
  switch (name) {
    case 'exportVisible': v.export('raw', 'visible'); break;
    case 'export': v.export(m.kind ?? 'raw', m.scope ?? 'visible', { redact: !!m.redact }); break;
    case 'sharePage': v.showExportDialog('page'); break;
    case 'focusSearch': v.focusSearch(); break;
    case 'nextError': v.jumpLevel('error', 1); break;
    case 'previousError': v.jumpLevel('error', -1); break;
    case 'goTo': if (text) { const err = v.goTo(text); if (err) v.showMessage(err); } else void v.goToPrompt(); break;
    case 'toggleFollow': v.setFollow(); v.showMessage(v.following ? 'Following the end of the log' : 'Not following'); break;
    case 'formatStudio': v.formatStudio(); break;
  }
}

vscode.postMessage({ type: 'ready' });
