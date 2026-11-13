import {
  LogStore, connectSource, fillTemplate, webSocketSource,
  type ColumnDefinition, type FormatDefinition, type LogEntry, type LogSource, type LogbuchConfig,
  type QueryResult, type SourceStatus, type Variant,
} from '@logbuch/core';
import { BUILTIN_FORMATS, withDefaults } from '@logbuch/formats';
import { STYLES } from './styles';

const ROW_H = 22;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const fmtN = (n: number) => n.toLocaleString('en');

export interface OpenSourceDetail { file: string; line?: number; entry: LogEntry }

const TIME_ZONES = ['source', 'utc', 'local'];

/**
 * `<logbuch-viewer>` – a configurable log viewer.
 *
 * ```js
 * const v = document.querySelector('logbuch-viewer');
 * v.config = { formats: [...], builtins: { logcat: 'off' } };
 * v.load(text);                         // whole file
 * v.appendLines(['more', 'lines']);     // append
 * v.connect('wss://host/logs');         // live via WebSocket
 * v.connect(myCustomSource);            // any LogSource
 * ```
 *
 * Attributes: `src` (URL to load), `ws` (WebSocket URL), `no-builtins`.
 * Events: `logbuch:select`, `logbuch:open-source`, `logbuch:config-change`, `logbuch:status`.
 */
export class LogbuchViewer extends HTMLElement {
  static get observedAttributes() { return ['src', 'ws']; }

  readonly store: LogStore;
  private userConfig: LogbuchConfig = {};
  private shadow: ShadowRoot;
  private els!: Record<string, HTMLElement>;
  private result: QueryResult | null = null;

  private excluded: Record<string, Set<string>> = {};
  private facetQ: Record<string, string> = {};
  private showUnparsed = true;
  private search = { query: '', caseSensitive: false, wholeWord: false, regex: false };
  private onlyMatches = false;
  private matchIndex = -1;
  private selected: number | null = null;
  private anchors: LogEntry[] = [];
  private follow = true;
  private autoScroll = false;
  private timeZone = 'source';
  private hiddenColumns = new Set<string>();
  private pending: ReturnType<typeof setTimeout> | undefined;
  private stopSource: (() => void) | null = null;
  private sourceStatus: SourceStatus | null = null;
  private configError = '';

  constructor() {
    super();
    this.shadow = this.attachShadow({ mode: 'open' });
    this.store = new LogStore(withDefaults({}), { builtins: this.hasAttribute('no-builtins') ? [] : BUILTIN_FORMATS });
    this.store.onChange(() => this.scheduleRefresh());
    this.render();
    this.applyConfigDefaults();
  }

  /* ---------------- public API ---------------- */

  get config(): LogbuchConfig { return this.userConfig; }
  set config(config: LogbuchConfig) { this.setConfig(config); }

  /** Apply a configuration (merged over the defaults). Returns an error message or ''. */
  setConfig(config: LogbuchConfig, options: { builtins?: FormatDefinition[] } = {}): string {
    try {
      if (options.builtins) this.store.setBuiltins(options.builtins, false);
      this.store.setConfig(withDefaults(config));
      this.userConfig = config;
      this.configError = '';
      this.applyConfigDefaults();
    } catch (e) {
      this.configError = (e as Error).message;
    }
    this.refresh();
    return this.configError;
  }

  load(text: string | string[]): void { this.anchors = []; this.selected = null; this.store.load(text); this.refresh(); }
  /** Append lines (array) or text (split on newlines). */
  appendLines(data: string | string[]): void { this.store.append(typeof data === 'string' ? data.replace(/\r/g, '').split('\n').filter((l, i, a) => l !== '' || i < a.length - 1) : data); }
  clear(): void { this.anchors = []; this.selected = null; this.store.clear(); }

  /** Connect a live source: a WebSocket URL, or any `LogSource`. Returns a stop function. */
  connect(source: string | URL | LogSource, options: { intervalMs?: number } = {}): () => void {
    this.disconnect();
    const src: LogSource = typeof source === 'string' || source instanceof URL ? webSocketSource(source) : source;
    this.follow = true;
    this.sourceStatus = 'open';
    this.stopSource = connectSource(src, (lines) => this.store.append(lines), {
      intervalMs: options.intervalMs ?? 100,
      onStatus: (s, d) => { this.sourceStatus = s; this.renderStatus(); this.dispatchEvent(new CustomEvent('logbuch:status', { detail: { status: s, detail: d } })); },
    });
    return () => this.disconnect();
  }

  disconnect(): void {
    if (!this.stopSource) return;
    this.stopSource(); this.stopSource = null;
    this.sourceStatus = 'closed'; this.renderStatus();
  }

  /** Exclude values of a facet field (replaces the current exclusion for that field). */
  setFilter(field: string, exclude: string[]): void { this.excluded[field] = new Set(exclude); this.refresh(); }

  setSearch(query: string, opts: Partial<typeof this.search> & { onlyMatches?: boolean } = {}): void {
    Object.assign(this.search, opts, { query });
    if (opts.onlyMatches !== undefined) this.onlyMatches = opts.onlyMatches;
    (this.els.q as HTMLInputElement).value = query;
    this.matchIndex = -1;
    this.refresh();
  }

  setTimeZone(zone: string): void { this.timeZone = zone; this.renderTimeSelect(); this.renderRows(); }

  /* ---------------- lifecycle ---------------- */

  connectedCallback() {
    this.resizeObs.observe(this);
    const src = this.getAttribute('src');
    if (src) this.fetchSrc(src);
    const ws = this.getAttribute('ws');
    if (ws) this.connect(ws);
  }
  disconnectedCallback() { this.resizeObs.disconnect(); this.disconnect(); }
  attributeChangedCallback(name: string, old: string | null, val: string | null) {
    if (!this.isConnected || old === val || !val) return;
    if (name === 'src') this.fetchSrc(val);
    if (name === 'ws') this.connect(val);
  }

  private resizeObs = new ResizeObserver(() => {
    this.els.root.classList.toggle('narrow', this.clientWidth < 760);
    this.renderRows();
  });

  private async fetchSrc(url: string) {
    try { this.load(await (await fetch(url)).text()); } catch (e) { this.configError = `Could not load ${url}: ${(e as Error).message}`; this.refresh(); }
  }

  private applyConfigDefaults() {
    this.excluded = this.store.defaultExcluded();
    this.timeZone = this.store.config.time?.display ?? 'source';
    this.hiddenColumns = new Set(this.columnsAll().filter((c) => c.visible === false).map((c) => this.colKey(c)));
    this.renderTimeSelect();
  }

  /* ---------------- rendering ---------------- */

  private render() {
    this.shadow.innerHTML = `<style>${STYLES}</style>
<div class="root" part="root">
  <aside part="sidebar">
    <label class="chk"><input type="checkbox" data-k="unparsed" checked> Show unparsed lines</label>
    <div class="facet"><h4>Formats <span class="n">(first match wins)</span></h4><div class="fmts" data-k="fmts"></div>
      <div class="hint">Custom formats are tried first, then built-ins.</div></div>
    <div data-k="facets"></div>
  </aside>
  <main>
    <div data-k="banner"></div>
    <div class="toolbar" part="toolbar">
      <button class="btn side-btn" data-k="sideBtn">☰ Filters</button>
      <div class="search" data-k="searchBox">
        <input data-k="q" placeholder="Search – highlights matches (Enter: next, Shift+Enter: previous)" spellcheck="false" autocomplete="off">
        <span class="cnt" data-k="qcnt"></span>
        <button class="tg" data-t="caseSensitive" title="Match case">Aa</button>
        <button class="tg" data-t="wholeWord" title="Whole word">\\b</button>
        <button class="tg" data-t="regex" title="Regular expression">.*</button>
        <button class="tg" data-t="onlyMatches" title="Show matching lines only">⏷</button>
      </div>
      <select data-k="tz" title="Time display"></select>
      <div class="menu" data-k="colMenu"><button class="btn" data-k="colBtn">Columns ▾</button><div class="pop" data-k="colPop"></div></div>
      <button class="btn on" data-k="followBtn" title="Auto-scroll to the end">Follow</button>
    </div>
    <div class="scroller" data-k="scroller" part="table"><div class="grid hdr" data-k="hdr"></div><div class="spacer" data-k="spacer"></div></div>
    <div class="detail" data-k="detail" part="detail"></div>
    <div class="status" data-k="status" part="status"></div>
  </main>
</div>`;
    this.els = {};
    this.shadow.querySelectorAll<HTMLElement>('[data-k]').forEach((el) => { this.els[el.dataset.k!] = el; });
    this.els.root = this.shadow.querySelector('.root')!;
    this.bind();
  }

  private bind() {
    const { q, scroller, spacer, facets, fmts, sideBtn, followBtn, tz, colBtn, colPop, colMenu } = this.els;
    this.shadow.querySelector<HTMLInputElement>('[data-k="unparsed"]')!.addEventListener('change', (e) => { this.showUnparsed = (e.target as HTMLInputElement).checked; this.refresh(); });
    q.addEventListener('input', () => { this.search.query = (q as HTMLInputElement).value; this.matchIndex = -1; this.refresh(); });
    q.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || !this.result?.matches.length) return;
      ev.preventDefault();
      const m = this.result.matches;
      this.matchIndex = ev.shiftKey ? (this.matchIndex <= 0 ? m.length - 1 : this.matchIndex - 1) : (this.matchIndex + 1) % m.length;
      const i = m[this.matchIndex];
      this.follow = false; this.syncFollow();
      this.select(this.result.view[i]); this.scrollToIndex(i); this.renderSearchCount();
    });
    this.shadow.querySelectorAll<HTMLButtonElement>('[data-t]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.t!;
      if (k === 'onlyMatches') this.onlyMatches = !this.onlyMatches;
      else (this.search as Record<string, unknown>)[k] = !(this.search as Record<string, unknown>)[k];
      b.classList.toggle('on', k === 'onlyMatches' ? this.onlyMatches : !!(this.search as Record<string, unknown>)[k]);
      this.refresh();
    }));
    sideBtn.addEventListener('click', () => this.els.root.classList.toggle('side-open'));
    followBtn.addEventListener('click', () => { this.follow = !this.follow; this.syncFollow(); if (this.follow) this.toEnd(); });
    tz.addEventListener('change', () => {
      let v = (tz as HTMLSelectElement).value;
      if (v === '__custom') {
        const input = window.prompt?.('IANA time zone, e.g. Europe/Berlin');
        v = input?.trim() || this.timeZone;
      }
      this.setTimeZone(v);
    });
    colBtn.addEventListener('click', () => colMenu.classList.toggle('open'));
    colPop.addEventListener('change', (ev) => {
      const t = ev.target as HTMLInputElement;
      t.checked ? this.hiddenColumns.delete(t.value) : this.hiddenColumns.add(t.value);
      this.renderHeader(); this.renderRows();
    });
    this.shadow.addEventListener('click', (ev) => { if (!colMenu.contains(ev.target as Node)) colMenu.classList.remove('open'); });

    scroller.addEventListener('scroll', () => {
      this.renderRows();
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      if (!atEnd && this.follow && !this.autoScroll) { this.follow = false; this.syncFollow(); }
      if (atEnd && !this.follow && this.stopSource) { this.follow = true; this.syncFollow(); }
      this.autoScroll = false;
    });
    spacer.addEventListener('click', (ev) => {
      const target = ev.target as HTMLElement;
      const row = target.closest<HTMLElement>('.row');
      if (!row || !this.result) return;
      const e = this.result.view[+row.dataset.i!];
      if (target.closest('.ct') && !e.unparsed) {
        const k = this.anchors.indexOf(e);
        k >= 0 ? this.anchors.splice(k, 1) : this.anchors.push(e);
        this.anchors.sort((a, b) => a.id - b.id);
        this.renderRows(); this.renderStatus();
        return;
      }
      if (target.closest('.cl') && e.fields.file) {
        const detail: OpenSourceDetail = { file: e.fields.file, line: e.fields.line ? +e.fields.line : undefined, entry: e };
        this.dispatchEvent(new CustomEvent('logbuch:open-source', { detail, bubbles: true, composed: true }));
        return;
      }
      this.select(e);
    });
    facets.addEventListener('click', (ev) => {
      const t = ev.target as HTMLElement;
      const li = t.closest<HTMLElement>('li[data-f]');
      if (li) {
        ev.preventDefault();
        const f = li.dataset.f!, v = li.dataset.v!;
        const ex = (this.excluded[f] ??= new Set());
        if ((ev as MouseEvent).altKey || (ev as MouseEvent).metaKey) this.excluded[f] = new Set(this.facetValues(f).filter((x) => x !== v));
        else ex.has(v) ? ex.delete(v) : ex.add(v);
        this.refresh();
        return;
      }
      const b = t.closest<HTMLButtonElement>('button[data-a]');
      if (!b) return;
      const f = b.dataset.f!, all = this.facetValues(f), ex = this.excluded[f] ?? new Set<string>();
      this.excluded[f] = b.dataset.a === 'all' ? new Set() : b.dataset.a === 'none' ? new Set(all) : new Set(all.filter((v) => !ex.has(v)));
      this.refresh();
    });
    facets.addEventListener('input', (ev) => {
      const t = ev.target as HTMLInputElement;
      if (!t.dataset.fq) return;
      this.facetQ[t.dataset.fq] = t.value;
      this.renderFacets();
    });
    fmts.addEventListener('click', (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-var]');
      if (!b) return;
      const id = b.closest<HTMLElement>('[data-fid]')!.dataset.fid!;
      this.store.setVariant(id, b.dataset.var as Variant);
      this.userConfig = this.deriveUserConfig(id, b.dataset.var as Variant);
      this.dispatchEvent(new CustomEvent('logbuch:config-change', { detail: { config: this.userConfig }, bubbles: true, composed: true }));
      this.refresh();
    });
  }

  private deriveUserConfig(id: string, variant: Variant): LogbuchConfig {
    const cfg = structuredClone(this.userConfig);
    const custom = cfg.formats?.find((f) => f.id === id);
    if (custom) custom.variant = variant; else cfg.builtins = { ...(cfg.builtins ?? {}), [id]: variant };
    return cfg;
  }

  private facetValues(field: string): string[] {
    return this.result?.facets.find((f) => f.field === field)?.values.map((v) => v.value) ?? [];
  }

  private scheduleRefresh() {
    if (this.pending) return;
    this.pending = setTimeout(() => { this.pending = undefined; this.refresh(); }, 120);
  }

  /** Re-run the query and re-render everything. */
  refresh() {
    clearTimeout(this.pending); this.pending = undefined;
    this.result = this.store.query({
      excluded: this.excluded, search: this.search, onlyMatches: this.onlyMatches, showUnparsed: this.showUnparsed,
    });
    if (this.matchIndex >= this.result.matches.length) this.matchIndex = -1;
    this.els.searchBox.classList.toggle('bad', !!this.result.searchError);
    this.els.banner.innerHTML = this.configError ? `<div class="err-banner">Configuration error: ${esc(this.configError)}</div>` : '';
    this.renderFormats(); this.renderFacets(); this.renderColumnMenu(); this.renderHeader(); this.renderRows(); this.renderStatus(); this.renderSearchCount();
    if (this.follow) this.toEnd();
  }

  private renderSearchCount() {
    const r = this.result!;
    this.els.qcnt.textContent = this.search.query ? (r.searchError ? 'invalid' : `${this.matchIndex >= 0 ? this.matchIndex + 1 : 0}/${fmtN(r.matches.length)}`) : '';
  }

  private renderTimeSelect() {
    const tz = this.els?.tz as HTMLSelectElement | undefined;
    if (!tz) return;
    const zones = [...TIME_ZONES];
    if (!zones.includes(this.timeZone)) zones.push(this.timeZone);
    const label = (z: string) => z === 'source' ? 'Time: as logged' : z === 'utc' ? 'Time: UTC' : z === 'local' ? 'Time: local' : `Time: ${z}`;
    tz.innerHTML = zones.map((z) => `<option value="${esc(z)}" ${z === this.timeZone ? 'selected' : ''}>${esc(label(z))}</option>`).join('') + '<option value="__custom">Other zone…</option>';
  }

  private renderFormats() {
    const counts = this.result!.formatCounts;
    this.els.fmts.innerHTML = this.store.compiled.slots.map((s, i) => {
      const c = counts.get(s.def.id) ?? 0;
      return `<div class="fmt ${s.variant === 'off' ? 'off' : ''}" data-fid="${esc(s.def.id)}"><span class="p">${i + 1}</span>
        <span class="nm" title="${esc(s.def.name)}">${esc(s.def.name)}${s.custom ? '<i>CUSTOM</i>' : ''}</span><span class="c">${c ? fmtN(c) : ''}</span>
        <span class="seg">${(['off', 'plain', 'emoji'] as const).map((v) => `<button data-var="${v}" class="${s.variant === v ? 'on' : ''}" title="${v}">${v === 'off' ? 'Off' : v === 'plain' ? 'Aa' : '😀'}</button>`).join('')}</span></div>`;
    }).join('');
  }

  private renderFacets() {
    const host = this.els.facets;
    const scroll: Record<string, number> = {};
    host.querySelectorAll<HTMLElement>('ul[data-ul]').forEach((u) => { scroll[u.dataset.ul!] = u.scrollTop; });
    const focused = (this.shadow.activeElement as HTMLElement | null)?.dataset?.fq;
    let html = '';
    for (const fr of this.result!.facets) {
      if (!fr.values.length) continue;
      const q = (this.facetQ[fr.field] ?? '').toLowerCase();
      const sel = fr.values.filter((v) => !v.excluded).length;
      html += `<div class="facet"><h4>${esc(fr.label)} <span class="n">(${sel}/${fr.values.length})</span></h4><div class="ctl">`;
      html += fr.search ? `<input data-fq="${esc(fr.field)}" placeholder="filter – id or name" value="${esc(this.facetQ[fr.field] ?? '')}">` : '<span style="flex:1"></span>';
      html += `<span class="seg"><button data-a="all" data-f="${esc(fr.field)}">All</button><button data-a="none" data-f="${esc(fr.field)}">None</button><button data-a="inv" data-f="${esc(fr.field)}" title="Invert">⇄</button></span></div><ul data-ul="${esc(fr.field)}">`;
      let shown = 0, hidden = 0;
      for (const v of fr.values) {
        if (q && !v.value.toLowerCase().includes(q) && !v.label.toLowerCase().includes(q)) continue;
        if (shown >= 300) { hidden++; continue; }
        shown++;
        const badge = v.badge ? `<span class="badge" style="background:${esc(v.color)}">${esc(v.badge)}</span>` : '';
        html += `<li class="${v.count ? '' : 'zero'}" data-f="${esc(fr.field)}" data-v="${esc(v.value)}"><input type="checkbox" ${v.excluded ? '' : 'checked'}>${badge}<span class="lbl" title="${esc(v.label)}">${esc(v.label)}</span><span class="c">${fmtN(v.count)}</span></li>`;
      }
      if (hidden) html += `<li class="more">+${hidden} more – use the filter</li>`;
      html += '</ul></div>';
    }
    host.innerHTML = html;
    host.querySelectorAll<HTMLElement>('ul[data-ul]').forEach((u) => { u.scrollTop = scroll[u.dataset.ul!] ?? 0; });
    if (focused) {
      const i = host.querySelector<HTMLInputElement>(`input[data-fq="${CSS.escape(focused)}"]`);
      if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
    }
  }

  private columnsAll(): ColumnDefinition[] { return this.store.config.columns ?? []; }
  private colKey(c: ColumnDefinition) { return c.field ?? c.template ?? c.label ?? ''; }
  private columns(): ColumnDefinition[] { return this.columnsAll().filter((c) => !this.hiddenColumns.has(this.colKey(c))); }

  private renderColumnMenu() {
    this.els.colPop.innerHTML = this.columnsAll().map((c) => {
      const k = this.colKey(c);
      return `<label><input type="checkbox" value="${esc(k)}" ${this.hiddenColumns.has(k) ? '' : 'checked'}> ${esc(c.label ?? c.field)}</label>`;
    }).join('');
  }

  private gridCols() { return this.columns().map((c) => typeof c.width === 'number' ? `${c.width}px` : (c.width ?? '1fr')).join(' '); }
  private minWidth() { return this.columns().reduce((s, c) => s + (typeof c.width === 'number' ? c.width : 420), 0); }

  private renderHeader() {
    const { hdr, spacer } = this.els;
    hdr.style.gridTemplateColumns = this.gridCols();
    hdr.style.minWidth = `${this.minWidth()}px`;
    hdr.innerHTML = this.columns().map((c) => `<div style="text-align:${c.align ?? 'left'}">${esc(c.label ?? c.field)}</div>`).join('');
    spacer.style.height = `${(this.result?.view.length ?? 0) * ROW_H}px`;
    spacer.style.minWidth = `${this.minWidth()}px`;
  }

  private hl(text: string): string {
    const re = this.result?.searchRegex;
    if (!re || !text) return esc(text);
    let out = '', last = 0, m: RegExpExecArray | null;
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      if (m[0] === '') { re.lastIndex++; continue; }
      out += esc(text.slice(last, m.index)) + '<mark>' + esc(m[0]) + '</mark>';
      last = m.index + m[0].length;
    }
    return out + esc(text.slice(last));
  }

  private anchorFor(e: LogEntry): number {
    let best = -1;
    for (let i = 0; i < this.anchors.length; i++) { if (this.anchors[i].id <= e.id) best = i; else break; }
    return best;
  }

  private cell(e: LogEntry, c: ColumnDefinition): string {
    const st = `text-align:${c.align ?? 'left'};${c.color ? `color:${c.color}` : ''}`;
    const v = c.field ? e.fields[c.field] : undefined;
    switch (c.render) {
      case 'badge': {
        if (v == null) return '<div></div>';
        const m = this.store.meta(e, c.field!, v);
        return `<div><span class="badge" style="background:${esc(m?.color ?? '#8592a6')}" title="${esc(this.store.display(e, c.field!, v))}">${esc(m?.badge ?? v)}</span></div>`;
      }
      case 'tag': {
        if (v == null) return '<div></div>';
        const h = hue(v);
        return `<div><span class="tag" style="color:hsl(${h} 70% 72%);border-color:hsl(${h} 50% 40%)" title="${esc(this.store.display(e, c.field!, v))}">${esc(v)}</span></div>`;
      }
      case 'time': {
        const ai = this.anchorFor(e);
        let inner: string;
        if (ai >= 0 && this.anchors[ai] === e) inner = `<span class="anc">${ai + 1}</span>${this.hl(this.store.timeText(e, this.timeZone))}`;
        else if (ai >= 0) {
          const a = this.anchors[ai];
          const d = e.ts != null && a.ts != null ? e.ts - a.ts : e.tod != null && a.tod != null ? e.tod - a.tod : null;
          inner = d != null ? `<span class="rel">+${(d / 1000).toFixed(3)}s</span>` : this.hl(this.store.timeText(e, this.timeZone));
        } else inner = this.hl(this.store.timeText(e, this.timeZone));
        return `<div class="ct" title="Click to set or remove a time anchor">${inner}</div>`;
      }
      default: {
        const txt = c.template ? fillTemplate(c.template, e.fields).replace(/^:|:$/g, '') : c.mapped === false ? (v ?? '') : this.store.display(e, c.field!, v);
        const extra = c.field === 'msg' && e.extra ? `<span class="more-l">⤵ ${e.extra.length}</span>` : '';
        const cls = c.render === 'location' && txt ? ' class="cl"' : '';
        return `<div${cls} style="${st}" title="${esc(txt)}">${this.hl(txt)}${extra}</div>`;
      }
    }
  }

  private renderRows() {
    if (!this.result) return;
    const { scroller, spacer } = this.els;
    const view = this.result.view, matches = this.result.matches;
    const top = Math.max(0, scroller.scrollTop - 26);
    const start = Math.max(0, Math.floor(top / ROW_H) - 10);
    const end = Math.min(view.length, Math.ceil((top + scroller.clientHeight) / ROW_H) + 10);
    const cols = this.gridCols(), columns = this.columns();
    let mi = 0, html = '';
    while (mi < matches.length && matches[mi] < start) mi++;
    for (let i = start; i < end; i++) {
      const e = view[i];
      const isMatch = matches[mi] === i;
      if (isMatch) mi++;
      const cls = ['row', 'grid'];
      if (e.unparsed) cls.push('unparsed');
      if (this.selected === e.id) cls.push('sel');
      if (isMatch) cls.push('match');
      const bg = e.unparsed ? '' : this.store.rowBackground(e);
      html += `<div class="${cls.join(' ')}" data-i="${i}" style="top:${i * ROW_H}px;grid-template-columns:${cols};${bg ? `background:${bg}` : ''}">`
        + (e.unparsed ? `<div>${this.hl(e.raw) || '&nbsp;'}</div>` : columns.map((c) => this.cell(e, c)).join('')) + '</div>';
    }
    spacer.innerHTML = html;
  }

  private select(e: LogEntry) {
    this.selected = e.id;
    this.renderRows();
    this.renderDetail(e);
    this.dispatchEvent(new CustomEvent('logbuch:select', { detail: { entry: e }, bubbles: true, composed: true }));
  }

  private renderDetail(e: LogEntry) {
    const d = this.els.detail;
    d.classList.add('on');
    if (e.unparsed) {
      d.innerHTML = `<div class="dh"><span style="color:var(--lb-unparsed)">Unparsed line – no enabled format matched.</span><button class="btn" data-close>✕</button></div><div class="raw">${esc(e.raw)}</div>`;
    } else {
      const rows = Object.entries(e.fields).map(([k, v]) => {
        const dv = this.store.display(e, k, v);
        return `<tr><td>${esc(k)}</td><td>${esc(v)}${dv !== v ? ` <span style="color:var(--lb-accent)">→ ${esc(dv)}</span>` : ''}</td></tr>`;
      }).join('');
      const ts = e.ts != null ? `<tr><td>resolved</td><td>${esc(this.store.timeText(e, 'utc'))}</td></tr>` : '';
      d.innerHTML = `<div class="dh"><span>Format <b>${esc(e.format!.name)}</b> · ${esc(e.format!.variant)}${e.extra ? ` · ${e.extra.length} continuation lines` : ''}</span><button class="btn" data-close>✕</button></div><table>${rows}${ts}</table><div class="raw">${esc(e.raw)}</div>`;
    }
    d.querySelector('[data-close]')!.addEventListener('click', () => d.classList.remove('on'));
  }

  private renderStatus() {
    const r = this.result;
    if (!r) return;
    const s = this.store;
    const conn = this.sourceStatus ? `<span><i class="dot ${this.sourceStatus}"></i>${this.sourceStatus}</span>` : '';
    this.els.status.innerHTML = `${conn}<span>entries <b>${fmtN(r.total)}</b></span><span>unparsed <b>${fmtN(r.unparsed)}</b></span><span>visible <b>${fmtN(r.view.length)}</b></span>`
      + (s.dropped ? `<span>dropped <b>${fmtN(s.dropped)}</b></span>` : '')
      + (s.lastLoadMs ? `<span>last load <b>${s.lastLoadMs.toFixed(0)} ms</b></span>` : '')
      + (this.anchors.length ? `<span>anchors <b>${this.anchors.length}</b></span>` : '');
  }

  private syncFollow() { this.els.followBtn.classList.toggle('on', this.follow); }
  private toEnd() { const s = this.els.scroller; this.autoScroll = true; s.scrollTop = s.scrollHeight; this.renderRows(); }
  private scrollToIndex(i: number) {
    const s = this.els.scroller, y = i * ROW_H;
    if (y < s.scrollTop || y > s.scrollTop + s.clientHeight - 60) { this.autoScroll = true; s.scrollTop = Math.max(0, y - s.clientHeight / 3); }
    this.renderRows();
  }
}

export function defineLogbuchViewer(tag = 'logbuch-viewer') {
  if (!customElements.get(tag)) customElements.define(tag, tag === 'logbuch-viewer' ? LogbuchViewer : class extends LogbuchViewer {});
}

declare global {
  interface HTMLElementTagNameMap { 'logbuch-viewer': LogbuchViewer }
}
