import type { LogEntry, LogSource, LogbuchConfig } from '@logbuch/core';
import { LogbuchViewer } from './viewer';
import { esc } from './util';

export type SplitLayout = 'tabs' | 'columns' | 'rows';

export interface PaneOptions {
  config?: LogbuchConfig;
  /** Initial content. */
  text?: string | string[];
  /** Live source for this pane. */
  source?: LogSource | string;
  /** Attributes for the inner viewer, e.g. `{ theme: 'light', sidebar: 'hidden' }`. */
  attributes?: Record<string, string>;
}

const STYLE = /* css */ `
:host{display:flex;flex-direction:column;height:100%;min-height:300px;background:var(--logbuch-bg,#0e1116);color:var(--logbuch-fg,#d6dde8);font:13px var(--logbuch-font-ui,system-ui,sans-serif)}
.bar{display:flex;align-items:center;gap:6px;padding:5px 8px;border-bottom:1px solid var(--logbuch-line,#262e3a);background:var(--logbuch-panel,#151a21);flex-wrap:wrap}
.tabs{display:flex;gap:2px;flex:1;min-width:0;overflow:auto}
.tab{border:1px solid transparent;background:transparent;color:inherit;padding:4px 10px;border-radius:6px;cursor:pointer;white-space:nowrap;font:inherit}
.tab.on{background:var(--logbuch-panel2,#1b212a);border-color:var(--logbuch-line2,#323c4b)}
.tab .x{margin-left:8px;opacity:.5}
.tab .x:hover{opacity:1}
.seg{display:inline-flex;border:1px solid var(--logbuch-line2,#323c4b);border-radius:6px;overflow:hidden}
.seg button{border:0;background:var(--logbuch-panel2,#1b212a);color:inherit;padding:3px 9px;cursor:pointer;font:inherit;font-size:12px}
.seg button+button{border-left:1px solid var(--logbuch-line2,#323c4b)}
.seg button.on{background:var(--logbuch-accent-strong,#2f6fd6);color:#fff}
.undo{font-size:12px;display:flex;align-items:center;gap:6px;color:var(--logbuch-muted,#8592a6)}
.undo button{border:0;background:none;color:var(--logbuch-accent,#5aa9ff);cursor:pointer;font:inherit;font-weight:600;text-decoration:underline;padding:0}
.undo[hidden]{display:none}
.pane.closing{display:none!important}
.sync{display:flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;user-select:none}
.body{flex:1;min-height:0;display:flex}
.body.rows{flex-direction:column}
.pane{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;border-right:1px solid var(--logbuch-line,#262e3a)}
.body.rows .pane{border-right:0;border-bottom:1px solid var(--logbuch-line,#262e3a)}
.pane:last-child{border:0}
.pane .ph{font-size:11.5px;padding:3px 10px;background:var(--logbuch-panel,#151a21);border-bottom:1px solid var(--logbuch-line,#262e3a);color:var(--logbuch-muted,#8592a6)}
.pane .ph b{color:var(--logbuch-fg,#d6dde8)}
.body.tabs .pane{display:none}
.body.tabs .pane.on{display:flex}
.body.tabs .pane .ph{display:none}
logbuch-viewer{flex:1;min-height:0;height:auto}
:host([theme=light]){background:var(--logbuch-bg,#fff);color:var(--logbuch-fg,#1f2630)}
:host([theme=light]) .bar,:host([theme=light]) .pane .ph{background:var(--logbuch-panel,#f4f6f9);border-color:var(--logbuch-line,#dde2ea)}
:host([theme=light]) .tab.on,:host([theme=light]) .seg button{background:var(--logbuch-panel2,#fff);border-color:var(--logbuch-line2,#cdd4de)}
:host([theme=light]) .pane .ph b{color:var(--logbuch-fg,#1f2630)}
:host([theme=light]) .seg button.on{background:var(--logbuch-accent-strong,#2f6fd6);color:#fff}
`;

/**
 * `<logbuch-split>` – several logs as tabs, side by side or stacked, with synchronised time:
 * selecting a line in one pane reveals the nearest time in all other panes.
 *
 * ```js
 * const split = document.querySelector('logbuch-split');
 * split.addPane('cpu1', { text: log1, config });
 * split.addPane('cpu2', { source: 'wss://host/cpu2' });
 * ```
 * Attributes: `layout="tabs|columns|rows"`, `nosync`, `theme="light|dark"` (passed on to every pane).
 */
export class LogbuchSplit extends HTMLElement {
  static get observedAttributes() { return ['layout', 'theme']; }
  private shadow: ShadowRoot;
  private panes: { name: string; el: HTMLElement; viewer: LogbuchViewer }[] = [];
  private active = 0;
  private syncing = false;
  private closed: { pane: { name: string; el: HTMLElement; viewer: LogbuchViewer }; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor() {
    super();
    this.shadow = this.attachShadow({ mode: 'open' });
    this.shadow.innerHTML = `<style>${STYLE}</style>
      <div class="bar"><div class="tabs" part="tabs"></div><span class="undo" hidden></span>
        <span class="seg" title="Layout"><button data-l="tabs">Tabs</button><button data-l="columns">Side by side</button><button data-l="rows">Stacked</button></span>
        <label class="sync" title="Selecting a line in one log shows the same time in the others"><input type="checkbox" checked> Sync time</label></div>
      <div class="body" part="body"></div>`;
    this.shadow.querySelector('.seg')!.addEventListener('click', (e) => {
      const l = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-l]')?.dataset.l;
      if (l) this.layout = l as SplitLayout;
    });
    this.shadow.querySelector('.sync input')!.addEventListener('change', (e) => this.toggleAttribute('nosync', !(e.target as HTMLInputElement).checked));
    this.shadow.querySelector('.tabs')!.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement);
      const tab = t.closest<HTMLElement>('[data-i]');
      if (!tab) return;
      if (t.closest('.x')) { this.closePane(+tab.dataset.i!); return; }
      this.active = +tab.dataset.i!;
      this.render();
    });
    this.render();
  }

  get layout(): SplitLayout { return (this.getAttribute('layout') as SplitLayout) || 'columns'; }
  set layout(l: SplitLayout) { this.setAttribute('layout', l); }
  attributeChangedCallback(name: string, _old: string | null, val: string | null) {
    if (name === 'theme') { for (const p of this.panes) if (val) p.viewer.setAttribute('theme', val); else p.viewer.removeAttribute('theme'); return; }
    this.render();
  }

  /** Names of the panes. */
  get names(): string[] { return this.panes.map((p) => p.name); }
  viewer(name: string): LogbuchViewer | undefined { return this.panes.find((p) => p.name === name)?.viewer; }

  /** Add a pane with its own viewer. Returns the viewer for further setup. */
  addPane(name: string, opts: PaneOptions = {}): LogbuchViewer {
    const el = document.createElement('div');
    el.className = 'pane';
    el.innerHTML = `<div class="ph">⚓ <b>${esc(name)}</b></div>`;
    const viewer = document.createElement('logbuch-viewer') as LogbuchViewer;
    const theme = this.getAttribute('theme');
    // narrow panes start with time, level, message and origin (the user can change the columns)
    for (const [k, v] of Object.entries({ sidebar: 'hidden', 'compact-columns': '', ...(theme ? { theme } : {}), ...opts.attributes })) viewer.setAttribute(k, v);
    el.appendChild(viewer);
    this.shadow.querySelector('.body')!.appendChild(el);
    this.panes.push({ name, el, viewer });
    if (opts.config) viewer.config = opts.config;
    if (opts.text) void viewer.load(opts.text, name); // origin = pane name: time.offsets can address it
    if (opts.source) viewer.connect(opts.source);
    viewer.addEventListener('logbuch:select', (ev) => this.onSelect(viewer, (ev as CustomEvent<{ entry: LogEntry }>).detail.entry));
    this.render();
    return viewer;
  }

  removePane(name: string) {
    const i = this.panes.findIndex((p) => p.name === name);
    if (i < 0) return;
    this.panes[i].viewer.disconnect();
    this.panes[i].el.remove();
    this.panes.splice(i, 1);
    this.active = Math.min(this.active, this.panes.length - 1);
    this.render();
  }

  /** Close a pane from its tab: it stays restorable for 10 s (Undo in the bar), then it is removed. */
  private closePane(i: number) {
    this.finishClose();
    const [pane] = this.panes.splice(i, 1);
    if (!pane) return;
    pane.el.classList.add('closing');
    this.active = Math.max(0, Math.min(this.active, this.panes.length - 1));
    const undo = this.shadow.querySelector<HTMLElement>('.undo')!;
    undo.innerHTML = `“${esc(pane.name)}” closed <button title="Bring the pane back">Undo</button>`;
    undo.hidden = false;
    undo.querySelector('button')!.addEventListener('click', () => {
      if (this.closed?.pane !== pane) return;
      clearTimeout(this.closed.timer);
      this.closed = null;
      pane.el.classList.remove('closing');
      const at = Math.min(i, this.panes.length);
      this.panes.splice(at, 0, pane);
      this.shadow.querySelector('.body')!.insertBefore(pane.el, this.panes[at + 1]?.el ?? null);
      this.active = at;
      undo.hidden = true;
      this.render();
    });
    this.closed = { pane, timer: setTimeout(() => this.finishClose(), 10_000) };
    this.render();
  }

  private finishClose() {
    if (!this.closed) return;
    const { pane, timer } = this.closed;
    clearTimeout(timer);
    this.closed = null;
    pane.viewer.disconnect();
    pane.el.remove();
    this.shadow.querySelector<HTMLElement>('.undo')!.hidden = true;
  }

  private onSelect(from: LogbuchViewer, entry: LogEntry) {
    if (this.syncing || this.hasAttribute('nosync')) return;
    const key = from.store.timeKey(entry);
    if (key == null) return;
    this.syncing = true;
    try { for (const p of this.panes) if (p.viewer !== from) p.viewer.revealTime(key); } finally { this.syncing = false; }
    this.dispatchEvent(new CustomEvent('logbuch:sync', { detail: { time: key, from: this.panes.find((p) => p.viewer === from)?.name } }));
  }

  private render() {
    const layout = this.layout;
    this.shadow.querySelectorAll<HTMLButtonElement>('[data-l]').forEach((b) => b.classList.toggle('on', b.dataset.l === layout));
    const body = this.shadow.querySelector('.body')!;
    body.className = `body ${layout}`;
    this.panes.forEach((p, i) => p.el.classList.toggle('on', i === this.active));
    this.shadow.querySelector('.tabs')!.innerHTML = this.panes.map((p, i) =>
      `<button class="tab ${layout === 'tabs' && i === this.active ? 'on' : ''}" data-i="${i}">${esc(p.name)}<span class="x" title="Close (Undo appears next to the tabs)">✕</span></button>`).join('');
  }
}

export function defineLogbuchSplit(tag = 'logbuch-split') {
  if (!customElements.get(tag)) customElements.define(tag, LogbuchSplit);
}

declare global {
  interface HTMLElementTagNameMap { 'logbuch-split': LogbuchSplit }
}
