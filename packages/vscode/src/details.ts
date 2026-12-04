import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import type { EntryDetail } from '@logbuch/web';
import { jsonTreeHtml } from '../../web/src/jsontree';

/** JSON for an inline script: `</script>` (or `<!--`) in a log line must not end the script element. */
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** "Line details" view in the bottom panel, next to the terminal. */
export class DetailsViewProvider implements vscode.WebviewViewProvider {
  static readonly id = 'logbuch.details';
  private view?: vscode.WebviewView;
  private last?: EntryDetail;
  private revealed = false;

  constructor(private readonly onOpenSource: (file: string, line?: number) => void) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.webview.onDidReceiveMessage((m: { type: string; text?: string }) => {
      if (m.type === 'copy' && m.text != null) {
        vscode.env.clipboard.writeText(m.text);
        vscode.window.setStatusBarMessage('Logbuch: copied', 1500);
      } else if (m.type === 'open' && this.last?.file) this.onOpenSource(this.last.file, this.last.fileLine);
    });
    view.onDidDispose(() => { this.view = undefined; });
    this.render();
  }

  async show(detail: EntryDetail) {
    this.last = detail;
    if (this.view) {
      this.render();
      if (!this.view.visible) this.view.show(true);
    } else if (!this.revealed) {
      // first selection: open the panel view once, then give focus back to the log
      this.revealed = true;
      await vscode.commands.executeCommand(`${DetailsViewProvider.id}.focus`);
      await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    }
  }

  private render() {
    if (!this.view) return;
    const nonce = randomBytes(16).toString('hex');
    const d = this.last;
    const body = !d
      ? '<p class="muted">Select a line in a Logbuch editor to see its details here.</p>'
      : `<div class="head"><span>Line <b>${d.line}</b>${d.format ? ` · ${esc(d.format)} · ${esc(d.variant)}` : ' · unparsed'}${d.continuation ? ` · ${d.continuation} continuation lines` : ''}</span>
          <span class="actions"><button data-copy="raw">Copy line</button>${d.fields.length ? '<button data-copy="json">Copy as JSON</button>' : ''}${d.file ? `<button data-open>Open ${esc(d.file.split('/').pop())}${d.fileLine ? `:${d.fileLine}` : ''}</button>` : ''}</span></div>
         ${d.fields.length ? `<table>${d.fields.map((f) => `<tr><td>${esc(f.name)}</td><td>${esc(f.value)}${f.shown !== f.value ? ` <span class="shown">→ ${esc(f.shown)}</span>` : ''}</td></tr>`).join('')}${d.resolvedTime ? `<tr><td>resolved</td><td>${esc(d.resolvedTime)}</td></tr>` : ''}</table>` : ''}
         ${(d.structures ?? []).map((st) => `<div class="jt-title">${esc(st.label)} – structure</div>${jsonTreeHtml(st.value)}`).join('')}
         <pre>${esc(d.raw)}</pre>`;
    const json = d ? JSON.stringify(Object.fromEntries(d.fields.map((f) => [f.name, f.value]))) : '';
    this.view.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
body{font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size);color:var(--vscode-foreground);padding:6px 12px}
.head{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;color:var(--vscode-descriptionForeground);margin-bottom:6px;font-family:var(--vscode-font-family)}
.head b{color:var(--vscode-foreground)}
button{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);border:0;border-radius:3px;padding:2px 8px;cursor:pointer;margin-left:4px;font-family:var(--vscode-font-family)}
button:hover{background:var(--vscode-button-secondaryHoverBackground)}
table{border-collapse:collapse}
td{padding:1px 14px 1px 0;vertical-align:top;user-select:text}
td:first-child{color:var(--vscode-descriptionForeground)}
.shown{color:var(--vscode-textLink-foreground)}
pre{white-space:pre-wrap;word-break:break-all;background:var(--vscode-textCodeBlock-background);padding:6px 8px;border-radius:4px;color:var(--vscode-descriptionForeground)}
.muted{color:var(--vscode-descriptionForeground);font-family:var(--vscode-font-family)}
.jt-title{margin-top:8px;color:var(--vscode-descriptionForeground);font-family:var(--vscode-font-family)}
.jtree summary{cursor:pointer}
.jtree .jt-kids{padding-left:14px;border-left:1px solid var(--vscode-panel-border);margin-left:4px}
.jtree .jt-row{padding-left:14px;white-space:pre-wrap;word-break:break-all}
.jtree .jk{color:var(--vscode-symbolIcon-propertyForeground,var(--vscode-textLink-foreground))}
.jtree .jt-sum{color:var(--vscode-descriptionForeground)}
.jtree .js{color:var(--vscode-debugTokenExpression-string)}.jtree .jnum{color:var(--vscode-debugTokenExpression-number)}.jtree .jb,.jtree .jn{color:var(--vscode-debugTokenExpression-boolean)}
</style></head><body>${body}
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const raw = ${scriptJson(d?.raw ?? '')}, json = ${scriptJson(json)};
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.copy) vscode.postMessage({ type: 'copy', text: b.dataset.copy === 'json' ? json : raw });
  if (b.hasAttribute('data-open')) vscode.postMessage({ type: 'open' });
});
</script></body></html>`;
  }
}
