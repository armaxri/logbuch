import '@logbuch/web';
import type { LogbuchConfig, WatchDefinition } from '@logbuch/core';
import type { EntryDetail, ExportDetail, LogbuchViewer, OpenSourceDetail, ViewerState } from '@logbuch/web';

declare function acquireVsCodeApi(): { postMessage(msg: unknown): void; getState(): unknown; setState(s: unknown): void };

type HostMessage =
  | { type: 'config'; config: LogbuchConfig; timeZone?: string; details?: 'panel' | 'editor' | 'off'; errors?: string[] }
  | { type: 'state'; state: ViewerState | null }
  | { type: 'load'; lines: string[]; done: boolean; first: boolean }
  | { type: 'loadSources'; sources: { name: string; text: string }[] }
  | { type: 'append'; lines: string[]; origin?: string }
  | { type: 'compare'; name: string; text: string }
  | { type: 'error'; message: string };

const vscode = acquireVsCodeApi();
const viewer = document.querySelector('logbuch-viewer') as LogbuchViewer;
let buffer: string[] = [];
let detailsMode: 'panel' | 'editor' | 'off' = 'panel';
viewer.setAttribute('detail', 'none');
// follow the VS Code theme (light, dark, high contrast); the toggle is hidden in VS Code
viewer.setAttribute('no-theme-toggle', '');
// watch notifications are shown by VS Code itself
viewer.setAttribute('notify', 'host');
const syncTheme = () => viewer.setAttribute('theme', /vscode-(light|high-contrast-light)/.test(document.body.className) ? 'light' : 'dark');
syncTheme();
new MutationObserver(syncTheme).observe(document.body, { attributes: true, attributeFilter: ['class'] });

window.addEventListener('message', (ev: MessageEvent<HostMessage>) => {
  const m = ev.data;
  switch (m.type) {
    case 'config': {
      const err = viewer.setConfig(m.config);
      if (m.timeZone) viewer.setTimeZone(m.timeZone);
      detailsMode = m.details ?? 'panel';
      viewer.setAttribute('detail', detailsMode === 'editor' ? 'panel' : 'none');
      const problems = [err, ...(m.errors ?? [])].filter(Boolean);
      if (problems.length) vscode.postMessage({ type: 'configError', message: problems.join('; ') });
      break;
    }
    case 'state':
      if (m.state) viewer.setState(m.state);
      break;
    case 'load':
      if (m.first) buffer = [];
      buffer.push(...m.lines);
      if (m.done) { void viewer.load(buffer); buffer = []; }
      break;
    case 'loadSources':
      viewer.loadSources(m.sources);
      break;
    case 'append':
      viewer.appendLines(m.lines, m.origin);
      break;
    case 'compare':
      void viewer.compareWith(m.text, m.name);
      break;
    case 'error':
      void viewer.load([`Logbuch: ${m.message}`]);
      break;
  }
});

viewer.addEventListener('logbuch:open-source', (ev) => {
  const d = (ev as CustomEvent<OpenSourceDetail>).detail;
  vscode.postMessage({ type: 'openSource', file: d.file, line: d.line });
});
viewer.addEventListener('logbuch:detail', (ev) => {
  if (detailsMode !== 'panel') return;
  vscode.postMessage({ type: 'detail', detail: (ev as CustomEvent<EntryDetail>).detail });
});
// Downloads and file inputs do not work inside webviews: the extension shows native dialogs.
viewer.addEventListener('logbuch:export', (ev) => {
  ev.preventDefault();
  const d = (ev as CustomEvent<ExportDetail>).detail;
  vscode.postMessage({ type: 'export', filename: d.filename, content: d.content, lines: d.lines });
});
viewer.addEventListener('logbuch:pick-compare', (ev) => { ev.preventDefault(); vscode.postMessage({ type: 'pickCompare' }); });
viewer.addEventListener('logbuch:state', (ev) => vscode.postMessage({ type: 'state', state: (ev as CustomEvent<ViewerState>).detail }));
viewer.addEventListener('logbuch:save-view', (ev) => vscode.postMessage({ type: 'saveView', view: (ev as CustomEvent).detail.view }));
viewer.addEventListener('logbuch:watch', (ev) => {
  const d = (ev as CustomEvent<{ watch: WatchDefinition; line: string; notify: boolean; ratePerMinute: number }>).detail;
  vscode.postMessage({ type: 'watch', name: d.watch.name, notify: d.notify, line: d.line, rate: d.ratePerMinute, threshold: d.watch.threshold });
});

vscode.postMessage({ type: 'ready' });
