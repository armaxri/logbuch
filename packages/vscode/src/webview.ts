import '@logbuch/web';
import type { LogbuchConfig } from '@logbuch/core';
import type { LogbuchViewer, OpenSourceDetail } from '@logbuch/web';

declare function acquireVsCodeApi(): { postMessage(msg: unknown): void };

type HostMessage =
  | { type: 'config'; config: LogbuchConfig; timeZone?: string }
  | { type: 'load'; lines: string[]; done: boolean; first: boolean }
  | { type: 'append'; lines: string[] }
  | { type: 'error'; message: string };

const vscode = acquireVsCodeApi();
const viewer = document.querySelector('logbuch-viewer') as LogbuchViewer;
let buffer: string[] = [];

window.addEventListener('message', (ev: MessageEvent<HostMessage>) => {
  const m = ev.data;
  switch (m.type) {
    case 'config': {
      const err = viewer.setConfig(m.config);
      if (m.timeZone) viewer.setTimeZone(m.timeZone);
      if (err) vscode.postMessage({ type: 'configError', message: err });
      break;
    }
    case 'load':
      if (m.first) buffer = [];
      buffer.push(...m.lines);
      if (m.done) { viewer.load(buffer); buffer = []; }
      break;
    case 'append':
      viewer.appendLines(m.lines);
      break;
    case 'error':
      viewer.load([`Logbuch: ${m.message}`]);
      break;
  }
});

viewer.addEventListener('logbuch:open-source', (ev) => {
  const d = (ev as CustomEvent<OpenSourceDetail>).detail;
  vscode.postMessage({ type: 'openSource', file: d.file, line: d.line });
});

vscode.postMessage({ type: 'ready' });
