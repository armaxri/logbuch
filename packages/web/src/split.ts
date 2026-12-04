import type { LogEntry, LogSource, LogbuchConfig } from '@logbuch/core';
import { LogbuchViewer } from './viewer';
import { cleanMenu, esc, menuHtml, type MenuItem } from './util';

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
.body .pane.last{border:0}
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
:host{position:relative}
.ctx{position:absolute;z-index:40;min-width:200px;max-width:340px;background:var(--logbuch-panel,#151a21);border:1px solid var(--logbuch-line2,#323c4b);border-radius:8px;padding:4px;box-shadow:0 10px 34px #000b;display:none}
.ctx.on{display:block}
.mi{display:flex;align-items:center;gap:8px;width:100%;border:0;background:transparent;color:inherit;text-align:left;padding:4px 8px;border-radius:5px;cursor:pointer;font:inherit;font-size:12.5px}
.mi:hover:not([disabled]),.mi:focus{background:var(--logbuch-accent-strong,#2f6fd6);color:#fff;outline:none}
.mi[disabled]{opacity:.45;cursor:default}
.mc{width:12px;flex:none;color:var(--logbuch-accent,#5aa9ff)}
.mi:hover .mc,.mi:focus .mc{color:#fff}
.ml{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mh{color:var(--logbuch-muted,#8592a6);font-size:11px}
.msep{height:1px;background:var(--logbuch-line2,#323c4b);margin:4px 6px}
.mhead{color:var(--logbuch-muted,#8592a6);font-size:10.5px;text-transform:uppercase;letter-spacing:.5px;padding:5px 8px 2px}
:host([theme=light]) .ctx{background:var(--logbuch-panel,#fff);border-color:var(--logbuch-line2,#cdd4de);box-shadow:0 10px 30px #0003}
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
        <span class="seg" title="Layout"><button data-l="tabs" aria-pressed="false">Tabs</button><button data-l="columns" aria-pressed="false">Side by side</button><button data-l="rows" aria-pressed="false">Stacked</button></span>
        <label class="sync" title="Selecting a line in one log shows the same time in the others"><input type="checkbox" checked> Sync time</label></div>
      <div class="body" part="body"></div><div class="ctx" role="menu"></div>`;
    this.bindMenu();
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
    this.shadow.querySelector('.tabs')!.addEventListener('keydown', (e) => {
      const ev = e as KeyboardEvent;
      if (this.layout !== 'tabs' || !this.panes.length || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) return;
      ev.preventDefault();
      const n = this.panes.length;
      this.active = ev.key === 'Home' ? 0 : ev.key === 'End' ? n - 1 : (this.active + (ev.key === 'ArrowRight' ? 1 : -1) + n) % n;
      this.render();
      this.shadow.querySelector<HTMLElement>(`.tab[data-i="${this.active}"]`)?.focus();
    });
    this.render();
  }

  private menuItems: MenuItem[] = [];
  private menuBack: HTMLElement | null = null;

  /**
   * Own context menu for the tab bar and pane headers (close, move, layout, sync). Inside a pane the viewer shows
   * its own menus; the browser's menu never opens anywhere in the split view.
   */
  private bindMenu() {
    const menu = this.shadow.querySelector<HTMLElement>('.ctx')!;
    const fromViewer = (ev: Event) => ev.composedPath().some((n) => n instanceof HTMLElement && n.localName === 'logbuch-viewer');
    this.shadow.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const e = ev as MouseEvent;
      if (fromViewer(ev) || menu.contains(e.target as Node)) return;
      this.openMenu(this.menuFor(e.target as HTMLElement), e.clientX, e.clientY, null);
    });
    this.shadow.addEventListener('keydown', (ev) => {
      const e = ev as KeyboardEvent;
      if (menu.classList.contains('on')) { this.menuKey(e); return; }
      if (fromViewer(ev) || !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
      const t = (this.shadow.activeElement as HTMLElement | null) ?? this.shadow.querySelector<HTMLElement>('.tab');
      if (!t) return;
      e.preventDefault();
      const r = t.getBoundingClientRect();
      this.openMenu(this.menuFor(t), r.left + 8, r.bottom, t);
    });
    menu.addEventListener('click', (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('.mi');
      if (!b || b.disabled) return;
      const item = this.menuItems[+b.dataset.mi!];
      this.closeMenu();
      item?.action?.();
    });
    this.shadow.addEventListener('mousedown', (ev) => { if ((ev as MouseEvent).button === 0 && !menu.contains(ev.target as Node)) this.closeMenu(); });
    window.addEventListener('blur', () => this.closeMenu());
  }

  private menuFor(t: HTMLElement): MenuItem[] {
    const tab = t.closest<HTMLElement>('.tab[data-i]');
    const ph = t.closest<HTMLElement>('.pane');
    const i = tab ? +tab.dataset.i! : ph ? this.panes.findIndex((p) => p.el === ph) : -1;
    const items: MenuItem[] = [];
    const pane = this.panes[i];
    if (pane) {
      items.push({ heading: pane.name },
        ...(this.layout === 'tabs' ? [{ label: 'Show', disabled: i === this.active, action: () => { this.active = i; this.render(); } }] : []),
        { label: this.layout === 'rows' ? 'Move up' : 'Move left', disabled: i === 0, action: () => this.movePane(i, -1) },
        { label: this.layout === 'rows' ? 'Move down' : 'Move right', disabled: i === this.panes.length - 1, action: () => this.movePane(i, 1) },
        { sep: true });
    }
    const layout = (l: SplitLayout, label: string): MenuItem => ({ label, checked: this.layout === l, action: () => { this.layout = l; } });
    items.push({ heading: 'Layout' }, layout('tabs', 'Tabs'), layout('columns', 'Side by side'), layout('rows', 'Stacked'),
      { label: 'Sync time', checked: !this.hasAttribute('nosync'), action: () => { this.toggleAttribute('nosync'); this.shadow.querySelector<HTMLInputElement>('.sync input')!.checked = !this.hasAttribute('nosync'); } });
    if (this.closed) items.push({ sep: true }, { label: `Undo close “${this.closed.pane.name}”`, action: () => this.shadow.querySelector<HTMLButtonElement>('.undo button')?.click() });
    if (pane) items.push({ sep: true }, { label: 'Close pane', hint: 'Undo next to the tabs', action: () => this.closePane(i) });
    return cleanMenu(items);
  }

  private openMenu(items: MenuItem[], x: number, y: number, back: HTMLElement | null) {
    const menu = this.shadow.querySelector<HTMLElement>('.ctx')!;
    this.menuItems = items;
    this.menuBack = back;
    menu.innerHTML = menuHtml(items);
    menu.classList.add('on');
    const host = this.getBoundingClientRect();
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = `${Math.max(4, Math.min(x - host.left, host.width - w - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y - host.top, host.height - h - 4))}px`;
    menu.querySelector<HTMLElement>('.mi:not([disabled])')?.focus();
  }

  private closeMenu() {
    const menu = this.shadow.querySelector<HTMLElement>('.ctx');
    if (!menu?.classList.contains('on')) return;
    const had = menu.contains(this.shadow.activeElement);
    menu.classList.remove('on');
    if (had) this.menuBack?.focus();
    this.menuBack = null;
  }

  private menuKey(e: KeyboardEvent) {
    const menu = this.shadow.querySelector<HTMLElement>('.ctx')!;
    const items = [...menu.querySelectorAll<HTMLButtonElement>('.mi:not([disabled])')];
    const cur = items.indexOf(this.shadow.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') items[(cur + (e.key === 'ArrowDown' ? 1 : items.length - 1) + (cur < 0 && e.key === 'ArrowUp' ? 1 : 0)) % items.length]?.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') this.closeMenu();
    else if (e.key === 'Enter' || e.key === ' ') { if (cur >= 0) items[cur].click(); }
    else return;
    e.preventDefault(); e.stopPropagation();
  }

  /** Move a pane one place left (-1) or right (+1). */
  movePane(i: number, d: -1 | 1) {
    const j = i + d;
    if (i < 0 || j < 0 || j >= this.panes.length) return;
    const activeName = this.panes[this.active]?.name;
    [this.panes[i], this.panes[j]] = [this.panes[j], this.panes[i]];
    // CSS order instead of moving the elements: moving would disconnect and reconnect the viewers
    this.active = Math.max(0, this.panes.findIndex((p) => p.name === activeName));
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
    this.shadow.querySelectorAll<HTMLButtonElement>('[data-l]').forEach((b) => { b.classList.toggle('on', b.dataset.l === layout); b.setAttribute('aria-pressed', String(b.dataset.l === layout)); });
    const body = this.shadow.querySelector('.body')!;
    body.className = `body ${layout}`;
    // the visually last pane has no separator line (CSS order, not DOM order, decides – see movePane)
    this.panes.forEach((p, i) => { p.el.classList.toggle('on', i === this.active); p.el.classList.toggle('last', i === this.panes.length - 1); p.el.style.order = String(i); });
    // tabs layout: the ARIA tab pattern (← / → switch); other layouts: a plain list of pane buttons
    const tabs = layout === 'tabs';
    const bar = this.shadow.querySelector<HTMLElement>('.tabs')!;
    if (tabs) { bar.setAttribute('role', 'tablist'); bar.setAttribute('aria-label', 'Logs'); } else { bar.removeAttribute('role'); bar.removeAttribute('aria-label'); }
    bar.innerHTML = this.panes.map((p, i) => {
      const on = tabs && i === this.active;
      return `<button class="tab ${on ? 'on' : ''}" data-i="${i}"${tabs ? ` role="tab" aria-selected="${on}" tabindex="${on ? 0 : -1}"` : ''}>${esc(p.name)}<span class="x" title="Close (Undo appears next to the tabs)" aria-hidden="true">✕</span></button>`;
    }).join('');
  }
}

export function defineLogbuchSplit(tag = 'logbuch-split') {
  if (!customElements.get(tag)) customElements.define(tag, LogbuchSplit);
}

declare global {
  interface HTMLElementTagNameMap { 'logbuch-split': LogbuchSplit }
}
