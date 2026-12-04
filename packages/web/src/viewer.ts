import {
  LogStore, BUILTIN_REDACTIONS, compileRedactions, type CompiledRedaction, redactJson, redactRulesFromText, redactRulesToText, type RedactRule, collectMetrics, collectStates, compileMachine, type CompiledMachine, decodeFiles, groupRotated, type InputFile, compileMetric, comparePatterns, connectSource, fillTemplate, flattenTerms, formatOffset, formatTimestamp, inferFormat, TIME_FORMATS, type TimeFormat, dayOf, queryEffect, querySearch, levelAlias, parseDuration, parseQueryTime, type ParsedQuery, parseQuery, resolveExternalMappings, suggestMetrics, webSocketSource,
  type CompiledMetric, type MetricDefinition, type StateMachineDefinition, stateOf,
  type ColumnDefinition, type FormatDefinition, type LogEntry, type LogSource, type LogSourceText, type LogbuchConfig,
  type BadgeStyle, type DisplayMode, type PatternDiff, type QueryResult, type QueryState, type SourceStatus, type Variant, type ViewDefinition, type WatchDefinition,
} from '@logbuch/core';
import { BUILTIN_FORMATS, withDefaults } from '@logbuch/formats';
import { STYLES } from './styles';
import { Dialogs } from './dialog';
import { Timeline } from './timeline';
import { Charts } from './charts';
import { StateLanes } from './states';
import { openFormatStudio } from './studio';
import { htmlReport, markdownReport, type ReportData, type ReportLine } from './report';
import { addRecent, cleanMenu, copyText, download, esc, fmtMs, fmtN, hue, isTextField, labelIconButtons, menuHtml, nextIndex, onActivate, onPress, parseGoTo, plainError, rewrite, plural, recentMatches, short, textFieldMenu, valueFilterLabel, type MenuItem } from './util';
import { embeddedJson, isNested, jsonTreeHtml } from './jsontree';

const ROW_H = 22;
const ROW_H_WRAP = 52;
/**
 * Browsers cap element heights (Chrome ~33.5M px, Firefox ~17.9M px). Above this the scroll space is scaled: the
 * scrollbar spans this height and maps onto all rows.
 */
const MAX_SCROLL_PX = 15_000_000;
/** Colours for marks and bookmarks: name, solid colour (swatch, bookmark stripe). Row tint is derived. */
const COLORS: [string, string][] = [
  ['yellow', '#f5d90a'], ['orange', '#f5a524'], ['red', '#ff6b6b'], ['pink', '#f472b6'], ['purple', '#c084fc'],
  ['indigo', '#818cf8'], ['blue', '#5aa9ff'], ['cyan', '#22d3ee'], ['teal', '#2dd4bf'], ['green', '#46c37b'],
  ['lime', '#a3e635'], ['brown', '#b08968'], ['gray', '#9aa5b5'],
];
const colorHex = (name: string) => COLORS.find(([n]) => n === name)?.[1] ?? name;
const tint = (name: string) => `color-mix(in srgb, ${colorHex(name)} 24%, transparent)`;
const DEFAULT_BOOKMARK = 'purple';
/** A colour used as text (outline/plain badges): darkened in the light theme so it stays readable on white. */
const textOn = (color: string | undefined) => (color ? `color-mix(in srgb,${color} var(--lb-colmix),black)` : 'inherit');
const EMOJI = /\p{Extended_Pictographic}/u;
const RECENT_SEARCHES = 15;
const WATCH_COLORS = ['#f5a524', '#c084fc', '#46c37b', '#5aa9ff', '#ff6b6b', '#7fc8c2'];
const TIME_ZONES = ['source', 'utc', 'local'];
/** URL of the script that defined the viewer (IIFE build) – embedded into interactive HTML reports. */
const CURRENT_SCRIPT = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null) : null;
const SCRIPT_URL = CURRENT_SCRIPT?.src || undefined;
/** Inline copy (e.g. inside an interactive report), so reports can be exported again from a report. */
const SCRIPT_TEXT = CURRENT_SCRIPT && !CURRENT_SCRIPT.src ? CURRENT_SCRIPT.textContent ?? undefined : undefined;

export interface OpenSourceDetail { file: string; line?: number; entry: LogEntry }
export interface ExportDetail {
  filename: string; mime: string; content: string; lines: number;
  /** The content was redacted. */ redacted?: boolean;
  /** Older lines dropped by the line limit (`maxLines`) – not in the content. */ dropped?: number;
  /** Lines held back by Pause that are in the content (whole log), appended at the end. */ held?: number;
  /** Lines held back by Pause that are not in the content. */ heldBack?: number;
  /** Time of the first and last exported line (ISO, when the lines have dates). */ from?: string; to?: string;
  /** When the export was taken (ISO). */ snapshotAt?: string;
}
/** Options of `export()`. */
export interface ExportOptions {
  redact?: RedactOption;
  /** Scope `last`: minutes before the last line (default 15). */ minutes?: number;
  /** Scope `all`: append lines held back by Pause (default true). */ held?: boolean;
  /** `.log`: a first `#` line with the time span and what is missing. */ header?: boolean;
}
/** `true`: the built-in and configured patterns (or the ones edited in a dialog), `false`: none, or own rules. */
export type RedactOption = boolean | RedactRule[];
export type ExportKind = 'raw' | 'shown' | 'json';
/** `range`: visible lines in the time range · `last`: visible lines of the last minutes · `since`: from the selected line on. */
export type ExportScope = 'visible' | 'selected' | 'all' | 'range' | 'last' | 'since';
/** Configuration keys of items that can be saved to the team configuration from the UI. */
export type ConfigItemKind = 'watches' | 'metrics' | 'stateMachines';
/** Serializable description of an entry, sent with `logbuch:detail` (e.g. to show it elsewhere). */
export interface EntryDetail {
  line: number;
  format: string | null;
  variant: string | null;
  fields: { name: string; value: string; shown: string }[];
  resolvedTime: string | null;
  raw: string;
  /** Note attached to the line (bookmarks with notes). */
  note?: string;
  /** Nested JSON of the line (the whole JSON line, or JSON inside a field such as the message), for a tree view. */
  structures?: { label: string; value: object }[];
  continuation: number;
  file?: string;
  fileLine?: number;
}

/** Everything the user changed in the UI; restore it with `setState`. */
export interface ViewerState {
  query?: string;
  excluded?: Record<string, string[]>;
  included?: Record<string, string[]>;
  excludeText?: string[];
  onlyMatches?: boolean;
  showUnparsed?: boolean;
  context?: number;
  timeZone?: string;
  /** Style of the time column (`time.format` of the config when not set). */
  timeFormat?: TimeFormat;
  hiddenColumns?: string[];
  /** Columns the user showed although the log has no values for them (they are hidden automatically otherwise). */
  shownColumns?: string[];
  colWidths?: Record<string, number>;
  colOrder?: string[];
  wrap?: boolean;
  /** Consecutive lines with the same message pattern are collapsed into one row (× n). */
  collapseRepeats?: boolean;
  timeline?: boolean;
  querySyntax?: boolean;
  /** Bookmarked line numbers, optionally with colour and a note. */
  bookmarks?: (number | { line: number; color?: string; note?: string })[];
  marks?: { field?: string; value: string; color: string }[];
  watches?: WatchDefinition[];
  views?: ViewDefinition[];
  theme?: 'auto' | 'light' | 'dark';
  sidebar?: { width?: number; hidden?: boolean; side?: 'left' | 'right' };
  /** Bell overrides per watch name. */
  watchNotify?: Record<string, boolean | 'system'>;
  details?: { height?: number; collapsed?: boolean; hidden?: boolean };
  /** Display override per field and for all fields (alias/original). */
  displayModes?: Record<string, DisplayMode>;
  /** Badge look per column key, chosen in the column menu. */
  badgeStyles?: Record<string, BadgeStyle>;
  displayAll?: DisplayMode;
  /** Charts added in the UI (configured ones come from `config.metrics`). */
  metrics?: MetricDefinition[];
  /** Configured charts the user hid. */
  hiddenMetrics?: string[];
  /** `false` hides the chart panel. */
  charts?: boolean;
  /** `false` hides the state machine lanes. */
  states?: boolean;
  /** Height of the charts and state lanes area in px (absent: automatic). */
  panelsHeight?: number;
  /** Charts and state lanes folded into one summary line (absent: folded automatically when there are more than two). */
  panelsFolded?: boolean;
  /** Lines outside a time range: dimmed (default) or `hide`. */
  timeMode?: 'dim' | 'hide';
  /** Collapsed sidebar sections. */
  collapsed?: string[];
  /** Configured watches the user hid. */
  hiddenWatches?: string[];
  /** State machines added or edited in the UI. */
  stateMachines?: StateMachineDefinition[];
  /** Configured state machines the user hid. */
  hiddenStateMachines?: string[];
  /** Clock offsets per origin set in the UI (ms; `""` = lines without origin). */
  timeOffsets?: Record<string, number>;
  /** Time anchors by line number (like bookmarks). */
  anchors?: number[];
  /** The shared time range of timeline, charts and table (epoch ms). */
  timeRange?: { from: number; to: number };
  /** Recent searches, newest first (at most 15). */
  recentSearches?: string[];
}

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
 * Attributes and events: see the tables in the README (`src`, `ws`, `config-src`, `persist-key`, `theme`, `sidebar`,
 * `detail`, `formats`, `no-builtins`, `no-drop`, `no-theme-toggle`, `notify`, `report-bundle`, `compact-columns`,
 * `config-save`; `logbuch:select`, `logbuch:detail`, `logbuch:export`, `logbuch:state`, `logbuch:watch` …).
 */
/** Sidebar sections that start folded: watches, charts and state machines take room before the filters. */
const DEFAULT_COLLAPSED = ['watches', 'charts', 'states'];

/** Fields computed from the line (not parsed), so a column of them is never empty. */
const VIRTUAL_COLUMN_FIELDS: Record<string, true> = { pattern: true };

export class LogbuchViewer extends HTMLElement {
  static get observedAttributes() { return ['src', 'ws', 'detail', 'config-src', 'formats', 'theme', 'sidebar', 'persist-key']; }

  readonly store: LogStore;
  private userConfig: LogbuchConfig = {};
  /** Format built from the lines of this log when most of them matched no format (see detectFormat). */
  private detected: FormatDefinition | null = null;
  private detectOff = false;
  private detectTriedLive = false;
  private detectBannerOff = false;
  private shadow: ShadowRoot;
  private els!: Record<string, HTMLElement>;
  private result: QueryResult | null = null;

  // filters
  private excluded: Record<string, Set<string>> = {};
  private included: Record<string, Set<string>> = {};
  private excludeText: string[] = [];
  private range: { from?: LogEntry; to?: LogEntry } = {};
  private facetQ: Record<string, string> = {};
  private showUnparsed = true;
  private search = { query: '', caseSensitive: false, wholeWord: false, regex: false };
  private onlyMatches = false;
  private matchIndex = -1;

  // selection & marks
  private selected: number | null = null;
  private selection = new Set<number>();
  private selAnchor: number | null = null;
  /** entry id → colour name */
  private bookmarks = new Map<number, string>();
  private pendingBookmarkColors = new Map<number, string>();
  private pendingNotes = new Map<number, string>();
  /** Notes by entry id; a line with a note is always bookmarked. */
  private notes = new Map<number, string>();
  private anchors: LogEntry[] = [];

  // view
  private follow = true;
  private autoScroll = false;
  private timeZone = 'source';
  private timeFormat: TimeFormat = 'logged';
  private hiddenColumns = new Set<string>();
  /** Columns shown on request although no line has a value for them (see autoHidden). */
  private shownColumns = new Set<string>();
  /** The user chose columns (ends the automatic compact set of narrow split panes). */
  private userColumns = false;
  private pending: ReturnType<typeof setTimeout> | undefined;
  /** Debounced refresh after typing in the search box (large logs only, see `searchTyped`). */
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  /** Duration of the last `refresh` in ms (sizes the live refresh interval and the typing debounce). */
  private lastRefreshMs = 0;
  /** What the timeline was last drawn for (`renderTimeline` skips identical redraws during refresh). */
  private lastTimelineKey: { view: LogEntry[]; width: number; range?: string; full: string } | null = null;
  /** Time span of all entries, kept incrementally while lines are only appended (see `computeFullRange`). */
  private rangeCache: { version: number; len: number; last: LogEntry | undefined; min: number; max: number } | null = null;
  /** `valueCounts` per field until the entries change. */
  private valueCountsCache: { version: number; len: number; last: LogEntry | undefined; byField: Map<string, [string, number][]> } | null = null;
  private menuItems: MenuItem[] = [];
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private toastUndo: (() => void) | null = null;
  /** The last comparison, so it can be opened again. */
  private lastCompare: { diff: PatternDiff[]; name: string; filter: PatternDiff['status'] | 'all' } | null = null;
  /** Row elements of the rendered window by entry id (kept between renders). */
  private rowEls = new Map<number, HTMLElement>();
  /** Entries that flash briefly (time synchronisation in split views). */
  private flashing = new Set<number>();
  /** Mouse button held in the table: no auto-scrolling, so the press and release land on the same row. */
  private pressInTable = false;

  // input
  private stopSource: (() => void) | null = null;
  private sourceStatus: SourceStatus | null = null;
  private sourceDetail = '';
  private isPaused = false;
  private pausedBuffer: string[] = [];
  /** Lines the pause buffer dropped because it holds at most `maxLines` (the oldest held lines go first). */
  private pausedDropped = 0;
  /** Lines arrived through `appendLines` or a source since the last load: the log is live (Follow, “↓ n new”). */
  private liveInput = false;
  /** Lines appended while Follow was off (the “↓ n new lines” button). */
  private newSinceUnfollow = 0;
  /** When the live source lost its connection (ms), for the gap marker after it is back. */
  private lostAt: number | null = null;
  private reconnectPending: number | null = null;
  /** Entry id → text of a marker row before it (connection lost and back). */
  private reconnectMarks = new Map<number, string>();
  /** Charts and state lanes folded into one summary line (undefined: automatic – folded when there are more than two). */
  private panelsFolded: boolean | undefined;
  private configError = '';
  private detailMode: 'panel' | 'none' = 'panel';
  private themeMode: 'auto' | 'light' | 'dark' = 'auto';
  private displayModes: Record<string, DisplayMode> = {};
  private displayAll: DisplayMode | undefined;
  private subItems: MenuItem[] = [];
  /** Where the keyboard focus goes when the menu closes (a text field, a sidebar item …); null: the table. */
  private menuReturn: HTMLElement | null = null;
  /** Time a menu was opened with Shift+F10 / the menu key (the browser may send a contextmenu event as well). */
  private keyMenuAt = 0;
  /** Recent searches (search box context menu). */
  private recentQueries: string[] = [];
  private menuOpenedAt = 0;
  private sideWidth = 290;
  private sideHidden = false;
  private dockHeight = 220;
  private dockCollapsed = false;
  /** The user expanded the dock while no line was selected (it starts folded until a line is selected). */
  private dockForcedOpen = false;
  private dockClosedByUser = false;
  private lastDetail: LogEntry | null = null;
  private lastFacetHtml = '';
  private lastFmtHtml = '';
  private lastHdrHtml = '';
  private lastEmptyHtml = '';
  private sideRight = false;
  /** live hit times per watch (ms) for the per-minute rate */
  private watchHits = new Map<string, number[]>();
  private watchAlertAt = new Map<string, number>();
  /** notify overrides (bell button), also for watches from the configuration */
  private watchNotify: Record<string, boolean | 'system'> = {};
  private longPress: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  private mql = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: light)') : null;
  private context = 0;
  private timeRange: { from?: number; to?: number } = {};
  /** Value suggestions for `field:` in the search box. */
  private sugg: { items: [string, number][]; index: number; field: string; from: number; to: number; head?: string; recent?: boolean } = { items: [], index: -1, field: '', from: 0, to: 0 };
  /** Lines outside the time range: shown dimmed (default) or hidden. */
  private timeMode: 'dim' | 'hide' = 'dim';
  /** View indices of the first and last line inside the time range (dim mode). */
  private inRange = { first: -1, last: -1 };
  private scrollToRange = false;
  private querySyntax = true;
  private queryErrors: string[] = [];
  /** Free text in the search box that no visible line contains. */
  private noHits = false;
  /** The “lines not recognised” banner was closed for this log. */
  private unparsedBannerOff = false;
  private dropBannerOff = false;
  /** Time a split pane last synchronised this viewer to (reference for “Align … here”). */
  private syncKey: number | null = null;
  private lastSpanTab = '';
  /** Span analysis over all loaded lines instead of the visible (filtered) ones. */
  private spansAll = false;
  /** Watch that H / ⇧H step through. */
  private currentWatch: string | null = null;
  private absenceTimer?: ReturnType<typeof setInterval>;
  private collapseRepeats = false;
  /** First lines of repeated runs the user expanded. */
  private expandedRuns = new Set<number>();
  /** Line selected before the context menu was opened on another line. */
  private alignFrom: LogEntry | null = null;
  /** The last loaded text, kept only while the ring buffer dropped lines of it (see `loadAllLines`). */
  private lastLoad: { text?: string | string[]; origin?: string; sources?: LogSourceText[] } | null = null;
  private lastBannerHtml = '';
  private rowH = ROW_H;
  private wrap = false;
  private showTimeline = true;
  private colWidths: Record<string, number> = {};
  private colOrder: string[] = [];
  private userHiddenOrigin = false;
  private marks: { field?: string; value: string; color: string }[] = [];
  private savedViews: ViewDefinition[] = [];
  private pendingBookmarkLines: number[] = [];
  /** Time anchors (line numbers) and time range of a restored state, applied after the next load. */
  private pendingAnchorLines: number[] = [];
  private pendingTimeRange: { from: number; to: number } | null = null;
  private stateTimer: ReturnType<typeof setTimeout> | undefined;
  private restoring = false;
  private loading: number | null = null;
  private watchNotified = new Map<string, number>();
  /** Watch name → time until which closed notification cards stay closed. */
  private noticeSnooze = new Map<string, number>();
  private timeline!: Timeline;
  private charts!: Charts;
  private runtimeMetrics: MetricDefinition[] = [];
  private hiddenMetrics = new Set<string>();
  private showCharts = true;
  private compiledMetrics: { key: string; list: CompiledMetric[] } = { key: '', list: [] };
  private chartTimer: ReturnType<typeof setTimeout> | undefined;
  private chartLast = 0;
  private lanes!: StateLanes;
  private showStates = true;
  /** Height of the charts/state area in px; undefined = automatic. */
  private panelsHeight: number | undefined;
  /** The shared time range of timeline, charts, state lanes and table (see `setTimeRange`); null = everything. */
  private get zoom(): { from: number; to: number } | null {
    return this.timeRange.from !== undefined && this.timeRange.to !== undefined ? { from: this.timeRange.from, to: this.timeRange.to } : null;
  }
  private zoomFrame = 0;
  private pendingZoom: { from: number; to: number } | null | undefined;
  private fullRange = { min: 0, max: 1 };
  private compiledMachines: { key: string; list: CompiledMachine[] } = { key: '', list: [] };
  private runtimeMachines: StateMachineDefinition[] = [];
  private hiddenMachines = new Set<string>();
  private badgeStyles: Record<string, BadgeStyle> = {};
  /** Collapsed sidebar sections (ids like "watches", "charts", "facet:host"); see DEFAULT_COLLAPSED. */
  private collapsed = new Set<string>(DEFAULT_COLLAPSED);
  private dialogs!: Dialogs;

  constructor() {
    super();
    this.shadow = this.attachShadow({ mode: 'open' });
    this.store = new LogStore(withDefaults({}), { builtins: this.hasAttribute('no-builtins') ? [] : BUILTIN_FORMATS });
    this.store.onChange(() => this.scheduleRefresh());
    this.store.onWatch((w, e) => this.onWatchHit(w, e));
    this.render();
    this.applyConfigDefaults();
    // accessible names for icon-only buttons (✕, ✎, 🔔 …), also in parts that are re-rendered later
    let labelFrame = 0;
    new MutationObserver(() => {
      if (labelFrame) return;
      labelFrame = requestAnimationFrame(() => { labelFrame = 0; labelIconButtons(this.shadow); });
    }).observe(this.shadow, { childList: true, subtree: true, attributes: true, attributeFilter: ['title'] });
    this.mql?.addEventListener('change', () => this.applyTheme());
    // theme is applied in connectedCallback: custom element constructors must not add attributes
  }

  /** `auto` follows the operating system, `light`/`dark` force a theme. Attribute: `theme`. */
  get theme(): 'auto' | 'light' | 'dark' { return this.themeMode; }
  set theme(mode: 'auto' | 'light' | 'dark') {
    this.themeMode = mode === 'light' || mode === 'dark' ? mode : 'auto';
    this.applyTheme();
    this.stateChanged();
  }

  private applyTheme() {
    const light = this.themeMode === 'light' || (this.themeMode === 'auto' && !!this.mql?.matches);
    this.dataset.mode = light ? 'light' : 'dark';
    if (this.result) this.renderTimeline();
  }

  /* ================= public API ================= */

  get config(): LogbuchConfig { return this.userConfig; }
  set config(config: LogbuchConfig) { this.setConfig(config); }

  /** Apply a configuration (merged over the defaults). Returns an error message or ''. */
  setConfig(config: LogbuchConfig, options: { builtins?: FormatDefinition[] } = {}): string {
    try {
      if (options.builtins) this.store.setBuiltins(options.builtins, false);
      const attr = this.getAttribute('formats');
      this.userConfig = config;
      this.store.setConfig(this.storeConfig());
      this.configError = '';
      this.applyConfigDefaults();
    } catch (e) {
      this.configError = (e as Error).message;
    }
    this.refresh();
    return this.configError;
  }

  /** The configuration for the store: user configuration, defaults, the `formats` attribute and a detected format. */
  private storeConfig(): LogbuchConfig {
    const config = this.detected ? { ...this.userConfig, formats: [...(this.userConfig.formats ?? []), this.detected] } : this.userConfig;
    const merged = withDefaults(config);
    const attr = this.getAttribute('formats');
    if (attr && !config.availableFormats) merged.availableFormats = attr.split(/[\s,]+/).filter(Boolean);
    return merged;
  }

  /** A new log: forget the format detected for the previous one (without parsing the old lines again). */
  private forgetDetected() {
    this.detectOff = false; this.detectBannerOff = false; this.detectTriedLive = false;
    if (!this.detected) return;
    this.detected = null;
    this.store.setConfig(this.storeConfig(), false);
  }

  /**
   * Most lines match no format: build one from the lines (time, level, host, thread, file:line, message …) and use
   * it at once – the banner offers to edit, keep or drop it. Off with `detectFormat: false` or the `no-detect`
   * attribute.
   */
  private detectFormat(): boolean {
    if (this.detected || this.detectOff || this.hasAttribute('no-detect') || this.userConfig.detectFormat === false) return false;
    const entries = this.store.entries;
    if (entries.length < 3) return false;
    const unparsed: string[] = [];
    for (const e of entries) if (e.unparsed && unparsed.length < 5000) unparsed.push(e.raw.split('\n')[0]);
    if (unparsed.length < entries.length * 0.5) return false;
    const def = inferFormat(unparsed);
    if (!def) return false;
    this.detected = { ...def, name: this.detectedName(def) };
    try { this.store.setConfig(this.storeConfig()); } catch { this.detected = null; this.store.setConfig(this.storeConfig()); return false; }
    return true;
  }

  /**
   * A telling, unique name for a detected format: “Detected – gateway.log” (the `log-name` attribute or the origin),
   * else “Detected – time · level · host”; a number is added when the name is taken.
   */
  private detectedName(def: FormatDefinition): string {
    const src = this.getAttribute('log-name') || [...this.store.origins][0] || '';
    const fields = [...new Set([...(def.patterns ?? []).join(' ').matchAll(/\(\?<(\w+)>/g)].map((m) => m[1]))].filter((f) => f !== 'msg').slice(0, 4);
    const base = `Detected – ${src ? short(src, 40) : fields.length ? fields.join(' · ') : 'lines'}`;
    const taken = new Set([...(this.userConfig.formats ?? []).map((f) => f.name), ...this.store.compiled.slots.map((x) => x.def.name)]);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} (${n})`;
    return name;
  }

  /** Banner actions for a detected format. */
  private detectedAction(action: 'edit' | 'keep' | 'drop') {
    const def = this.detected;
    if (!def) return;
    if (action === 'drop') {
      this.detected = null; this.detectOff = true;
      this.store.setConfig(this.storeConfig());
      this.refresh();
      this.toast('Detected format not used for this log');
      return;
    }
    const own = { ...def, id: `detected-${Date.now().toString(36)}`, name: def.name, columns: def.columns };
    if (action === 'edit') { this.formatStudio(def.samples, own); return; }
    this.detected = null;
    this.saveFormat(own);
  }

  /** Replace the content. Very large logs are parsed in slices with a progress bar. */
  async load(text: string | string[], origin?: string, keepLimit = false): Promise<void> {
    this.forgetDetected();
    this.resetMarks();
    if (!keepLimit) this.store.maxLinesOverride = null;
    this.lastLoad = { text, origin };
    const n = typeof text === 'string' ? text.length / 80 : text.length;
    if (n > 50_000) {
      this.loading = 0; this.renderStatus();
      await this.store.loadAsync(text, { origin, onProgress: (d, t) => { this.loading = d / t; this.renderProgress(); } });
      this.loading = null; this.renderProgress();
    } else this.store.load(text, origin);
    this.afterLoad();
  }

  /**
   * Show pasted text as the log. Dispatches `logbuch:paste` with `{ text }` first (cancel it to handle the text
   * yourself); a viewer that already shows lines asks before replacing them.
   */
  pasteLog(text: string): void {
    if (!this.dispatchEvent(new CustomEvent('logbuch:paste', { detail: { text }, cancelable: true, bubbles: true, composed: true }))) return;
    const lines = text.replace(/\r/g, '').split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const go = () => { this.disconnect(); void this.load(lines); this.toast(`Pasted ${plural(lines.length, 'line')}`); };
    if (!this.store.entries.length) { go(); return; }
    this.dialogs.show('Replace the log?', `<p>Show the ${plural(lines.length, 'pasted line')} instead of the current ${plural(this.store.entries.length, 'line')}?</p>`,
      '<button class="btn" data-dlg-close>Cancel</button><button class="btn on" data-replace>Replace</button>');
    this.shadow.querySelector('[data-replace]')!.addEventListener('click', () => { this.dialogs.dismiss(); go(); });
  }

  /** Load several logs at once, merged by timestamp; each entry gets an `origin` field. */
  /**
   * Load files: compressed (`.gz`), archives (`.zip`, `.tar`, `.tgz`), your own formats (see `registerDecoder`)
   * and plain text. Rotated parts (`app.log`, `app.log.1`, `app.log.2.gz`) are joined oldest first; several
   * different logs are merged by time. Dispatches `logbuch:files` with `{ sources: [{ name, parts }], errors }`.
   */
  async loadFiles(files: (File | InputFile)[] | FileList, options: { rotated?: boolean } = {}): Promise<{ sources: { name: string; parts: string[] }[]; errors: string[] }> {
    const input: InputFile[] = await Promise.all([...files].map(async (f) =>
      typeof (f as File).arrayBuffer === 'function' ? { name: (f as File).name, data: new Uint8Array(await (f as File).arrayBuffer()) } : (f as InputFile)));
    this.loading = 0; this.renderProgress();
    const { logs, errors } = await decodeFiles(input);
    this.loading = null; this.renderProgress();
    const groups = options.rotated === false ? logs.map((l) => ({ ...l, parts: [l.name] })) : groupRotated(logs);
    if (groups.length === 1) await this.load(groups[0].text);
    else if (groups.length) this.loadSources(groups.map((g) => ({ name: g.name, text: g.text })));
    if (errors.length) this.toast(errors.join(' · '));
    else if (groups.some((g) => g.parts.length > 1 || g.parts[0] !== g.name)) this.toast(groups.map((g) => `${g.name}${g.parts.length > 1 ? ` (${g.parts.length} parts)` : ''}`).join(', '));
    const sources = groups.map((g) => ({ name: g.name, parts: g.parts }));
    this.dispatchEvent(new CustomEvent('logbuch:files', { detail: { sources, errors }, bubbles: true, composed: true }));
    return { sources, errors };
  }

  loadSources(sources: LogSourceText[], keepLimit = false): void {
    this.forgetDetected();
    this.resetMarks();
    if (!keepLimit) this.store.maxLinesOverride = null;
    this.lastLoad = { sources };
    this.store.loadSources(sources);
    this.afterLoad();
  }

  /**
   * Load the last file again with a ring buffer large enough for all its lines (the banner's “Load all n lines”).
   * Only for this load; the next one uses `maxLines` from the configuration again.
   */
  async loadAllLines(): Promise<void> {
    const last = this.lastLoad;
    if (!last || this.loading != null) return;
    const total = this.store.entries.length + this.store.loadDropped;
    this.store.maxLinesOverride = Math.max(this.store.maxLines, total);
    if (last.sources) this.loadSources(last.sources, true);
    else await this.load(last.text!, last.origin, true);
  }

  /** Time anchors and the time range from a restored state, once the lines are there. */
  private applyPendingMarks() {
    if (this.pendingAnchorLines.length) {
      const lines = new Set(this.pendingAnchorLines);
      this.anchors = this.store.entries.filter((e) => lines.has(e.line));
      this.pendingAnchorLines = [];
    } else this.anchors = [];
    if (this.pendingTimeRange) { this.timeRange = { ...this.pendingTimeRange }; this.pendingTimeRange = null; } else this.timeRange = {};
  }

  private afterLoad() {
    this.detectFormat();
    // keep the text only while lines were dropped (for “Load all”), not for every load
    if (!this.store.loadDropped) this.lastLoad = null;
    if (this.pendingBookmarkLines.length) {
      this.applyPendingBookmarks();
      this.pendingBookmarkLines = [];
    }
    if (this.pendingAnchorLines.length || this.pendingTimeRange) this.applyPendingMarks();
    this.refresh();
  }

  private applyPendingBookmarks() {
    const lines = new Set(this.pendingBookmarkLines);
    for (const e of this.store.entries) {
      if (!lines.has(e.line)) continue;
      this.bookmarks.set(e.id, this.pendingBookmarkColors.get(e.line) ?? DEFAULT_BOOKMARK);
      const note = this.pendingNotes.get(e.line);
      if (note) this.notes.set(e.id, note);
    }
  }

  /** Append lines (array) or text (split on newlines). Held back while paused (at most `maxLines` of them). */
  appendLines(data: string | string[], origin?: string): void {
    const lines = typeof data === 'string' ? data.replace(/\r/g, '').split('\n').filter((l, i, a) => l !== '' || i < a.length - 1) : data;
    if (!lines.length) return;
    this.liveInput = true;
    // lines from a source that never reported its state: it is evidently connected
    if (this.sourceStatus === 'connecting' && this.stopSource) this.sourceStatus = 'open';
    if (this.isPaused) {
      // no push(...lines): spreading >~120k arguments throws RangeError
      const buf = this.pausedBuffer;
      for (const l of lines) buf.push(origin ? `\u0000${origin}\u0000${l}` : l);
      // bounded like the ring buffer: a long pause keeps the newest maxLines lines, not all of them
      const over = buf.length - this.store.maxLines;
      if (over > 0) { buf.splice(0, over); this.pausedDropped += over; }
      this.renderStatus(); this.renderLive(); return;
    }
    this.appendNow(lines, origin);
  }

  /** Lines into the store: keeps the line under the reader in place when the ring buffer drops old ones. */
  private appendNow(lines: string[], origin?: string) {
    const entries = this.store.entries;
    const lastId = entries.length ? entries[entries.length - 1].id : -1;
    // the first line in view (follow off): its position must not move when older lines are dropped
    this.store.append(lines, origin);
    if (this.reconnectPending != null) {
      const first = this.store.entries.find((e) => e.id > lastId);
      if (first) this.reconnectMarks.set(first.id, `⟳ connection lost for ${fmtMs(this.reconnectPending)} – lines may be missing`);
      this.reconnectPending = null;
    }
    if (!this.follow) this.newSinceUnfollow += lines.length;
    // a live log that started empty: try to detect its format once enough lines are there
    if (!this.detectTriedLive && this.store.entries.length >= 50) { this.detectTriedLive = true; if (this.detectFormat()) this.refresh(); }
    this.renderLive();
  }

  /** `store.dropped` at the last refresh: lines dropped since then shift the rows under the reader. */
  private droppedAtRefresh = 0;
  private droppedToastAt = 0;
  /** Scroll so that `keep.entry` is where it was; says so once in a while when the line itself was dropped. */
  private restoreTop(keep: { entry: LogEntry; offset: number }) {
    const i = this.result!.view.indexOf(keep.entry);
    if (i < 0) {
      if (Date.now() - this.droppedToastAt > 30_000 && this.store.entries.indexOf(keep.entry) < 0) { this.droppedToastAt = Date.now(); this.toast(`The line you were reading was dropped – the line limit (maxLines ${fmtN(this.store.maxLines)}) removes the oldest lines`); }
      return;
    }
    this.autoScroll = true;
    this.setVScrollTop(Math.max(0, i * this.rowH - keep.offset));
  }

  /** The line at the top of the table and its offset from the top (to keep it in place across a refresh). */
  private topVisibleEntry(): { entry: LogEntry; offset: number } | null {
    const view = this.result?.view;
    if (!view?.length) return null;
    const vTop = this.vScrollTop();
    const i = Math.min(view.length - 1, Math.max(0, Math.floor(vTop / this.rowH)));
    return { entry: view[i], offset: i * this.rowH - vTop };
  }

  /** Remove all entries. */
  clear(): void { this.resetMarks(); this.pausedBuffer = []; this.pausedDropped = 0; this.newSinceUnfollow = 0; this.reconnectMarks.clear(); this.store.clear(); }

  /**
   * Connect a live source: a WebSocket URL, or any `LogSource`. Returns a stop function. The state goes
   * `connecting` → `open` (sources that never report a state count as open) → `closed`/`error`; after a lost
   * connection comes back, a marker row says how long it was gone.
   */
  connect(source: string | URL | LogSource, options: { intervalMs?: number; origin?: string; keepOthers?: boolean } = {}): () => void {
    if (!options.keepOthers) this.disconnect();
    const src: LogSource = typeof source === 'string' || source instanceof URL ? webSocketSource(source) : source;
    this.follow = true;
    this.liveInput = true;
    this.syncFollow();
    this.sourceStatus = 'connecting';
    this.lostAt = null; this.reconnectPending = null;
    let reported = false;
    this.renderStatus(); this.renderLive();
    const prevStop = options.keepOthers ? this.stopSource : null;
    const stop = connectSource(src, (lines) => this.appendLines(lines, options.origin), {
      intervalMs: options.intervalMs ?? 100,
      onStatus: (s, d) => {
        reported = true;
        if (s === 'open' && this.lostAt != null) { this.reconnectPending = Date.now() - this.lostAt; this.lostAt = null; }
        else if ((s === 'closed' || s === 'error') && this.sourceStatus === 'open') this.lostAt = Date.now();
        this.sourceStatus = s; this.sourceDetail = typeof d === 'string' ? d : d instanceof Error ? d.message : '';
        this.renderStatus(); this.renderLive();
        this.dispatchEvent(new CustomEvent('logbuch:status', { detail: { status: s, detail: d, origin: options.origin } }));
      },
    });
    this.stopSource = prevStop ? () => { prevStop(); stop(); } : stop;
    if (!reported && this.sourceStatus === 'connecting') { this.sourceStatus = 'open'; this.renderStatus(); this.renderLive(); }
    return () => this.disconnect();
  }

  disconnect(): void {
    if (!this.stopSource) return;
    this.stopSource(); this.stopSource = null;
    this.sourceStatus = 'closed'; this.lostAt = null; this.reconnectPending = null;
    this.renderStatus(); this.renderLive();
  }

  /** Whether incoming lines are held back (see `setPaused`). Event: `logbuch:pause` with `{ paused, held }`. */
  get paused(): boolean { return this.isPaused; }

  /**
   * Pause or resume incoming lines. While paused they are held back – at most `maxLines` of them (the oldest go
   * first, counted in the status bar) – and appended on resume. Dispatches `logbuch:pause` when the state changes.
   */
  setPaused(paused: boolean): void {
    const changed = this.isPaused !== paused;
    this.isPaused = paused;
    if (!paused && this.pausedBuffer.length) {
      const b = this.pausedBuffer; this.pausedBuffer = [];
      let cur: string[] = [], origin: string | undefined;
      const flush = () => { if (cur.length) this.appendNow(cur, origin); cur = []; };
      for (const l of b) {
        const m = l.startsWith('\u0000') ? /^\u0000([^\u0000]*)\u0000([\s\S]*)$/.exec(l) : null;
        const o = m ? m[1] : undefined;
        if (o !== origin) { flush(); origin = o; }
        cur.push(m ? m[2] : l);
      }
      flush();
    }
    if (!paused) this.pausedDropped = 0;
    this.renderStatus(); this.renderLive();
    if (changed) this.dispatchEvent(new CustomEvent('logbuch:pause', { detail: { paused, held: this.pausedBuffer.length }, bubbles: true, composed: true }));
  }

  /** The log gets lines while it is shown: a connected source, or lines passed to `appendLines`. */
  get live(): boolean { return !!this.stopSource || this.liveInput; }

  /** Exclude values of a field (replaces the current exclusion for that field). */
  setFilter(field: string, exclude: string[]): void { this.excluded[field] = new Set(exclude); this.refresh(); }

  /** Remove all filters (`defaults: true` restores `defaultFilters` from the config). */
  clearFilters(defaults = false): void {
    this.excluded = defaults ? this.store.defaultExcluded() : {};
    this.included = {}; this.excludeText = []; this.range = {}; this.timeRange = {}; this.onlyMatches = false;
    if (this.querySyntax && this.queryTermsActive()) { this.search.query = ''; (this.els.q as HTMLInputElement).value = ''; }
    this.shadow.querySelector('[data-t="onlyMatches"]')?.classList.remove('on');
    this.refresh();
  }

  /** Clear filters from the UI: the toast offers Undo (Ctrl/⌘+Z) – a filter set can take minutes to build. */
  private clearFiltersUI(defaults = false) {
    const before = this.filterSnapshot(), context = this.context;
    const had = this.hasFilters() || !!this.search.query;
    this.clearFilters(defaults);
    if (had) this.toast(defaults ? 'Filters reset to the defaults' : 'Filters cleared', { undo: () => { this.context = context; this.restoreFilters(before); } });
  }

  /** Load a configuration from a URL; `valuesFrom` files are resolved relative to it. */
  async loadConfig(url: string): Promise<string> {
    try {
      const base = new URL(url, location.href);
      const raw = await (await fetch(base)).json() as LogbuchConfig;
      const { config, errors } = await resolveExternalMappings(raw, async (p) => (await fetch(new URL(p, base))).text());
      const err = this.setConfig(config);
      return [err, ...errors].filter(Boolean).join('; ');
    } catch (e) {
      this.configError = `Could not load config ${url}: ${(e as Error).message}`;
      this.refresh();
      return this.configError;
    }
  }

  /** Current UI state (filters, layout, bookmarks …). */
  getState(): ViewerState {
    const sets = (o: Record<string, Set<string>>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v.size).map(([k, v]) => [k, [...v]]));
    const ids = this.bookmarks;
    return {
      query: this.search.query || undefined, excluded: sets(this.excluded), included: sets(this.included),
      excludeText: this.excludeText.length ? [...this.excludeText] : undefined, onlyMatches: this.onlyMatches || undefined,
      showUnparsed: this.showUnparsed ? undefined : false, context: this.context || undefined, timeZone: this.timeZone, timeFormat: this.timeFormat,
      hiddenColumns: [...this.hiddenColumns], shownColumns: this.shownColumns.size ? [...this.shownColumns] : undefined, colWidths: { ...this.colWidths }, colOrder: [...this.colOrder],
      wrap: this.wrap || undefined, collapseRepeats: this.collapseRepeats || undefined, timeline: this.showTimeline ? undefined : false, querySyntax: this.querySyntax ? undefined : false,
      bookmarks: this.store.entries.filter((e) => ids.has(e.id)).map((e) => {
        const color = ids.get(e.id)!, note = this.notes.get(e.id);
        return color === DEFAULT_BOOKMARK && !note ? e.line : { line: e.line, ...(color !== DEFAULT_BOOKMARK ? { color } : {}), ...(note ? { note } : {}) };
      }),
      marks: this.marks.length ? [...this.marks] : undefined,
      watches: this.store.runtimeWatches.length ? this.store.runtimeWatches : undefined,
      views: this.savedViews.length ? [...this.savedViews] : undefined,
      theme: this.themeMode === 'auto' ? undefined : this.themeMode,
      displayModes: Object.keys(this.displayModes).length ? { ...this.displayModes } : undefined,
      displayAll: this.displayAll,
      sidebar: { width: this.sideWidth, hidden: this.sideHidden || undefined, side: this.sideRight ? 'right' : undefined },
      watchNotify: Object.keys(this.watchNotify).length ? { ...this.watchNotify } : undefined,
      metrics: this.runtimeMetrics.length ? this.runtimeMetrics.map((m) => ({ ...m })) : undefined,
      hiddenMetrics: this.hiddenMetrics.size ? [...this.hiddenMetrics] : undefined,
      charts: this.showCharts ? undefined : false,
      states: this.showStates ? undefined : false,
      panelsHeight: this.panelsHeight,
      ...(this.panelsFolded !== undefined ? { panelsFolded: this.panelsFolded } : {}),
      timeMode: this.timeMode === 'dim' ? undefined : 'hide',
      collapsed: [...this.collapsed], // also when empty: no list means the default (DEFAULT_COLLAPSED)
      badgeStyles: Object.keys(this.badgeStyles).length ? { ...this.badgeStyles } : undefined,
      hiddenWatches: this.store.hiddenConfigWatches.length ? this.store.hiddenConfigWatches.map((w) => w.name) : undefined,
      stateMachines: this.runtimeMachines.length ? this.runtimeMachines.map((m) => structuredClone(m)) : undefined,
      hiddenStateMachines: this.hiddenMachines.size ? [...this.hiddenMachines] : undefined,
      timeOffsets: Object.keys(this.store.runtimeTimeOffsets).length ? this.store.runtimeTimeOffsets : undefined,
      details: { height: this.dockHeight, collapsed: this.dockCollapsed || undefined, hidden: this.dockClosedByUser || undefined },
      anchors: this.anchors.length ? this.anchors.map((e) => e.line) : this.pendingAnchorLines.length ? [...this.pendingAnchorLines] : undefined,
      timeRange: this.zoom ?? this.pendingTimeRange ?? undefined,
      recentSearches: this.recentQueries.length ? [...this.recentQueries] : undefined,
    };
  }

  /** Restore a state from `getState` (bookmarks are re-applied after the next load as well). */
  setState(st: ViewerState): void {
    this.restoring = true;
    const sets = (o?: Record<string, string[]>) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, new Set(v)]));
    if (st.excluded) this.excluded = sets(st.excluded);
    this.included = sets(st.included);
    this.excludeText = [...(st.excludeText ?? [])];
    this.onlyMatches = !!st.onlyMatches;
    this.showUnparsed = st.showUnparsed !== false;
    this.context = st.context ?? 0;
    if (st.timeZone) this.timeZone = st.timeZone;
    if (st.timeFormat && TIME_FORMATS.some((f) => f.id === st.timeFormat)) this.timeFormat = st.timeFormat;
    if (st.hiddenColumns) { this.hiddenColumns = new Set(st.hiddenColumns); this.userColumns = true; }
    this.shownColumns = new Set(st.shownColumns ?? []);
    this.colWidths = { ...(st.colWidths ?? {}) };
    this.colOrder = [...(st.colOrder ?? [])];
    this.setWrap(!!st.wrap);
    this.collapseRepeats = !!st.collapseRepeats;
    this.showTimeline = st.timeline !== false;
    this.querySyntax = st.querySyntax !== false;
    this.search.query = st.query ?? '';
    (this.els.q as HTMLInputElement).value = this.search.query;
    // recent searches follow the user from log to log: the remembered ones first, then those of this session
    if (st.recentSearches) this.recentQueries = addRecent(this.recentQueries, st.recentSearches, RECENT_SEARCHES);
    this.marks = [...(st.marks ?? [])];
    for (const w of st.watches ?? []) if (!this.store.runtimeWatches.some((x) => x.name === w.name)) this.store.addWatch(w);
    this.savedViews = [...(st.views ?? [])];
    if (!this.hasAttribute('theme')) { this.themeMode = st.theme ?? 'auto'; this.applyTheme(); }
    this.displayModes = { ...(st.displayModes ?? {}) };
    this.displayAll = st.displayAll;
    if (st.sidebar?.width) this.sideWidth = st.sidebar.width;
    this.sideHidden = !!st.sidebar?.hidden;
    this.sideRight = st.sidebar?.side === 'right';
    this.watchNotify = { ...(st.watchNotify ?? {}) };
    this.runtimeMetrics = (st.metrics ?? []).map((m) => ({ ...m }));
    this.hiddenMetrics = new Set(st.hiddenMetrics ?? []);
    this.showCharts = st.charts !== false;
    this.showStates = st.states !== false;
    this.panelsHeight = st.panelsHeight;
    this.panelsFolded = st.panelsFolded;
    this.timeMode = st.timeMode === 'hide' ? 'hide' : 'dim';
    this.collapsed = new Set(st.collapsed ?? DEFAULT_COLLAPSED);
    this.badgeStyles = { ...(st.badgeStyles ?? {}) };
    for (const n of st.hiddenWatches ?? []) this.store.setWatchHidden(n, true);
    this.runtimeMachines = (st.stateMachines ?? []).map((m) => structuredClone(m));
    this.hiddenMachines = new Set(st.hiddenStateMachines ?? []);
    for (const o of Object.keys(this.store.runtimeTimeOffsets)) if (!(o in (st.timeOffsets ?? {}))) this.store.setTimeOffset(o, null);
    for (const [o, ms] of Object.entries(st.timeOffsets ?? {})) this.store.setTimeOffset(o, ms);
    this.applyPanelsHeight();
    if (st.details?.height) this.dockHeight = st.details.height;
    this.dockCollapsed = !!st.details?.collapsed;
    if (!this.hasAttribute('detail')) { this.dockClosedByUser = !!st.details?.hidden; this.detailMode = this.dockClosedByUser ? 'none' : 'panel'; }
    this.applyLayout();
    this.pendingBookmarkLines = (st.bookmarks ?? []).map((b) => (typeof b === 'number' ? b : b.line));
    const objs = (st.bookmarks ?? []).filter((b): b is { line: number; color?: string; note?: string } => typeof b !== 'number');
    this.pendingBookmarkColors = new Map(objs.filter((b) => b.color).map((b) => [b.line, b.color!]));
    this.pendingNotes = new Map(objs.filter((b) => b.note).map((b) => [b.line, b.note!]));
    if (this.pendingBookmarkLines.length && this.store.entries.length) {
      this.bookmarks.clear(); this.notes.clear();
      this.applyPendingBookmarks();
    }
    this.pendingAnchorLines = [...(st.anchors ?? [])];
    this.pendingTimeRange = st.timeRange && st.timeRange.to > st.timeRange.from ? { ...st.timeRange } : null;
    if (this.store.entries.length) this.applyPendingMarks();
    else { this.anchors = []; this.timeRange = {}; }
    this.shadow.querySelector<HTMLInputElement>('[data-k="unparsed"]')!.checked = this.showUnparsed;
    this.syncToggles();
    this.restoring = false;
    this.refresh();
  }

  /** Apply a saved view from the config or saved at runtime. */
  applyView(v: ViewDefinition): void {
    this.excluded = Object.fromEntries(Object.entries(v.exclude ?? {}).map(([k, x]) => [k, new Set(x)]));
    if (!v.exclude) this.excluded = this.store.defaultExcluded();
    this.included = Object.fromEntries(Object.entries(v.include ?? {}).map(([k, x]) => [k, new Set(x)]));
    this.excludeText = [...(v.excludeText ?? [])];
    this.range = {}; this.timeRange = {};
    if (v.hiddenColumns) this.hiddenColumns = new Set(v.hiddenColumns);
    if (v.timeZone) this.timeZone = v.timeZone;
    this.context = v.context ?? 0;
    this.search.query = v.query ?? '';
    (this.els.q as HTMLInputElement).value = this.search.query;
    this.refresh();
    this.toast(`View “${esc(v.name)}”`);
  }

  /** Save the current filters and layout as a named view. */
  saveView(name: string): ViewDefinition {
    const st = this.getState();
    const view: ViewDefinition = {
      name, query: st.query, exclude: st.excluded, include: st.included, excludeText: st.excludeText,
      hiddenColumns: st.hiddenColumns, timeZone: st.timeZone, context: st.context,
    };
    this.savedViews = [...this.savedViews.filter((x) => x.name !== name), view];
    this.dispatchEvent(new CustomEvent('logbuch:save-view', { detail: { view, views: this.savedViews }, bubbles: true, composed: true }));
    this.stateChanged();
    this.toast(`Saved view “${esc(name)}”`);
    return view;
  }

  /** Add a watch at runtime: matching lines are marked, counted and reported via `logbuch:watch`. */
  addWatch(def: Omit<WatchDefinition, 'color'> & { color?: string }): void {
    const color = def.color ?? WATCH_COLORS[this.store.watchStatus().length % WATCH_COLORS.length];
    let name = def.name, i = 2;
    while (this.store.watchStatus().some((w) => w.name === name)) name = `${def.name} (${i++})`;
    this.store.addWatch({ ...def, name, color });
    this.collapsed.delete('watches'); // show what was just added
    this.stateChanged();
  }

  private notifyOf(w: WatchDefinition): boolean | 'system' { return this.watchNotify[w.name] ?? w.notify ?? (w.absentFor ? true : false); }

  /** Heartbeat watches (`absentFor`): notify once per silence and keep the “silent for …” in the list current. */
  private checkAbsence() {
    if (this.paused) return;
    for (const a of this.store.checkAbsence()) {
      const w = a.watch, notify = this.notifyOf(w);
      const text = `No matching line for ${fmtMs(a.silentMs)}${a.last ? ` – last: ${short(a.last.fields.msg ?? a.last.raw, 100)}` : ''}`;
      if (notify) {
        if (this.getAttribute('notify') !== 'host' && (this.noticeSnooze.get(w.name) ?? 0) < Date.now()) this.showNotice(w, a.last, 0, text);
        if (notify === 'system' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try { new Notification(`Logbuch: ${w.name} is missing`, { body: text, tag: `logbuch-${w.name}-absent` }); } catch { /* not allowed here */ }
        }
      }
      this.dispatchEvent(new CustomEvent('logbuch:watch', { detail: { watch: w, absent: true, silentMs: a.silentMs, line: a.last?.raw ?? null, entry: a.last, notify: !!notify, ratePerMinute: 0 }, bubbles: true, composed: true }));
    }
    if (this.store.watchStatus().some((w) => w.silentMs !== undefined)) this.renderWatches();
  }

  /** Hits of a watch within the last minute (live lines only). */
  private watchRate(name: string): number {
    const hits = this.watchHits.get(name);
    if (!hits) return 0;
    const cutoff = Date.now() - 60_000;
    while (hits.length && hits[0] < cutoff) hits.shift();
    return hits.length;
  }

  private onWatchHit(w: WatchDefinition, e: LogEntry) {
    const now = Date.now();
    const hits = this.watchHits.get(w.name) ?? [];
    hits.push(now);
    if (hits.length > 5000) hits.splice(0, hits.length - 5000);
    this.watchHits.set(w.name, hits);
    const notify = w.absentFor ? false : this.notifyOf(w); // heartbeats notify when they are missing, not for every hit
    let alert = false;
    if (notify) {
      const last = this.watchAlertAt.get(w.name) ?? 0;
      const rate = this.watchRate(w.name);
      alert = w.threshold ? rate >= w.threshold && now - last > 30_000 : now - last > 3_000;
      if (alert) {
        this.watchAlertAt.set(w.name, now);
        if (this.getAttribute('notify') !== 'host' && (this.noticeSnooze.get(w.name) ?? 0) < Date.now()) this.showNotice(w, e, rate);
        if (notify === 'system' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try { new Notification(`Logbuch: ${w.name}`, { body: `${w.threshold ? `${rate}/min · ` : ''}${e.raw.slice(0, 180)}`, tag: `logbuch-${w.name}` }); } catch { /* not allowed here */ }
        }
      }
    }
    const last = this.watchNotified.get(w.name) ?? 0;
    if (!alert && now - last < 1000) return; // events: at most one per watch and second (alerts always)
    this.watchNotified.set(w.name, now);
    this.dispatchEvent(new CustomEvent('logbuch:watch', { detail: { watch: w, line: e.raw, entry: e, notify: alert, ratePerMinute: this.watchRate(w.name) }, bubbles: true, composed: true }));
  }

  /** One card per watch: repeated hits update it (×n) instead of stacking new cards. */
  private showNotice(w: WatchDefinition, e: LogEntry | null, rate: number, text?: string) {
    const host = this.els.notices;
    let card = host.querySelector<HTMLElement>(`.notice[data-w="${CSS.escape(w.name)}"]`);
    if (!card) {
      while (host.children.length >= 4) host.firstElementChild!.remove();
      card = document.createElement('div');
      card.className = 'notice';
      card.dataset.w = w.name;
      card.dataset.n = '0';
      card.innerHTML = '<div class="nh"><b></b><span></span><button data-n="mute" title="Turn notifications for this watch off (bell in the Watches list turns them on again)">🔕</button><button data-n="close" title="Close (no new card for this watch for 5 minutes)">✕</button></div><div class="nb" title="Click to show this line · ✕ closes the card and snoozes this watch for 5 minutes · 🔕 turns its notifications off"></div>';
      const c = card;
      onPress(c, (_ev, b) => {
        if (b.dataset.n === 'mute') { this.watchNotify[w.name] = false; this.renderWatches(); this.stateChanged(); this.toast(`Notifications for “${w.name}” are off – the bell in Watches turns them on again`); }
        else { this.noticeSnooze.set(w.name, Date.now() + 5 * 60_000); this.renderWatches(); }
        c.remove();
      }, '[data-n]');
      host.appendChild(card);
    }
    // top right of the table, below its header: away from the dock buttons and the status bar
    const root = this.els.root.getBoundingClientRect(), table = this.els.scroller.getBoundingClientRect();
    host.style.top = `${Math.max(8, table.top - root.top + 34)}px`;
    host.style.right = `${Math.max(8, root.right - table.right + 18)}px`;
    const n = +(card.dataset.n ?? 0) + 1;
    card.dataset.n = String(n);
    card.style.borderLeftColor = w.color ?? '#f5a524';
    card.querySelector('b')!.textContent = `🔔 ${w.name}${n > 1 ? `  ×${n}` : ''}`;
    card.querySelector('.nh span')!.textContent = text ? 'missing' : w.threshold ? `${rate}/min ≥ ${w.threshold}` : `${rate}/min`;
    const nb = card.querySelector<HTMLElement>('.nb')!;
    nb.textContent = text ?? short(e!.fields.msg ?? e!.raw, 140);
    nb.onclick = () => { card!.remove(); if (!e) return; if (this.result?.view.includes(e)) { this.follow = false; this.syncFollow(); this.selectEntry(e); } else this.showInContext(e); };
    clearTimeout(Number(card.dataset.t));
    card.dataset.t = String(setTimeout(() => card!.remove(), 10_000));
  }

  private watchMatches(w: WatchDefinition, e: LogEntry): boolean {
    const v = w.field ? e.fields[w.field] : e.raw;
    if (v == null) return false;
    try { return new RegExp(w.regex, w.flags ?? 'i').test(v); } catch { return false; }
  }

  private jumpWatch(w: WatchDefinition, dir: 1 | -1) {
    const re = new RegExp(w.regex, w.flags ?? 'i');
    if (!this.jumpTo(dir, (e) => { const v = w.field ? e.fields[w.field] : e.raw; return v != null && re.test(v); })) this.toast(`No visible line matches “${esc(w.name)}”`);
  }

  /** Select the next/previous visible line (from the selection, wrapping around) that satisfies `pred`. */
  private jumpTo(dir: 1 | -1, pred: (e: LogEntry) => boolean): boolean {
    const view = this.result?.view ?? [];
    const cur = this.selected === null ? -1 : view.findIndex((x) => x.id === this.selected);
    const i = nextIndex(view, cur, dir, pred);
    if (i < 0) return false;
    this.follow = false; this.syncFollow();
    this.clickSelect(i, {} as MouseEvent);
    this.scrollToIndex(i);
    return true;
  }

  /** E / ⇧E: next/previous error (ERROR and worse); W / ⇧W: warning (WARN up to ERROR). */
  jumpLevel(kind: 'error' | 'warn', dir: 1 | -1): void {
    const order = this.store.compiled.levelOrder;
    const err = order.indexOf('ERROR'), warn = order.indexOf('WARN');
    const pred = (e: LogEntry) => {
      const v = e.fields.level;
      if (v == null) return false;
      const r = order.indexOf(levelAlias(v));
      return kind === 'error' ? r >= err : r >= warn && r < err;
    };
    if (!this.jumpTo(dir, pred)) this.toast(`No visible ${kind === 'error' ? 'error' : 'warning'}`);
  }

  /** H / ⇧H: next/previous hit of the current watch (the one used last in the list, or the selected line's). */
  jumpCurrentWatch(dir: 1 | -1): void {
    const list = this.store.watchStatus();
    if (!list.length) { this.toast('No watches – right-click a value → “Watch this value”, or ⋯ → Add watch'); return; }
    const sel = this.selected != null ? this.store.entries.find((x) => x.id === this.selected) : undefined;
    const w = list.find((x) => x.name === this.currentWatch) ?? (sel ? this.store.watchOf(sel) : undefined) ?? list[0];
    if (this.currentWatch !== w.name) { this.currentWatch = w.name; this.renderWatches(); }
    this.jumpWatch(w, dir);
  }

  /** Ctrl/⌘+G: a line number or a time (clock time or date and time in the display zone). */
  async goToPrompt(): Promise<void> {
    const v = await this.dialogs.ask('Go to line or time', 'Line number (e.g. 1200), clock time (09:12:30), date and time (2026-11-13T09:13) – times in the display time zone – or a jump from the selected line (+30s, -5m).', '');
    if (v == null) return;
    const msg = this.goTo(v);
    if (msg) this.toast(esc(msg));
  }

  /** Jump to a line number or time; returns an error message or ''. Hidden lines are shown in context. */
  goTo(text: string): string {
    const g = parseGoTo(text);
    const entries = this.store.entries;
    if (!g) return `“${text}” is neither a line number nor a time (09:12:30, 2026-11-13T09:13)`;
    if (!entries.length) return 'No lines loaded';
    let target: LogEntry | undefined;
    if ('rel' in g) {
      const sel = this.selected !== null ? entries.find((e) => e.id === this.selected) : undefined;
      const base = sel ? this.store.timeKey(sel) : null;
      if (base == null) return 'Select a line with a time first – relative jumps (+30s, -5m) start from it';
      const want = base + g.rel;
      target = g.rel >= 0 ? entries.find((e) => { const k = this.store.timeKey(e); return k != null && k >= want; })
        : [...entries].reverse().find((e) => { const k = this.store.timeKey(e); return k != null && k <= want; });
      if (!target) return g.rel >= 0 ? 'The log ends before that time' : 'The log starts after that time';
    } else if ('line' in g) {
      const n = g.line - 1;
      let best: LogEntry | undefined;
      for (const e of entries) {
        if (e.line <= n && (!best || e.line > best.line)) best = e;
        if (e.line <= n && n < e.line + (e.extra?.length ?? 0) + 1) { best = e; break; }
      }
      target = best ?? entries[0];
    } else {
      const z = this.timeZone, zone = this.queryZone();
      let t = parseQueryTime(g.time, zone);
      if (!t) return `“${g.time}” is no time – e.g. 09:12:30 or 2026-11-13T09:13`;
      // several days: a clock time means that time on the day of the selected line (or of the time range, or the first day)
      const ref = 'tod' in t ? this.referenceDay(zone) : undefined;
      if (ref) t = parseQueryTime(`${ref.day}T${g.time}`, zone) ?? t;
      if ('time' in t) {
        target = entries.find((e) => { const k = this.store.timeKey(e); return k != null && k >= t.time; });
        if (!target) return 'The log ends before that time';
      } else {
        const tod = this.store.timeOfDayIn(z);
        target = entries.find((e) => { const k = tod(e); return k != null && k >= t.tod; });
        if (!target) return 'No line at or after that time of day';
      }
    }
    this.follow = false; this.syncFollow();
    if (this.result?.view.includes(target)) this.selectEntry(target);
    else this.showInContext(target);
    return '';
  }

  private showOnlyWatch(w: WatchDefinition) {
    const re = w.regex.replace(/\//g, '\\/');
    if (w.field) this.setSearch(`${w.field}:/${re}/${w.flags?.includes('i') === false ? '' : 'i'}`);
    else this.setSearch(`/${re}/i`, { onlyMatches: true });
  }

  /** Dialog to add or edit a watch. */
  async editWatch(existing?: WatchDefinition, preset: Partial<WatchDefinition> = {}) {
    const isConfig = !!existing && this.store.isConfigWatch(existing.name) && !this.store.runtimeWatches.some((x) => x.name === existing.name);
    const w: WatchDefinition = { name: '', regex: '', ...preset, ...existing };
    const fields = [...new Set([...(this.store.config.facets ?? []).map((f) => f.field), ...this.columnsAll().map((c) => c.field).filter(Boolean) as string[]])].filter((f) => f !== 'pattern');
    const notify = this.notifyOf(w);
    const body = this.dialogs.show(existing ? `Watch “${w.name}”${isConfig ? ' (from configuration – saving makes your own copy)' : ''}` : 'New watch', `
      <div class="form">
        ${this.helpBox('watch', `<p>A watch <b>counts and marks</b> every line that matches a pattern – with a coloured stripe in the table, in the sidebar and in the status bar. ‹ › in the sidebar jump from hit to hit. For lines that arrive live it can also <b>notify</b> you.</p>
          <p>Examples (click to fill in): ${this.ex('Timeouts', { name: 'timeouts', regex: 'timed out|timeout', field: '' })} ${this.ex('HTTP 5xx', { name: 'server errors', regex: 'HTTP 5\\d\\d', field: '' })} ${this.ex('Every error line', { name: 'errors', regex: '^(ERROR|FATAL)$', field: 'level' })} ${this.ex('One host', { name: 'gw-02', regex: '^gw-02$', field: 'host' })}</p>`)}
        <label>Name<input type="text" data-f="name" value="${esc(w.name)}" placeholder="e.g. timeouts" ><span class="fhint">Shown in the sidebar, the status bar and notifications.</span></label>
        <label>Pattern (regular expression, upper/lower case ignored)<input type="text" data-f="regex" value="${esc(w.regex)}" placeholder="e.g. timed out|timeout   or   nack" spellcheck="false" ><span class="fhint">Plain words work. <b>|</b> means “or”, <b>.*</b> “anything”, <b>^…$</b> the whole value; write <b>\\.</b> for a real dot.</span></label>
        <label>Look in<select data-f="field" ><option value="">the whole line</option>${fields.map((f) => `<option value="${esc(f)}" ${w.field === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select><span class="fhint">One field is more precise (e.g. only the message); “the whole line” also finds text in time, host, file …</span></label>
        <div class="lbl">Colour</div><div class="swatches">${WATCH_COLORS.map((c) => `<button class="swb ${w.color === c ? 'on' : ''}" data-color="${c}" style="background:${c}" aria-label="Colour ${c}" aria-pressed="${w.color === c}"></button>`).join('')}</div>
        <label>Notify on new lines<select data-f="notify"><option value="">no</option><option value="app" ${notify === true ? 'selected' : ''}>in the app</option><option value="system" ${notify === 'system' ? 'selected' : ''}>in the app and as system notification</option></select><span class="fhint">Only lines that arrive live (stream or followed file) notify, not lines already loaded.</span></label>
        <label>Only when at least … lines per minute<input type="text" inputmode="numeric" data-f="threshold" value="${w.threshold ?? ''}" placeholder="empty = every hit (at most one notification every 3 s)" ><span class="fhint">For things that are normal now and then but bad in bursts, e.g. 10 retries per minute.</span></label>
        <label>Alert when missing for (heartbeat)<input type="text" data-f="absentFor" value="${esc(w.absentFor ?? '')}" placeholder="empty = off · e.g. 30s, 2m" spellcheck="false"><span class="fhint">For lines that must keep coming (heartbeats, “sync complete”): during live input you get a notification when no matching line arrived for this long, the watch shows “⚠ missing for …”, and the table marks the gap before the next matching line. In loaded logs, gaps longer than this between matching lines are marked by their times.</span></label>
        <div class="hint" data-f="test"></div>
      </div>`, this.itemFoot());
    let color = w.color ?? WATCH_COLORS[this.store.watchStatus().length % WATCH_COLORS.length];
    const get = (k: string) => body.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-f="${k}"]`)!;
    const test = () => {
      try {
        const re = new RegExp(get('regex').value, 'i');
        const n = this.store.entries.reduce((c, e) => c + ((get('field').value ? e.fields[get('field').value] : e.raw)?.match(re) ? 1 : 0), 0);
        get('test').textContent = get('regex').value ? `Matches ${fmtN(n)} of ${fmtN(this.store.entries.length)} lines so far.` : '';
      } catch (err) { get('test').textContent = plainError((err as Error).message); }
    };
    get('regex').addEventListener('input', test); get('field').addEventListener('change', test); test();
    this.bindHelp(body, (k, v) => { const el = get(k); if (el) el.value = v; }, test);
    body.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((b) => b.addEventListener('click', () => {
      color = b.dataset.color!; body.querySelectorAll('.swb').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); this.dialogs.markDirty();
    }));
    this.bindItemFoot();
    this.dialogs.el.querySelector('[data-save]')!.addEventListener('click', async () => {
      const then = this.saveThen;
      const nv = get('notify').value;
      const notifyVal: boolean | 'system' = nv === 'system' ? 'system' : nv === 'app';
      if (nv === 'system' && typeof Notification !== 'undefined' && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* ignore */ } }
      const regex = get('regex').value.trim();
      if (!regex) { get('test').textContent = 'Please enter a word or pattern to look for.'; return; }
      try { new RegExp(regex, 'i'); } catch (err) { get('test').textContent = plainError((err as Error).message); return; }
      const thr = parseInt(get('threshold').value, 10);
      const absentFor = get('absentFor').value.trim();
      const absentMs = absentFor ? parseDuration(absentFor) : null;
      if (absentFor && (absentMs == null || absentMs <= 0)) { get('test').textContent = `“${absentFor}” is no duration – write e.g. 30s, 2m or 1h.`; return; }
      const def: WatchDefinition = { name: get('name').value.trim() || short(regex, 24), regex, field: get('field').value || undefined, color, notify: notifyVal || undefined, threshold: thr > 0 ? thr : undefined, absentFor: absentFor || undefined };
      if (isConfig) { this.store.setWatchHidden(existing!.name, true); delete this.watchNotify[existing!.name]; this.addWatch(def); }
      else if (existing) { this.store.updateWatch(existing.name, def); delete this.watchNotify[existing.name]; }
      else this.addWatch(def);
      this.dialogs.dismiss();
      this.stateChanged();
      this.toast(`Watch “${esc(def.name)}” ${existing ? 'saved' : 'added'} – ${plural(this.store.watchStatus().find((x) => x.name === def.name)?.count ?? 0, 'line')} so far`);
      this.afterItemSaved('watches', def, then);
    });
  }

  private renderWatches() {
    const list = this.store.watchStatus();
    const hidden = this.store.hiddenConfigWatches;
    const host = this.els.watches;
    const head = this.secHead('watches', `Watches <span class="n">(${list.length})</span>`, '<button class="ib" data-wadd title="Count lines matching a pattern and get notified about new ones">+ Add</button>');
    // no watches: no section (the “＋ Watch, chart or state machine…” link at the end of the sidebar adds one)
    if (!list.length && !hidden.length) { if (host.innerHTML) host.innerHTML = ''; return; }
    rewrite(host, `<div class="facet${this.collapsed.has('watches') ? ' closed' : ''}">${head}<ul class="wl">${list.map((w, i) => {
      const rate = this.watchRate(w.name), notify = this.notifyOf(w), cfg = this.store.isConfigWatch(w.name);
      const snooze = this.noticeSnooze.get(w.name) ?? 0;
      const snoozed = notify && snooze > Date.now() ? ` · cards snoozed until ${new Date(snooze).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (closed)` : '';
      const absent = w.absentFor ? `<span class="absent${w.silentMs !== undefined ? ' on' : ''}" title="${w.silentMs !== undefined ? `No matching live line for ${esc(fmtMs(w.silentMs))}` : `Heartbeat: notifies when no matching live line arrives for ${esc(String(w.absentFor))}`}">${w.silentMs !== undefined ? `⚠ ${esc(fmtMs(Math.round(w.silentMs / 1000) * 1000))}` : '⏱'}</span>` : '';
      return `<li data-wi="${i}"${w.name === this.currentWatch ? ' class="cur"' : ''} title="${esc(w.field ? `${w.field}: ` : '')}/${esc(w.regex)}/${w.threshold ? ` · notify at ≥ ${w.threshold}/min` : ''}${w.absentFor ? ` · notify when missing for ${w.absentFor}` : ''}${cfg ? ' · from configuration' : ''}${snoozed}">
        <i class="wdot" style="background:${esc(w.color ?? '#f5a524')}"></i><span class="lbl">${esc(w.name)}</span>${absent}
        <span class="c">${fmtN(w.count)}</span><span class="rate ${rate ? 'up' : ''}">${rate ? `+${rate}/min` : ''}</span>
        <span class="wb"><button data-wa="bell" title="${notify ? 'Notifications on' : 'Notifications off'}">${notify ? '🔔' : '🔕'}</button><button data-wa="prev" title="Previous hit">‹</button><button data-wa="next" title="Next hit">›</button><button data-wa="only" title="Show only these lines">⏷</button><button data-wa="edit" title="${cfg ? 'Edit (saves your own copy instead of the configured watch)' : 'Edit'}">✎</button><button data-wa="del" title="${cfg ? 'Hide (from configuration)' : 'Remove'}">✕</button></span></li>`;
    }).join('')}${hidden.map((w) => `<li class="off" data-whid="${esc(w.name)}" title="Hidden watch from the configuration"><i class="wdot" style="background:${esc(w.color ?? '#f5a524')}"></i><span class="lbl">${esc(w.name)}</span><span class="wb"><button data-wa="show" title="Show again">👁</button></span></li>`).join('')}</ul></div>`);
  }

  private queryTermsActive() {
    return this.querySyntax && !!this.search.query && this.parsedQuery().terms.length > 0;
  }

  private pqCache: { key: string; pq: ParsedQuery } | null = null;
  /** The day that times without a date in the query refer to, fixed when the query text changes. */
  private queryDay: { query: string; zone: string; first?: LogEntry; day?: string; why?: string } | null = null;

  /** Zone in which typed times are read: the display zone (as logged: the source zone). */
  private queryZone(): string {
    const z = this.timeZone;
    return z === 'source' ? this.store.config.time?.sourceTimeZone ?? 'UTC' : z === 'utc' ? 'UTC' : z;
  }

  /**
   * For logs over several days: the day a clock time without date refers to – the day of the selected line, else
   * the start of the time range, else the first day of the log. Undefined for logs of one day (or without dates).
   */
  private referenceDay(zone: string): { day: string; why: string } | undefined {
    const r = this.store.hasDates ? this.store.dateRange() : null;
    if (!r || dayOf(r.min, zone) === dayOf(r.max, zone)) return undefined;
    const sel = this.selected !== null ? this.store.entries.find((e) => e.id === this.selected) : undefined;
    if (sel?.ts != null) return { day: dayOf(sel.ts, zone), why: 'day of the selected line' };
    if (this.timeRange.from != null && this.timeRange.from > 86400000) return { day: dayOf(this.timeRange.from, zone), why: 'start of the time range' };
    return { day: dayOf(r.min, zone), why: 'first day of the log' };
  }

  /** The search box parsed with the query language (cached per text, aliases, levels, display zone and day). */
  private parsedQuery(text = this.search.query): ParsedQuery {
    const timeZone = this.queryZone();
    const aliases = this.store.fieldAliases();
    const levels = this.store.compiled.levelOrder;
    let day: string | undefined;
    if (/\d:\d\d/.test(text)) {
      // fixed while the text stays the same, so clicking another line does not change the filter under the user
      const first = this.store.entries[0];
      if (this.queryDay?.query !== text || this.queryDay.zone !== timeZone || this.queryDay.first !== first) this.queryDay = { query: text, zone: timeZone, first, ...this.referenceDay(timeZone) };
      day = this.queryDay.day;
    }
    const key = JSON.stringify([text, aliases, levels, timeZone, day]);
    if (this.pqCache?.key !== key) this.pqCache = { key, pq: parseQuery(text, aliases, { levels, timeZone, day }) };
    return this.pqCache.pq;
  }

  /** The state remembered under the current `persist-key` (null without one). */
  private persistedState(): ViewerState | null {
    const key = this.getAttribute('persist-key');
    if (!key) return null;
    try { const raw = localStorage.getItem(`logbuch:${key}`); return raw ? JSON.parse(raw) as ViewerState : null; } catch { return null; }
  }

  /**
   * `persist-key` changed (e.g. another log is opened): save the state under the old key, then restore the one of
   * the new key – or start without the filters, search and marks of the previous log.
   */
  private switchPersistKey(old: string | null) {
    if (this.stateTimer && old) {
      clearTimeout(this.stateTimer); this.stateTimer = undefined;
      try { localStorage.setItem(`logbuch:${old}`, JSON.stringify(this.getState())); } catch { /* storage unavailable */ }
    }
    const saved = this.persistedState();
    if (saved) { this.setState(saved); return; }
    this.search.query = ''; (this.els.q as HTMLInputElement).value = '';
    this.pendingBookmarkLines = []; this.pendingAnchorLines = []; this.pendingTimeRange = null;
    this.clearFilters(true);
  }

  private stateChanged() {
    if (this.restoring) return;
    clearTimeout(this.stateTimer);
    this.stateTimer = setTimeout(() => {
      this.stateTimer = undefined;
      const state = this.getState();
      const key = this.getAttribute('persist-key');
      if (key) try { localStorage.setItem(`logbuch:${key}`, JSON.stringify(state)); } catch { /* storage unavailable */ }
      this.dispatchEvent(new CustomEvent('logbuch:state', { detail: state, bubbles: true, composed: true }));
    }, 400);
  }

  setSearch(query: string, opts: Partial<typeof this.search> & { onlyMatches?: boolean } = {}): void {
    Object.assign(this.search, opts, { query });
    if (opts.onlyMatches !== undefined) this.onlyMatches = opts.onlyMatches;
    (this.els.q as HTMLInputElement).value = query;
    this.syncToggles();
    this.matchIndex = -1;
    this.refresh();
  }

  /**
   * Search for a literal text from the log (a value, a message, a selection): quoted, so it is never read as query
   * syntax, and added to the current search (field filters typed before stay) unless `replace`.
   */
  private searchFor(text: string, opts: { replace?: boolean; onlyMatches?: boolean } = {}) {
    const t = text.trim();
    if (!t) return;
    if (!this.querySyntax) { this.setSearch(t, opts.onlyMatches !== undefined ? { onlyMatches: opts.onlyMatches } : {}); return; }
    const quoted = /^[\w.@][\w.@-]*$/.test(t) && !/^(OR|AND|NOT|or|and)$/.test(t) ? t : `"${t.replace(/["\\]/g, '\\$&')}"`;
    const cur = this.search.query.trim();
    const q = opts.replace || !cur ? quoted : cur.split(/\s+/).includes(quoted) ? cur : `${cur} ${quoted}`;
    this.setSearch(q, opts.onlyMatches !== undefined ? { onlyMatches: opts.onlyMatches } : {});
  }

  setTimeZone(zone: string): void { this.timeZone = zone; this.renderRows(); this.renderChips(); }

  /** Style of the time column, e.g. `iso`, `time`, `eu`, `start` (see `TIME_FORMATS`); `logged` = as written. */
  setTimeFormat(format: TimeFormat): void {
    if (!TIME_FORMATS.some((f) => f.id === format)) return;
    this.timeFormat = format; this.renderRows();
  }

  /**
   * Show the line closest to a time key (epoch ms, or ms of day) without emitting
   * `logbuch:select` – used by `<logbuch-split>` to synchronise several logs.
   */
  revealTime(key: number): LogEntry | null {
    this.syncKey = key;
    const view = this.result?.view ?? [];
    let best = -1, bestD = Infinity;
    for (let i = 0; i < view.length; i++) {
      const k = this.store.timeKey(view[i]);
      if (k == null) continue;
      const d = Math.abs(k - key);
      if (d < bestD) { bestD = d; best = i; }
      else if (k > key && d > bestD) break; // views are time-ordered: stop once we move away
    }
    if (best < 0) return null;
    const e = view[best];
    this.follow = false; this.syncFollow();
    this.selection = new Set([e.id]); this.selAnchor = e.id; this.selected = e.id;
    this.scrollToIndex(best);
    this.renderDetail(e, true); // the clicked pane owns the host's details view
    this.renderStatus();
    this.flashing.add(e.id);
    this.renderRows();
    setTimeout(() => { this.flashing.delete(e.id); this.rowEls.get(e.id)?.classList.remove('synced'); }, 900);
    return e;
  }

  /** `panel` shows line details below the table; `none` only emits `logbuch:detail`. */
  get detail(): 'panel' | 'none' { return this.detailMode; }
  set detail(mode: 'panel' | 'none') {
    this.detailMode = mode === 'none' ? 'none' : 'panel';
    this.applyLayout();
  }

  /** Apply sidebar width/visibility and the details dock (height, collapsed, hidden). */
  private applyLayout() {
    if (!this.els) return;
    const root = this.els.root;
    root.style.setProperty('--side-w', `${this.sideWidth}px`);
    root.classList.toggle('side-hidden', this.sideHidden);
    this.els.sideBtn.classList.toggle('on', !this.sideHidden);
    this.els.sideBtn.title = this.sideHidden ? 'Show filters sidebar' : 'Hide filters sidebar';
    this.syncSideBtn();
    const dock = this.els.dock;
    dock.style.setProperty('--dock-h', `${this.dockHeight}px`);
    dock.classList.toggle('hidden', this.detailMode === 'none');
    const folded = this.dockFolded();
    dock.classList.toggle('collapsed', folded);
    this.els.dockFold.textContent = folded ? '▴ Expand' : '▾ Collapse';
    root.classList.toggle('side-right', this.sideRight);
    this.els.sideTab.textContent = this.sideRight ? '‹ Filters' : 'Filters ›';
    this.els.dockFold.title = folded ? 'Expand' : 'Collapse';
    if (!this.lastDetail) this.els.dockTitle.innerHTML = 'Line details <span class="dim">· select a line</span>';
    this.renderStatus();
    this.renderRows();
  }

  /** The dock is folded when the user collapsed it, and while no line is selected (unless expanded explicitly). */
  private dockFolded(): boolean { return this.dockCollapsed || (!this.lastDetail && !this.dockForcedOpen); }

  private toggleDock() {
    if (this.dockFolded()) { this.dockCollapsed = false; this.dockForcedOpen = true; } else { this.dockCollapsed = true; this.dockForcedOpen = false; }
    this.applyLayout(); this.stateChanged();
  }

  /** Drag helper for the sidebar and dock resizers. */
  private dragResize(handle: HTMLElement, onMove: (dx: number, dy: number) => void) {
    handle.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const x0 = ev.clientX, y0 = ev.clientY;
      handle.classList.add('dragging');
      const mv = (e: MouseEvent) => onMove(e.clientX - x0, e.clientY - y0);
      const up = () => { handle.classList.remove('dragging'); window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); this.renderRows(); this.renderTimeline(); this.stateChanged(); };
      window.addEventListener('mousemove', mv);
      window.addEventListener('mouseup', up);
    });
  }

  /**
   * Build export content. Dispatches `logbuch:export`; downloads unless the event is cancelled.
   * `redact` replaces IP addresses, e-mail addresses, tokens and the configured `redact` patterns (default: on when
   * the configuration has `redact` rules or it was switched on in a dialog).
   *
   * Scopes: `visible` (filtered view), `selected`, `all` (whole log), `range` (visible lines inside the time range),
   * `last` (visible lines of the last `minutes` of the log, default 15), `since` (visible lines from the selected line
   * on). The view is brought up to date first, so every scope is the same moment. Lines held back by Pause are
   * appended to `all` unless `held: false`; `header: true` starts a `.log` with a `#` comment line that says what
   * is missing (dropped by `maxLines`, held back by Pause). `ExportDetail` carries the same facts.
   */
  export(kind: ExportKind = 'raw', scope: ExportScope = 'visible', options: ExportOptions = {}): ExportDetail {
    if (this.pending || this.searchTimer || !this.result) this.refresh(); // one snapshot: view and store from now
    const entries = this.entriesFor(scope, options.minutes);
    const held = scope === 'all' && options.held !== false ? this.heldLines() : [];
    const heldOut = this.pausedBuffer.length - held.length;
    const red = this.redaction(options.redact);
    const span = this.timeSpan(entries);
    const dropped = scope !== 'selected' ? this.store.dropped + (held.length ? this.pausedDropped : 0) : 0;
    const missing = [
      dropped ? `${fmtN(dropped)} older lines dropped by the line limit (maxLines ${fmtN(this.store.maxLines)})` : '',
      heldOut ? `${fmtN(heldOut)} lines held back by Pause not included` : '',
    ].filter(Boolean);
    let content: string;
    if (kind === 'json') {
      const list = JSON.parse(this.asJson(entries)) as object[];
      for (const l of held) list.push({ raw: l });
      content = JSON.stringify(red ? redactJson(list, red) : list, null, 2);
    } else if (kind === 'shown') content = this.asShown(entries, true) + held.map((l) => `${l.replace(/\t/g, ' ')}\n`).join('');
    else {
      const head = options.header ? `# Logbuch export · ${fmtN(entries.length + held.length)} lines${span ? ` · ${span.from} – ${span.to}` : ''}${missing.length ? ` · INCOMPLETE: ${missing.join(' · ')}` : ''}\n` : '';
      content = head + entries.map((e) => e.raw).concat(held).join('\n') + '\n';
    }
    if (red && kind !== 'json') content = red.apply(content);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const detail: ExportDetail = {
      filename: `logbuch-${scope}-${stamp}.${kind === 'json' ? 'json' : kind === 'shown' ? 'tsv' : 'log'}`,
      mime: kind === 'json' ? 'application/json' : kind === 'shown' ? 'text/tab-separated-values' : 'text/plain',
      content, lines: entries.length + held.length, ...(red ? { redacted: true } : {}), ...(dropped ? { dropped } : {}),
      ...(heldOut ? { heldBack: heldOut } : {}), ...(held.length ? { held: held.length } : {}),
      ...(span ? { from: span.fromIso, to: span.toIso } : {}), snapshotAt: new Date().toISOString(),
    };
    const ev = new CustomEvent('logbuch:export', { detail, cancelable: true, bubbles: true, composed: true });
    if (this.dispatchEvent(ev)) {
      download(detail.filename, detail.content, detail.mime);
      this.toast(`Exported ${fmtN(detail.lines)} lines${red ? ' (redacted)' : ''} as ${esc(detail.filename)}${missing.length ? ` – <b>incomplete</b>: ${esc(missing.join(', '))}` : ''}`, missing.length ? { ms: 8000 } : {});
    }
    return detail;
  }

  /** Lines held back by Pause, without the origin marker. */
  private heldLines(): string[] {
    return this.pausedBuffer.map((l) => (l.startsWith('\u0000') ? l.replace(/^\u0000[^\u0000]*\u0000/, '') : l));
  }

  /** First and last time of some entries, as shown and as ISO (null without times). */
  private timeSpan(entries: LogEntry[]): { from: string; to: string; fromIso?: string; toIso?: string } | null {
    let a: LogEntry | undefined, b: LogEntry | undefined;
    for (const e of entries) if (this.store.timeKey(e) != null) { a = e; break; }
    for (let i = entries.length - 1; i >= 0; i--) if (this.store.timeKey(entries[i]) != null) { b = entries[i]; break; }
    if (!a || !b) return null;
    const show = (e: LogEntry) => this.store.timeText(e, this.timeZone);
    return { from: show(a), to: show(b), ...(a.ts != null && b.ts != null ? { fromIso: new Date(a.ts).toISOString(), toIso: new Date(b.ts).toISOString() } : {}) };
  }

  /* ---------------- redaction ---------------- */

  /** Redaction switched on or off and patterns edited in a dialog (for this session). */
  private redactOn: boolean | null = null;
  private redactEdited: RedactRule[] | null = null;

  /** Patterns used for redaction: the built-ins plus `redact` from the configuration, or the ones edited in a dialog. */
  redactRules(): RedactRule[] { return this.redactEdited ?? [...BUILTIN_REDACTIONS, ...(this.userConfig.redact ?? [])]; }

  private redactDefault(): boolean { return this.redactOn ?? !!this.userConfig.redact?.length; }

  private redaction(opt?: RedactOption): CompiledRedaction | null {
    if (opt === false || (opt === undefined && !this.redactDefault())) return null;
    const c = compileRedactions(Array.isArray(opt) ? opt : this.redactRules());
    return c.size ? c : null;
  }

  /** The redaction part of the export and report dialogs: checkbox, editable patterns and a preview. */
  private redactHtml(): string {
    const rules = this.redactRules();
    return `<div class="redact"><label class="chk"><input type="checkbox" data-red ${this.redactDefault() ? 'checked' : ''}> Redact IPs, e-mail addresses, tokens</label>
      <details data-red-more><summary>Patterns (${rules.length}) and preview</summary>
        <textarea data-red-rules rows="6" spellcheck="false" aria-label="Redaction patterns">${esc(redactRulesToText(rules))}</textarea>
        <div class="fhint">One per line: <b>regular expression ⇒ replacement</b> (<b>$1</b> inserts a group); <b>(?i)</b> at the start ignores case. Teams add their own under <b>"redact"</b> in the configuration. <button class="lnk" data-red-reset>Reset</button></div>
      </details>
      <div class="red-prev" data-red-prev aria-live="polite"></div></div>`;
  }

  /** Wire the redaction part; `sample` gives the lines the export would contain. Returns the chosen option. */
  private bindRedact(body: HTMLElement, sample: () => string[]): () => RedactOption {
    const box = body.querySelector<HTMLInputElement>('[data-red]')!;
    const ta = body.querySelector<HTMLTextAreaElement>('[data-red-rules]')!;
    const prev = body.querySelector<HTMLElement>('[data-red-prev]')!;
    const rules = () => redactRulesFromText(ta.value);
    const preview = () => {
      if (!box.checked) { prev.innerHTML = ''; return; }
      const c = compileRedactions(rules());
      const changed: [string, string][] = [];
      let n = 0;
      for (const l of sample()) {
        const r = c.apply(l);
        if (r !== l) { n++; if (changed.length < 4) changed.push([l, r]); }
      }
      prev.innerHTML = (c.errors.length ? `<div class="hint bad">${c.errors.map((e) => esc(plainError(e))).join('<br>')}</div>` : '')
        + (n ? `<div class="fhint">${plural(n, 'line')} changed, e.g.</div>${changed.map(([a, b]) => `<div class="red-line"><s>${esc(short(a, 140))}</s><span>${esc(short(b, 140))}</span></div>`).join('')}`
          : '<div class="fhint">No line of this export contains anything to redact.</div>');
    };
    let t: ReturnType<typeof setTimeout> | undefined;
    ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(preview, 150); });
    box.addEventListener('change', preview);
    body.querySelector('[data-red-reset]')!.addEventListener('click', (ev) => {
      ev.preventDefault();
      ta.value = redactRulesToText([...BUILTIN_REDACTIONS, ...(this.userConfig.redact ?? [])]);
      preview();
    });
    preview();
    return () => {
      this.redactOn = box.checked;
      const r = rules();
      const defaults = redactRulesToText([...BUILTIN_REDACTIONS, ...(this.userConfig.redact ?? [])]);
      this.redactEdited = redactRulesToText(r) === defaults ? null : r;
      return box.checked ? r : false;
    };
  }

  /**
   * Export dialog: format, lines (visible, selected, whole log, time range, last minutes, from the selected line),
   * what is missing (dropped by the line limit, held back by Pause) and redaction with a preview. Works during a
   * live stream without pausing: the counts follow the stream while the dialog is open; the file is the moment
   * Export is pressed.
   */
  showExportDialog(kind: ExportKind = 'raw', scope: ExportScope = 'visible'): void {
    if (this.pending || this.searchTimer) this.refresh();
    const hasRange = this.timeRange.from !== undefined;
    const hasTimes = this.fullRange.max > this.fullRange.min && this.store.entries.some((e) => this.store.timeKey(e) != null);
    const body = this.dialogs.show('Export', `<div class="form">
        <label>Format<select data-x="kind"><option value="raw">Lines as logged (.log)</option><option value="shown">As shown, tab-separated (.tsv)</option><option value="json">JSON with all fields (.json)</option></select></label>
        <label>Lines<select data-x="scope"></select></label>
        <label data-x="minrow" hidden>Minutes before the last line<input type="number" data-x="minutes" min="1" max="100000" value="15" style="width:7em;align-self:flex-start"></label>
        <div class="xnote" data-x="note" aria-live="polite"></div>
        <label class="chk xchk" data-x="heldrow" hidden><input type="checkbox" data-x="held" checked> <span data-x="heldtxt"></span></label>
        <label class="chk xchk" data-x="headrow"><input type="checkbox" data-x="header"> Start the .log with a <code>#</code> line: time span and what is missing</label>
        ${this.redactHtml()}
      </div>`, '<button class="btn" data-dlg-close>Cancel</button><button class="btn on" data-save>Export</button>');
    const q = <T extends HTMLElement>(x: string) => body.querySelector<T>(`[data-x="${x}"]`)!;
    const k = q<HTMLSelectElement>('kind'), sc = q<HTMLSelectElement>('scope'), minutes = q<HTMLInputElement>('minutes');
    const heldBox = q<HTMLInputElement>('held'), header = q<HTMLInputElement>('header');
    k.value = kind;
    const mins = () => Math.max(1, +minutes.value || 15);
    const options = () => {
      const sel = this.selection.size, view = this.result?.view.length ?? 0, n = (s: ExportScope) => fmtN(this.entriesFor(s, mins()).length);
      const range = hasRange ? `${this.formatKey(this.timeRange.from!)} – ${this.formatKey(this.timeRange.to!)}` : '';
      const selLine = this.selected !== null ? this.store.entries.find((e) => e.id === this.selected) : undefined;
      return [
        ['visible', `Visible lines (${fmtN(view)})`, true],
        ['selected', `Selected lines (${fmtN(sel)})`, sel > 0],
        ['all', `Whole log (${fmtN(this.store.entries.length)}${this.pausedBuffer.length ? ` + ${fmtN(this.pausedBuffer.length)} held back` : ''})`, true],
        ['range', hasRange ? `Visible lines in the time range ${range} (${n('range')})` : 'Visible lines in the time range (drag on the timeline first)', hasRange],
        ['last', `Visible lines of the last ${mins()} minutes (${n('last')})`, hasTimes],
        ['since', selLine ? `Visible lines from line ${fmtN(selLine.line + 1)} on (${n('since')})` : 'Visible lines from the selected line on (select a line first)', !!selLine && this.result!.view.includes(selLine)],
      ] as [ExportScope, string, boolean][];
    };
    const fill = () => {
      const cur = sc.value || (scope === 'selected' && !this.selection.size ? 'visible' : scope);
      sc.innerHTML = options().map(([v, label, ok]) => `<option value="${v}" ${ok ? '' : 'disabled'}>${esc(label)}</option>`).join('');
      const pick = options().find(([v, , ok]) => v === cur && ok);
      sc.value = pick ? cur : 'visible';
    };
    const note = () => {
      const s = sc.value as ExportScope, held = this.pausedBuffer.length, dropped = this.store.dropped;
      q('minrow').hidden = s !== 'last';
      q('heldrow').hidden = !(held && s === 'all');
      q('heldtxt').textContent = `Include ${plural(held, 'line')} received while paused (appended unparsed at the end)`;
      const parts: string[] = [];
      if (dropped && s !== 'selected') parts.push(`⚠ ${fmtN(dropped)} older lines were dropped by the line limit (maxLines ${fmtN(this.store.maxLines)}) – no export contains them.`);
      if (held && (s !== 'all' || !heldBox.checked)) parts.push(`⏸ ${plural(held, 'line')} arrived while paused and ${held === 1 ? 'is' : 'are'} not included${s !== 'all' ? ' – resume first, or choose Whole log' : ''}.`);
      if (s === 'visible' && hasRange && this.timeMode === 'dim') parts.push(`The time range only dims lines: “Visible lines” has the dimmed ones too – choose the time range to leave them out.`);
      if (this.live) parts.push(`Live: the file holds the lines at the moment you press Export (now ${fmtN(this.store.entries.length)}).`);
      const html = parts.map((p) => `<div class="${p.startsWith('⚠') ? 'dlg-warn' : 'fhint'}">${esc(p)}</div>`).join('');
      const el = q('note');
      if (el.innerHTML !== html) el.innerHTML = html;
      if ((dropped || held) && !header.dataset.touched) header.checked = k.value === 'raw';
    };
    fill(); note();
    header.addEventListener('change', () => { header.dataset.touched = '1'; });
    const sample = () => this.entriesFor(sc.value as ExportScope, mins()).slice(0, 5000).map((e) => (k.value === 'shown' ? this.asShown([e]).replace(/\n$/, '') : e.raw));
    const option = this.bindRedact(body, sample);
    const changed = () => { note(); body.querySelector<HTMLInputElement>('[data-red]')!.dispatchEvent(new Event('change')); };
    sc.addEventListener('change', changed);
    k.addEventListener('change', () => { q('headrow').hidden = k.value !== 'raw'; changed(); });
    minutes.addEventListener('input', () => { fill(); changed(); });
    heldBox.addEventListener('change', note);
    // counts follow a live stream while the dialog is open
    const timer = setInterval(() => { if (!body.isConnected || !this.dialogs.open) { clearInterval(timer); return; } if (this.live) { fill(); note(); } }, 1000);
    this.dialogs.el.querySelector('[data-save]')!.addEventListener('click', () => {
      const redact = option();
      clearInterval(timer);
      this.dialogs.dismiss();
      this.export(k.value as ExportKind, sc.value as ExportScope, { redact, minutes: mins(), held: heldBox.checked, header: k.value === 'raw' && header.checked });
    });
  }

  private reportDialog() {
    const body = this.dialogs.show('Report', `<p>A report lists the bookmarks with their notes, the active filters and a summary.</p>
      <p><b>Markdown</b> – for tickets, chats and wikis.<br><b>Interactive page</b> – one HTML file with the whole log inside: it opens in any browser and can still be filtered and searched.</p>
      ${this.redactHtml()}`,
      '<button class="btn" data-dlg-close>Cancel</button><button class="btn" data-r="md">Markdown (.md)</button><button class="btn on" data-r="html">Interactive page (.html)</button>');
    const option = this.bindRedact(body, () => this.store.entries.slice(0, 5000).map((e) => e.raw));
    body.parentElement!.querySelectorAll<HTMLButtonElement>('[data-r]').forEach((b) => b.addEventListener('click', () => {
      const redact = option();
      this.dialogs.dismiss();
      void this.exportReport(b.dataset.r as 'md' | 'html', { redact });
    }));
  }

  /** Data for a report; line numbers refer to `sources` as returned by `reportSources`. */
  private reportData(title: string, lineMap: Map<number, number>): ReportData {
    const view = this.result?.view ?? [];
    const levels = new Map<string, number>();
    let unparsed = 0;
    for (const e of view) { if (e.unparsed) { unparsed++; continue; } const l = e.fields.level ?? ''; if (l) levels.set(l, (levels.get(l) ?? 0) + 1); }
    const bookmarks: ReportLine[] = this.store.entries.filter((e) => this.bookmarks.has(e.id)).map((e) => ({
      line: lineMap.get(e.id) ?? e.line,
      time: e.unparsed || e.fields.time == null ? '' : this.store.timeText(e, this.timeZone),
      level: e.unparsed ? '' : this.store.display(e, 'level', e.fields.level ?? ''),
      origin: e.fields.origin,
      message: e.unparsed ? e.raw.split('\n')[0] : (e.fields.msg ?? ''),
      raw: e.raw,
      note: this.notes.get(e.id),
      color: colorHex(this.bookmarks.get(e.id)!),
    }));
    return {
      title,
      generated: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      sources: [...this.store.origins],
      filters: [...this.filterList().map(([, , full]) => full), ...(this.search.query ? [`search "${this.search.query}"`] : [])],
      totals: { entries: this.store.entries.length, visible: view.length, unparsed },
      incomplete: [
        ...(this.store.dropped ? [`${fmtN(this.store.dropped)} older lines were dropped by the line limit (maxLines ${fmtN(this.store.maxLines)}) and are not in this report`] : []),
        ...(this.pausedBuffer.length ? [`${fmtN(this.pausedBuffer.length)} lines held back by Pause are not included`] : []),
      ],
      levels: [...levels].sort((a, b) => b[1] - a[1]),
      bookmarks,
      watches: this.store.watchStatus().map((w) => ({ name: w.name, count: w.count })),
    };
  }

  /** The log grouped by origin (in the order first seen) and the new line number of every entry after reloading it. */
  private reportSources(): { sources: { name?: string; text: string }[]; lineMap: Map<number, number> } {
    const groups = new Map<string, LogEntry[]>();
    for (const e of this.store.entries) {
      const k = e.fields.origin ?? '';
      let g = groups.get(k);
      if (!g) groups.set(k, (g = []));
      g.push(e);
    }
    const lineMap = new Map<number, number>();
    const sources: { name?: string; text: string }[] = [];
    let n = 0;
    for (const [name, list] of groups) {
      list.sort((a, b) => a.line - b.line);
      const parts: string[] = [];
      for (const e of list) { lineMap.set(e.id, n); parts.push(e.raw); n += e.raw.split('\n').length; }
      sources.push({ ...(name ? { name } : {}), text: parts.join('\n') });
    }
    return { sources, lineMap };
  }

  /**
   * Build a report of bookmarks, notes, filters and totals. `md` is Markdown; `html` is a single file that
   * contains the viewer, the whole log, the configuration and the current state, so it can still be filtered.
   * The viewer script is read from the `report-bundle` attribute (URL) or from the script that loaded Logbuch.
   * Dispatches `logbuch:export` like `export()`; downloads unless the event is cancelled.
   */
  async exportReport(kind: 'md' | 'html' = 'html', options: { title?: string; bundle?: string; redact?: RedactOption } = {}): Promise<ExportDetail | null> {
    const origins = [...this.store.origins];
    const title = options.title ?? `Log report${origins.length ? ` – ${origins.join(', ')}` : ''}`;
    const red = this.redaction(options.redact);
    const rs = this.reportSources();
    const sources = red ? rs.sources.map((x) => ({ ...x, text: red.apply(x.text) })) : rs.sources;
    const lineMap = rs.lineMap;
    const plainData = this.reportData(title, lineMap);
    // everything taken from the log is redacted: lines, messages, notes, filters (the embedded log above)
    const data = red ? redactJson(plainData, red) : plainData;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    let content: string;
    if (kind === 'md') content = red ? red.apply(markdownReport(data)) : markdownReport(data);
    else {
      let bundle = options.bundle ?? (this.hasAttribute('report-bundle') ? undefined : SCRIPT_TEXT);
      if (!bundle) {
        const url = this.getAttribute('report-bundle') ?? SCRIPT_URL;
        try {
          if (!url) throw new Error('unknown script location');
          const r = await fetch(url);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          bundle = await r.text();
        } catch (err) {
          this.toast(`Interactive report needs the Logbuch script (${esc((err as Error).message)}); set the report-bundle attribute`, { err: true });
          return null;
        }
      }
      const state = this.getState();
      state.bookmarks = data.bookmarks.map((b) => ({ line: b.line, color: COLORS.find(([, hex]) => hex === b.color)?.[0] ?? b.color, ...(b.note ? { note: b.note } : {}) }));
      delete state.sidebar; delete state.details;
      if (state.anchors) state.anchors = this.anchors.map((e) => lineMap.get(e.id) ?? e.line);
      if (red) {
        if (state.query) state.query = red.apply(state.query);
        if (state.excludeText) state.excludeText = state.excludeText.map((x) => red.apply(x));
        state.marks = state.marks?.map((m) => ({ ...m, value: red.apply(m.value) }));
      }
      content = htmlReport(data, { config: this.userConfig, sources, state }, bundle);
    }
    const detail: ExportDetail = {
      filename: `logbuch-report-${stamp}.${kind}`,
      mime: kind === 'md' ? 'text/markdown' : 'text/html',
      content, lines: data.bookmarks.length, ...(red ? { redacted: true } : {}),
    };
    const ev = new CustomEvent('logbuch:export', { detail, cancelable: true, bubbles: true, composed: true });
    if (this.dispatchEvent(ev)) { download(detail.filename, detail.content, detail.mime); this.toast(`Report saved as ${esc(detail.filename)} (${fmtN(data.bookmarks.length)} bookmarks${red ? ', redacted' : ''})`); }
    return detail;
  }

  /* ================= lifecycle ================= */

  /** Ctrl/⌘+F while nothing has the focus (e.g. right after loading): the search box of the first visible viewer. */
  private docKey = (ev: KeyboardEvent) => {
    if (ev.defaultPrevented || !(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.key.toLowerCase() !== 'f') return;
    const a = document.activeElement;
    if (a && a !== document.body && a !== document.documentElement) return;
    if (!this.getClientRects().length) return;
    ev.preventDefault();
    (this.els.q as HTMLInputElement).focus(); (this.els.q as HTMLInputElement).select();
  };

  private outsideClick = (ev: MouseEvent) => {
    if (ev.button !== 0 || ev.composedPath().includes(this)) return;
    this.closeMenu();
  };

  connectedCallback() {
    this.applyTheme();
    clearInterval(this.absenceTimer);
    this.absenceTimer = setInterval(() => this.checkAbsence(), 1000);
    this.resizeObs.observe(this);
    this.resizeObs.observe(this.els.scroller); // charts, lanes or the dock change the table height
    document.addEventListener('mousedown', this.outsideClick, true);
    document.addEventListener('keydown', this.docKey);
    if (this.hasAttribute('detail')) this.detail = this.getAttribute('detail') as 'panel' | 'none';
    const sb = this.getAttribute('sidebar');
    if (sb) { this.sideRight = sb === 'right'; this.sideHidden = sb === 'hidden'; this.applyLayout(); }
    const saved = this.persistedState();
    if (saved) this.setState(saved);
    const cfgSrc = this.getAttribute('config-src');
    if (cfgSrc) this.loadConfig(cfgSrc);
    const src = this.getAttribute('src');
    if (src) this.fetchSrc(src);
    const ws = this.getAttribute('ws');
    if (ws) this.connect(ws);
  }
  disconnectedCallback() { clearInterval(this.absenceTimer); cancelAnimationFrame(this.resizeFrame); this.resizeFrame = 0; this.resizeObs.disconnect(); this.disconnect(); document.removeEventListener('mousedown', this.outsideClick, true); document.removeEventListener('keydown', this.docKey); }
  attributeChangedCallback(name: string, old: string | null, val: string | null) {
    if (name === 'detail') { this.detail = (val ?? 'panel') as 'panel' | 'none'; return; }
    if (name === 'formats') { this.setConfig(this.userConfig); return; }
    if (name === 'sidebar') { this.sideRight = val === 'right'; this.sideHidden = val === 'hidden'; this.applyLayout(); return; }
    if (name === 'theme') { this.theme = (val ?? 'auto') as 'auto' | 'light' | 'dark'; return; }
    if (name === 'persist-key') { if (this.isConnected && old !== val) this.switchPersistKey(old); return; }
    if (!this.isConnected || old === val || !val) return;
    if (name === 'src') this.fetchSrc(val);
    if (name === 'ws') this.connect(val);
    if (name === 'config-src') this.loadConfig(val);
  }

  /**
   * Layout work after a size change runs in the next animation frame (once per frame): changing the layout inside
   * the observer callback can trigger the browser's “ResizeObserver loop” error, e.g. when the details panel opens
   * while lines are clicked quickly.
   */
  private resizeFrame = 0;
  private resizeObs = new ResizeObserver(() => {
    if (this.resizeFrame) return;
    this.resizeFrame = requestAnimationFrame(() => {
      this.resizeFrame = 0;
      if (!this.isConnected || !this.els) return;
      this.els.root.classList.toggle('narrow', this.clientWidth < 760);
      this.syncSideBtn();
      if (this.result) this.renderHeader();
      if (this.follow && this.result) this.toEnd(); // keep the end in view when the table gets smaller
      this.renderRows();
      this.renderTimeline();
      this.updatePanelsMore();
    });
  });

  private async fetchSrc(url: string) {
    try { this.load(await (await fetch(url)).text()); } catch (e) { this.configError = `Could not load ${url}: ${(e as Error).message}`; this.refresh(); }
  }

  private applyConfigDefaults() {
    this.excluded = this.store.defaultExcluded();
    this.timeZone = this.store.config.time?.display ?? 'source';
    this.timeFormat = this.store.config.time?.format ?? 'logged';
    this.hiddenColumns = new Set(this.columnsAll().filter((c) => c.visible === false).map((c) => this.colKey(c)));
  }

  private resetMarks() {
    this.unparsedBannerOff = false; this.dropBannerOff = false;
    this.anchors = []; this.selected = null; this.lastDetail = null; this.dockForcedOpen = false;
    this.selection.clear(); this.selAnchor = null; this.bookmarks.clear(); this.notes.clear(); this.range = {}; this.timeRange = {};
    this.liveInput = !!this.stopSource; this.newSinceUnfollow = 0; this.reconnectMarks.clear();
    if (this.els) { this.els.detail.innerHTML = '<div class="empty">Select a line to see its fields, mapped values and the raw text.</div>'; this.applyLayout(); }
  }

  /* ================= skeleton & events ================= */

  private render() {
    this.shadow.innerHTML = `<style>${STYLES}</style>
<div class="root" part="root">
  <div class="side-wrap"><aside part="sidebar" id="lb-side" aria-label="Filters">
    <div class="side-head"><span class="t">Filters</span>
      <button class="ib" data-k="sideSwap" title="Move the sidebar to the other side">⇄ Side</button>
      <button class="ib" data-k="sideHide" title="Hide the sidebar (☰ in the toolbar or the tab at the edge brings it back)">✕ Hide</button></div>
    <div data-k="bmarks"></div>
    <div data-k="facets"></div>
    <div data-k="watches"></div>
    <div data-k="mlist"></div>
    <div data-k="slist"></div>
    <button class="ib addlink" data-k="addLink" aria-haspopup="menu" title="Count lines (watch), chart a number or follow states over time">＋ Watch, chart or state machine…</button>
    <label class="chk" data-k="unparsedRow" hidden><input type="checkbox" data-k="unparsed" checked> Show unparsed lines</label>
    <details class="fmtbox" data-k="fmtBox"><summary data-k="fmtSum">Formats</summary>
      <div class="fmts" data-k="fmts"></div>
      <div class="hint">First match wins: custom formats are tried first, then built-ins. Aa = plain, 😀 = emoji.</div>
      <button class="ib" data-k="studioBtn" title="Build a format for your log from sample lines">＋ New format (studio)…</button>
    </details>
  </aside><div class="side-rz" data-k="sideRz" role="separator" tabindex="0" aria-orientation="vertical" aria-label="Resize the filters sidebar" aria-controls="lb-side" title="Drag or ← → to resize · double-click / Home: default width"></div></div>
  <button class="side-tab" data-k="sideTab" title="Show filters">Filters</button>
  <main>
    <div data-k="banner"></div>
    <div class="toolbar" part="toolbar">
      <button class="btn side-btn on" data-k="sideBtn" title="Hide filters sidebar" aria-expanded="true" aria-controls="lb-side">☰<span class="tb-l"> Filters</span></button>
      <div class="search" data-k="searchBox">
        <input data-k="q" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="lb-qsug" aria-label="Search or filter lines" aria-describedby="lb-qinfo lb-qerr lb-qhint" placeholder="Search or filter (level:error …)" spellcheck="false" autocomplete="off">
        <span class="cnt" data-k="qcnt" aria-hidden="true"></span>
        <span class="qmode" data-k="qmode"></span>
        <button class="tg tg-adv" data-t="caseSensitive" title="Match case" aria-label="Match case" aria-pressed="false">Aa</button>
        <button class="tg tg-adv" data-t="wholeWord" title="Whole word" aria-label="Whole word" aria-pressed="false">\\b</button>
        <button class="tg tg-adv" data-t="regex" title="Regular expression" aria-label="Regular expression" aria-pressed="false">.*</button>
        <button class="tg tg-only" data-t="onlyMatches" aria-pressed="false" title="Only matches: hide lines without the free text (off: matches are only highlighted)">⏷<span class="tb-l"> Only matches</span></button>
        <div class="qsug" data-k="qsug" id="lb-qsug" role="listbox" aria-label="Suggestions"></div>
        <div class="qerr" data-k="qerr" id="lb-qerr" role="alert"></div>
        <div class="qhint" data-k="qhint" id="lb-qhint"></div>
        <div class="qinfo" data-k="qinfo" id="lb-qinfo" aria-live="polite"></div>
      </div>
      <button class="btn lvlbtn" data-k="lvlBtn" hidden aria-haspopup="menu" aria-expanded="false" title="Errors and warnings in view – click: next error (E) · right-click or ▾: more"></button>
      <button class="btn livebtn" data-k="liveBtn" hidden aria-pressed="false" title="Live input – click or P to pause"></button>
      <button class="btn" data-k="followBtn" hidden title="Auto-scroll to the end (End)" aria-pressed="true">Follow</button>
      <button class="btn" data-k="viewBtn" title="Time zone and format, columns, context lines, saved views, panels, theme" aria-haspopup="menu" aria-expanded="false">View ▾</button>
      <button class="btn actbtn" data-k="actBtn" title="More actions" aria-haspopup="menu" aria-expanded="false">⋯</button>
    </div>
    <div class="chips" data-k="chips"></div>
    <div data-k="tlHost"></div>
    <button class="psum" data-k="psum" hidden aria-expanded="false"></button>
    <div class="panels" data-k="panels"><div class="zoombar" data-k="zoombar"></div><div data-k="smHost"></div><div data-k="chHost"></div><div class="pmore" data-k="pmore"></div></div>
    <div class="panels-rz" data-k="panelsRz" role="separator" tabindex="0" aria-orientation="horizontal" aria-label="Resize charts and state lanes" title="Drag or ↑ ↓ to resize charts and state lanes · double-click / Home: default (automatic) size"></div>
    <div class="tablewrap"><div class="scroller" data-k="scroller" part="table" tabindex="0" role="grid" aria-label="Log lines" aria-multiselectable="true"><div class="progress" data-k="progress" style="width:0" aria-hidden="true"></div><div class="grid hdr" data-k="hdr" role="row" aria-rowindex="1"></div><div class="spacer" data-k="spacer" role="rowgroup"></div></div><div class="rj top"><button data-k="rjUp" title="The time range is above – jump to its last line">▲ To the end of the time range</button></div><div class="emptyview" data-k="emptyView"></div><div class="rj bottom"><button data-k="rjDown" title="The time range is below – jump to its first line">▼ To the start of the time range</button></div><div class="rj newl"><button data-k="newBtn" title="Follow the end of the log (End)"></button></div></div>
    <div class="dock" data-k="dock" part="detail">
      <div class="dock-rz" data-k="dockRz" role="separator" tabindex="0" aria-orientation="horizontal" aria-label="Resize line details" title="Drag or ↑ ↓ to resize · double-click / Home: default height"></div>
      <div class="dock-head"><span class="t" data-k="dockTitle">Line details</span>
        <button class="ib" data-k="dockFold" title="Collapse">▾ Collapse</button><button class="ib" data-k="dockClose" title="Hide line details (bring back via the status bar or the ⋯ menu)">✕ Hide</button></div>
      <div class="detail" data-k="detail"><div class="empty">Select a line to see its fields, mapped values and the raw text.</div></div>
    </div>
    <div class="status" data-k="status" part="status"></div>
  </main>
  <div class="ctx" data-k="ctx" role="menu"></div>
  <div class="ctx sub" data-k="ctx2" role="menu"></div>
  <div class="toast" data-k="toast" role="status" aria-live="polite" aria-atomic="true"></div>
  <div class="notices" data-k="notices" role="log" aria-live="polite" aria-label="Watch notifications"></div>
  <div class="sr-only" data-k="announce" role="status" aria-live="polite" aria-atomic="true"></div>
</div>`;
    this.els = {};
    this.shadow.querySelectorAll<HTMLElement>('[data-k]').forEach((el) => { this.els[el.dataset.k!] = el; });
    this.els.root = this.shadow.querySelector('.root')!;
    this.timeline = new Timeline({
      onJump: (i) => { const e = this.result?.view[i]; if (e) { this.follow = false; this.syncFollow(); this.selectEntry(e); } },
      onRange: (from, to) => this.setTimeRange(from, to),
      onZoom: (factor, t) => this.zoomBy(factor, t),
      onPan: (fraction) => this.zoomCallbacks().onPan(fraction),
      formatTime: (k) => this.formatKey(k),
    });
    this.els.tlHost.replaceWith(this.timeline.el);
    this.charts = new Charts({
      onJump: (id) => { const e = this.store.entries.find((x) => x.id === id); if (e) { this.follow = false; this.syncFollow(); this.selectEntry(e); } },
      onCursor: (t) => { this.charts.setCursor(t); this.lanes.setCursor(t); },
      onEdit: (name) => { const m = this.metrics().find((x) => x.name === name); if (m) this.editMetric(m); },
      onRemove: (name) => this.removeItemUI('metrics', name),
      formatTime: (k) => this.formatKey(k),
      ...this.zoomCallbacks(),
    });
    this.els.chHost.replaceWith(this.charts.el);
    this.lanes = new StateLanes({
      onJump: (id) => { const e = this.store.entries.find((x) => x.id === id); if (e) { this.follow = false; this.syncFollow(); this.selectEntry(e); } },
      onCursor: (t) => { this.charts.setCursor(t); this.lanes.setCursor(t); },
      onEdit: (name) => { const m = this.machines().find((x) => x.name === name); if (m) this.editMachine(m); },
      onRemove: (name) => this.removeItemUI('stateMachines', name),
      formatTime: (k) => this.formatKey(k),
      ...this.zoomCallbacks(),
    });
    this.els.smHost.replaceWith(this.lanes.el);
    onPress(this.els.zoombar, (_ev, b) => {
      if (b.dataset.z === 'reset') this.setZoom(null);
      else if (b.dataset.z === 'chart') this.editMetric(undefined, { by: this.defaultSplit() });
      else if (b.dataset.z === 'state') this.editMachine(undefined, { key: this.defaultSplit() });
      else if (b.dataset.z === 'in' || b.dataset.z === 'out') { const r = this.zoom ?? { from: this.fullRange.min, to: this.fullRange.max }; this.zoomBy(b.dataset.z === 'in' ? 0.5 : 2, (r.from + r.to) / 2); }
    }, '[data-z]');
    this.dialogs = new Dialogs();
    // after any dialog: keyboard back on the table (arrows, M, N …) unless the focus moved on by itself
    this.dialogs.onClosed = () => {
      const a = this.shadow.activeElement;
      if (!a || a === this.els.root) this.els.scroller.focus({ preventScroll: true });
    };
    this.els.root.appendChild(this.dialogs.el);
    this.bind();
    this.applyLayout();
  }

  private bind() {
    // drop files onto the viewer (disable with the no-drop attribute)
    const root = this.els.root;
    const hasFiles = (ev: DragEvent) => !this.hasAttribute('no-drop') && [...(ev.dataTransfer?.types ?? [])].includes('Files');
    // the dimmed area next to the narrow sidebar overlay closes it
    root.addEventListener('mousedown', (ev) => { if (ev.target === root && root.classList.contains('side-open')) { root.classList.remove('side-open'); this.syncSideBtn(); } });
    root.addEventListener('dragover', (ev) => { if (!hasFiles(ev)) return; ev.preventDefault(); root.classList.add('filedrop'); });
    root.addEventListener('dragleave', (ev) => { if (ev.target === root || !root.contains(ev.relatedTarget as Node)) root.classList.remove('filedrop'); });
    root.addEventListener('drop', (ev) => {
      root.classList.remove('filedrop');
      if (!hasFiles(ev) || !ev.dataTransfer?.files.length) return;
      ev.preventDefault();
      this.disconnect();
      void this.loadFiles(ev.dataTransfer.files);
    });
    // paste a log (Ctrl/⌘ V outside text fields): `logbuch:paste` (cancelable) first; an empty viewer loads it, otherwise ask
    root.addEventListener('paste', (ev) => {
      const t = ev.composedPath()[0] as HTMLElement;
      if (this.hasAttribute('no-paste') || t?.closest?.('input, textarea, [contenteditable]')) return;
      const text = ev.clipboardData?.getData('text/plain') ?? '';
      if (!text.trim()) return;
      ev.preventDefault();
      this.pasteLog(text);
    });
    const { q, scroller, spacer, facets, fmts, sideBtn, followBtn, actBtn, ctx, chips, hdr } = this.els;
    this.shadow.querySelector<HTMLInputElement>('[data-k="unparsed"]')!.addEventListener('change', (e) => { this.showUnparsed = (e.target as HTMLInputElement).checked; this.refresh(); });

    // search
    q.addEventListener('input', () => { this.search.query = (q as HTMLInputElement).value; this.matchIndex = -1; this.searchTyped(); this.renderSuggest(); });
    q.addEventListener('click', () => this.renderSuggest());
    q.addEventListener('blur', () => { this.rememberQuery(); setTimeout(() => this.hideSuggest(), 150); });
    this.els.qsug.addEventListener('mousedown', (ev) => {
      const li = (ev.target as HTMLElement).closest<HTMLElement>('[data-sv]');
      if (!li) return;
      ev.preventDefault();
      this.applySuggest(li.dataset.sv!);
    });
    q.addEventListener('keydown', (ev) => {
      if (this.sugg.items.length) {
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); this.sugg.index = (this.sugg.index + (ev.key === 'ArrowDown' ? 1 : -1) + this.sugg.items.length) % this.sugg.items.length; this.drawSuggest(); return; }
        if ((ev.key === 'Enter' || ev.key === 'Tab') && this.sugg.index >= 0) { ev.preventDefault(); this.applySuggest(this.sugg.items[this.sugg.index][0]); return; }
        if (ev.key === 'Escape') { this.hideSuggest(); return; }
      }
      if (ev.key === 'ArrowDown' && this.renderRecentSuggest(true)) { ev.preventDefault(); this.sugg.index = 0; this.drawSuggest(); return; }
      if (ev.key === 'Escape') { (q as HTMLInputElement).blur(); scroller.focus(); return; }
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      this.rememberQuery();
      this.hideSuggest(); // the list would cover the chips and the table while stepping through matches
      if (this.searchTimer) this.refresh(); // typed text not applied yet (debounce): apply it first
      this.nextMatch(ev.shiftKey ? -1 : 1);
    });
    this.shadow.querySelectorAll<HTMLButtonElement>('[data-t]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.t!;
      if (k === 'onlyMatches') this.onlyMatches = !this.onlyMatches;
      else (this.search as Record<string, unknown>)[k] = !(this.search as Record<string, unknown>)[k];
      this.syncToggles();
      this.refresh();
    }));

    // toolbar
    sideBtn.addEventListener('click', () => {
      if (this.els.root.classList.contains('narrow')) { this.els.root.classList.toggle('side-open'); this.syncSideBtn(); return; }
      this.sideHidden = !this.sideHidden; this.applyLayout(); this.renderTimeline(); this.stateChanged();
    });
    let sideW0 = 0;
    this.els.sideRz.addEventListener('mousedown', () => { sideW0 = this.sideWidth; }, true);
    this.dragResize(this.els.sideRz, (dx) => { this.sideWidth = Math.max(180, Math.min(700, sideW0 + (this.sideRight ? -dx : dx))); this.els.root.style.setProperty('--side-w', `${this.sideWidth}px`); });
    const toggleSide = (hidden: boolean) => { this.sideHidden = hidden; this.applyLayout(); this.renderTimeline(); this.stateChanged(); };
    this.els.sideHide.addEventListener('click', () => toggleSide(true));
    this.els.sideTab.addEventListener('click', () => toggleSide(false));
    this.els.sideSwap.addEventListener('click', () => { this.sideRight = !this.sideRight; this.applyLayout(); this.stateChanged(); });
    // separators: double-click = default size (the sidebar hides with ✕ Hide or ☰)
    this.els.sideRz.addEventListener('dblclick', () => { this.sideWidth = 290; this.applyLayout(); this.renderTimeline(); this.stateChanged(); });
    let panelsH0 = 0, tableH0 = 0;
    this.els.panelsRz.addEventListener('mousedown', () => { panelsH0 = this.els.panels.getBoundingClientRect().height; tableH0 = this.els.scroller.getBoundingClientRect().height; }, true);
    // keyboard alternatives for the three resizers (arrows: 20 px, Shift: 80 px, Home: default size)
    const keyResize = (el: HTMLElement, fn: (d: number | null) => void, vertical: boolean) => el.addEventListener('keydown', (ev) => {
      const step = ev.shiftKey ? 80 : 20;
      const d = ev.key === (vertical ? 'ArrowRight' : 'ArrowDown') ? step : ev.key === (vertical ? 'ArrowLeft' : 'ArrowUp') ? -step : ev.key === 'Home' ? null : undefined;
      if (d === undefined) return;
      ev.preventDefault(); ev.stopPropagation();
      fn(d); this.renderRows(); this.renderTimeline(); this.stateChanged();
    });
    keyResize(this.els.sideRz, (d) => { this.sideWidth = d == null ? 290 : Math.max(180, Math.min(700, this.sideWidth + (this.sideRight ? -d : d))); this.applyLayout(); this.els.sideRz.setAttribute('aria-valuenow', String(this.sideWidth)); this.announce(`Sidebar ${this.sideWidth} pixels`); }, true);
    keyResize(this.els.panelsRz, (d) => { this.panelsHeight = d == null ? undefined : Math.max(40, (this.panelsHeight ?? this.els.panels.getBoundingClientRect().height) + d); this.applyPanelsHeight(); this.renderCharts(); this.announce(d == null ? 'Charts: automatic height' : `Charts ${this.panelsHeight} pixels`); }, false);
    keyResize(this.els.dockRz, (d) => { this.dockHeight = d == null ? 220 : Math.max(60, Math.min(Math.max(120, this.els.root.clientHeight - 160), this.dockHeight - d)); this.applyLayout(); this.announce(`Line details ${this.dockHeight} pixels`); }, false);
    this.dragResize(this.els.panelsRz, (_dx, dy) => {
      // the table keeps at least 35 % of the height (its CSS min-height)
      const room = panelsH0 + tableH0 - Math.ceil(this.els.scroller.closest('main')!.clientHeight * 0.35);
      this.panelsHeight = Math.round(Math.max(40, Math.min(room, panelsH0 + dy)));
      this.applyPanelsHeight();
      this.scheduleCharts();
    });
    this.els.panels.addEventListener('scroll', () => this.updatePanelsMore(), { passive: true });
    this.els.panelsRz.addEventListener('dblclick', () => { this.panelsHeight = undefined; this.applyPanelsHeight(); this.renderCharts(); this.stateChanged(); });
    let dockH0 = 0;
    this.els.dockRz.addEventListener('mousedown', () => { dockH0 = this.els.dock.getBoundingClientRect().height; }, true); // the shown height: the dock may be squeezed
    this.dragResize(this.els.dockRz, (_dx, dy) => {
      const max = Math.max(120, this.els.root.clientHeight - 160);
      this.dockHeight = Math.max(60, Math.min(max, dockH0 - dy));
      this.els.dock.style.setProperty('--dock-h', `${this.dockHeight}px`);
    });
    this.els.dockRz.addEventListener('dblclick', () => { this.dockHeight = 220; this.applyLayout(); this.stateChanged(); });
    this.els.dockFold.addEventListener('click', () => this.toggleDock());
    this.els.dock.querySelector('.dock-head')!.addEventListener('dblclick', (ev) => { if ((ev.target as HTMLElement).closest('button')) return; this.toggleDock(); });
    this.els.dockClose.addEventListener('click', () => { this.dockClosedByUser = true; this.detail = 'none'; this.stateChanged(); });
    onPress(this.els.status, () => {
      this.dockClosedByUser = false; this.dockCollapsed = false; this.detail = 'panel';
      if (this.lastDetail) this.renderDetail(this.lastDetail);
      this.stateChanged();
    }, '[data-open-dock]');
    followBtn.addEventListener('click', () => { this.follow = !this.follow; this.syncFollow(); if (this.follow) this.toEnd(); });
    this.els.viewBtn.addEventListener('click', (ev) => this.openMenu(this.viewMenu(), ev.currentTarget as HTMLElement, ev.currentTarget as HTMLElement));
    this.els.lvlBtn.addEventListener('click', (ev) => {
      const b = ev.currentTarget as HTMLElement;
      // the ▾ part opens the menu; the count jumps to the next error (or warning when there are no errors)
      if ((ev.target as HTMLElement).closest('.lv-more') || ev.detail === 0 && ev.shiftKey) { this.openMenu(this.levelMenu(), b, b); return; }
      this.jumpLevel(this.levelCounts().err ? 'error' : 'warn', ev.shiftKey ? -1 : 1);
    });
    this.els.liveBtn.addEventListener('click', () => this.togglePause());
    onPress(this.els.newBtn.parentElement!, () => this.setFollow(true), 'button');
    this.els.psum.addEventListener('click', () => { this.panelsFolded = !this.panelsAreFolded(); this.renderCharts(); this.stateChanged(); });
    this.els.addLink.addEventListener('click', (ev) => this.openMenu(this.addMenu(), ev.currentTarget as HTMLElement, ev.currentTarget as HTMLElement));
    actBtn.addEventListener('click', (ev) => this.openMenu(this.actionsMenu(), ev.currentTarget as HTMLElement, ev.currentTarget as HTMLElement));

    // context menu (submenus get the same handlers in `wireMenu`)
    this.wireMenu(ctx);
    this.wireMenu(this.els.ctx2);
    this.shadow.addEventListener('mousedown', (ev) => {
      const e = ev as MouseEvent;
      // Safari (macOS) may dispatch contextmenu before the right-button mousedown: never close on that one
      if (e.button !== 0 || e.ctrlKey || performance.now() - this.menuOpenedAt < 300) return;
      if (!this.inMenu(ev.target as Node)) this.closeMenu();
    });
    // long press opens the context menu on touch devices (iPad, phones)
    this.shadow.addEventListener('pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (e.pointerType !== 'touch') return;
      const target = e.target as HTMLElement;
      this.longPress = { x: e.clientX, y: e.clientY, timer: setTimeout(() => {
        this.longPress = null;
        this.onContextMenu({ target, clientX: e.clientX, clientY: e.clientY, preventDefault() {} } as unknown as MouseEvent);
      }, 550) };
    });
    const cancelLong = (ev: Event) => {
      if (!this.longPress) return;
      const e = ev as PointerEvent;
      if (ev.type === 'pointermove' && Math.hypot(e.clientX - this.longPress.x, e.clientY - this.longPress.y) < 10) return;
      clearTimeout(this.longPress.timer); this.longPress = null;
    };
    for (const t of ['pointerup', 'pointercancel', 'pointermove']) this.shadow.addEventListener(t, cancelLong);
    window.addEventListener('blur', () => this.closeMenu());
    // our own menus everywhere: the browser's context menu never opens inside the viewer (also not in VS Code)
    this.shadow.addEventListener('contextmenu', (ev) => this.onContextMenu(ev as MouseEvent));
    onPress(this.els.emptyView, (_ev, b) => {
      if (b.dataset.evOpen != null) { this.pickFiles(); return; }
      if (b.dataset.evClear === 'search') { this.setSearch(''); return; }
      if (b.dataset.evClear === 'all') { const q = this.search.query; this.clearFiltersUI(); if (this.search.query) { this.search.query = ''; (this.els.q as HTMLInputElement).value = ''; this.refresh(); } const undo = this.toastUndo; if (undo) this.toast('Filters and search cleared', { undo: () => { undo(); if (q) this.setSearch(q); } }); return; }
      if (b.dataset.eq != null) {
        // replace the typed value of the field term with the chosen one
        const old = b.dataset.eq.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        this.setSearch(this.search.query.replace(new RegExp(`([:,])${old}(?=$|[\\s,])`), (_m, pre) => `${pre}${b.dataset.ev}`));
      }
    }, 'button');
    // from above (▼): first line of the range at the top; from below (▲): last line of the range at the bottom
    const toRange = (fromBelow: boolean) => {
      if (this.inRange.first < 0) return;
      this.follow = false; this.syncFollow();
      const sc = this.els.scroller;
      this.autoScroll = true;
      this.setVScrollTop(fromBelow
        ? Math.max(0, (this.inRange.last + 1) * this.rowH + 26 - sc.clientHeight + this.rowH)
        : Math.max(0, this.inRange.first * this.rowH - this.rowH));
      this.renderRows();
    };
    onPress(this.els.rjUp, () => toRange(true), 'button');
    onPress(this.els.rjDown, () => toRange(false), 'button');
    onPress(this.els.toast, () => this.runUndo(), '[data-undo]');
    onPress(this.els.banner, (_ev, b) => {
      if (b.dataset.bn === 'studio') this.formatStudio(this.unparsedLines());
      else if (b.dataset.bn === 'loadall') void this.loadAllLines();
      else if (b.dataset.bn === 'closedrop') { this.dropBannerOff = true; this.renderBanner(); }
      else if (b.dataset.bn === 'det-edit') this.detectedAction('edit');
      else if (b.dataset.bn === 'det-keep') this.detectedAction('keep');
      else if (b.dataset.bn === 'det-drop') this.detectedAction('drop');
      else if (b.dataset.bn === 'det-close') { this.detectBannerOff = true; this.renderBanner(); }
      else { this.unparsedBannerOff = true; this.renderBanner(); }
    }, '[data-bn]');
    onPress(chips, (_ev, b) => {
      if (b.dataset.tmode) { this.timeMode = this.timeMode === 'dim' ? 'hide' : 'dim'; this.scrollToRange = true; this.refresh(); return; }
      if (b.dataset.clear) { this.clearFiltersUI(); return; }
      if (b.dataset.watch) { this.store.removeWatch(b.dataset.watch); this.stateChanged(); return; }
      this.removeChip(b.dataset.chip!);
    });

    // table
    scroller.addEventListener('scroll', () => {
      if (!this.autoScroll && performance.now() - this.menuOpenedAt > 300) this.closeMenu(); // new lines (follow) must not close open menus
      this.renderRows();
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      if (!atEnd && this.follow && !this.autoScroll) { this.follow = false; this.syncFollow(); }
      if (atEnd && !this.follow && this.stopSource) { this.follow = true; this.syncFollow(); }
      this.autoScroll = false;
    });
    scroller.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      this.pressInTable = true;
      const up = () => { this.pressInTable = false; window.removeEventListener('mouseup', up, true); };
      window.addEventListener('mouseup', up, true);
    });
    onPress(spacer, (_ev, b) => this.toggleRun(+b.dataset.rep!), '[data-rep]');
    spacer.addEventListener('click', (ev) => {
      const target = ev.target as HTMLElement;
      const row = target.closest<HTMLElement>('.row');
      if (!row || !this.result) return;
      const i = +row.dataset.i!;
      const e = this.result.view[i];
      if (ev.altKey) { // Alt+click a cell: filter by its value
        const ci = target.closest<HTMLElement>('[data-c]')?.dataset.c;
        const col = ci !== undefined ? this.columns()[+ci] : undefined;
        const field = col?.render === 'location' ? 'file' : col?.field;
        if (field && field !== 'msg' && col?.render !== 'time' && e.fields[field] != null) { this.onlyValue(field, e.fields[field]); return; }
      }
      // a clicked line must not scroll away with new live lines
      if (this.follow) { this.follow = false; this.syncFollow(); }
      // the ⚓ handle of the time cell (shown on hover / for anchored lines) sets or removes a time anchor: later
      // times show the difference to it. A plain click on the time only selects the line.
      if (target.closest('.anc-h, .anc') && !e.unparsed && !this.tableTextSelected()) { this.toggleAnchor(e); this.activeCol = -1; this.clickSelect(i, {} as MouseEvent); scroller.focus({ preventScroll: true }); return; }
      this.activeCol = -1;
      this.clickSelect(i, ev);
      scroller.focus({ preventScroll: true });
    });
    spacer.addEventListener('dblclick', (ev) => {
      const target = ev.target as HTMLElement;
      const row = target.closest<HTMLElement>('.row');
      if (!row || !this.result) return;
      const e = this.result.view[+row.dataset.i!];
      if (target.closest('.cl') && e.fields.file) this.openSource(e);
    });
    hdr.addEventListener('dblclick', (ev) => {
      const rz = (ev.target as HTMLElement).closest<HTMLElement>('.rz');
      if (!rz) { this.openMenu(this.columnMenu(), hdr); return; }
      // separators: double-click = default size
      delete this.colWidths[this.colKey(this.columns()[+rz.dataset.rz!])];
      this.renderHeader(); this.renderRows(); this.stateChanged();
    });
    this.bindHeaderDrag(hdr);
    onPress(this.els.status, (_ev, w) => {
      const def = this.store.watchStatus().find((x) => x.name === w.dataset.wname);
      if (def) this.showOnlyWatch(def);
    }, '[data-wname]');
    onPress(this.els.status, (_ev, el) => { void this.askTimeOffset(el.dataset.toff!); }, '[data-toff]');
    this.addEventListener('keydown', (ev) => this.onKey(ev));

    // sidebar
    // Act on mousedown: with live data the list is re-rendered often, and a click whose
    // mousedown and mouseup land on different (re-rendered) elements would be lost.
    facets.addEventListener('click', (ev) => { if ((ev.target as HTMLElement).closest('li[data-f], button[data-a]')) ev.preventDefault(); });
    onActivate(facets, (ev, t) => {
      const li = t.closest<HTMLElement>('li[data-f]');
      if (li) {
        const f = li.dataset.f!, v = li.dataset.v!;
        if (ev.altKey || ev.metaKey) this.onlyValue(f, v);
        else this.toggleValue(f, v);
        return true;
      }
      const b = t.closest<HTMLButtonElement>('button[data-a]');
      if (!b) return false;
      if (b.dataset.a === 'spans') { this.showSpans(); return true; }
      this.setFacetAll(b.dataset.f!, b.dataset.a as 'all' | 'none' | 'inv');
      return true;
    });
    facets.addEventListener('input', (ev) => {
      const t = ev.target as HTMLInputElement;
      if (!t.dataset.fq) return;
      this.facetQ[t.dataset.fq] = t.value;
      this.renderFacets();
    });
    onActivate(this.els.bmarks, (_ev, t) => {
      if (t.closest('[data-bexport]')) { this.reportDialog(); return true; }
      const li = t.closest<HTMLElement>('li[data-bid]');
      if (!li) return false;
      const e = this.store.entries.find((x) => x.id === +li.dataset.bid!);
      if (e) this.revealLine(e.line);
      return true;
    });
    this.els.bmarks.addEventListener('keydown', (ev) => {
      const li = (ev.target as HTMLElement).closest<HTMLElement>('li[data-bid]');
      if (!li || (ev.key !== 'Enter' && ev.key !== ' ')) return;
      ev.preventDefault(); ev.stopPropagation();
      const e = this.store.entries.find((x) => x.id === +li.dataset.bid!);
      if (e) this.revealLine(e.line);
    });
    this.els.detail.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('[data-note-edit]') && this.lastDetail) void this.editNote(this.lastDetail);
    });
    this.els.studioBtn.addEventListener('click', () => this.formatStudio());
    // section headers collapse; act on mousedown because the sidebar is re-rendered with live data. The title is a
    // button (keyboard: Enter/Space); capture phase, so the section's own button handlers never see it
    const aside = this.shadow.querySelector('aside')!;
    aside.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      const t = ev.target as HTMLElement;
      const h = t.closest<HTMLElement>('h4[data-sec]');
      if (!h) return;
      const b = t.closest('button, input');
      if (b && !b.classList.contains('sec-t')) return;
      ev.preventDefault(); ev.stopPropagation();
      this.toggleSection(h.dataset.sec!);
    }, true);
    aside.addEventListener('click', (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLElement>('.sec-t');
      if (!b) return;
      ev.stopPropagation();
      if (ev.detail !== 0) return; // mouse: handled on mousedown
      const id = b.closest<HTMLElement>('h4[data-sec]')!.dataset.sec!;
      this.toggleSection(id);
      // the sidebar was re-rendered: keep the keyboard on the same section header
      this.shadow.querySelector<HTMLElement>(`aside h4[data-sec="${CSS.escape(id)}"] .sec-t`)?.focus();
    }, true);
    onPress(this.els.mlist, (_ev, b) => {
      if (b.dataset.madd != null) { this.editMetric(undefined, { by: this.defaultSplit() }); return; }
      const name = b.closest<HTMLElement>('[data-mname]')!.dataset.mname!;
      const def = [...this.runtimeMetrics, ...(this.store.config.metrics ?? [])].find((m) => m.name === name)!;
      if (b.dataset.ma === 'edit') this.editMetric(def);
      else if (b.dataset.ma === 'del') this.removeItemUI('metrics', name);
      else this.showHidden('metrics', [name]);
    });
    onPress(this.els.slist, (_ev, b) => {
      if (b.dataset.sadd != null) { this.editMachine(undefined, { key: this.defaultSplit() }); return; }
      const name = b.closest<HTMLElement>('[data-sname]')!.dataset.sname!;
      const def = [...this.runtimeMachines, ...(this.store.config.stateMachines ?? [])].find((m) => m.name === name)!;
      if (b.dataset.sa2 === 'edit') this.editMachine(def);
      else if (b.dataset.sa2 === 'del') this.removeItemUI('stateMachines', name);
      else this.showHidden('stateMachines', [name]);
    });
    onActivate(this.els.watches, (_ev, t) => {
      if (t.closest('[data-wadd]')) { this.editWatch(); return true; }
      const b = t.closest<HTMLButtonElement>('[data-wa]');
      const hid = t.closest<HTMLElement>('li[data-whid]');
      if (hid) { if (b?.dataset.wa === 'show') this.showHidden('watches', [hid.dataset.whid!]); return true; }
      const li = t.closest<HTMLElement>('li[data-wi]');
      if (!li) return false;
      const w = this.store.watchStatus()[+li.dataset.wi!];
      if (!w) return true;
      this.watchAction(w, (b?.dataset.wa ?? 'next') as 'bell' | 'prev' | 'next' | 'only' | 'edit' | 'del');
      return true;
    });
    onActivate(fmts, (_ev, t) => {
      const b = t.closest<HTMLButtonElement>('button[data-var]');
      if (!b) return false;
      this.setFormatVariant(b.closest<HTMLElement>('[data-fid]')!.dataset.fid!, b.dataset.var as Variant);
      return true;
    });
  }

  /* ================= filtering helpers ================= */

  private facetValues(field: string): string[] {
    return this.result?.facets.find((f) => f.field === field)?.values.map((v) => v.value) ?? [];
  }
  private isFacet(field: string) { return (this.store.config.facets ?? []).some((f) => f.field === field); }

  /** Show only `value` for `field`. Facet fields use exclusions so the sidebar stays in sync. */
  /**
   * Show only `value` for `field`. Stored as an inclusion, so values that arrive later (live) stay hidden; the
   * sidebar shows it as the only checked value.
   */
  private onlyValue(field: string, value: string) {
    this.included[field] = new Set([value]); delete this.excluded[field];
    this.refresh();
  }
  private excludeValue(field: string, value: string) {
    const inc = this.included[field];
    if (inc?.size) { inc.delete(value); if (!inc.size) { delete this.included[field]; this.excluded[field] = new Set(this.facetValues(field)); } this.refresh(); return; }
    (this.excluded[field] ??= new Set()).add(value);
    this.refresh();
  }
  private toggleValue(field: string, value: string) {
    const inc = this.included[field];
    if (inc?.size) {
      // an inclusion (“only these”): checking adds to it, unchecking removes from it
      if (inc.has(value)) { inc.delete(value); if (!inc.size) { delete this.included[field]; this.excluded[field] = new Set(this.facetValues(field)); } } else inc.add(value);
      this.refresh(); return;
    }
    const ex = (this.excluded[field] ??= new Set());
    ex.has(value) ? ex.delete(value) : ex.add(value);
    this.refresh();
  }
  /** A value is unchecked in the sidebar: excluded, or not in an inclusion of its field. */
  private valueOff(field: string, value: string, excluded: boolean): boolean {
    const inc = this.included[field];
    return excluded || (!!inc?.size && !inc.has(value));
  }
  private setFormatVariant(id: string, variant: Variant) {
    this.store.setVariant(id, variant);
    const cfg = structuredClone(this.userConfig);
    const custom = cfg.formats?.find((f) => f.id === id);
    if (custom) custom.variant = variant; else cfg.builtins = { ...(cfg.builtins ?? {}), [id]: variant };
    this.userConfig = cfg;
    this.dispatchEvent(new CustomEvent('logbuch:config-change', { detail: { config: cfg }, bubbles: true, composed: true }));
    this.refresh();
  }
  private hasFilters() {
    return Object.values(this.excluded).some((s) => s.size) || Object.values(this.included).some((s) => s.size)
      || this.excludeText.length > 0 || !!this.range.from || !!this.range.to || (this.onlyMatches && !!this.search.query) || !this.showUnparsed
      || this.timeRange.from !== undefined || this.queryTermsActive();
  }

  /** What hides lines right now, in words (“level:error · Node = gw-02”) – for “why is this line hidden?”. */
  private hiddenBy(e?: LogEntry): string {
    const causes = [...(this.search.query && this.queryTermsActive() ? [this.search.query] : []), ...this.filterList().map(([, , full]) => full)];
    if (e) {
      // name the filter that hides this line when it can be told
      const f = this.filterList().find(([id]) => {
        if (id.startsWith('exc:')) { const k = id.slice(4), v = e.fields[k]; return v != null && this.excluded[k]?.has(v); }
        if (id.startsWith('inc:')) { const k = id.slice(4), v = e.fields[k]; return !this.included[k]?.has(v ?? ''); }
        return false;
      });
      if (f) return f[2];
    }
    return causes.join(' · ');
  }

  /** Clear all filters but keep the entry selected and scrolled into view. */
  private showInContext(e: LogEntry, undoable = true) {
    const before = this.filterSnapshot();
    const why = undoable ? this.hiddenBy(e) : '';
    this.excluded = {}; this.included = {}; this.excludeText = []; this.range = {}; this.timeRange = {}; this.onlyMatches = false; this.showUnparsed = true;
    if (this.queryTermsActive()) { this.search.query = ''; (this.els.q as HTMLInputElement).value = ''; }
    this.shadow.querySelector<HTMLInputElement>('[data-k="unparsed"]')!.checked = true;
    this.syncToggles();
    this.follow = false; this.syncFollow();
    this.refresh();
    this.selectEntry(e);
    if (undoable) this.toast(`Filters cleared to show the line in context${why ? ` – it was hidden by ${esc(short(why, 80))}` : ''}`, { undo: () => this.restoreFilters(before) });
  }

  /* ================= refresh & rendering ================= */

  private scheduleRefresh() {
    if (this.pending) return;
    // live input: refreshes take at most ~30 % of the main thread, however large the buffer
    const ms = Math.min(1000, Math.max(120, Math.round(this.lastRefreshMs * 2.5)));
    this.pending = setTimeout(() => { this.pending = undefined; this.refresh(); }, ms);
  }

  /**
   * The search text changed. Small logs refresh at once; larger ones coalesce keystrokes (next task, or up to
   * ~150 ms for very large logs, depending on how long a refresh takes) so typing never waits for the query.
   */
  private searchTyped() {
    const n = this.store.entries.length;
    if (n < 2000) { this.refresh(); return; }
    clearTimeout(this.searchTimer);
    const ms = n < 20_000 ? 0 : Math.min(150, Math.max(40, Math.round(this.lastRefreshMs * 2)));
    this.searchTimer = setTimeout(() => { this.searchTimer = undefined; this.refresh(); }, ms);
  }

  /** The query state of the current filters and search (`search` with the free text of the query language). */
  private queryState(): QueryState {
    let search = this.search;
    let terms;
    this.queryErrors = [];
    if (this.querySyntax && this.search.query) {
      const pq = this.parsedQuery();
      this.queryErrors = pq.errors;
      // invalid syntax: filter nothing and say why (box red with the message) instead of showing 0 lines
      terms = pq.errors.length ? undefined : pq.terms;
      search = querySearch(pq, this.search);
    }
    return {
      excluded: this.excluded, included: this.included, excludeText: this.excludeText,
      fromId: this.range.from?.id, toId: this.range.to?.id,
      ...(this.timeMode === 'hide' ? { fromTime: this.timeRange.from, toTime: this.timeRange.to } : {}),
      search, terms, context: this.context, onlyMatches: this.onlyMatches, showUnparsed: this.showUnparsed, timeZone: this.timeZone,
      collapseRepeats: this.collapseRepeats, expanded: this.expandedRuns,
      displayModes: Object.fromEntries((this.store.config.facets ?? []).map((f) => [f.field, this.modeOf(f.field)]).filter(([, m]) => m)),
    };
  }

  /** Lines that pass the filters, search (with “only matches”) and time range – without context lines or folded runs. */
  private filteredEntries(): LogEntry[] {
    const st = this.queryState();
    return this.store.query({ ...st, context: 0, collapseRepeats: false, fromTime: this.timeRange.from, toTime: this.timeRange.to }).view;
  }

  /** Re-run the query and re-render everything. */
  refresh() {
    clearTimeout(this.pending); this.pending = undefined;
    clearTimeout(this.searchTimer); this.searchTimer = undefined;
    const t0 = performance.now();
    this.refreshInner();
    this.lastRefreshMs = performance.now() - t0;
  }

  private refreshInner() {
    const state = this.queryState();
    const search = state.search!;
    if (this.store.origins.size > 1 && !this.userHiddenOrigin) this.hiddenColumns.delete('origin');
    // follow off and the ring buffer dropped old lines: keep the line the user reads at the same place
    const keep = !this.follow && this.store.dropped !== this.droppedAtRefresh && this.result ? this.topVisibleEntry() : null;
    this.droppedAtRefresh = this.store.dropped;
    this.result = this.store.query(state);
    if (this.matchIndex >= this.result.matches.length) this.matchIndex = -1;
    this.computeFullRange();
    this.computeInRange();
    const err = this.result.searchError ?? this.queryErrors[0];
    this.els.searchBox.classList.toggle('bad', !!err);
    // free text that occurs nowhere: say so clearly (it only highlights, so the table alone would not show it)
    this.noHits = !err && !!search.query && this.result.matches.length === 0;
    this.els.searchBox.classList.toggle('nohit', this.noHits);
    this.els.searchBox.title = err ?? (this.noHits ? `No visible line contains “${search.query}”` : 'Free text is highlighted (“Only matches” hides the other lines). Filters: field:value, -field:value, field:a,b, field:pre*, status:>=500, level:>=warn, time:>09:12, a OR b, ( … ), -"text", /regex/');
    const qerr = err ? `${this.queryErrors.length && !this.result.searchError ? 'Query not applied – ' : ''}${err}` : '';
    if (this.els.qerr.textContent !== qerr) this.els.qerr.textContent = qerr;
    this.renderQueryEffect(!!err);
    this.renderBanner();
    this.renderFormats(); this.renderWatches(); this.renderMetricList(); this.renderMachineList(); this.renderAddLink(); this.renderBookmarks(); this.renderFacets(); this.renderChips(); this.renderTimeline(true); this.renderHeader();
    if (keep) this.restoreTop(keep);
    this.renderRows(); this.renderStatus(); this.renderSearchCount(); this.renderLevelButton(); this.renderLive(); this.renderHints();
    // a held mouse button or selected text in the table: do not scroll the rows away under the user
    if (this.follow && !this.pressInTable && !this.tableTextSelected()) this.toEnd();
    this.renderEmptyView();
    if (this.scrollToRange) { this.scrollToRange = false; if (this.inRange.first >= 0) this.scrollToIndex(this.inRange.first); }
    this.stateChanged();
  }

  /** Configuration errors, and a way to a format when most lines of the log are not recognised. */
  private renderBanner() {
    const r = this.result!;
    let html = this.configError ? `<div class="err-banner">Configuration error: ${esc(this.configError)}</div>` : '';
    const s = this.store;
    if (s.loadDropped && !this.dropBannerOff && this.loading == null) {
      const total = s.entries.length + s.loadDropped;
      html += `<div class="info-banner warn-banner"><span>⚠ This log has <b>${fmtN(total)}</b> lines – only the last ${fmtN(s.entries.length)} are shown: <b>${fmtN(s.loadDropped)}</b> older lines were dropped (line limit ${fmtN(s.maxLines)}, <code>maxLines</code>).</span>`
        + (this.lastLoad ? `<button class="btn on" data-bn="loadall" title="Load this log again with a limit large enough for all lines (needs more memory)">Load all ${fmtN(total)} lines</button>` : '')
        + '<button class="ib" data-bn="closedrop" title="Hide this hint for this log">✕</button></div>';
    }
    if (this.detected && !this.detectBannerOff && this.loading == null) {
      const fields = [...new Set([...this.detected.patterns!.join(' ').matchAll(/\(\?<(\w+)>/g)].map((m) => m[1]))];
      const used = this.result?.formatCounts.get(this.detected.id) ?? 0;
      html += `<div class="info-banner"><span>✨ No format matched, so one was <b>detected</b> from the lines: ${esc(fields.join(', '))} – ${plural(used, 'line')} use it.</span>`
        + '<button class="btn" data-bn="det-edit" title="Open it in the format studio">Edit…</button>'
        + `<button class="btn on" data-bn="det-keep" title="Save it as a format of the configuration">Keep</button>`
        + '<button class="btn" data-bn="det-drop" title="Show the lines unparsed">Don’t use</button>'
        + '<button class="ib" data-bn="det-close" title="Hide this hint (the format stays in use)">✕</button></div>';
    }
    if (!this.unparsedBannerOff && r.total >= 3 && r.unparsed / r.total > 0.5 && this.loading == null) {
      html += `<div class="info-banner"><span>${plural(r.unparsed, 'line')} of ${fmtN(r.total)} not recognised – no format matches them.</span>`
        + '<button class="btn on" data-bn="studio" title="Build a format from these lines">Create a format…</button><button class="ib" data-bn="close" title="Hide this hint for this log">✕</button></div>';
    }
    if (html !== this.lastBannerHtml) { this.lastBannerHtml = html; this.els.banner.innerHTML = html; }
  }

  /** Sample lines for the studio: unparsed lines first. */
  private unparsedLines(): string[] {
    const out: string[] = [];
    for (const e of this.store.entries) { if (out.length >= 50) break; if (e.unparsed) out.push(e.raw.split('\n')[0]); }
    return out;
  }

  /**
   * Focus a time range (null clears it). Charts and state lanes zoom to it; in the table, lines outside are
   * dimmed (default) or hidden – see the time chip.
   */
  setTimeRange(from: number | null, to: number | null, scroll = true): void {
    if (from == null || to == null) { this.timeRange = {}; this.refresh(); return; }
    this.timeRange = { from, to };
    this.follow = false; this.syncFollow();
    this.scrollToRange = scroll;
    this.refresh();
  }

  /** Time span of all loaded lines (the limit for zooming out and panning). */
  private computeFullRange() {
    const entries = this.store.entries, version = this.store.changeVersion, c = this.rangeCache;
    // only lines appended since the last time: look at those (live input), else at all
    const from = c && c.version === version && c.len <= entries.length && c.len >= 50 && entries[c.len - 1] === c.last ? c.len : 0;
    let min = from ? c!.min : Infinity, max = from ? c!.max : -Infinity;
    for (let i = from; i < entries.length; i++) { const k = this.store.timeKey(entries[i]); if (k == null) continue; if (k < min) min = k; if (k > max) max = k; }
    this.rangeCache = { version, len: entries.length, last: entries[entries.length - 1], min, max };
    if (isFinite(min)) this.fullRange = { min, max: max > min ? max : min + 1 };
  }

  /** Distinct values of a field with counts, most frequent first. */
  private valueCounts(field: string): [string, number][] {
    const entries = this.store.entries, version = this.store.changeVersion, last = entries[entries.length - 1];
    let c = this.valueCountsCache;
    if (!c || c.version !== version || c.len !== entries.length || c.last !== last) c = this.valueCountsCache = { version, len: entries.length, last, byField: new Map() };
    const hit = c.byField.get(field);
    if (hit) return hit.map((x) => [x[0], x[1]]);
    const m = new Map<string, number>();
    for (const e of entries) { const v = e.fields[field]; if (v != null && v !== '') m.set(v, (m.get(v) ?? 0) + 1); }
    const out = [...m].sort((a, b) => b[1] - a[1]);
    c.byField.set(field, out);
    return out.map((x) => [x[0], x[1]]);
  }

  /** While the caret is behind `field:abc`, offer the values of that field that contain `abc`. */
  private renderSuggest() {
    const input = this.els.q as HTMLInputElement;
    const before = input.value.slice(0, input.selectionStart ?? input.value.length);
    const m = /(?:^|[\s(])-?([\w.]+):(>=|<=|>|<)?((?:[^\s,"()]*,)*)([^\s,"()]*)$/.exec(before);
    if (!this.querySyntax || !m) { this.renderRecentSuggest(); return; }
    const field = this.store.fieldAliases()[m[1].toLowerCase()] ?? m[1];
    const op = m[2], part = m[4].toLowerCase();
    let items = this.valueCounts(field);
    let head: string | undefined;
    if (op) {
      if (m[3] || field === 'time') { this.hideSuggest(); return; }
      const word = op[0] === '>' ? 'above' : 'below';
      if (field === 'level') {
        const order = this.store.compiled.levelOrder;
        items = items.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
        head = `${this.fieldLabel(field)} – ${op.includes('=') ? 'this level and ' : 'levels '}${word} (by level order)`;
      } else {
        const nums = items.filter(([v]) => Number.isFinite(parseFloat(v))).sort((a, b) => parseFloat(a[0]) - parseFloat(b[0]));
        if (!nums.length) { this.hideSuggest(); return; }
        head = `${this.fieldLabel(field)} – numbers from ${nums[0][0]} to ${nums[nums.length - 1][0]}`;
        // a spread of values across the range rather than the 12 smallest
        const step = Math.max(1, Math.floor(nums.length / 12));
        items = nums.filter((_, i) => i % step === 0);
      }
    }
    items = items.filter(([v]) => !part || v.toLowerCase().includes(part)).slice(0, 12);
    if (!items.length || (items.length === 1 && items[0][0].toLowerCase() === part)) { this.hideSuggest(); return; }
    this.sugg = { items, index: -1, field, from: before.length - m[4].length, to: before.length, head };
    this.drawSuggest();
  }

  private drawSuggest() {
    const { items, index, field, head, recent } = this.sugg;
    const shown = (v: string) => { if (recent) return v; const d = this.store.display({ fields: { [field]: v } } as unknown as LogEntry, field, v); return d === v ? v : `${v} · ${d}`; };
    this.els.qsug.innerHTML = `<div class="qh" role="presentation">${esc(head ?? `${this.fieldLabel(field)} – values`)} (↑ ↓ Enter)</div>` + items.map(([v, n], i) =>
      `<div class="qi${i === index ? ' on' : ''}" role="option" id="lb-qs-${i}" aria-selected="${i === index}" data-sv="${esc(v)}"><span>${esc(shown(v))}</span>${recent ? '' : `<b aria-label="${esc(plural(n, 'line'))}">${fmtN(n)}</b>`}</div>`).join('');
    this.els.qsug.classList.add('on');
    // combobox: the list is announced as expanded, the highlighted option as the active one
    const q = this.els.q;
    q.setAttribute('aria-expanded', 'true');
    if (index >= 0) q.setAttribute('aria-activedescendant', `lb-qs-${index}`); else q.removeAttribute('aria-activedescendant');
  }

  private hideSuggest() {
    this.sugg.items = []; this.els.qsug.classList.remove('on');
    this.els.q.setAttribute('aria-expanded', 'false'); this.els.q.removeAttribute('aria-activedescendant');
  }

  private applySuggest(value: string) {
    const input = this.els.q as HTMLInputElement;
    const v = this.sugg.recent ? value : /[\s,]/.test(value) ? `"${value}"` : value;
    input.value = input.value.slice(0, this.sugg.from) + v + input.value.slice(this.sugg.to);
    const caret = this.sugg.from + v.length;
    input.setSelectionRange(caret, caret);
    this.hideSuggest();
    this.search.query = input.value; this.matchIndex = -1; this.refresh();
  }

  /** When nothing is visible: say why and offer ways out instead of an empty table. */
  private renderEmptyView() {
    const el = this.els.emptyView, r = this.result;
    if (r && !this.store.entries.length && this.loading == null) {
      // an empty log: say how lines get here instead of showing a blank table
      const live = this.live, wait = this.sourceStatus === 'connecting';
      const html = `<div class="ev-box"><h4>${live ? (wait ? 'Connecting…' : 'Waiting for lines…') : 'No lines yet'}</h4>`
        + `<p class="muted">${live ? 'New lines appear here as soon as the source sends them.' : `${this.hasAttribute('no-drop') ? '' : 'Drop a log file here, '}paste a log (Ctrl/⌘ V) or open a file.`}</p>`
        + (live ? '' : '<p><button class="btn" data-ev-open>Open log files…</button></p>') + '</div>';
      if (html !== this.lastEmptyHtml) { this.lastEmptyHtml = html; el.innerHTML = html; }
      el.classList.add('on');
      return;
    }
    if (!r || r.view.length || !this.store.entries.length) { el.classList.remove('on'); if (this.lastEmptyHtml) { el.innerHTML = ''; this.lastEmptyHtml = ''; } return; }
    const hints: string[] = [];
    if (this.querySyntax && this.search.query) {
      for (const h of this.parsedQuery().hints ?? []) hints.push(`<p class="muted">${esc(h)}</p>`);
      const all = this.parsedQuery().terms;
      if (all.some((t) => t.any)) hints.push('<p class="muted">Terms side by side must all hold; <code>a OR b</code> needs only one, <code>( … )</code> groups them.</p>');
      for (const t of flattenTerms(all)) {
        if (t.op && t.field && t.num != null && !t.negate) {
          // numeric comparison: tell the range that exists, or that the field holds no numbers
          let min = Infinity, max = -Infinity;
          for (const e of this.store.entries) { const v = this.store.value(e, t.field); if (v == null) continue; const n = parseFloat(v); if (Number.isFinite(n)) { if (n < min) min = n; if (n > max) max = n; } }
          const label = esc(this.fieldLabel(t.field));
          hints.push(isFinite(min) ? `<p>${label} ranges from <b>${fmtN(min)}</b> to <b>${fmtN(max)}</b> in this log (asked: ${esc(t.op)} ${fmtN(t.num)}).</p>`
            : `<p>No line has a number in ${label} – comparisons like <code>${label}:${esc(t.op)}${fmtN(t.num)}</code> need numeric values.</p>`);
          continue;
        }
        if ((t.tod != null || t.time != null) && !t.negate) {
          hints.push(`<p>The log covers ${esc(this.formatKey(this.fullRange.min))} – ${esc(this.formatKey(this.fullRange.max))} (${esc(this.timeZone === 'source' ? 'times as written' : this.timeZone)}).</p>`);
          continue;
        }
        if (!t.field || t.negate || !t.values?.length || t.field === 'level') continue;
        const counts = this.valueCounts(t.field);
        const known = new Set(counts.map(([v]) => v.toLowerCase()));
        for (const v of t.values) {
          if (v.includes('*') || known.has(v.toLowerCase())) continue;
          const close = counts.filter(([x]) => x.toLowerCase().includes(v.toLowerCase())).slice(0, 6);
          const label = esc(this.fieldLabel(t.field));
          hints.push(`<p>No line has ${label} exactly “<b>${esc(v)}</b>” – field filters compare whole values.</p>`
            + (close.length ? `<p>Values containing “${esc(v)}”: ${close.map(([x, n]) => `<button class="lnk" data-eq="${esc(v)}" data-ev="${esc(x)}">${esc(x)}</button> (${fmtN(n)})`).join(', ')}</p>` : '')
            + `<p><button class="btn" data-eq="${esc(v)}" data-ev="*${esc(v)}*">Use ${label}:*${esc(v)}* (contains)</button></p>`);
        }
      }
    }
    const causes = [...(this.search.query ? [`search “${this.search.query}”`] : []), ...this.filterList().map(([, , full]) => full)];
    const html = `<div class="ev-box"><h4>No line matches</h4>${hints.join('')}`
      + `<p class="muted">${fmtN(this.store.entries.length)} lines are loaded${causes.length ? ` – hidden by: ${esc(causes.join(' · '))}` : ''}.</p>`
      + `<p>${this.search.query ? '<button class="btn" data-ev-clear="search">Clear search</button> ' : ''}${this.hasFilters() ? '<button class="btn" data-ev-clear="all">Clear all filters</button>' : ''}</p></div>`;
    if (html !== this.lastEmptyHtml) { this.lastEmptyHtml = html; el.innerHTML = html; }
    el.classList.add('on');
  }

  private computeInRange() {
    this.inRange = { first: -1, last: -1 };
    if (this.timeRange.from === undefined || this.timeMode !== 'dim' || !this.result) return;
    const { from, to } = this.timeRange as { from: number; to: number };
    const view = this.result.view;
    for (let i = 0; i < view.length; i++) {
      const k = this.store.timeKey(view[i]);
      if (k == null || k < from || k > to) continue;
      if (this.inRange.first < 0) this.inRange.first = i;
      this.inRange.last = i;
    }
  }

  private outOfRange(i: number): boolean {
    if (this.timeRange.from === undefined || this.timeMode !== 'dim') return false;
    return this.inRange.first < 0 || i < this.inRange.first || i > this.inRange.last;
  }

  /** ▲/▼ buttons that lead back to the time range when it is scrolled out of view. */
  private renderRangeJump(visFirst: number, visLast: number) {
    const on = this.timeRange.from !== undefined && this.timeMode === 'dim' && this.inRange.first >= 0;
    const up = on && visFirst > this.inRange.last, down = on && visLast < this.inRange.first;
    this.els.rjUp.classList.toggle('on', up);
    this.els.rjDown.classList.toggle('on', down);
  }

  /** Time key (epoch or ms of day) as text in the current display zone. */
  private formatKey(k: number): string {
    const sample = this.store.entries.find((e) => e.ts != null || e.tod != null);
    if (sample?.ts != null) {
      const zone = this.timeZone === 'source' ? 'utc' : this.timeZone;
      return this.store.timeText({ ...sample, ts: Math.round(k) }, zone).replace(/^\d{4}-\d{2}-\d{2} /, '');
    }
    const t = Math.max(0, Math.round(k));
    const p = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(t / 3600000))}:${p(Math.floor(t / 60000) % 60)}:${p(Math.floor(t / 1000) % 60)}.${p(t % 1000, 3)}`;
  }

  /**
   * Open the format studio. Without samples it uses the selected or visible lines.
   * Saving adds the format to the configuration and dispatches `logbuch:save-format` ({ format, formats }).
   */
  formatStudio(samples?: string[], edit?: FormatDefinition): void {
    const lines = samples ?? (() => {
      const sel = this.store.entries.filter((e) => this.selection.has(e.id) || e.id === this.selected);
      const src = sel.length > 1 ? sel : (this.result?.view ?? []).slice(0, 40);
      return src.map((e) => e.raw.split('\n')[0]);
    })();
    openFormatStudio({
      dialogs: this.dialogs, config: this.userConfig, withDefaults, builtins: this.store.builtinFormats,
      samples: [...new Set(lines)].slice(0, 200), edit,
      onSave: (def) => this.saveFormat(def),
      copy: (t) => this.copy(t, 'format JSON'),
    });
  }

  /** Add or replace a custom format (by id) and re-parse. */
  saveFormat(def: FormatDefinition): void {
    if (def.id.startsWith('detected')) this.detected = null; // kept: it is a format of the configuration now
    const list = [...(this.userConfig.formats ?? [])];
    const i = list.findIndex((f) => f.id === def.id);
    if (i >= 0) list[i] = def; else list.unshift(def);
    const err = this.setConfig({ ...this.userConfig, formats: list });
    if (err) { this.toast(err); return; }
    this.toast(`Format “${def.name}” saved – ${fmtN(this.store.entries.filter((e) => e.format?.id === def.id).length)} lines use it`);
    this.dispatchEvent(new CustomEvent('logbuch:save-format', { detail: { format: def, formats: list }, bubbles: true, composed: true }));
  }

  private unparsedSamples(from: LogEntry): string[] {
    const out = [from.raw];
    for (const e of this.store.entries) { if (out.length >= 50) break; if (e.unparsed && e !== from) out.push(e.raw); }
    return out;
  }

  private sampleLines(formatId: string): string[] {
    const out: string[] = [];
    for (const e of this.store.entries) { if (out.length >= 40) break; if (e.format?.id === formatId) out.push(e.raw.split('\n')[0]); }
    return out;
  }

  /** Charts from the configuration (minus hidden ones) and from the UI. */
  metrics(): MetricDefinition[] {
    return [...(this.store.config.metrics ?? []).filter((m) => !this.hiddenMetrics.has(m.name)), ...this.runtimeMetrics];
  }

  /** Add (or replace by name) a chart of a value over time. */
  addMetric(def: MetricDefinition): void {
    compileMetric(def); // throws on an invalid regex
    this.runtimeMetrics = [...this.runtimeMetrics.filter((m) => m.name !== def.name), def];
    // a chart with the name of a configured one replaces it
    if ((this.store.config.metrics ?? []).some((m) => m.name === def.name)) this.hiddenMetrics.add(def.name);
    else this.hiddenMetrics.delete(def.name);
    this.showCharts = true;
    this.collapsed.delete('charts');
    this.renderCharts(); this.stateChanged();
  }

  /** Remove a chart added in the UI, or hide a configured one. */
  removeMetric(name: string): void {
    if (this.runtimeMetrics.some((m) => m.name === name)) this.runtimeMetrics = this.runtimeMetrics.filter((m) => m.name !== name);
    else this.hiddenMetrics.add(name);
    this.renderCharts(); this.stateChanged();
  }

  private scheduleCharts() {
    if (!this.charts) return;
    clearTimeout(this.chartTimer);
    const wait = 250 - (performance.now() - this.chartLast); // live input: at most four redraws per second
    if (wait <= 0) this.renderCharts();
    else this.chartTimer = setTimeout(() => this.renderCharts(), wait);
  }

  private renderCharts() {
    if (!this.charts || !this.result) return;
    this.chartLast = performance.now();
    this.renderMetricList(); this.renderMachineList();
    const defs = this.metrics();
    const key = JSON.stringify(defs);
    // nothing visible (filters): keep charts and lanes as they were, dimmed, so the layout does not jump
    const panels = this.els.panels;
    const keep = !this.result.view.length && this.store.entries.length > 0 && !panels.classList.contains('off')
      && key === this.compiledMetrics.key && JSON.stringify(this.machines()) === this.compiledMachines.key;
    panels.classList.toggle('stale', keep);
    if (keep) { this.renderZoombar(); return; }
    if (key !== this.compiledMetrics.key) {
      const list: CompiledMetric[] = [];
      for (const d of defs) { try { list.push(compileMetric(d)); } catch (err) { this.toast((err as Error).message); } }
      this.compiledMetrics = { key, list };
    }
    const folded = this.panelsAreFolded();
    const on = this.showCharts && this.compiledMetrics.list.length > 0 && this.result.view.length > 0 && !folded;
    this.charts.el.classList.toggle('off', !on);
    this.charts.chartHeight = this.chartHeight();
    this.charts.configured = new Set((this.store.config.metrics ?? []).map((m) => m.name));
    const view = this.result.view;
    let min = Infinity, max = -Infinity;
    for (const e of view) { const k = this.store.timeKey(e); if (k == null) continue; if (k < min) min = k; if (k > max) max = k; }
    if (this.zoom) { min = this.zoom.from; max = this.zoom.to; }
    this.renderZoombar();
    this.renderStates(min, max, folded);
    const any = on || !this.lanes.el.classList.contains('off');
    this.els.panels.classList.toggle('off', !any);
    this.els.panelsRz.classList.toggle('off', !any);
    this.renderPanelSummary(folded);
    if (on && isFinite(min)) {
      const series = collectMetrics(view, this.compiledMetrics.list, (e) => this.store.timeKey(e));
      this.charts.update(series, min, max);
      if (this.lastDetail) this.charts.setMarker(this.store.timeKey(this.lastDetail));
    } else if (on) this.charts.el.classList.add('off');
    this.updatePanelsMore();
  }

  /** Hint at the bottom of the charts/lanes area when some of them are scrolled out of view. */
  private updatePanelsMore() {
    const p = this.els.panels, hint = this.els.pmore;
    if (p.classList.contains('off')) { hint.classList.remove('on'); return; }
    const bottom = p.getBoundingClientRect().bottom - 8;
    const below = (sel: string) => [...p.querySelectorAll<HTMLElement>(sel)].filter((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top + r.height / 2 > bottom; }).length;
    const charts = below('.chart'), lanes = below('.smachine');
    const parts = [charts ? `${charts} ${charts === 1 ? 'chart' : 'charts'}` : '', lanes ? `${lanes} state ${lanes === 1 ? 'machine' : 'machines'}` : ''].filter(Boolean);
    hint.classList.toggle('on', parts.length > 0);
    if (parts.length) hint.textContent = `▾ ${parts.join(' and ')} below – scroll, or drag the bar to enlarge`;
  }

  /** State machines from `config.stateMachines` as lanes on the same time axis as charts and timeline. */
  /** One line instead of the charts and lanes: “▸ 5 charts · 2 state machines (3 unexpected)”; a click unfolds. */
  private renderPanelSummary(folded: boolean) {
    const b = this.els.psum;
    const charts = this.showCharts ? this.compiledMetrics.list.length : 0, machines = this.showStates ? this.compiledMachines.list.length : 0;
    const show = charts + machines > 0 && this.result!.view.length > 0;
    if (b.hidden === show) b.hidden = !show;
    if (!show) return;
    let viol = 0;
    if (folded && machines) {
      try { for (const r of collectStates(this.result!.view, this.compiledMachines.list, (e) => this.store.timeKey(e))) viol += r.violations; } catch { /* shown when unfolded */ }
    }
    const parts = [charts ? `📈 ${plural(charts, 'chart')}` : '', machines ? `🚦 ${plural(machines, 'state machine')}` : ''].filter(Boolean).join(' · ');
    const html = folded ? `<span class="car" aria-hidden="true">▸</span>${parts}${viol ? ` <span class="viol">⚠ ${fmtN(viol)} unexpected</span>` : ''} <span class="dim">– click to show</span>`
      : `<span class="car" aria-hidden="true">▾</span>${parts} <span class="dim">– click to fold into this line</span>`;
    if (b.innerHTML !== html) b.innerHTML = html;
    b.setAttribute('aria-expanded', String(!folded));
    b.classList.toggle('open', !folded);
  }

  private renderStates(min: number, max: number, folded = false) {
    const defs = this.machines();
    this.lanes.configured = new Set((this.store.config.stateMachines ?? []).map((m) => m.name));
    const key = JSON.stringify(defs);
    if (key !== this.compiledMachines.key) {
      const list: CompiledMachine[] = [];
      for (const d of defs) { try { list.push(compileMachine(d)); } catch (err) { this.toast((err as Error).message); } }
      this.compiledMachines = { key, list };
    }
    const on = this.showStates && this.compiledMachines.list.length > 0 && isFinite(min) && !folded;
    this.lanes.el.classList.toggle('off', !on);
    if (!on) return;
    const results = collectStates(this.result!.view, this.compiledMachines.list, (e) => this.store.timeKey(e), max);
    this.lanes.update(results.filter((r) => r.instances.length), min, max, Object.fromEntries(defs.map((d) => [d.name, d.colors])));
    if (this.lastDetail) this.lanes.setMarker(this.store.timeKey(this.lastDetail));
  }

  /** State machines from the configuration (minus hidden ones) and from the UI. */
  machines(): StateMachineDefinition[] {
    return [...(this.store.config.stateMachines ?? []).filter((m) => !this.hiddenMachines.has(m.name)), ...this.runtimeMachines];
  }

  /** Add (or replace by name) a state machine; one with the name of a configured machine replaces it. */
  addMachine(def: StateMachineDefinition): void {
    compileMachine(def);
    this.runtimeMachines = [...this.runtimeMachines.filter((m) => m.name !== def.name), def];
    if ((this.store.config.stateMachines ?? []).some((m) => m.name === def.name)) this.hiddenMachines.add(def.name);
    else this.hiddenMachines.delete(def.name);
    this.showStates = true;
    this.collapsed.delete('states');
    this.renderCharts(); this.stateChanged();
  }

  removeMachine(name: string): void {
    if (this.runtimeMachines.some((m) => m.name === name)) this.runtimeMachines = this.runtimeMachines.filter((m) => m.name !== name);
    else this.hiddenMachines.add(name);
    this.renderCharts(); this.stateChanged();
  }

  /** Context menu: start a state machine from this line, or add the line as a state to an existing one. */
  private stateMenu(e: LogEntry): MenuItem {
    const text = e.unparsed ? e.raw.split('\n')[0] : e.fields.msg ?? '';
    const pattern = text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\d+(?:\\\.\d+)?/g, '\\d+').slice(0, 80);
    const kv = /\b([A-Za-z_][\w.-]*)\s*[=:]\s*([A-Z][A-Z0-9_]{2,})\b/.exec(text);
    const key = this.defaultSplit();
    const items: MenuItem[] = [];
    if (kv) items.push({ label: `Track “${kv[1]}” as a state (${kv[2]} …)`, action: () => this.editMachine(undefined, { name: kv[1], regex: `${kv[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[=:]\\s*(\\w+)`, key }) });
    items.push({ label: 'New state machine: this line sets a state…', action: () => this.editMachine(undefined, { name: '', events: [{ match: pattern, state: '' }], key }) });
    const own = this.machines().filter((m) => m.events && !m.regex);
    if (own.length) items.push({ sep: true }, ...own.map((m) => ({ label: `Add this line to “${m.name}”…`, action: () => this.editMachine(m, { events: [...(m.events ?? []), { match: pattern, state: '' }] }) })));
    return { label: 'Track as a state', submenu: items };
  }

  /** Dialog to add or edit a state machine, with a live preview of instances, states and transitions. */
  editMachine(existing?: StateMachineDefinition, preset: Partial<StateMachineDefinition> = {}): void {
    const m: StateMachineDefinition = { name: '', ...existing, ...preset };
    const fields = [...new Set(['msg', ...this.columnsAll().map((c) => c.field).filter(Boolean) as string[]])].filter((f) => f !== 'pattern');
    const splits = this.splitFields();
    const byRules = !m.regex;
    const isCfg = !!existing && (this.store.config.stateMachines ?? []).some((x) => x.name === existing.name) && !this.runtimeMachines.some((x) => x.name === existing.name);
    const rules = (m.events ?? []).map((ev) => `${ev.match} => ${ev.state}`).join('\n');
    const body = this.dialogs.show(existing ? `State machine “${m.name}”${isCfg ? ' (from configuration – saving makes your own copy)' : ''}` : 'New state machine', `
      <div class="form">
        ${this.helpBox('state', `<p>A state machine shows <b>which state something was in, and when</b> – as coloured lanes over time, e.g. ONLINE → RECONNECTING → OFFLINE. A state lasts until a line sets a new one. With “one lane per value of host”, every host gets its own lane.</p>
          <p>Two ways to read the state: <b>rules</b> (“when a line contains this text, the state becomes X”) or a <b>value in the line</b> (e.g. <code>state=RUNNING</code>).</p>
          <p>Examples: ${this.ex('Connection rules', { name: 'connection', mode: 'rules', rules: 'connected to broker => ONLINE\npeer reset connection => RECONNECTING\ntimed out => OFFLINE' })} ${this.ex('state=VALUE in the line', { name: 'service state', mode: 'regex', regex: 'state=(\\w+)' })}</p>
          <p>Optional “allowed transitions” mark unexpected changes red (e.g. OFFLINE → ONLINE without RECONNECTING).</p>`)}
        <label>Name<input type="text" data-f="name" value="${esc(m.name)}" placeholder="e.g. uplink"><span class="fhint">Title of the lanes.</span></label>
        <label>How is the state read?<select data-f="mode">
          <option value="rules" ${byRules ? 'selected' : ''}>Lines with certain text set a state (one rule per line)</option>
          <option value="regex" ${byRules ? '' : 'selected'}>The line contains the state as a value (regex group)</option></select></label>
        <label data-only="rules">Rules – one per line: “text or regex =&gt; STATE”, first match wins<textarea data-f="rules" rows="5" spellcheck="false" placeholder="connected to broker => ONLINE&#10;peer reset connection => RECONNECTING&#10;timed out => OFFLINE">${esc(rules)}</textarea></label>
        <label data-only="regex">Regular expression – the first group (or a group named “state”) is the state<input type="text" data-f="regex" value="${esc(m.regex ?? '')}" spellcheck="false" placeholder="state=(\\w+)"></label>
        <label>Look in<select data-f="field"><option value="raw" ${m.field === 'raw' ? 'selected' : ''}>the whole line</option>${fields.map((f) => `<option value="${esc(f)}" ${(m.field ?? 'msg') === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select></label>
        <label>One lane per value of (separate instances)<select data-f="key"><option value="">– (one lane)</option>${splits.map((f) => `<option value="${esc(f)}" ${m.key === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select></label>
        <label>Allowed transitions (optional, one per line like “A -&gt; B”, “*” = any state) – others are marked red<textarea data-f="trans" rows="3" spellcheck="false" placeholder="ONLINE -> RECONNECTING&#10;RECONNECTING -> ONLINE">${esc((m.transitions ?? []).join('\n'))}</textarea></label>
        <div class="hint" data-f="test"></div>
      </div>`, this.itemFoot());
    const get = (k: string) => body.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[data-f="${k}"]`)!;
    const read = (): StateMachineDefinition => {
      const mode = get('mode').value;
      const events = get('rules').value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const i = l.lastIndexOf('=>');
        return i < 0 ? { match: l, state: '' } : { match: l.slice(0, i).trim(), state: l.slice(i + 2).trim() };
      });
      const trans = get('trans').value.split('\n').map((l) => l.replace(/\s+/g, '')).filter(Boolean);
      return {
        name: get('name').value.trim() || (mode === 'rules' ? 'states' : short(get('regex').value, 24)),
        ...(mode === 'rules' ? { events } : { regex: get('regex').value }),
        ...(get('field').value !== 'msg' ? { field: get('field').value } : {}),
        ...(get('key').value ? { key: get('key').value } : {}),
        ...(trans.length ? { transitions: trans } : {}),
        ...(m.states ? { states: m.states } : {}), ...(m.colors ? { colors: m.colors } : {}),
      };
    };
    const showMode = () => body.querySelectorAll<HTMLElement>('[data-only]').forEach((el) => { el.style.display = el.dataset.only === get('mode').value ? '' : 'none'; });
    // no complaints before the user typed anything
    let touched = false;
    body.addEventListener('input', () => { touched = true; }, true);
    body.addEventListener('change', () => { touched = true; }, true);
    const problem = (msg: string) => { const t = get('test'); t.classList.toggle('bad', touched); t.textContent = touched ? plainError(msg) : ''; };
    const test = () => {
      showMode();
      get('test').classList.remove('bad');
      try {
        const def = read();
        if (def.events?.some((ev) => !ev.state)) { problem('Every rule needs a state after “=>”, e.g. “connected => ONLINE”.'); return; }
        const cm = compileMachine(def);
        const counts = new Map<string, number>();
        for (const e of this.store.entries) { const st = stateOf(cm, e); if (st) counts.set(st.state, (counts.get(st.state) ?? 0) + 1); }
        const [r] = collectStates(this.store.entries, [cm], (e) => this.store.timeKey(e));
        const tr = r.instances.reduce((a, i) => a + i.transitions.length, 0);
        get('test').innerHTML = counts.size
          ? `${r.instances.length} ${r.instances.length === 1 ? 'lane' : 'lanes'}${def.key ? ` (${esc(r.instances.map((i) => i.key || '–').slice(0, 8).join(', '))})` : ''} · states: ${[...counts].map(([k, n]) => `<b>${esc(k)}</b> ${fmtN(n)}×`).join(', ')} · ${fmtN(tr)} transitions${r.violations ? ` · <span style="color:#ff6b6b">${fmtN(r.violations)} not allowed</span>` : ''}`
          : 'No line sets a state yet.';
      } catch (err) { problem((err as Error).message); }
    };
    for (const k of ['mode', 'field', 'key']) get(k).addEventListener('change', test);
    for (const k of ['rules', 'regex', 'trans']) get(k).addEventListener('input', test);
    test();
    this.bindHelp(body, (k, v) => { const el = get(k); if (el) el.value = v; }, test);
    // a fresh rule from the context menu: put the cursor where the state name goes
    if (preset.events?.some((ev) => !ev.state)) setTimeout(() => { const ta = get('rules') as HTMLTextAreaElement; ta.focus(); ta.selectionStart = ta.selectionEnd = ta.value.length; ta.value += ''; });
    this.bindItemFoot();
    this.dialogs.el.querySelector('[data-save]')!.addEventListener('click', () => {
      touched = true;
      const then = this.saveThen;
      const def = read();
      if (def.events?.some((ev) => !ev.state)) { problem('Every rule needs a state after “=>”, e.g. “connected => ONLINE”.'); return; }
      if (def.regex !== undefined && !def.regex.trim()) { problem('Enter a regular expression whose first group is the state, e.g. state=(\\w+).'); return; }
      try { compileMachine(def); } catch (err) { problem((err as Error).message); return; }
      if (existing && existing.name !== def.name) this.runtimeMachines = this.runtimeMachines.filter((x) => x.name !== existing.name);
      this.dialogs.dismiss();
      this.addMachine(def);
      this.revealPanel(`.smachine[data-machine="${CSS.escape(def.name)}"]`, `State machine “${esc(def.name)}” ${existing ? 'saved' : 'added'}`, 'no line sets a state yet');
      this.afterItemSaved('stateMachines', def, then);
    });
  }

  /* ---------------- items for the team configuration ---------------- */

  /** Which button of an item editor was pressed: plain Save, Copy as JSON or Save to the config file. */
  private saveThen: 'copy' | 'config' | null = null;

  /** Foot of the watch, chart and state machine editors. */
  private itemFoot(): string {
    const file = this.getAttribute('config-save');
    return '<button class="btn" data-dlg-close>Cancel</button>'
      + '<button class="btn" data-then="copy" title="Save, then copy the definition as JSON – paste it into a configuration file">Copy as JSON</button>'
      + (file ? `<button class="btn" data-then="config" title="Save, then add it to ${esc(file)} so your team gets it">Save to ${esc(file)}</button>` : '')
      + '<button class="btn on" data-save>Save</button>';
  }

  private bindItemFoot() {
    this.saveThen = null;
    this.dialogs.el.querySelectorAll<HTMLButtonElement>('[data-then]').forEach((b) => b.addEventListener('click', () => {
      this.saveThen = b.dataset.then as 'copy' | 'config';
      this.dialogs.el.querySelector<HTMLButtonElement>('[data-save]')?.click();
      this.saveThen = null;
    }));
  }

  private afterItemSaved(kind: ConfigItemKind, def: object, then: 'copy' | 'config' | null) {
    if (!then) return;
    // after the confirmation toast of the editor (charts and state machines show theirs in the next frame)
    setTimeout(() => { if (then === 'copy') void this.copyItem(kind, def); else this.saveItemToConfig(kind, def); }, 40);
  }

  /** A definition without runtime-only or empty properties, as it belongs into a configuration file. */
  private cleanItem<T extends object>(def: T): T {
    return JSON.parse(JSON.stringify(def, (_k, v) => (v === '' || v === null ? undefined : v))) as T;
  }

  /** Copy a watch, chart or state machine definition as JSON (for `watches`, `metrics`, `stateMachines`). */
  async copyItem(kind: ConfigItemKind, def: object): Promise<boolean> {
    const ok = await copyText(JSON.stringify(this.cleanItem(def), null, 2), this.shadow);
    this.toast(ok ? `Copied as JSON – paste it into <code>"${kind}": [ … ]</code> of a configuration` : 'Copying failed');
    return ok;
  }

  /**
   * Ask the host to store a watch, chart or state machine in the team configuration. Dispatches
   * `logbuch:save-config` with `{ kind, item }` (kind = the configuration key: `watches`, `metrics`, `stateMachines`);
   * VS Code writes it to `logbuch.config.json`. Without a listener nothing happens.
   */
  saveItemToConfig(kind: ConfigItemKind, def: object): void {
    this.dispatchEvent(new CustomEvent('logbuch:save-config', { detail: { kind, item: this.cleanItem(def) }, bubbles: true, composed: true }));
  }

  /** Context menu entries of a sidebar item (watch, chart, state machine). */
  /** `extra` comes first (jump, show only …), `more` after editing (add another, show hidden …); remove/hide last. */
  private itemMenu(kind: ConfigItemKind, def: { name: string }, edit: () => void, remove: () => void, fromConfig: boolean, extra: MenuItem[] = [], more: MenuItem[] = []): MenuItem[] {
    const file = this.getAttribute('config-save');
    return [
      { heading: def.name },
      ...extra,
      { label: fromConfig ? 'Edit (as your own copy)…' : 'Edit…', action: edit },
      { label: 'Copy as JSON', hint: kind, action: () => void this.copyItem(kind, def) },
      ...(file ? [{ label: `Save to ${file}`, hint: 'team', action: () => this.saveItemToConfig(kind, def) }] : []),
      ...more,
      { sep: true },
      { label: fromConfig ? 'Hide' : 'Remove', action: remove },
    ];
  }

  private sidebarItemMenu(t: HTMLElement): MenuItem[] | null {
    const wli = t.closest<HTMLElement>('li[data-wi]');
    if (wli && this.els.watches.contains(wli)) {
      const st = this.store.watchStatus()[+wli.dataset.wi!];
      if (!st) return null;
      const def = this.store.runtimeWatches.find((w) => w.name === st.name) ?? (this.store.config.watches ?? []).find((w) => w.name === st.name);
      return def ? this.watchMenu(st, def) : null;
    }
    const hid = t.closest<HTMLElement>('li[data-whid]');
    if (hid && this.els.watches.contains(hid)) {
      const name = hid.dataset.whid!;
      const def = (this.store.config.watches ?? []).find((w) => w.name === name);
      return [{ heading: `${name} (hidden)` }, { label: 'Show again', action: () => this.showHidden('watches', [name]) }, { label: 'Show all hidden watches', action: () => this.showHidden('watches') },
        ...(def ? [{ label: 'Copy as JSON', hint: 'watches', action: () => void this.copyItem('watches', def) }] : []), { label: 'Add watch…', action: () => this.editWatch() }];
    }
    for (const [kind, attr, host] of [['metrics', 'mname', this.els.mlist], ['stateMachines', 'sname', this.els.slist]] as const) {
      const li = t.closest<HTMLElement>(`[data-${attr}]`);
      if (!li || !host.contains(li)) continue;
      const name = li.dataset[attr]!;
      const metrics = kind === 'metrics';
      const own = (metrics ? this.runtimeMetrics : this.runtimeMachines) as { name: string }[];
      const def = [...own, ...((metrics ? this.store.config.metrics : this.store.config.stateMachines) ?? [])].find((m) => m.name === name);
      if (!def) return null;
      const hidden = (metrics ? this.hiddenMetrics : this.hiddenMachines).has(name);
      const edit = () => (metrics ? this.editMetric(def as MetricDefinition) : this.editMachine(def as StateMachineDefinition));
      return this.itemMenu(kind, def, edit, () => this.removeItemUI(kind, name), !own.some((m) => m.name === name),
        hidden ? [{ label: 'Show again', action: () => this.showHidden(kind, [name]) }, { sep: true }] : [],
        this.panelItems(kind)).filter((x) => !(hidden && x.label === 'Hide'));
    }
    return null;
  }

  /** After saving a chart or state machine: confirm and scroll it into view in the charts area. */
  private revealPanel(selector: string, done: string, missing: string) {
    requestAnimationFrame(() => {
      const el = this.els.panels.querySelector<HTMLElement>(selector);
      if (el && el.getClientRects().length) {
        el.scrollIntoView({ block: 'nearest' });
        el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1200);
        this.toast(done);
      } else this.toast(`${done} – ${missing}`);
    });
  }

  private zoomCallbacks() {
    return {
      onZoom: (factor: number, t: number) => this.zoomBy(factor, t),
      onPan: (fraction: number) => {
        const r = this.pendingZoom ?? this.zoom;
        if (!r) return;
        const span = r.to - r.from, d = fraction * span;
        const from = Math.max(this.fullRange.min, Math.min(this.fullRange.max - span, r.from + d));
        this.setZoom({ from, to: from + span });
      },
      onRange: (from: number, to: number) => this.setTimeRange(from, to),
      onReset: () => this.setZoom(null),
    };
  }

  private zoomBy(factor: number, t: number) {
    const { min, max } = this.fullRange;
    const r = this.pendingZoom ?? this.zoom ?? { from: min, to: max };
    const span = Math.max(5, (r.to - r.from) * factor);
    if (span >= max - min) { this.setZoom(null); return; }
    let from = t - (t - r.from) * (span / (r.to - r.from));
    from = Math.max(min, Math.min(max - span, from));
    this.setZoom({ from, to: from + span });
  }

  /**
   * Zoom timeline, charts and state lanes to a time range (null: everything) – the same as `setTimeRange`,
   * but without scrolling the table. Wheel zooming is coalesced to one update per frame.
   */
  setZoom(range: { from: number; to: number } | null): void {
    this.pendingZoom = range && range.to - range.from >= 5 ? range : null;
    if (this.zoomFrame) return;
    this.zoomFrame = requestAnimationFrame(() => {
      this.zoomFrame = 0;
      const r = this.pendingZoom;
      this.pendingZoom = undefined;
      this.setTimeRange(r?.from ?? null, r?.to ?? null, false);
    });
  }

  private renderZoombar() {
    const z = this.zoom, bar = this.els.zoombar;
    // fixed layout: [info – flexible, ellipsis] [＋][－][✕ Show all][＋ Chart][＋ State machine]; only the text changes
    let info: string, title: string;
    if (!z) {
      info = 'Zoom: drag across the timeline or a chart, or Ctrl/⌘ + wheel · double-click resets';
      title = info;
    } else {
      const secs = (z.to - z.from) / 1000;
      const span = secs < 10 ? secs.toFixed(2) : secs < 120 ? secs.toFixed(1) : String(Math.round(secs));
      info = `🔍 <b>${esc(this.formatKey(z.from))}</b> – <b>${esc(this.formatKey(z.to))}</b> (${span} s) · other lines ${this.timeMode === 'dim' ? 'dimmed' : 'hidden'}`;
      title = `${this.formatKey(z.from)} – ${this.formatKey(z.to)} (${span} s): timeline, charts and table; other lines ${this.timeMode === 'dim' ? 'dimmed' : 'hidden'}`;
    }
    bar.classList.toggle('on', !!z);
    const html = `<span class="zinfo" title="${esc(title)}">${info}</span>`
      + '<button class="ib" data-z="in" title="Zoom in (Ctrl/⌘ + wheel, or drag across a chart)">＋</button><button class="ib" data-z="out" title="Zoom out">－</button>'
      + `<button class="ib" data-z="reset" ${z ? '' : 'disabled'} title="Show everything (double-click the timeline or a chart)">✕<span class="zl"> Show all</span></button>`
      + '<button class="ib" data-z="chart" title="Chart a value over time">＋<span class="zl"> Chart</span></button><button class="ib" data-z="state" title="Show states over time">＋<span class="zl"> State machine</span></button>';
    if (bar.innerHTML !== html) bar.innerHTML = html;
  }

  private applyPanelsHeight() {
    const p = this.els.panels;
    p.classList.toggle('sized', this.panelsHeight != null);
    p.style.height = this.panelsHeight != null ? `${this.panelsHeight}px` : '';
  }

  /** Chart height: 56 px automatically; with a sized area the charts share the room left by the state lanes. */
  private chartHeight(): number {
    if (this.panelsHeight == null) return 56;
    const n = this.charts.size || this.compiledMetrics.list.length || 1;
    const lanes = this.lanes.el.classList.contains('off') ? 0 : this.lanes.el.scrollHeight;
    return Math.round(Math.max(56, Math.min(600, (this.panelsHeight - lanes - 24) / n - 27)));
  }

  /** Fields that make sense to split a chart by: origin (several sources) and facets with few values. */
  private splitFields(): string[] {
    const out: string[] = [];
    if (this.store.origins.size > 1) out.push('origin');
    for (const f of this.store.config.facets ?? []) if (f.field !== 'origin' && f.field !== 'pattern' && f.field !== 'span' && !out.includes(f.field)) out.push(f.field);
    return out;
  }

  private defaultSplit(): string | undefined {
    if (this.store.origins.size > 1) return 'origin';
    for (const f of ['host', 'node', 'hostname', 'pod', 'instance']) {
      const values = new Set<string>();
      for (const e of this.store.entries) { const v = e.fields[f]; if (v) values.add(v); if (values.size > 1) return f; }
    }
    return undefined;
  }

  /** Dialog to add or edit a chart. */
  editMetric(existing?: MetricDefinition, preset: Partial<MetricDefinition> = {}): void {
    const m: MetricDefinition = { name: '', regex: '', ...preset, ...existing };
    const fields = [...new Set(['msg', ...this.columnsAll().map((c) => c.field).filter(Boolean) as string[]])].filter((f) => f !== 'pattern');
    const splits = this.splitFields();
    const body = this.dialogs.show(existing ? `Chart “${m.name}”` : 'New chart', `
      <div class="form">
        ${this.helpBox('chart', `<p>A chart takes a <b>number from every matching line</b> and draws it over time, e.g. a temperature or a duration. The part in <b>( )</b> of the pattern is the number. Without ( ) the chart <b>counts</b> matching lines per time interval.</p>
          <p>“One line per value of” draws a separate line per host (or source …), so several devices can be compared in one chart.</p>
          <p>Examples: ${this.ex('temperature=21.4C', { name: 'temperature', regex: 'temperature=(-?\\d+(?:\\.\\d+)?)', unit: '°C' })} ${this.ex('took 312 ms', { name: 'duration', regex: 'took (\\d+) ms', unit: 'ms' })} ${this.ex('Count “HTTP 503”', { name: 'HTTP 503', regex: 'HTTP 503', unit: '' })} ${this.ex('queue=123', { name: 'queue depth', regex: 'queue=(\\d+)', unit: '' })}</p>`)}
        <label>Name<input type="text" data-f="name" value="${esc(m.name)}" placeholder="e.g. temperature"><span class="fhint">Title of the chart.</span></label>
        <label>Pattern – the part in ( ) is the number<input type="text" data-f="regex" value="${esc(m.regex)}" spellcheck="false" placeholder="e.g. temperature=(-?\\d+(?:\\.\\d+)?)   or   took (\\d+) ms"><span class="fhint"><b>(\\d+)</b> = whole number, <b>(-?\\d+(?:\\.\\d+)?)</b> = number with decimals. Without ( ): matching lines are counted. Tip: right-click a line → “Chart a number over time” writes this for you.</span></label>
        <label>Look in<select data-f="field"><option value="raw" ${m.field === 'raw' ? 'selected' : ''}>the whole line</option>${fields.map((f) => `<option value="${esc(f)}" ${(m.field ?? 'msg') === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select></label>
        <label>One line per value of<select data-f="by"><option value="">– (one line)</option>${splits.map((f) => `<option value="${esc(f)}" ${m.by === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select></label>
        <label>Unit<input type="text" data-f="unit" value="${esc(m.unit ?? '')}" placeholder="e.g. ms, °C, %"><span class="fhint">Only for display.</span></label>
        <label>Share a chart with (optional)<input type="text" data-f="chart" value="${esc(m.chart ?? '')}" placeholder="empty = own chart"><span class="fhint">Values with the same name here are drawn into one chart (use the same unit).</span></label>
        <div class="hint" data-f="test"></div>
      </div>`, this.itemFoot());
    const get = (k: string) => body.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-f="${k}"]`)!;
    const read = (): MetricDefinition => ({
      name: get('name').value.trim() || short(get('regex').value, 24), regex: get('regex').value,
      ...(get('field').value !== 'msg' ? { field: get('field').value } : {}),
      ...(get('by').value ? { by: get('by').value } : {}),
      ...(get('unit').value.trim() ? { unit: get('unit').value.trim() } : {}),
      ...(get('chart').value.trim() ? { chart: get('chart').value.trim() } : {}),
    });
    let touched = false;
    body.addEventListener('input', () => { touched = true; }, true);
    body.addEventListener('change', () => { touched = true; }, true);
    const problem = (msg: string) => { const t = get('test'); t.classList.toggle('bad', touched); t.textContent = touched ? plainError(msg) : ''; };
    const test = () => {
      get('test').classList.remove('bad');
      try {
        const def = read();
        if (!def.regex) { get('test').textContent = ''; return; }
        const series = collectMetrics(this.store.entries, [compileMetric(def)], (e) => this.store.timeKey(e));
        const n = series.reduce((a, x) => a + x.v.length, 0);
        const vals = series.flatMap((x) => x.v);
        get('test').textContent = n
          ? `${fmtN(n)} values${series.length > 1 ? ` in ${series.length} lines (${series.map((x) => x.key || '–').join(', ')})` : ''}${series[0].kind === 'value' ? `, from ${Math.min(...vals)} to ${Math.max(...vals)}` : ' (counted)'}.`
          : 'No line matches yet.';
      } catch (err) { problem((err as Error).message); }
    };
    for (const k of ['regex', 'field', 'by']) get(k).addEventListener(k === 'regex' ? 'input' : 'change', test);
    test();
    this.bindHelp(body, (k, v) => { const el = get(k); if (el) el.value = v; }, test);
    this.bindItemFoot();
    this.dialogs.el.querySelector('[data-save]')!.addEventListener('click', () => {
      touched = true;
      const then = this.saveThen;
      const def = read();
      if (!def.regex.trim()) { problem('Enter a pattern – the part in ( ) is the number, e.g. took (\\d+) ms.'); return; }
      try { compileMetric(def); } catch (err) { problem((err as Error).message); return; }
      if (existing && existing.name !== def.name) this.runtimeMetrics = this.runtimeMetrics.filter((x) => x.name !== existing.name);
      this.dialogs.dismiss();
      this.addMetric(def);
      this.revealPanel(`.chart[data-chart="${CSS.escape(def.chart ?? def.name)}"]`, `Chart “${esc(def.name)}” ${existing ? 'saved' : 'added'}`, 'no visible line matches yet');
      this.afterItemSaved('metrics', def, then);
    });
  }

  private renderTimeline(unlessSame = false) {
    this.scheduleCharts();
    if (!this.result || !this.timeline) return;
    const view = this.result.view;
    // make it visible before drawing: a hidden canvas has no size and would stay blank
    this.timeline.el.classList.toggle('off', !this.showTimeline);
    if (!this.showTimeline) { this.lastTimelineKey = null; return; }
    // nothing visible: an empty timeline over the whole log keeps its place (the layout does not jump)
    const range = this.zoom ?? (!view.length && this.store.entries.length ? { from: this.fullRange.min, to: this.fullRange.max } : undefined);
    // refresh with the same lines (e.g. a search that only highlights): nothing to redraw
    const key = { view, width: this.timeline.el.clientWidth, range: range && `${range.from}-${range.to}`, full: this.zoom ? `${this.fullRange.min}-${this.fullRange.max}` : '' };
    const last = this.lastTimelineKey;
    this.lastTimelineKey = key;
    if (unlessSame && last && last.view === key.view && last.width === key.width && last.range === key.range && last.full === key.full) return;
    this.timeline.update(view, (e) => this.store.timeKey(e), (e) => e.fields.level, range, this.zoom ? this.fullRange : undefined);
    if (this.timeline.empty) this.timeline.el.classList.add('off');
  }

  private renderProgress() {
    const bar = this.els.progress;
    bar.style.width = this.loading == null ? '0' : `${Math.round(this.loading * 100)}%`;
    this.renderStatus();
  }

  private setWrap(on: boolean) {
    this.wrap = on;
    this.rowH = on ? ROW_H_WRAP : ROW_H;
    this.els.root.classList.toggle('wrap', on);
    if (this.result) { this.renderHeader(); this.renderRows(); }
  }

  /* ---------------- column drag & resize ---------------- */

  private bindHeaderDrag(hdr: HTMLElement) {
    hdr.addEventListener('mousedown', (ev) => {
      const rz = (ev.target as HTMLElement).closest<HTMLElement>('.rz');
      if (!rz) return;
      ev.preventDefault(); ev.stopPropagation();
      const col = this.columns()[+rz.dataset.rz!];
      const key = this.colKey(col);
      const startX = ev.clientX;
      const startW = (rz.parentElement as HTMLElement).getBoundingClientRect().width;
      const mv = (e: MouseEvent) => { this.colWidths[key] = Math.max(40, Math.round(startW + e.clientX - startX)); this.renderHeader(); this.renderRows(); };
      const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); this.stateChanged(); };
      window.addEventListener('mousemove', mv);
      window.addEventListener('mouseup', up);
    });
    let dragKey: string | null = null;
    hdr.addEventListener('dragstart', (ev) => {
      const h = (ev.target as HTMLElement).closest<HTMLElement>('[data-h]');
      if (!h) return;
      dragKey = this.colKey(this.columns()[+h.dataset.h!]);
      ev.dataTransfer?.setData('text/plain', dragKey);
    });
    hdr.addEventListener('dragover', (ev) => {
      const h = (ev.target as HTMLElement).closest<HTMLElement>('[data-h]');
      if (!h || !dragKey) return;
      ev.preventDefault();
      hdr.querySelectorAll('.dragover').forEach((x) => x.classList.remove('dragover'));
      h.classList.add('dragover');
    });
    hdr.addEventListener('drop', (ev) => {
      const h = (ev.target as HTMLElement).closest<HTMLElement>('[data-h]');
      if (!h || !dragKey) return;
      ev.preventDefault();
      const target = this.colKey(this.columns()[+h.dataset.h!]);
      const order = this.columnsAll().map((c) => this.colKey(c));
      const cur = this.orderedKeys(order).filter((k) => k !== dragKey);
      cur.splice(cur.indexOf(target), 0, dragKey);
      this.colOrder = cur;
      dragKey = null;
      this.renderHeader(); this.renderRows(); this.stateChanged();
    });
    hdr.addEventListener('dragend', () => { dragKey = null; hdr.querySelectorAll('.dragover').forEach((x) => x.classList.remove('dragover')); });
  }

  private orderedKeys(keys: string[]): string[] {
    if (!this.colOrder.length) return keys;
    const known = this.colOrder.filter((k) => keys.includes(k));
    return [...known, ...keys.filter((k) => !known.includes(k))];
  }

  /** Badge and hint in the search box: does the query filter, highlight or both; dates of times without a date. */
  private renderQueryEffect(bad: boolean) {
    const { qmode, qinfo } = this.els;
    let mode = '', tip = '', info = '';
    if (this.search.query.trim() && !bad) {
      const lines: string[] = [];
      if (this.querySyntax) {
        const pq = this.parsedQuery();
        const fx = queryEffect(pq);
        for (const h of pq.hints ?? []) lines.push(`<span class="muted">ⓘ ${esc(h)}</span>`);
        mode = fx.filters && fx.highlight ? 'filter + highlight' : fx.filters ? 'filter' : 'highlight';
        if (fx.filters) lines.push(`<b>Filters</b> the lines${this.onlyMatches && fx.highlight ? ' (and “Only matches” hides lines without the free text)' : ''}.`);
        if (fx.highlight) lines.push(`<b>Highlights</b> <code>${esc(short(fx.highlight, 60))}</code>${this.onlyMatches ? ' and hides other lines (Only matches)' : ' – other lines stay (⏷ Only matches hides them)'}.`);
        if (fx.textFilters.length) lines.push(`Free text inside <code>( … )</code> or next to <code>OR</code> is a condition, not a highlight: ${fx.textFilters.map((t) => `<code>${esc(short(t, 30))}</code>`).join(', ')} – lines are kept when they contain it as the group / <code>OR</code> says.`);
        if (pq.resolvedTimes.length) {
          const why = this.queryDay?.why ?? '';
          for (const r of pq.resolvedTimes) lines.push(`<code>${esc(r.text)}</code> → ${esc(formatTimestamp(r.time, this.queryZone()).replace(/\.000(Z?)$/, '$1'))}${why ? ` (${esc(why)}; write a date to choose another day)` : ''}`);
        }
      } else {
        mode = this.onlyMatches ? 'filter' : 'highlight';
        lines.push(this.onlyMatches ? 'Only lines containing the text are shown (query syntax is off).' : 'The text is highlighted, lines are not filtered (query syntax is off).');
      }
      if (this.onlyMatches && mode === 'highlight') mode = 'filter';
      info = lines.join('<br>');
      tip = info.replace(/<[^>]+>/g, '');
    }
    if (qmode.textContent !== mode) { qmode.textContent = mode; qmode.className = `qmode${mode ? ` m-${mode.startsWith('filter') ? 'f' : 'h'}` : ''}`; }
    qmode.title = tip;
    if (qinfo.innerHTML !== info) qinfo.innerHTML = info;
  }

  private renderSearchCount() {
    const r = this.result!;
    this.els.qcnt.textContent = this.search.query ? (r.searchError || this.queryErrors.length ? 'invalid' : this.noHits ? 'no match' : r.matches.length || !this.queryTermsActive() ? `${this.matchIndex >= 0 ? this.matchIndex + 1 : 0}/${fmtN(r.matches.length)}${r.hiddenMatches ? ` +${fmtN(r.hiddenMatches)} folded` : ''}` : '') : '';
    this.els.qcnt.title = r.hiddenMatches ? `${plural(r.hiddenMatches, 'match is', 'matches are')} inside folded repeats (× n) – Enter unfolds them` : '';
    // announce the count when the search (or the current match) changed – a while after typing stops – but not
    // because live lines changed the count
    const s = this.search, sig = `${s.query}\u0000${!!s.caseSensitive}${!!s.wholeWord}${!!s.regex}${this.onlyMatches}\u0000${this.matchIndex}`;
    if (sig === this.searchSig) return;
    this.searchSig = sig;
    if (!s.query) { clearTimeout(this.announceTimer); return; }
    const text = r.searchError || this.queryErrors.length ? 'Invalid search'
      : this.noHits ? 'No match'
      : r.matches.length ? (this.matchIndex >= 0 ? `Match ${fmtN(this.matchIndex + 1)} of ${fmtN(r.matches.length)}` : plural(r.matches.length, 'match', 'matches'))
      : `${plural(r.view.length, 'line')} shown`;
    this.announce(text, this.matchIndex >= 0 ? 150 : 700);
  }

  /** Time format choices for menus (column header, ⋯ in narrow layouts). */
  private timeFormatMenu(): MenuItem[] {
    return TIME_FORMATS.map((f) => ({ label: f.label, hint: f.example || undefined, checked: f.id === this.timeFormat, action: () => { this.setTimeFormat(f.id); this.stateChanged(); } }));
  }

  private renderFormats() {
    const counts = this.result!.formatCounts;
    const slots = this.store.compiled.slots;
    const on = slots.filter((x) => x.variant !== 'off').length;
    this.els.fmtBox.style.display = this.store.config.showFormatSelector === false || slots.length < 2 ? 'none' : '';
    this.els.fmtSum.textContent = `Formats · ${on} of ${slots.length} active`;
    const fmtHtml = this.store.compiled.slots.map((s, i) => {
      const c = counts.get(s.def.id) ?? 0;
      return `<div class="fmt ${s.variant === 'off' ? 'off' : ''}" data-fid="${esc(s.def.id)}"><span class="p">${i + 1}</span>
        <span class="nm" title="${esc(s.def.name)}${s.custom ? ' · right-click: edit in studio, delete' : ''}">${esc(s.def.name)}${s.custom ? '<i>CUSTOM</i>' : ''}</span><span class="c">${c ? fmtN(c) : ''}</span>
        <span class="seg">${(['off', 'plain', 'emoji'] as const).map((v) => `<button data-var="${v}" class="${s.variant === v ? 'on' : ''}" title="${v}">${v === 'off' ? 'Off' : v === 'plain' ? 'Aa' : '😀'}</button>`).join('')}</span></div>`;
    }).join('');
    if (fmtHtml !== this.lastFmtHtml) { this.lastFmtHtml = fmtHtml; this.els.fmts.innerHTML = fmtHtml; }
  }

  private renderFacets() {
    const host = this.els.facets;
    const scroll: Record<string, number> = {};
    host.querySelectorAll<HTMLElement>('ul[data-ul]').forEach((u) => { scroll[u.dataset.ul!] = u.scrollTop; });
    const focused = (this.shadow.activeElement as HTMLElement | null)?.dataset?.fq;
    let html = '';
    for (const fr of this.result!.facets) {
      if (!fr.values.length) continue;
      // a log of one format: the Format list would have a single entry – nothing to choose, so no section
      if (fr.field === 'fmt' && fr.values.length < 2 && !this.excluded.fmt?.size && !this.included.fmt?.size) continue;
      const q = (this.facetQ[fr.field] ?? '').toLowerCase();
      const sel = fr.values.filter((v) => !this.valueOff(fr.field, v.value, v.excluded)).length;
      const seg = `<span class="seg"><button data-a="all" data-f="${esc(fr.field)}" title="Select all values">All</button><button data-a="none" data-f="${esc(fr.field)}" title="Select no value">None</button><button data-a="inv" data-f="${esc(fr.field)}" title="Invert">⇄</button>${fr.field === 'span' && this.store.spanNames.length ? '<button data-a="spans" title="Span analysis: p50/p95/max, slowest and open spans">⏱</button>' : ''}</span>`;
      // without a filter field the All/None/Invert buttons sit in the heading row
      html += `<div class="facet${this.collapsed.has(`facet:${fr.field}`) ? ' closed' : ''}">${this.secHead(`facet:${fr.field}`, `${esc(fr.label)} <span class="n">(${sel}/${fr.values.length})</span>`, fr.search ? '' : seg)}`;
      if (fr.search) html += `<div class="ctl"><input data-fq="${esc(fr.field)}" placeholder="filter – id or name" value="${esc(this.facetQ[fr.field] ?? '')}">${seg}</div>`;
      html += `<ul data-ul="${esc(fr.field)}">`;
      let shown = 0, hidden = 0;
      for (const v of fr.values) {
        if (q && !v.value.toLowerCase().includes(q) && !v.label.toLowerCase().includes(q)) continue;
        if (shown >= 300) { hidden++; continue; }
        shown++;
        let badge = '';
        if (v.badge) {
          v.badge = this.oneLevelLanguage(fr.field, v.badge);
          // same look as the table column of this field (badge setting applies everywhere)
          const look = this.badgeLook(this.columnsAll().find((c) => c.field === fr.field) ?? { field: fr.field }, v.badge);
          const css = look === 'filled' ? `background:${v.color}` : look === 'outline' ? `border-color:${v.color};color:${textOn(v.color)}` : `color:${textOn(v.color)}`;
          badge = `<span class="badge ${look}${EMOJI.test(v.badge) ? ' emo' : ''}" style="${esc(css)}">${esc(v.badge)}</span>`;
        }
        html += `<li class="${v.count ? '' : 'zero'}" data-f="${esc(fr.field)}" data-v="${esc(v.value)}" title="Click: toggle · Alt/⌘-click: only this · Right-click: more"><input type="checkbox" ${this.valueOff(fr.field, v.value, v.excluded) ? '' : 'checked'} aria-label="${esc(`${fr.label}: ${v.label} (${fmtN(v.count)})`)}">${badge}<span class="lbl">${esc(v.label)}</span><span class="c">${fmtN(v.count)}</span></li>`;
      }
      if (hidden) html += `<li class="more">+${hidden} more – use the filter</li>`;
      html += '</ul></div>';
    }
    if (html === this.lastFacetHtml) return;
    this.lastFacetHtml = html;
    // keep the filter fields themselves: caret, selection and typing (IME) survive the update
    const inputs = new Map([...host.querySelectorAll<HTMLInputElement>('input[data-fq]')].map((i) => [i.dataset.fq!, i]));
    const sel = focused ? inputs.get(focused) : undefined;
    const caret = sel ? [sel.selectionStart, sel.selectionEnd, sel.selectionDirection] as const : null;
    for (const i of inputs.values()) i.remove();
    rewrite(host, html);
    host.querySelectorAll<HTMLInputElement>('input[data-fq]').forEach((fresh) => { const old = inputs.get(fresh.dataset.fq!); if (old) fresh.replaceWith(old); });
    host.querySelectorAll<HTMLElement>('ul[data-ul]').forEach((u) => { u.scrollTop = scroll[u.dataset.ul!] ?? 0; });
    const fi = focused ? inputs.get(focused) : undefined;
    if (fi && caret) { fi.focus({ preventScroll: true }); fi.setSelectionRange(caret[0], caret[1], caret[2] ?? undefined); }
  }

  private fieldLabel(field: string) {
    if (field === 'pattern') return 'Pattern';
    return (this.store.config.facets ?? []).find((f) => f.field === field)?.label
      ?? this.columnsAll().find((c) => c.field === field)?.label ?? field;
  }

  /** Active filters as `[id, short text, full text]` (chips and reports). */
  private filterList(): [string, string, string][] {
    const out: [string, string, string][] = [];
    const chip = (id: string, text: string, title = text) => out.push([id, text, title]);
    for (const [f, set] of Object.entries(this.included)) if (set.size) chip(`inc:${f}`, `${this.fieldLabel(f)} = ${short([...set].join(', '), 28)}`);
    for (const [f, set] of Object.entries(this.excluded)) {
      if (!set.size) continue;
      // “only this value” is stored as exclusions of all others: say what is shown, not what is hidden
      const fr = this.result?.facets.find((x) => x.field === f);
      const names = new Map(fr?.values.map((v) => [v.value, v.label]) ?? []);
      const { text, title } = valueFilterLabel(this.fieldLabel(f), fr?.values.map((v) => v.value) ?? [], set, (v) => names.get(v) ?? v);
      chip(`exc:${f}`, text, title);
    }
    this.excludeText.forEach((t, i) => chip(`txt:${i}`, `without "${short(t, 26)}"`, `without "${t}"`));
    if (this.range.from) chip('from', `from line ${fmtN(this.range.from.line + 1)}`);
    if (this.range.to) chip('to', `until line ${fmtN(this.range.to.line + 1)}`);
    if (this.timeRange.from !== undefined) chip('time', `time ${this.formatKey(this.timeRange.from)} – ${this.formatKey(this.timeRange.to!)}`);
    if (this.context) chip('context', `±${this.context} context lines`);
    if (this.onlyMatches && this.search.query) chip('only', `only matches of "${short(this.search.query, 20)}"`);
    if (!this.showUnparsed) chip('unparsed', 'unparsed hidden');
    return out;
  }

  private renderChips() {
    const chips = this.filterList().map(([id, text, title]) => `<span class="chip" data-chipid="${esc(id)}" title="${esc(title)}"><span>${esc(text)}</span>${id === 'time'
      ? `<button class="tmode" data-tmode="1" title="Lines outside the time range are ${this.timeMode === 'dim' ? 'shown dimmed – click to hide them' : 'hidden – click to show them dimmed'}">${this.timeMode === 'dim' ? 'others dimmed' : 'others hidden'} ⇄</button>` : ''}<button data-chip="${esc(id)}" title="Remove">✕</button></span>`);
    const clear = chips.length ? '<button class="clear" data-clear="1">Clear filters</button>' : '';
    // time anchors are no filter, but they change every time shown: say so where filters are listed
    if (this.anchors.length) {
      const a = this.anchors[0];
      chips.push(`<span class="chip anchor" data-chipid="anchors" title="Times after an anchor show the difference to it (A or ⚓ at a time sets one)"><span>Δ from ${esc(this.store.timeText(a, this.timeZone, this.timeFormat))}${this.anchors.length > 1 ? ` +${this.anchors.length - 1}` : ''}</span><button data-chip="anchors" title="Remove time anchors">✕</button></span>`);
    }
    const html = chips.join('') + clear;
    if (this.els.chips.innerHTML !== html) this.els.chips.innerHTML = html;
  }

  private removeChip(id: string) {
    const [kind, rest] = [id.slice(0, id.indexOf(':') < 0 ? id.length : id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
    if (kind === 'inc') delete this.included[rest];
    else if (kind === 'exc') delete this.excluded[rest];
    else if (kind === 'txt') this.excludeText.splice(+rest, 1);
    else if (kind === 'from') delete this.range.from;
    else if (kind === 'to') delete this.range.to;
    else if (kind === 'time') this.timeRange = {};
    else if (kind === 'context') this.context = 0;
    else if (kind === 'anchors') { this.anchors = []; this.stateChanged(); }
    else if (kind === 'only') { this.onlyMatches = false; this.syncToggles(); }
    else if (kind === 'unparsed') { this.showUnparsed = true; this.shadow.querySelector<HTMLInputElement>('[data-k="unparsed"]')!.checked = true; }
    this.refresh();
  }

  /** The columns of the only format in the log (`formats[].columns`), else the global `columns`. */
  private columnsAll(): ColumnDefinition[] {
    const fmts = this.store.formatsPresent;
    if (fmts.size === 1) {
      const [id] = fmts;
      const own = this.store.compiled.slots.find((s) => s.def.id === id)?.def.columns;
      if (own?.length) return own;
    }
    return this.store.config.columns ?? [];
  }
  private colKey(c: ColumnDefinition) { return c.field ?? c.template ?? c.label ?? ''; }
  private columns(): ColumnDefinition[] {
    const all = this.columnsAll();
    const byKey = new Map(all.map((c) => [this.colKey(c), c]));
    const compact = this.compactColumns();
    return this.orderedKeys(all.map((c) => this.colKey(c))).map((k) => byKey.get(k)!)
      .filter((c) => !this.hiddenColumns.has(this.colKey(c)) && !this.autoHidden(c) && (!compact || compact.has(this.colKey(c))));
  }

  /**
   * Columns follow the log: a column whose fields no line has (thread, file:line for Python logging …) is left out,
   * and Format only shows when the log has more than one format. The message column always stays; columns the user
   * showed explicitly stay as well (`shownColumns`).
   */
  private autoHidden(c: ColumnDefinition): boolean {
    const key = this.colKey(c);
    if (this.shownColumns.has(key) || c.field === 'msg' || c.field === 'origin' || !this.store.entries.length) return false;
    if (c.field === 'fmt') return this.store.formatsPresent.size <= 1;
    const present = this.store.fieldsPresent;
    if (c.field) return !(c.field in VIRTUAL_COLUMN_FIELDS) && !present.has(c.field);
    const refs = [...(c.template ?? '').matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    return refs.length > 0 && !refs.some((f) => present.has(f));
  }

  /**
   * Narrow viewers (below 760 px: phones, split panes, small windows) start with time, level, message and origin,
   * so the message stays readable; Columns ▾ brings the others back. Returns the keys shown, or null when all
   * columns apply. (The `compact-columns` attribute of earlier versions is no longer needed.)
   */
  private compactColumns(): Set<string> | null {
    if (this.userColumns) return null;
    // the room of the table (the sidebar takes its share), not of the whole element
    const w = this.els?.scroller.clientWidth || this.clientWidth;
    if (!w || w >= 760) return null;
    const keep = this.columnsAll().filter((c) => c.render === 'time' || c.field === 'level' || c.field === 'msg' || c.field === 'origin').map((c) => this.colKey(c));
    return keep.length ? new Set(keep) : null;
  }

  /** Before the user changes columns in a compact pane: make what is shown the starting point. */
  private takeColumns() {
    const compact = this.compactColumns();
    if (compact) for (const c of this.columnsAll()) if (!compact.has(this.colKey(c))) this.hiddenColumns.add(this.colKey(c));
    this.userColumns = true;
  }
  private width(c: ColumnDefinition): number | string { return this.colWidths[this.colKey(c)] ?? c.width ?? '1fr'; }
  /**
   * Narrow tables (split panes, small windows): columns with a configured width shrink down to 70 % and the
   * flexible message column needs only 240 px, so more of the message stays in view. Time and level columns and
   * widths set by the user are kept.
   */
  private fitColumns(): { scale: number; flexMin: number } {
    const avail = this.els?.scroller.clientWidth ?? 0;
    let fixedDefault = 0, fixedUser = 0, flex = 0;
    for (const c of this.columns()) {
      const w = this.width(c);
      if (typeof w !== 'number') flex++;
      else if (!this.shrinks(c)) fixedUser += w;
      else fixedDefault += w;
    }
    if (!avail || !fixedDefault || fixedDefault + fixedUser + 420 * flex <= avail) return { scale: 1, flexMin: 420 };
    const flexMin = 240;
    return { scale: Math.max(0.7, Math.min(1, (avail - fixedUser - flexMin * flex) / fixedDefault)), flexMin };
  }
  private shrinks(c: ColumnDefinition): boolean {
    return this.colWidths[this.colKey(c)] == null && !['time', 'level', 'badge'].includes(c.render ?? '');
  }
  private shownWidth(c: ColumnDefinition, fit: { scale: number }): number | string {
    const w = this.width(c);
    return typeof w === 'number' && this.shrinks(c) ? Math.max(40, Math.round(w * fit.scale)) : w;
  }
  private gridCols() {
    const fit = this.fitColumns();
    return this.columns().map((c) => { const w = this.shownWidth(c, fit); return typeof w === 'number' ? `${w}px` : `minmax(${fit.flexMin}px,${w})`; }).join(' ');
  }
  private minWidth() { const fit = this.fitColumns(); return this.columns().reduce((s, c) => { const w = this.shownWidth(c, fit); return s + (typeof w === 'number' ? w : fit.flexMin); }, 0); }

  /** Header cells; rewritten only when columns, widths or order change (live refreshes keep drag and double-click working). */
  private renderHeader() {
    const { hdr, spacer } = this.els;
    const cols = this.gridCols(), minW = `${this.minWidth()}px`;
    if (hdr.style.gridTemplateColumns !== cols) hdr.style.gridTemplateColumns = cols;
    if (hdr.style.minWidth !== minW) hdr.style.minWidth = minW;
    const html = this.columns().map((c, i) => `<div role="columnheader" data-h="${i}" draggable="true" title="Drag to reorder · drag the edge to resize (double-click the edge: default width) · right-click for options" style="text-align:${c.align ?? 'left'}">${esc(c.label ?? c.field)}<span class="rz" data-rz="${i}"></span></div>`).join('');
    if (html !== this.lastHdrHtml) { this.lastHdrHtml = html; hdr.innerHTML = html; }
    spacer.style.height = `${Math.min(MAX_SCROLL_PX, (this.result?.view.length ?? 0) * this.rowH)}px`;
    if (spacer.style.minWidth !== minW) spacer.style.minWidth = minW;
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

  /** Plain text of a cell exactly as shown (used for rendering, copying and export). */
  private cellText(e: LogEntry, c: ColumnDefinition): string {
    const v = c.field ? e.fields[c.field] : undefined;
    if (c.render === 'badge') return v == null ? '' : this.store.display(e, c.field!, v);
    if (c.render === 'tag') return v ?? '';
    if (c.render === 'time') {
      const ai = this.anchorFor(e);
      if (ai >= 0 && this.anchors[ai] !== e) {
        const a = this.anchors[ai];
        const d = e.ts != null && a.ts != null ? e.ts - a.ts : e.tod != null && a.tod != null ? e.tod - a.tod : null;
        if (d != null) return `+${(d / 1000).toFixed(3)}s`;
      }
      return this.store.timeText(e, this.timeZone, this.timeFormat);
    }
    if (c.template) return fillTemplate(c.template, e.fields).replace(/^:|:$/g, '');
    if (c.mapped === false && !this.modeOf(c.field!)) return v ?? '';
    return this.store.display(e, c.field!, v, this.modeOf(c.field!));
  }

  private cell(e: LogEntry, c: ColumnDefinition, ci: number): string {
    const st = `text-align:${c.align ?? 'left'};${c.color ? `color:color-mix(in srgb,${c.color} var(--lb-colmix),black)` : ''}`;
    const v = c.field ? e.fields[c.field] : undefined;
    switch (c.render) {
      case 'badge': {
        if (v == null) return `<div role="gridcell" data-c="${ci}"></div>`;
        const m = this.store.meta(e, c.field!, v);
        const text = this.oneLevelLanguage(c.field!, m?.badge ?? v), color = m?.color ?? '#8592a6';
        const look = this.badgeLook(c, text);
        const css = look === 'filled' ? `background:${color}` : look === 'outline' ? `border-color:${color};color:${textOn(color)}` : `color:${textOn(color)}`;
        return `<div role="gridcell" data-c="${ci}"><span class="badge ${look}${EMOJI.test(text) ? ' emo' : ''}" style="${esc(css)}" title="${esc(this.store.display(e, c.field!, v))}">${esc(text)}</span></div>`;
      }
      case 'tag': {
        if (v == null) return `<div role="gridcell" data-c="${ci}"></div>`;
        const h = hue(v);
        const look = this.badgeLook(c, v, 'outline');
        const css = look === 'filled' ? `background:hsl(${h} 55% 45%);color:#fff;border-color:transparent` : look === 'plain' ? `color:hsl(${h} 70% var(--lb-tag-l));border-color:transparent;padding:0` : `color:hsl(${h} 70% var(--lb-tag-l));border-color:hsl(${h} 50% var(--lb-tag-b))`;
        return `<div role="gridcell" data-c="${ci}"><span class="tag" style="${css}" title="${esc(this.store.display(e, c.field!, v))}">${esc(v)}</span></div>`;
      }
      case 'time': {
        const ai = this.anchorFor(e);
        const txt = this.cellText(e, c);
        const isAnchor = ai >= 0 && this.anchors[ai] === e;
        const inner = isAnchor ? `<span class="anc" title="Time anchor ${ai + 1} – click to remove">${ai + 1}</span>${this.hl(txt)}` : txt.startsWith('+') && ai >= 0 ? `<span class="rel">${esc(txt)}</span>` : this.hl(txt);
        const off = this.store.timeOffset(e.fields.origin);
        const mark = off ? `<span class="toff">⇄</span>` : '';
        const handle = isAnchor || e.unparsed ? '' : '<span class="anc-h" aria-hidden="true" title="Set a time anchor here (A): later times show the difference to this line"></span>';
        const tip = off ? `Clock of ${e.fields.origin ?? 'this log'} shifted by ${formatOffset(off)} – logged: ${e.fields.time ?? ''}` : (e.fields.time ?? '');
        return `<div role="gridcell" class="ct" data-c="${ci}" title="${esc(tip)}">${mark}${inner}${handle}</div>`;
      }
      default: {
        const txt = this.cellText(e, c);
        let extra = c.field === 'msg' && e.extra ? `<span class="more-l">⤵ ${e.extra.length}</span>` : '';
        const rep = c.field === 'msg' ? this.result?.repeats.get(e.id) : undefined;
        const hits = rep?.hits ? ` – ${plural(rep.hits, 'of them matches', 'of them match')} the search (Enter steps into them)` : '';
        const repHtml = !rep ? '' : `<button class="rep${rep.expanded ? ' open' : ''}${rep.hits ? ' hits' : ''}" data-rep="${e.id}" title="${rep.expanded ? 'Collapse these lines again' : `${rep.count - 1} more lines with the same message pattern follow${hits} – click to show them`}">${rep.expanded ? '▾' : '▸'} × ${fmtN(rep.count)}${rep.hits ? `<span class="rep-hits">${fmtN(rep.hits)} 🔍</span>` : ''}</button>`;
        if (c.field === 'msg' && e.fields.duration && this.hiddenColumns.has('duration')) extra += `<span class="dur">⏱ ${esc(this.store.display(e, 'duration'))}${e.fields.span ? ` · ${esc(e.fields.span)}` : ''}</span>`;
        const cls = c.render === 'location' && txt ? ' class="cl"' : c.field === 'msg' ? ' class="msgc"' : '';
        const tip = c.render === 'location' && txt ? `${txt} – double-click to open` : txt;
        return `<div role="gridcell"${cls} data-c="${ci}" style="${st}" title="${esc(tip)}">${repHtml}${this.hl(txt)}${extra}</div>`;
      }
    }
  }

  /**
   * One visual language per view: when formats with emoji and with text badges are mixed in one log, level emoji
   * (ℹ️ ⚠️ 🛑) are shown as their text badges (INF WRN ERR) – colour and text carry the meaning.
   */
  private oneLevelLanguage(field: string, badge: string): string {
    if (field !== 'level' || !EMOJI.test(badge)) return badge;
    const key = `${this.store.changeVersion}:${this.store.formatsPresent.size}:${this.store.compiled.slots.map((s) => s.variant).join()}`;
    if (this.levelLang?.key !== key) {
      const present = this.store.compiled.slots.filter((s) => this.store.formatsPresent.has(s.def.id) && s.variant !== 'off');
      this.levelLang = { key, mixed: new Set(present.map((s) => s.variant)).size > 1 };
    }
    if (!this.levelLang.mixed) return badge;
    return this.store.compiled.levels.find((l) => l.emoji === badge)?.plain ?? badge;
  }
  private levelLang: { key: string; mixed: boolean } | null = null;

  private markOf(e: LogEntry): string | undefined {
    for (const m of this.marks) {
      if (m.field ? e.fields[m.field] === m.value : e.raw.includes(m.value)) return tint(m.color);
    }
    return undefined;
  }

  private removeMark(field: string | undefined, value: string) {
    this.marks = this.marks.filter((m) => !(m.field === field && m.value === value));
    this.renderRows(); this.stateChanged();
  }

  private addMark(field: string | undefined, value: string, color: string) {
    this.marks = [...this.marks.filter((m) => !(m.field === field && m.value === value)), { field, value, color }];
    this.renderRows(); this.stateChanged();
  }

  /** True while the user has selected text inside the table (live updates must not destroy it). */
  private tableTextSelected(): boolean {
    const sel = (this.shadow as ShadowRoot & { getSelection?: () => Selection | null }).getSelection?.() ?? document.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    const n = sel.anchorNode;
    return !!n && this.els.spacer.contains(n);
  }

  /**
   * Draw the visible rows. Row elements are kept per entry and only changed where their content changed, so
   * live updates do not swallow clicks, double-clicks or text selections on rows.
   */
  private renderRows() {
    if (!this.result) return;
    const { scroller, spacer } = this.els;
    const view = this.result.view, matches = this.result.matches;
    const vTop = this.vScrollTop();
    // scaled scroll space (very many rows): rows are placed relative to the visible part of the spacer
    const shift = vTop - scroller.scrollTop;
    const top = Math.max(0, vTop - 26);
    const start = Math.max(0, Math.floor(top / this.rowH) - 10);
    const end = Math.min(view.length, Math.ceil((top + scroller.clientHeight) / this.rowH) + 10);
    const cols = this.gridCols(), columns = this.columns();
    let mi = 0;
    while (mi < matches.length && matches[mi] < start) mi++;
    const gapMs = this.store.config.time?.gapMs ?? 2000;
    const ctxIds = this.result.contextIds;
    const next = new Map<number, HTMLElement>();
    const attr = (el: HTMLElement, name: string, v: string | null) => {
      if (v === null) { if (el.hasAttribute(name)) el.removeAttribute(name); } else if (el.getAttribute(name) !== v) el.setAttribute(name, v);
    };
    for (let i = start; i < end; i++) {
      const e = view[i];
      const isMatch = matches[mi] === i;
      if (isMatch) mi++;
      const cls = ['row', 'grid'];
      if (e.unparsed) cls.push('unparsed');
      if (ctxIds.has(e.id)) cls.push('ctxline');
      if (this.outOfRange(i)) cls.push('outrange');
      else if (this.inRange.first >= 0 && (i === this.inRange.first || i === this.inRange.last)) cls.push(i === this.inRange.first ? 'rstart' : 'rend');
      let gap: string | null = null;
      const rc = this.reconnectMarks.size ? this.reconnectMarks.get(e.id) : undefined;
      if (rc) { cls.push('gap', 'absent', 'reconn'); gap = rc; }
      else if (e.absence) { cls.push('gap', 'absent'); gap = `⚠ no “${e.absence.watch}” for ${fmtMs(e.absence.ms)}`; }
      else if (gapMs > 0 && i > 0) {
        const k = this.store.timeKey(e), pk = this.store.timeKey(view[i - 1]);
        if (k != null && pk != null && k - pk >= gapMs) { cls.push('gap'); gap = `⏸ ${k - pk >= 60000 ? fmtMs(k - pk) : `${((k - pk) / 1000).toFixed(k - pk >= 10000 ? 0 : 1)} s`}`; }
      }
      if (this.selected === e.id) cls.push('sel');
      else if (this.selection.has(e.id)) cls.push('multi');
      if (isMatch) cls.push('match');
      if (this.flashing.has(e.id)) cls.push('synced');
      const bm = this.bookmarks.get(e.id);
      const bg = this.markOf(e) ?? (e.unparsed ? '' : this.store.rowBackground(e));
      const w = this.store.watchOf(e);
      const stripes = [bm ? `inset 4px 0 0 ${colorHex(bm)}` : '', w ? `inset ${bm ? 7 : 3}px 0 0 ${w.color ?? '#f5a524'}` : ''].filter(Boolean);
      if (stripes.length && isMatch) stripes.push(`inset ${bm && w ? 10 : 7}px 0 0 var(--lb-hl)`);
      const shadow = stripes.length ? `box-shadow:${stripes.join(',')};` : '';
      const note = bm ? this.notes.get(e.id) : undefined;
      const style = `top:${i * this.rowH - shift}px;height:${this.rowH}px;grid-template-columns:${cols};${bg ? `background:${bg};` : ''}${shadow}`;
      const inner = e.unparsed ? `<div role="gridcell" aria-colspan="${columns.length}">${this.hl(e.raw) || '&nbsp;'}</div>` : columns.map((c, ci) => this.cell(e, c, ci)).join('');
      let el = this.rowEls.get(e.id);
      if (!el) { el = document.createElement('div'); el.setAttribute('role', 'row'); spacer.appendChild(el); }
      const className = cls.join(' ');
      if (el.className !== className) el.className = className;
      attr(el, 'data-i', String(i));
      attr(el, 'aria-rowindex', String(i + 2));
      attr(el, 'aria-selected', this.selection.has(e.id) || this.selected === e.id ? 'true' : 'false');
      attr(el, 'data-gap', gap);
      attr(el, 'data-note', note ? short(note.replace(/\s+/g, ' '), 60) : null);
      // what the stripes and badges at the edge say, for assistive technology
      const desc = [bm ? 'bookmarked' : '', note ? `note: ${short(note.replace(/\s+/g, ' '), 80)}` : '', isMatch ? 'search match' : '', w ? `watch ${w.name}` : '', ctxIds.has(e.id) ? 'context line' : '', gap ? (rc ? gap.replace('⟳ ', '') : e.absence ? gap.replace('⚠ ', '') : `pause of ${gap.replace('⏸ ', '')} before`) : ''].filter(Boolean).join(', ');
      attr(el, 'aria-description', desc || null);
      attr(el, 'title', note ? `📝 ${note}` : null);
      attr(el, 'style', style);
      if ((el as HTMLElement & { _h?: string })._h !== inner) { el.innerHTML = inner; (el as HTMLElement & { _h?: string })._h = inner; }
      next.set(e.id, el);
    }
    for (const [id, el] of this.rowEls) if (next.get(id) !== el) el.remove();
    // anything else in the spacer (e.g. rows of an element that was replaced) goes
    if (spacer.childElementCount !== next.size) { const keep = new Set(next.values()); for (const el of [...spacer.children]) if (!keep.has(el as HTMLElement)) el.remove(); }
    this.rowEls = next;
    attr(scroller, 'aria-rowcount', String(view.length + 1));
    this.syncActiveDescendant();
    this.renderRangeJump(Math.floor(vTop / this.rowH), Math.floor((vTop + scroller.clientHeight - 26) / this.rowH));
  }

  /* ================= selection ================= */

  /** Column of the keyboard cell cursor (← / →); -1: the whole row. */
  private activeCol = -1;
  private activeEl: HTMLElement | null = null;

  /**
   * The grid keeps the DOM focus; the selected row (or the cell under the ← / → cursor) is its active descendant,
   * so screen readers follow arrow keys, E/W, F2, Ctrl+G … Ids are only set on the active element.
   */
  private syncActiveDescendant() {
    const sc = this.els.scroller;
    const row = this.selected === null ? undefined : this.rowEls.get(this.selected);
    let el: HTMLElement | null = row ?? null;
    if (row && this.activeCol >= 0 && row.children.length) el = row.children[Math.min(this.activeCol, row.children.length - 1)] as HTMLElement;
    if (this.activeEl && this.activeEl !== el) { this.activeEl.removeAttribute('id'); this.activeEl.classList.remove('acell'); }
    this.activeEl = el;
    if (!el) { if (sc.hasAttribute('aria-activedescendant')) sc.removeAttribute('aria-activedescendant'); return; }
    const id = el === row ? `lb-row-${this.selected}` : `lb-row-${this.selected}-c${Math.min(this.activeCol, row!.children.length - 1)}`;
    if (el.id !== id) el.id = id;
    el.classList.toggle('acell', el !== row);
    if (sc.getAttribute('aria-activedescendant') !== id) sc.setAttribute('aria-activedescendant', id);
  }

  /** ← / →: move the cell cursor of the selected line (APG grid); false when there is nothing to move. */
  private moveCell(d: number): boolean {
    const row = this.selected === null ? undefined : this.rowEls.get(this.selected);
    if (!row) return false;
    const n = row.children.length;
    const next = Math.max(-1, Math.min(n - 1, (this.activeCol >= n ? n - 1 : this.activeCol) + d));
    if (next === this.activeCol && d < 0) return false; // already the whole row: ← scrolls as before
    this.activeCol = next;
    this.syncActiveDescendant();
    if (this.activeEl && this.activeEl !== row) this.activeEl.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    return true;
  }

  private clickSelect(i: number, ev: MouseEvent | KeyboardEvent) {
    const view = this.result!.view, e = view[i];
    if (ev.shiftKey && this.selAnchor !== null) {
      const a = view.findIndex((x) => x.id === this.selAnchor);
      const [lo, hi] = a < 0 ? [i, i] : a < i ? [a, i] : [i, a];
      if (!(ev.ctrlKey || ev.metaKey)) this.selection.clear();
      for (let k = lo; k <= hi; k++) this.selection.add(view[k].id);
    } else if (ev.ctrlKey || ev.metaKey) {
      this.selection.has(e.id) ? this.selection.delete(e.id) : this.selection.add(e.id);
      this.selAnchor = e.id;
    } else {
      this.selection = new Set([e.id]);
      this.selAnchor = e.id;
    }
    this.selected = e.id;
    this.renderRows();
    this.renderDetail(e);
    this.renderStatus();
    this.dispatchEvent(new CustomEvent('logbuch:select', { detail: { entry: e, selection: [...this.selection] }, bubbles: true, composed: true }));
  }

  private selectEntry(e: LogEntry) {
    const i = this.result!.view.indexOf(e);
    if (i < 0) return;
    this.selection = new Set([e.id]); this.selAnchor = e.id; this.selected = e.id;
    this.scrollToIndex(i);
    this.renderDetail(e);
    this.renderStatus();
  }

  private moveSelection(delta: number, extend: boolean) {
    const view = this.result!.view;
    if (!view.length) return;
    let i = this.selected === null ? -1 : view.findIndex((x) => x.id === this.selected);
    i = i < 0 ? (delta > 0 ? 0 : view.length - 1) : Math.max(0, Math.min(view.length - 1, i + delta));
    this.follow = false; this.syncFollow();
    if (extend) this.clickSelect(i, { shiftKey: true } as KeyboardEvent);
    else this.clickSelect(i, {} as KeyboardEvent);
    this.scrollToIndex(i);
  }

  private entriesFor(scope: ExportScope, minutes = 15): LogEntry[] {
    if (scope === 'all') return this.store.entries;
    if (scope === 'selected') return this.store.entries.filter((e) => this.selection.has(e.id));
    const view = this.result?.view ?? [];
    if (scope === 'range') {
      const { from, to } = this.timeRange;
      if (from === undefined || to === undefined) return view;
      return view.filter((e) => { const k = this.store.timeKey(e); return k != null && k >= from && k <= to; });
    }
    if (scope === 'last') {
      let end: number | null = null;
      for (let i = view.length - 1; i >= 0 && end == null; i--) end = this.store.timeKey(view[i]);
      if (end == null) return view;
      const start = end - minutes * 60_000;
      return view.filter((e) => { const k = this.store.timeKey(e); return k != null && k >= start; });
    }
    if (scope === 'since') {
      const i = this.selected === null ? -1 : view.findIndex((e) => e.id === this.selected);
      return i < 0 ? [] : view.slice(i);
    }
    return view;
  }

  private targetEntries(e: LogEntry): LogEntry[] {
    return this.selection.size > 1 && this.selection.has(e.id) ? this.entriesFor('selected') : [e];
  }

  private asShown(entries: LogEntry[], header = false): string {
    const cols = this.columns();
    const rows = entries.map((e) => (e.unparsed ? e.raw : cols.map((c) => this.cellText(e, c).replace(/[\t\n]/g, ' ')).join('\t')));
    return (header ? cols.map((c) => c.label ?? c.field ?? '').join('\t') + '\n' : '') + rows.join('\n') + '\n';
  }

  private asJson(entries: LogEntry[]): string {
    return JSON.stringify(entries.map((e) => (e.unparsed ? { raw: e.raw } : { format: e.format!.id, ...e.fields, ...(e.ts != null ? { timestamp: new Date(e.ts).toISOString() } : {}), raw: e.raw })), null, 2);
  }

  /* ================= actions ================= */

  private async copy(text: string, what: string) {
    const ok = await copyText(text, this.els.root);
    this.toast(ok ? `Copied ${what}` : 'Copy failed – the browser blocked clipboard access', { err: !ok });
  }

  private toggleAnchor(e: LogEntry) {
    const k = this.anchors.indexOf(e);
    k >= 0 ? this.anchors.splice(k, 1) : this.anchors.push(e);
    this.anchors.sort((a, b) => a.id - b.id);
    this.renderRows(); this.renderStatus(); this.renderChips(); this.stateChanged();
  }

  private toggleBookmark(entries: LogEntry[]) {
    const allSet = entries.every((e) => this.bookmarks.has(e.id));
    const notes = allSet ? entries.filter((e) => this.notes.has(e.id)).length : 0;
    const before = notes ? this.marksSnapshot() : null;
    for (const e of entries) if (allSet) { this.bookmarks.delete(e.id); this.notes.delete(e.id); } else if (!this.bookmarks.has(e.id)) this.bookmarks.set(e.id, DEFAULT_BOOKMARK);
    this.bookmarksChanged();
    // a note is work: removing it by a key press can be undone
    if (before) this.toast(`Bookmark and ${plural(notes, 'note')} removed`, { undo: () => this.restoreMarks({ ...before, anchors: [], range: {}, buffer: [] }) });
  }

  private setBookmark(entries: LogEntry[], color: string | null) {
    for (const e of entries) if (color) this.bookmarks.set(e.id, color); else { this.bookmarks.delete(e.id); this.notes.delete(e.id); }
    this.bookmarksChanged();
  }

  private bookmarksChanged() {
    this.renderRows(); this.renderStatus(); this.renderBookmarks(); this.stateChanged();
    if (this.lastDetail) this.renderDetail(this.lastDetail, true);
  }

  /** Attach, change or (with an empty text) remove the note of a line. The line is bookmarked as well. */
  setNote(e: LogEntry, text: string | null): void {
    const t = text?.trim();
    if (t) { this.notes.set(e.id, t); if (!this.bookmarks.has(e.id)) this.bookmarks.set(e.id, DEFAULT_BOOKMARK); }
    else this.notes.delete(e.id);
    this.bookmarksChanged();
  }

  private async editNote(e: LogEntry) {
    const text = await this.dialogs.ask(this.notes.has(e.id) ? 'Edit note' : 'Add note', `Note for line ${fmtN(e.line + 1)} (bookmarks the line; Ctrl+Enter saves)`, this.notes.get(e.id) ?? '', { multiline: true });
    if (text === null) return;
    this.setNote(e, text);
  }

  /** Header of a collapsible sidebar section. */
  private secHead(id: string, title: string, buttons = ''): string {
    const closed = this.collapsed.has(id);
    return `<h4 data-sec="${esc(id)}" title="Click to ${closed ? 'expand' : 'collapse'}"><button class="sec-t" aria-expanded="${!closed}"><span class="car" aria-hidden="true">${closed ? '▸' : '▾'}</span>${title}</button><span style="flex:1"></span>${buttons}</h4>`;
  }

  private toggleSection(id: string) {
    if (this.collapsed.has(id)) this.collapsed.delete(id); else this.collapsed.add(id);
    this.lastFacetHtml = '';
    this.renderWatches(); this.renderMetricList(); this.renderMachineList(); this.renderBookmarks(); this.renderFacets();
    this.stateChanged();
  }

  /** Sidebar list of charts: add, edit, hide or remove. */
  private renderMetricList() {
    const host = this.els.mlist;
    if (!host) return;
    const own = new Set(this.runtimeMetrics.map((m) => m.name));
    const list = [...(this.store.config.metrics ?? []).map((m) => ({ m, cfg: !own.has(m.name), hidden: this.hiddenMetrics.has(m.name) && !own.has(m.name) })), ...this.runtimeMetrics.map((m) => ({ m, cfg: false, hidden: false }))]
      .filter((x, i, a) => a.findIndex((y) => y.m.name === x.m.name && !y.hidden) === i || x.hidden);
    const head = this.secHead('charts', `Charts <span class="n">(${list.filter((x) => !x.hidden).length})</span>`, '<button class="ib" data-madd title="Chart a number from the log over time">+ Add</button>');
    if (!list.length) { if (host.innerHTML) host.innerHTML = ''; return; }
    const body = list.length
      ? `<ul class="wl ml">${list.map(({ m, cfg, hidden }) => `<li class="${hidden ? 'off' : ''}" data-mname="${esc(m.name)}" title="${esc(`${m.field ? `${m.field}: ` : ''}/${m.regex}/${m.by ? ` · one line per ${m.by}` : ''}${cfg ? ' · from configuration' : ''}`)}"><span class="lbl">📈 ${esc(m.name)}${m.unit ? ` <span class="n">(${esc(m.unit)})</span>` : ''}</span>`
        + `<span class="wb">${hidden ? '<button data-ma="show" title="Show again">👁</button>' : `<button data-ma="edit" title="Edit">✎</button><button data-ma="del" title="${cfg ? 'Hide (from configuration)' : 'Remove'}">✕</button>`}</span></li>`).join('')}</ul>`
      : '<div class="sec-empty">Numbers from log lines over time, e.g. temperature or durations. Right-click a line → “Chart a number over time”.</div>';
    rewrite(host, `<div class="facet${this.collapsed.has('charts') ? ' closed' : ''}">${head}${body}</div>`);
  }

  /** Sidebar list of state machines: add, edit, hide or remove. */
  private renderMachineList() {
    const host = this.els.slist;
    if (!host) return;
    const own = new Set(this.runtimeMachines.map((m) => m.name));
    const list = [...(this.store.config.stateMachines ?? []).filter((m) => !own.has(m.name)).map((m) => ({ m, cfg: true, hidden: this.hiddenMachines.has(m.name) })), ...this.runtimeMachines.map((m) => ({ m, cfg: false, hidden: false }))];
    const head = this.secHead('states', `State machines <span class="n">(${list.filter((x) => !x.hidden).length})</span>`, '<button class="ib" data-sadd title="Show states (e.g. ONLINE / OFFLINE) as lanes over time">+ Add</button>');
    if (!list.length) { if (host.innerHTML) host.innerHTML = ''; return; }
    const body = list.length
      ? `<ul class="wl ml">${list.map(({ m, cfg, hidden }) => `<li class="${hidden ? 'off' : ''}" data-sname="${esc(m.name)}" title="${esc(`${m.regex ? `/${m.regex}/` : `${m.events?.length ?? 0} rules`}${m.key ? ` · one lane per ${m.key}` : ''}${cfg ? ' · from configuration' : ''}`)}"><span class="lbl">🚦 ${esc(m.name)}</span>`
        + `<span class="wb">${hidden ? '<button data-sa2="show" title="Show again">👁</button>' : `<button data-sa2="edit" title="Edit">✎</button><button data-sa2="del" title="${cfg ? 'Hide (from configuration)' : 'Remove'}">✕</button>`}</span></li>`).join('')}</ul>`
      : '<div class="sec-empty">States over time, e.g. ONLINE → OFFLINE per host, read from log lines. Right-click a line → “Track as a state”.</div>';
    rewrite(host, `<div class="facet${this.collapsed.has('states') ? ' closed' : ''}">${head}${body}</div>`);
  }

  /**
   * Collapsible “How does this work?” box for dialogs; remembers open/closed per dialog. Examples are buttons
   * with `data-ex` (JSON of field values) that fill the form.
   */
  private helpBox(id: string, html: string): string {
    let open = true;
    try { open = localStorage.getItem(`logbuch:help:${id}`) !== 'closed'; } catch { /* storage unavailable */ }
    return `<details class="dhelp" data-help="${esc(id)}" ${open ? 'open' : ''}><summary>How does this work?</summary><div class="dhelp-b">${html}</div></details>`;
  }

  /** Wire help box toggling and example buttons of the open dialog; `fill` sets one field. */
  private bindHelp(body: HTMLElement, fill: (field: string, value: string) => void, after: () => void) {
    const d = body.querySelector<HTMLDetailsElement>('details[data-help]');
    d?.addEventListener('toggle', () => { try { localStorage.setItem(`logbuch:help:${d.dataset.help}`, d.open ? 'open' : 'closed'); } catch { /* ignore */ } });
    body.querySelectorAll<HTMLElement>('[data-ex]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.preventDefault();
      const values = JSON.parse(b.dataset.ex!) as Record<string, string>;
      for (const [k, v] of Object.entries(values)) fill(k, v);
      this.dialogs.markDirty();
      after();
    }));
  }

  private ex(label: string, values: Record<string, string>): string {
    return `<button class="ex" data-ex="${esc(JSON.stringify(values))}" title="Fill the form with this example">${esc(label)}</button>`;
  }

  private renderBookmarks() {
    const host = this.els.bmarks;
    if (!host) return;
    const list = this.store.entries.filter((e) => this.bookmarks.has(e.id));
    if (!list.length) { host.innerHTML = ''; return; }
    const shown = list.slice(0, 300);
    rewrite(host, `<div class="facet${this.collapsed.has('bookmarks') ? ' closed' : ''}">${this.secHead('bookmarks', `Bookmarks <span class="n">(${list.length})</span>`, '<button class="ib" data-bexport title="Report with notes and bookmarks">Report…</button>')}<ul class="wl bl">${shown.map((e) => {
      const note = this.notes.get(e.id), msg = e.unparsed ? e.raw : (e.fields.msg ?? e.raw);
      return `<li data-bid="${e.id}" tabindex="0" role="button" title="${esc(note ? `📝 ${note}\n\n` : '')}${esc(short(e.raw, 300))}"><i class="wdot" style="background:${colorHex(this.bookmarks.get(e.id)!)}"></i><span class="lbl">${note ? `📝 ${esc(short(note, 60))}` : esc(short(msg, 60))}</span><span class="c">#${fmtN(e.line + 1)}</span></li>`;
    }).join('')}${list.length > shown.length ? `<li class="more">… ${fmtN(list.length - shown.length)} more</li>` : ''}</ul></div>`);
  }

  /** Select and show a line by its 0-based line number; clears filters if they hide it. */
  revealLine(line: number): LogEntry | null {
    const e = this.store.entries.find((x) => x.line === line);
    if (!e) return null;
    const i = this.result?.view.indexOf(e) ?? -1;
    if (i < 0) { this.showInContext(e); return e; }
    this.follow = false; this.syncFollow();
    this.clickSelect(i, {} as MouseEvent);
    this.scrollToIndex(i);
    return e;
  }

  /** "Chart a number" submenu: one entry per number found in the message. */
  private chartMenu(e: LogEntry): MenuItem {
    const text = e.unparsed ? e.raw.split('\n')[0] : e.fields.msg ?? '';
    const sugg = suggestMetrics(text).slice(0, 8);
    const by = this.defaultSplit();
    return {
      label: 'Chart a number over time', submenu: [
        ...sugg.map((s) => ({ label: `${s.name}  (${s.value}${s.unit ?? ''})`, action: () => this.editMetric(undefined, { name: s.name, regex: s.regex, unit: s.unit, by, ...(e.unparsed ? { field: 'raw' } : {}) }) })),
        ...(sugg.length ? [{ sep: true } as MenuItem] : []),
        { label: 'Count lines like this…', action: () => this.editMetric(undefined, { name: short(text, 20), regex: text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\d+/g, '\\d+'), by }) },
        { label: 'Custom chart…', action: () => this.editMetric(undefined, { by }) },
      ],
    };
  }

  /** Submenu with colour swatches; `current` is checked, `onPick(null)` removes. */
  private colorMenu(label: string, current: string | undefined, onPick: (color: string | null) => void, removeLabel: string, hint?: string): MenuItem {
    return {
      label, hint, submenu: [
        ...COLORS.map(([name, hex]) => ({ label: name[0].toUpperCase() + name.slice(1), swatch: hex, checked: current === name, action: () => onPick(name) })),
        { sep: true },
        { label: removeLabel, disabled: !current, action: () => onPick(null) },
      ],
    };
  }

  private jumpBookmark(dir: 1 | -1) {
    const view = this.result!.view;
    if (!this.bookmarks.size) { this.toast('No bookmarks – press M or use the context menu to add one'); return; }
    const cur = this.selected === null ? (dir > 0 ? -1 : view.length) : view.findIndex((x) => x.id === this.selected);
    for (let k = 1; k <= view.length; k++) {
      const i = (cur + dir * k + view.length * 2) % view.length;
      if (this.bookmarks.has(view[i].id)) { this.follow = false; this.syncFollow(); this.clickSelect(i, {} as MouseEvent); this.scrollToIndex(i); return; }
    }
    const why = this.hiddenBy();
    this.toast(`No bookmarked line is visible${why ? ` – hidden by ${esc(why)}` : ' with the current filters'}`, { undo: undefined });
  }

  private nextMatch(dir: 1 | -1) {
    if (this.searchTimer) this.refresh();
    let m = this.result?.matches;
    if (!m?.length) return;
    const view = this.result!.view;
    const selI = this.selected === null ? -1 : view.findIndex((x) => x.id === this.selected);
    if (selI >= 0 && (this.matchIndex < 0 || m[this.matchIndex] !== selI)) {
      // the user moved away from the last match: continue from the selected line (as in less, vim and lnav)
      let k = -1;
      if (dir > 0) k = m.findIndex((x) => x > selI);
      else for (let j = m.length - 1; j >= 0; j--) if (m[j] < selI) { k = j; break; }
      this.matchIndex = k >= 0 ? k : dir > 0 ? 0 : m.length - 1;
    } else this.matchIndex = dir < 0 ? (this.matchIndex <= 0 ? m.length - 1 : this.matchIndex - 1) : (this.matchIndex + 1) % m.length;
    let i = m[this.matchIndex];
    // a folded run that hides matches: unfold it and step to its first (backwards: last) match
    const head = this.result!.view[i];
    const rep = this.result!.repeats.get(head.id);
    if (rep?.hits && !rep.expanded) {
      this.expandedRuns.add(head.id);
      this.refresh();
      m = this.result!.matches;
      const at = this.result!.view.indexOf(head);
      let k = m.findIndex((x) => x >= at);
      if (dir < 0) { const endAt = at + rep.count; for (let j = m.length - 1; j >= 0; j--) if (m[j] < endAt) { k = j; break; } }
      if (k < 0) return;
      this.matchIndex = k;
      i = m[k];
    }
    this.follow = false; this.syncFollow();
    this.clickSelect(i, {} as MouseEvent);
    this.scrollToIndex(i);
    this.renderSearchCount();
  }

  /** Destructive actions live in their own submenu, away from the harmless ones; both can be undone from the toast. */
  private removeMenu(e: LogEntry | undefined): MenuItem {
    const older = e ? this.store.entries.indexOf(e) : -1;
    return {
      label: 'Remove lines', submenu: [
        { label: older > 0 ? `Remove ${fmtN(older)} lines before ${e === undefined ? 'the selection' : `line ${fmtN(e.line + 1)}`}` : 'Remove lines before the selected line', disabled: !e || older <= 0, action: () => e && this.removeOlder(e) },
        { label: `Clear log (${fmtN(this.store.entries.length)} lines)`, disabled: !this.store.entries.length, action: () => this.clearWithUndo() },
      ],
    };
  }

  private removeOlder(e: LogEntry) {
    const idx = this.store.entries.indexOf(e);
    if (idx <= 0) { this.toast('Nothing to remove'); return; }
    const removed = this.store.entries.slice(0, idx), marks = this.marksSnapshot();
    this.store.removeBefore(e);
    this.anchors = this.anchors.filter((a) => a.id >= e.id);
    if (this.range.from && this.range.from.id < e.id) delete this.range.from;
    this.refresh();
    this.toast(`Removed ${plural(removed.length, 'older line')}`, { undo: () => { this.store.restore(removed); this.restoreMarks({ ...marks, buffer: [] }); this.refresh(); } });
  }

  private openSource(e: LogEntry) {
    const detail: OpenSourceDetail = { file: e.fields.file, line: e.fields.line ? +e.fields.line : undefined, entry: e };
    this.dispatchEvent(new CustomEvent('logbuch:open-source', { detail, bubbles: true, composed: true }));
  }

  /** Short message at the bottom. With `undo`, it carries an Undo button (also Ctrl/⌘+Z) and stays longer. */
  /** Put the focus into the search box (and select its text). */
  focusSearch(): void { const q = this.els.q as HTMLInputElement; q.focus(); q.select(); }

  /** Whether new lines keep the end of the log in view. */
  get following(): boolean { return this.follow; }

  /** Follow the end of the log (tail) or stop following; without an argument it toggles. */
  setFollow(on = !this.follow): void { this.follow = on; this.syncFollow(); if (on) this.toEnd(); }

  /** The report dialog (Markdown or interactive HTML). */
  showReportDialog(): void { this.reportDialog(); }

  /** Show a short message in the viewer (plain text). */
  showMessage(text: string, ms?: number): void { this.toast(esc(text), { ms }); }

  private toast(html: string, opts: { undo?: () => void; ms?: number; err?: boolean } = {}) {
    const t = this.els.toast;
    t.innerHTML = html + (opts.undo ? ' <button class="lnk" data-undo title="Undo (Ctrl/⌘+Z)">Undo</button>' : '');
    t.classList.add('on');
    t.classList.toggle('err', !!opts.err);
    if (opts.err && opts.ms === undefined) opts = { ...opts, ms: 8000 };
    t.classList.toggle('act', !!opts.undo);
    this.toastUndo = opts.undo ?? null;
    clearTimeout(this.toastTimer);
    // an Undo toast stays while the pointer or the keyboard is on it
    const hide = () => { if (opts.undo && t.matches(':hover, :focus-within')) { this.toastTimer = setTimeout(hide, 2000); return; } t.classList.remove('on', 'act'); this.toastUndo = null; };
    this.toastTimer = setTimeout(hide, opts.ms ?? (opts.undo ? 15_000 : 2600));
  }

  /* ================= announcements (screen readers) ================= */

  private announceTimer: ReturnType<typeof setTimeout> | undefined;
  private lastAnnounced = '';
  /** What renderStatus announced last: connection state, loading, dropped lines. */
  private statusSig = { conn: '', loading: false, dropped: false };
  /** Search, options and match position of the last announced match count (live lines alone never announce). */
  private searchSig = '';

  /** Say `text` through the polite live region; `delay` coalesces quick changes (only the last one is spoken). */
  private announce(text: string, delay = 0) {
    clearTimeout(this.announceTimer);
    const say = () => {
      const el = this.els?.announce;
      if (!el) return;
      // the same text twice in a row is only re-read when it is a new message (clear first, then set)
      if (text === this.lastAnnounced) el.textContent = '';
      this.lastAnnounced = text;
      el.textContent = text;
    };
    if (delay) this.announceTimer = setTimeout(say, delay); else say();
  }

  /** Transitions of the status bar worth hearing (the bar itself is not a live region – it changes constantly). */
  private announceStatus() {
    const s = this.store, sig = this.statusSig;
    const conn = this.sourceStatus ?? '';
    if (conn !== sig.conn) {
      const words: Record<string, string> = { connecting: 'Connecting to the live source…', open: 'Live source connected', error: `Live source error${this.sourceDetail ? `: ${this.sourceDetail}` : ''}`, closed: 'Live source disconnected' };
      if (sig.conn || conn !== 'closed') if (words[conn]) this.announce(words[conn]);
      sig.conn = conn;
    }
    const loading = this.loading != null;
    if (loading !== sig.loading) { this.announce(loading ? 'Loading…' : `Loaded ${fmtN(this.result?.total ?? 0)} lines`, 300); sig.loading = loading; }
    const dropped = s.dropped > 0;
    if (dropped !== sig.dropped) { if (dropped) this.announce(`Line limit of ${fmtN(s.maxLines)} reached: the oldest lines are dropped`); sig.dropped = dropped; }
  }

  private runUndo(): boolean {
    const u = this.toastUndo;
    if (!u) return false;
    this.toastUndo = null;
    clearTimeout(this.toastTimer);
    this.els.toast.classList.remove('on', 'act');
    u();
    return true;
  }

  /** Bookmarks, notes, anchors and the line range – what clearing the log or removing lines discards. */
  private marksSnapshot() {
    return { bookmarks: new Map(this.bookmarks), notes: new Map(this.notes), anchors: [...this.anchors], range: { ...this.range }, buffer: [...this.pausedBuffer] };
  }

  private restoreMarks(m: ReturnType<LogbuchViewer['marksSnapshot']>) {
    for (const [k, v] of m.bookmarks) this.bookmarks.set(k, v);
    for (const [k, v] of m.notes) this.notes.set(k, v);
    this.anchors = [...new Set([...m.anchors, ...this.anchors])].sort((a, b) => a.id - b.id);
    if (!this.range.from && m.range.from) this.range.from = m.range.from;
    if (!this.range.to && m.range.to) this.range.to = m.range.to;
    if (m.buffer.length) this.pausedBuffer = [...m.buffer, ...this.pausedBuffer];
    this.bookmarksChanged();
  }

  /** Clear the log; Undo in the toast puts the lines (and their bookmarks) back. */
  private clearWithUndo() {
    const removed = this.store.entries.slice();
    if (!removed.length) { this.clear(); return; }
    const marks = this.marksSnapshot();
    this.clear();
    this.toast(`Log cleared (${fmtN(removed.length)} lines)`, { undo: () => { this.store.restore(removed); this.restoreMarks(marks); this.refresh(); this.toast('Lines restored'); } });
  }

  private clearBookmarks() {
    const marks = this.marksSnapshot();
    const n = this.bookmarks.size;
    this.bookmarks.clear(); this.notes.clear(); this.bookmarksChanged();
    this.toast(`Removed ${plural(n, 'bookmark')}${marks.notes.size ? ` and ${plural(marks.notes.size, 'note')}` : ''}`, { undo: () => this.restoreMarks({ ...marks, anchors: [], range: {}, buffer: [] }) });
  }

  /** Everything that decides which lines are visible (for Undo of “Show in context”). */
  private filterSnapshot() {
    return {
      excluded: Object.fromEntries(Object.entries(this.excluded).map(([k, v]) => [k, new Set(v)])),
      included: Object.fromEntries(Object.entries(this.included).map(([k, v]) => [k, new Set(v)])),
      excludeText: [...this.excludeText], range: { ...this.range }, timeRange: { ...this.timeRange },
      onlyMatches: this.onlyMatches, showUnparsed: this.showUnparsed, query: this.search.query,
    };
  }

  private restoreFilters(f: ReturnType<LogbuchViewer['filterSnapshot']>) {
    Object.assign(this, { excluded: f.excluded, included: f.included, excludeText: f.excludeText, range: f.range, timeRange: f.timeRange, onlyMatches: f.onlyMatches, showUnparsed: f.showUnparsed });
    this.search.query = f.query;
    (this.els.q as HTMLInputElement).value = f.query;
    this.shadow.querySelector<HTMLInputElement>('[data-k="unparsed"]')!.checked = f.showUnparsed;
    this.syncToggles();
    this.refresh();
    const e = this.store.entries.find((x) => x.id === this.selected);
    const i = e ? this.result!.view.indexOf(e) : -1;
    if (i >= 0) this.scrollToIndex(i);
  }

  /* ================= menus ================= */

  /** `returnTo`: where the keyboard focus goes when the menu closes (default: the table). */
  private openMenu(items: MenuItem[], at: HTMLElement | { x: number; y: number }, returnTo: HTMLElement | null = null) {
    this.menuItems = cleanMenu(items);
    this.closeSub();
    this.menuReturn = returnTo;
    this.setMenuInvoker(at instanceof HTMLElement && at.hasAttribute('aria-haspopup') ? at : null);
    const ctx = this.els.ctx;
    ctx.innerHTML = menuHtml(this.menuItems);
    ctx.classList.add('on');
    // coordinates relative to the component (works the same in every browser, also inside contain:strict)
    const host = this.els.root.getBoundingClientRect();
    ctx.style.maxHeight = '';
    const w = ctx.offsetWidth, h = ctx.offsetHeight;
    let x: number, top: number, bottom: number;
    if (at instanceof HTMLElement) {
      // below its button, right edges aligned (left edges when the button is in the left half)
      const r = at.getBoundingClientRect();
      x = r.left - host.left < host.width / 2 ? r.left : r.right - w;
      top = r.bottom + 4; bottom = r.top - 4;
    } else { x = at.x; top = at.y; bottom = at.y; }
    x -= host.left; top -= host.top; bottom -= host.top;
    x = Math.max(4, Math.min(x, host.width - w - 4));
    // open downwards when it fits or there is more room below; otherwise upwards; scroll inside when needed
    const below = host.height - 4 - top, above = bottom - 4;
    const down = h <= below || below >= above;
    const room = Math.max(80, down ? below : above);
    ctx.style.maxHeight = `${room}px`;
    const y = down ? top : bottom - Math.min(h, room);
    ctx.style.left = `${x}px`; ctx.style.top = `${Math.max(4, y)}px`;
    this.menuOpenedAt = performance.now();
    ctx.querySelector<HTMLButtonElement>('.mi:not([disabled])')?.focus({ preventScroll: true });
  }

  private closeMenu() {
    if (!this.els) return;
    const a = this.shadow.activeElement;
    const had = !!a && this.inMenu(a);
    this.els.ctx.classList.remove('on'); this.closeSub();
    this.setMenuInvoker(null);
    const back = this.menuReturn;
    this.menuReturn = null;
    if (had) (back?.isConnected && back.getClientRects().length ? back : this.els.scroller).focus({ preventScroll: true }); // keyboard back where it was, or on the table
  }

  /** The menu button whose menu is open (aria-expanded follows the menu). */
  private menuInvoker: HTMLElement | null = null;
  private setMenuInvoker(b: HTMLElement | null) {
    if (this.menuInvoker && this.menuInvoker !== b) this.menuInvoker.setAttribute('aria-expanded', 'false');
    this.menuInvoker = b;
    b?.setAttribute('aria-expanded', 'true');
  }

  /** Open submenus, level 1 first (level 0 is the menu itself); each remembers the item it belongs to. */
  private subMenus: { el: HTMLElement; items: MenuItem[]; anchor: HTMLElement }[] = [];

  /** Is the node inside the menu or one of its submenus? */
  private inMenu(n: Node | null): boolean {
    if (!n || !this.els) return false;
    return this.els.ctx.contains(n) || this.els.ctx2.contains(n) || this.subMenus.some((m) => m.el.contains(n));
  }

  /** Level of a menu element: 0 for the menu, 1… for submenus, -1 for none. */
  private menuLevel(el: HTMLElement | null): number {
    if (!el) return -1;
    if (this.els.ctx.contains(el)) return 0;
    const i = this.subMenus.findIndex((m) => m.el.contains(el));
    return i < 0 ? -1 : i + 1;
  }

  private itemsAt(level: number): MenuItem[] { return level === 0 ? this.menuItems : this.subMenus[level - 1]?.items ?? []; }

  /** Click and hover handling of a menu element (the menu, or a submenu of any level). */
  private wireMenu(menu: HTMLElement) {
    menu.addEventListener('click', (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('.mi');
      if (!b || b.disabled) return;
      const item = this.itemsAt(this.menuLevel(menu))[+b.dataset.mi!];
      if (item?.submenu) { this.openSub(b, item.submenu); return; }
      this.closeMenu();
      item?.action?.();
    });
    menu.addEventListener('mouseover', (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('.mi');
      if (!b) return;
      const level = this.menuLevel(menu);
      const item = this.itemsAt(level)[+b.dataset.mi!];
      if (item?.submenu && !b.disabled) this.openSub(b, item.submenu);
      else if (!b.classList.contains('open')) this.closeSub(level);
    });
  }

  /** Close the submenus deeper than `level` (0: all of them). */
  private closeSub(level = 0) {
    if (!this.els) return;
    while (this.subMenus.length > level) {
      const m = this.subMenus.pop()!;
      m.el.classList.remove('on');
      m.anchor.classList.remove('open');
      m.anchor.setAttribute('aria-expanded', 'false');
      if (m.el !== this.els.ctx2) m.el.remove();
    }
    if (!level) this.els.ctx.querySelectorAll('.mi.open').forEach((x) => x.classList.remove('open'));
  }

  /** Open `items` as a submenu next to `anchor` – an item of the menu or of a submenu (any depth). */
  private openSub(anchor: HTMLElement, items: MenuItem[]) {
    const level = this.menuLevel(anchor);
    if (level < 0) return;
    const existing = this.subMenus[level];
    if (existing?.anchor === anchor && existing.el.classList.contains('on')) return;
    this.closeSub(level);
    anchor.parentElement?.querySelectorAll('.mi.open').forEach((x) => x.classList.remove('open'));
    anchor.classList.add('open');
    anchor.setAttribute('aria-expanded', 'true');
    let sub = this.els.ctx2;
    if (level > 0) {
      sub = document.createElement('div');
      sub.className = 'ctx sub';
      sub.setAttribute('role', 'menu');
      sub.style.zIndex = String(28 + level);
      this.els.ctx2.after(sub);
      this.wireMenu(sub);
    }
    const clean = cleanMenu(items);
    this.subMenus.push({ el: sub, items: clean, anchor });
    if (level === 0) this.subItems = clean;
    const label = anchor.querySelector('.ml')?.textContent;
    if (label) sub.setAttribute('aria-label', label);
    sub.innerHTML = menuHtml(clean);
    sub.classList.add('on');
    const host = this.els.root.getBoundingClientRect();
    const r = anchor.getBoundingClientRect();
    sub.style.maxHeight = `${Math.max(80, host.height - 8)}px`;
    const w = sub.offsetWidth, h = sub.offsetHeight;
    let x = r.right + 2 - host.left, y = r.top - 4 - host.top;
    if (x + w > host.width - 4) x = Math.max(4, r.left - host.left - w - 2);
    if (y + h > host.height - 4) y = Math.max(4, host.height - h - 4);
    sub.style.left = `${x}px`; sub.style.top = `${y}px`;
  }

  /** Effective display override for a field (per field, else global, else as configured). */
  private modeOf(field: string): DisplayMode | undefined { return this.displayModes[field] ?? this.displayAll; }

  private setDisplayMode(field: string | null, mode: DisplayMode | undefined) {
    if (field === null) { this.displayAll = mode; if (!mode) this.displayModes = {}; }
    else if (mode) this.displayModes[field] = mode; else delete this.displayModes[field];
    this.refresh();
  }

  /** Submenu: Original · alias / alias only / alias original / original only / as configured. */
  private displayMenu(field: string | null): MenuItem {
    const cur = field ? this.displayModes[field] : this.displayAll;
    const ex = field ? this.exampleFor(field) : null;
    const show = (m: DisplayMode) => (ex ? `  –  ${short(this.store.display(ex.e, field!, ex.v, m), 26)}` : '');
    const opt = (m: DisplayMode, label: string): MenuItem => ({ label: label + show(m), checked: cur === m, action: () => this.setDisplayMode(field, m) });
    return {
      label: field ? 'Display' : 'Display of all values', submenu: [
        opt('append', 'Original · alias'),
        opt('replace', 'Alias only'),
        opt('prefix', 'Alias + original'),
        opt('raw', 'Original only'),
        { sep: true },
        { label: field ? 'As configured' : 'As configured (reset all columns)', checked: !cur, action: () => this.setDisplayMode(field, undefined) },
      ],
    };
  }

  /** An entry whose value of `field` has a mapping, to preview the display modes. */
  private exampleFor(field: string): { e: LogEntry; v: string } | null {
    const view = this.result?.view ?? [];
    for (let i = 0; i < Math.min(view.length, 3000); i++) {
      const e = view[i], v = this.store.value(e, field);
      if (v != null && this.store.display(e, field, v) !== v) return { e, v };
    }
    return null;
  }

  /* ================= context menus ================= */

  private onContextMenu(ev: MouseEvent) {
    // never the browser's menu inside the viewer – every area has its own menu (or none, e.g. inside menus)
    ev.preventDefault();
    if (ev.button !== 2 && performance.now() - this.keyMenuAt < 500) return; // already opened by Shift+F10 / the menu key
    const t = ev.target as HTMLElement;
    if (!t || this.inMenu(t)) return;
    const m = this.menuFor(t, ev);
    if (m?.items.length) this.openMenu(m.items, { x: ev.clientX, y: ev.clientY }, m.returnTo ?? null);
  }

  /** Shift+F10 / menu key: the menu of the focused element, below it; the table opens the menu of the selected line. */
  private keyboardMenu() {
    this.keyMenuAt = performance.now();
    const a = this.shadow.activeElement as HTMLElement | null;
    if (a && a !== this.els.scroller && a !== this.els.root && this.els.root.contains(a)) {
      const r = a.getBoundingClientRect();
      const pos = { target: a, clientX: r.left + Math.min(r.width / 2, 40), clientY: r.top + Math.min(r.height / 2, 12) };
      const m = this.menuFor(a, pos);
      if (m?.items.length) { this.openMenu(m.items, { x: pos.clientX, y: r.bottom }, m.returnTo ?? a); return; }
    }
    const i = this.result?.view.findIndex((x) => x.id === this.selected) ?? -1;
    const row = i >= 0 ? this.els.spacer.querySelector<HTMLElement>(`.row[data-i="${i}"]`) : null;
    if (row && this.result) { const r = row.getBoundingClientRect(); this.openMenu(this.rowMenu(this.result.view[i]), { x: r.left + 80, y: r.bottom }); }
    else this.openMenu(this.actionsMenu(), this.els.actBtn);
  }

  /** The context menu of an element of the viewer (null: no menu, e.g. a dialog without text fields). */
  private menuFor(t: HTMLElement, ev: { clientX: number; clientY: number }): { items: MenuItem[]; returnTo?: HTMLElement | null } | null {
    const at = (sel: string) => t.closest<HTMLElement>(sel);
    const text = this.selectedText();
    const sel = (items: MenuItem[]) => (text ? [...this.selectionItems(text), { sep: true } as MenuItem, ...items] : items);

    // dialogs: only text fields, rows that open something, and copying selected text – nothing that acts behind the dialog
    if (this.dialogs.el.contains(t)) {
      if (isTextField(t)) return { items: this.textMenu(t), returnTo: t };
      const back = (this.shadow.activeElement as HTMLElement | null) ?? null;
      const tr = at('tr[data-i], tr[data-end], tr[data-open]');
      const items: MenuItem[] = [];
      if (tr) items.push({ label: 'Open', hint: 'click', action: () => tr.click() }, { label: 'Copy row', action: () => this.copy(tr.innerText.replace(/\t/g, '  ').trim(), 'row') });
      if (text) items.push({ label: 'Copy selection', hint: 'Ctrl+C', action: () => this.copy(text, 'selection') });
      return items.length ? { items, returnTo: back } : null;
    }
    if (isTextField(t)) return { items: this.textMenu(t), returnTo: t };
    if (t instanceof HTMLSelectElement) return { items: this.selectMenu(t), returnTo: t };

    // table
    const row = at('.row');
    if (row && this.els.spacer.contains(row) && this.result) {
      const i = +row.dataset.i!;
      const e = this.result.view[i];
      if (!e) return null;
      // the line selected before the right-click is the reference for “Align … here”
      const prev = this.selected;
      this.alignFrom = prev != null && prev !== e.id ? this.store.entries.find((x) => x.id === prev) ?? null : null;
      if (!this.selection.has(e.id)) this.clickSelect(i, {} as MouseEvent);
      const ci = at('[data-c]')?.dataset.c;
      return { items: this.rowMenu(e, ci !== undefined ? this.columns()[+ci] : undefined) };
    }
    const head = at('[data-h]');
    if (head) return { items: this.columnMenu(this.columns()[+head.dataset.h!]) };
    if (this.els.hdr.contains(t)) return { items: this.columnMenu() };
    if (this.els.scroller.contains(t)) return { items: sel(this.tableMenu()) };

    // sidebar
    const item = this.sidebarItemMenu(t);
    if (item) return { items: item };
    const fli = at('li[data-f]');
    if (fli) return { items: this.facetMenu(fli.dataset.f!, fli.dataset.v!) };
    const fmt = at('.fmt[data-fid]');
    if (fmt) return { items: this.formatMenu(fmt.dataset.fid!) };
    if (this.els.fmtBox.contains(t)) return { items: this.formatsBoxMenu() };
    const bli = at('li[data-bid]');
    if (bli) { const e = this.store.entries.find((x) => x.id === +bli.dataset.bid!); if (e) return { items: this.bookmarkMenu(e) }; }
    if (this.els.watches.contains(t)) return { items: this.sectionMenu('watches') };
    if (this.els.mlist.contains(t)) return { items: this.sectionMenu('charts') };
    if (this.els.slist.contains(t)) return { items: this.sectionMenu('states') };
    if (this.els.bmarks.contains(t)) return { items: this.sectionMenu('bookmarks') };
    const sec = at('h4[data-sec]') ?? at('.facet')?.querySelector<HTMLElement>('h4[data-sec]');
    if (sec && this.els.facets.contains(sec)) return { items: this.sectionMenu(sec.dataset.sec!) };
    if (at('aside') || at('.side-rz') || at('.side-tab')) return { items: this.sidebarMenu() };

    // charts area
    if (this.timeline.el.contains(t)) return { items: this.timelineMenu(ev.clientX) };
    const ch = this.charts.hitAt({ target: t, clientX: ev.clientX });
    if (ch) return { items: this.chartPanelMenu(ch) };
    const sm = this.lanes.hitAt({ target: t, clientX: ev.clientX, clientY: ev.clientY });
    if (sm) return { items: this.machinePanelMenu(sm) };
    if (this.els.panels.contains(t) || this.els.panelsRz.contains(t)) return { items: this.panelsMenu() };

    // toolbar and filter chips
    if (this.els.searchBox.contains(t)) return { items: this.searchMenu() };
    if (at('.toolbar')) return { items: this.toolbarMenu(t) };
    const chip = at('.chip[data-chipid]');
    if (chip) return { items: this.chipMenu(chip.dataset.chipid!) };
    if (this.els.chips.contains(t)) return { items: this.chipsMenu() };

    // line details
    if (this.els.dock.contains(t)) return { items: sel(this.dockMenu(t)) };

    // status bar, banners, notifications, toast
    if (this.els.status.contains(t)) return { items: this.statusMenu(t) };
    if (this.els.banner.contains(t)) return { items: this.bannerMenu(t) };
    const card = at('.notice[data-w]');
    if (card) return { items: this.noticeMenu(card) };
    if (this.els.toast.contains(t)) return { items: [...(this.toastUndo ? [{ label: 'Undo', hint: 'Ctrl+Z', action: () => this.runUndo() }] : []), { label: 'Dismiss', action: () => this.els.toast.classList.remove('on', 'act') }] };
    return { items: sel(this.actionsMenu()) };
  }

  /** Cut / Copy / Paste / Select all, plus items for the search box and the facet filter fields. */
  private textMenu(el: HTMLInputElement | HTMLTextAreaElement): MenuItem[] {
    const items = textFieldMenu(el, (text) => { void copyText(text, this.els.root); }, (msg) => this.toast(esc(msg), { ms: 5000 }));
    if (el === this.els.q) return [...items, { sep: true }, ...this.searchMenu()];
    if (el.dataset.fq) {
      const f = el.dataset.fq;
      return [...items, { sep: true }, { label: 'Clear this filter field', disabled: !el.value, action: () => { this.facetQ[f] = ''; this.renderFacets(); } }];
    }
    return items;
  }

  /** The options of a select as checkable items. */
  private selectMenu(sel: HTMLSelectElement): MenuItem[] {
    return [...sel.options].map((o) => ({ label: o.text, checked: o.value === sel.value && o.value !== '__custom', disabled: o.disabled, action: () => { sel.value = o.value; sel.dispatchEvent(new Event('change')); } }));
  }

  private rememberQuery() {
    const q = this.search.query.trim();
    if (!q || this.recentQueries[0] === q) return;
    this.recentQueries = addRecent(this.recentQueries, [q], RECENT_SEARCHES);
    this.stateChanged();
  }

  /** Recent searches that start with the text in the search box (all of them when it is empty). */
  private renderRecentSuggest(force = false): boolean {
    const input = this.els.q as HTMLInputElement;
    const items = recentMatches(this.recentQueries, input.value);
    const typed = input.value.trim();
    if (!items.length || (!force && typed && input.selectionStart !== input.value.length)) { this.hideSuggest(); return false; }
    this.sugg = { items: items.map((x) => [x, 0]), index: -1, field: '', from: 0, to: input.value.length, head: 'Recent searches', recent: true };
    this.drawSuggest();
    return true;
  }

  /** Search options: clear, toggles, recent searches, syntax help. */
  private searchMenu(): MenuItem[] {
    const s = this.search as unknown as Record<string, boolean>;
    const toggle = (k: 'caseSensitive' | 'wholeWord' | 'regex', label: string): MenuItem => ({ label, checked: !!s[k], action: () => { s[k] = !s[k]; this.syncToggles(); this.refresh(); } });
    const recent = this.recentQueries.filter((q) => q !== this.search.query);
    return [
      { heading: 'Search' },
      { label: 'Clear search', disabled: !this.search.query, action: () => this.setSearch('') },
      {
        label: 'Recent searches', disabled: !recent.length, hint: recent.length ? String(recent.length) : 'none yet',
        submenu: [...recent.map((q) => ({ label: short(q, 50), action: () => this.setSearch(q) })), { sep: true }, { label: 'Forget recent searches', action: () => { this.recentQueries = []; this.stateChanged(); } }],
      },
      { label: 'Only matches (hide other lines)', checked: this.onlyMatches, action: () => { this.onlyMatches = !this.onlyMatches; this.syncToggles(); this.refresh(); } },
      toggle('caseSensitive', 'Match case'), toggle('wholeWord', 'Whole word'), toggle('regex', 'Regular expression'),
      { label: 'Query syntax (level:error -"text" …)', checked: this.querySyntax, action: () => { this.querySyntax = !this.querySyntax; this.refresh(); } },
      { label: 'Query syntax help…', action: () => this.showQueryHelp() },
    ];
  }

  private showQueryHelp() {
    const rows: [string, string][] = [
      ['timeout', 'free text – highlighted, or the only lines shown with “Only matches”'], ['"queue full"', 'a phrase'], ['level:error,warn', 'field filter: one of several values'],
      ['-module:mqtt', 'exclude a value'], ['-"queue full"', 'exclude lines with a text'], ['thread:worker-*', 'wildcards'], ['file:/client\\.c$/', 'regular expression'],
      ['status:>=500', 'comparison of numbers'], ['level:>=warn', 'this level and worse'], ['time:>09:12:30', 'time comparison (display time zone)'], ['a OR b', 'one of both'], ['( … ) · -( … )', 'group · exclude a group'],
    ];
    this.dialogs.show('Query syntax', `<div class="help">${rows.map(([k, v]) => `<kbd>${esc(k)}</kbd><span>${esc(v)}</span>`).join('')}</div><p class="hint">Type into the search box; ↑ ↓ pick suggested fields and values. Right-click a value anywhere → “Filter by this value” writes no query at all.</p>`);
    this.dialogs.el.querySelector<HTMLElement>('.foot [data-dlg-close]')?.focus();
  }

  /** Items for text selected in a line, the details or anywhere else. */
  private selectionItems(text: string): MenuItem[] {
    return [{ heading: `Selection "${short(text, 30)}"` },
      { label: 'Copy selection', hint: 'Ctrl+C', action: () => this.copy(text, 'selection') },
      { label: 'Search for selection', hint: 'adds to the search', action: () => this.searchFor(text) },
      { label: 'Show only lines containing selection', action: () => this.searchFor(text, { onlyMatches: true }) },
      { label: 'Hide lines containing selection', action: () => { this.excludeText.push(text); this.refresh(); } },
      { label: 'Watch selection (count & notify)…', action: () => this.editWatch(undefined, { name: short(text, 24), regex: text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }) },
      this.colorMenu('Mark lines containing it', this.marks.find((m) => !m.field && m.value === text)?.color, (c) => (c ? this.addMark(undefined, text, c) : this.removeMark(undefined, text)), 'Remove mark')];
  }

  /** Actions for one value of a line (table cell, line details). */
  private valueItems(e: LogEntry, field: string, value: string, location = false): MenuItem[] {
    const shown = this.store.display(e, field, value, this.modeOf(field));
    const mark = this.marks.find((m) => m.field === field && m.value === value);
    return [
      { label: 'Filter by this value', hint: 'Alt+click', action: () => this.onlyValue(field, value) },
      { label: 'Exclude this value', action: () => this.excludeValue(field, value) },
      { label: 'Search for this value', hint: 'adds to the search', action: () => this.searchFor(value) },
      ...(this.search.query ? [{ label: 'Search only for this value', hint: 'replaces the search', action: () => this.searchFor(value, { replace: true }) }] : []),
      { label: 'Copy value', action: () => this.copy(value, 'value') },
      ...(shown !== value ? [{ label: 'Copy shown text', action: () => this.copy(shown, 'text') }] : []),
      this.displayMenu(field),
      ...(field !== 'msg' && /^-?\d+(?:[.,]\d+)?\s*\S{0,3}$/.test(value) ? [{ label: `Chart ${this.fieldLabel(field)} over time…`, action: () => this.editMetric(undefined, { name: field, field, regex: '(-?\\d+(?:[.,]\\d+)?)', by: this.defaultSplit() }) }] : []),
      { label: 'Watch this value (count & notify)…', action: () => this.editWatch(undefined, { name: `${this.fieldLabel(field)}=${short(shown, 18)}`, field, regex: `^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$` }) },
      this.colorMenu('Mark lines with this value', mark?.color, (c) => (c ? this.addMark(field, value, c) : this.removeMark(field, value)), 'Remove mark'),
      ...(location && e.fields.file ? [{ label: 'Open source location', hint: 'Double-click', action: () => this.openSource(e) }] : []),
    ];
  }

  /** Blank table area and the “no line matches” box. */
  private tableMenu(): MenuItem[] {
    const empty = !this.store.entries.length;
    return [
      { heading: empty ? 'No log loaded' : 'Table' },
      { label: 'Open log files…', hint: 'or drop them here', action: () => this.pickFiles() },
      ...(empty ? [] : [
        { label: 'Clear search', disabled: !this.search.query, action: () => this.setSearch('') },
        { label: 'Clear filters', disabled: !this.hasFilters(), action: () => this.clearFiltersUI() },
        { label: 'Go to end and follow', hint: 'End', action: () => { this.follow = true; this.syncFollow(); this.toEnd(); } },
        { label: 'Select all visible lines', hint: 'Ctrl+A', action: () => { this.selection = new Set((this.result?.view ?? []).map((e) => e.id)); this.renderRows(); this.renderStatus(); } },
      ]),
      { sep: true },
      { label: 'More actions (⋯)', submenu: this.actionsMenu() },
    ];
  }

  /**
   * Open files with a file picker (like dropping them). Hosts without file inputs (VS Code) cancel
   * `logbuch:pick-files` and open files themselves.
   */
  pickFiles(): void {
    if (!this.dispatchEvent(new CustomEvent('logbuch:pick-files', { cancelable: true, bubbles: true, composed: true }))) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.addEventListener('change', () => { if (input.files?.length) { this.disconnect(); void this.loadFiles(input.files); } });
    input.click();
  }

  /** Watch buttons in the sidebar and the same items in its context menu. */
  private watchAction(w: WatchDefinition, action: 'bell' | 'prev' | 'next' | 'only' | 'edit' | 'del') {
    if (this.currentWatch !== w.name) { this.currentWatch = w.name; this.renderWatches(); }
    switch (action) {
      case 'bell': this.watchNotify[w.name] = this.notifyOf(w) ? false : true; this.renderWatches(); this.stateChanged(); break;
      case 'prev': this.jumpWatch(w, -1); break;
      case 'next': this.jumpWatch(w, 1); break;
      case 'only': this.showOnlyWatch(w); break;
      case 'edit': this.editWatch(w); break;
      case 'del': this.removeItemUI('watches', w.name); break;
    }
  }

  /** Remove a watch, chart or state machine made in the UI, or hide a configured one – with Undo. */
  private removeItemUI(kind: ConfigItemKind, name: string) {
    const what = kind === 'watches' ? 'Watch' : kind === 'metrics' ? 'Chart' : 'State machine';
    if (kind === 'watches') {
      const own = this.store.runtimeWatches.find((x) => x.name === name);
      const notify = this.watchNotify[name];
      if (!own && this.store.isConfigWatch(name)) this.store.setWatchHidden(name, true);
      else { this.store.removeWatch(name); delete this.watchNotify[name]; }
      this.stateChanged();
      this.toast(`${what} “${esc(name)}” ${own ? 'removed' : 'hidden'}`, { undo: () => { if (own) { this.addWatch(own); if (notify !== undefined) this.watchNotify[name] = notify; } else this.store.setWatchHidden(name, false); this.stateChanged(); } });
      return;
    }
    const list = kind === 'metrics' ? this.runtimeMetrics : this.runtimeMachines;
    const own = (list as { name: string }[]).find((x) => x.name === name);
    if (kind === 'metrics') this.removeMetric(name); else this.removeMachine(name);
    this.toast(`${what} “${esc(name)}” ${own ? 'removed' : 'hidden'}`, {
      undo: () => {
        if (own) { if (kind === 'metrics') this.addMetric(own as MetricDefinition); else this.addMachine(own as StateMachineDefinition); }
        else this.showHidden(kind, [name]);
      },
    });
  }

  /** Show hidden configured watches, charts or state machines again (all when `names` is omitted). */
  private showHidden(kind: ConfigItemKind, names?: string[]) {
    if (kind === 'watches') { for (const w of this.store.hiddenConfigWatches) if (!names || names.includes(w.name)) this.store.setWatchHidden(w.name, false); this.stateChanged(); return; }
    const set = kind === 'metrics' ? this.hiddenMetrics : this.hiddenMachines;
    for (const n of names ?? [...set]) set.delete(n);
    if (kind === 'metrics') this.showCharts = true; else this.showStates = true;
    this.renderCharts(); this.stateChanged();
  }

  /** All / None / Invert of a facet. */
  private setFacetAll(field: string, mode: 'all' | 'none' | 'inv') {
    const all = this.facetValues(field), inc = this.included[field];
    const ex = inc?.size ? new Set(all.filter((v) => !inc.has(v))) : this.excluded[field] ?? new Set<string>();
    this.excluded[field] = mode === 'all' ? new Set() : mode === 'none' ? new Set(all) : new Set(all.filter((v) => !ex.has(v)));
    delete this.included[field];
    this.refresh();
  }

  /** Context menu of a sidebar section (header or empty area): add, show hidden, collapse. */
  private sectionMenu(id: string): MenuItem[] {
    const collapse: MenuItem = { label: this.collapsed.has(id) ? 'Expand section' : 'Collapse section', action: () => this.toggleSection(id) };
    const items: MenuItem[] = [];
    if (id === 'watches') {
      const hidden = this.store.hiddenConfigWatches.length;
      items.push({ heading: 'Watches' }, { label: 'Add watch (count & notify)…', action: () => this.editWatch() },
        { label: `Show hidden watches${hidden ? ` (${hidden})` : ''}`, disabled: !hidden, action: () => this.showHidden('watches') });
      const list = this.store.watchStatus();
      if (list.length) items.push({ label: 'Notifications off for all watches', disabled: !list.some((w) => this.notifyOf(w)), action: () => { for (const w of list) this.watchNotify[w.name] = false; this.renderWatches(); this.stateChanged(); } });
    } else if (id === 'charts') {
      items.push({ heading: 'Charts' }, ...this.panelItems('metrics'));
    } else if (id === 'states') {
      items.push({ heading: 'State machines' }, ...this.panelItems('stateMachines'));
    } else if (id === 'bookmarks') {
      items.push({ heading: 'Bookmarks' },
        { label: 'Next bookmark', hint: 'F2', disabled: !this.bookmarks.size, action: () => this.jumpBookmark(1) },
        { label: 'Previous bookmark', hint: 'Shift+F2', disabled: !this.bookmarks.size, action: () => this.jumpBookmark(-1) },
        { label: 'Report with notes and bookmarks…', action: () => this.reportDialog() });
    } else if (id.startsWith('facet:')) {
      const f = id.slice(6);
      items.push({ heading: this.fieldLabel(f) },
        { label: 'Include all', action: () => this.setFacetAll(f, 'all') },
        { label: 'Include none', action: () => this.setFacetAll(f, 'none') },
        { label: 'Invert', action: () => this.setFacetAll(f, 'inv') },
        this.displayMenu(f),
        ...(f === 'span' && this.store.spanNames.length ? [{ label: 'Span analysis…', action: () => this.showSpans() }] : []));
    }
    items.push(collapse, { label: 'Collapse all sections', action: () => this.collapseAll(true) }, { label: 'Expand all sections', action: () => this.collapseAll(false) });
    if (id === 'bookmarks') items.push({ sep: true }, { label: `Clear bookmarks and notes (${fmtN(this.bookmarks.size)})`, disabled: !this.bookmarks.size, action: () => this.clearBookmarks() });
    return items;
  }

  private collapseAll(on: boolean) {
    for (const h of this.shadow.querySelectorAll<HTMLElement>('aside h4[data-sec]')) if (this.collapsed.has(h.dataset.sec!) !== on) { if (on) this.collapsed.add(h.dataset.sec!); else this.collapsed.delete(h.dataset.sec!); }
    this.lastFacetHtml = '';
    this.renderWatches(); this.renderMetricList(); this.renderMachineList(); this.renderBookmarks(); this.renderFacets();
    this.stateChanged();
  }

  /** Sidebar head, resize handle, tab: position and visibility. */
  private sidebarMenu(): MenuItem[] {
    return [
      { heading: 'Filters sidebar' },
      { label: 'Show filters sidebar', checked: !this.sideHidden, action: () => { this.sideHidden = !this.sideHidden; this.applyLayout(); this.renderTimeline(); this.stateChanged(); } },
      { label: this.sideRight ? 'Move sidebar to the left' : 'Move sidebar to the right', action: () => { this.sideRight = !this.sideRight; this.applyLayout(); this.stateChanged(); } },
      { label: 'Default width', disabled: this.sideWidth === 290, action: () => { this.sideWidth = 290; this.applyLayout(); this.renderTimeline(); this.stateChanged(); } },
      { label: 'Show unparsed lines', checked: this.showUnparsed, action: () => { this.showUnparsed = !this.showUnparsed; this.shadow.querySelector<HTMLInputElement>('[data-k="unparsed"]')!.checked = this.showUnparsed; this.refresh(); } },
      { sep: true },
      { label: 'Collapse all sections', action: () => this.collapseAll(true) },
      { label: 'Expand all sections', action: () => this.collapseAll(false) },
      { label: 'Clear filters', disabled: !this.hasFilters(), action: () => this.clearFiltersUI() },
    ];
  }

  private formatsBoxMenu(): MenuItem[] {
    const box = this.els.fmtBox as HTMLDetailsElement;
    return [
      { heading: 'Formats' },
      { label: 'New format (studio)…', action: () => this.formatStudio() },
      ...(this.result?.unparsed ? [{ label: `Create a format from ${plural(this.result.unparsed, 'unparsed line')}…`, action: () => this.formatStudio(this.unparsedLines()) }] : []),
      { label: box.open ? 'Collapse format list' : 'Expand format list', action: () => { box.open = !box.open; } },
    ];
  }

  private bookmarkMenu(e: LogEntry): MenuItem[] {
    const note = this.notes.get(e.id);
    return [
      { heading: `Bookmark · line ${fmtN(e.line + 1)}` },
      { label: 'Go to line', hint: 'Enter', action: () => this.revealLine(e.line) },
      { label: note ? 'Edit note…' : 'Add note…', hint: 'N', action: () => void this.editNote(e) },
      this.colorMenu('Colour', this.bookmarks.get(e.id), (c) => this.setBookmark([e], c), 'Remove bookmark'),
      { label: 'Copy line', action: () => this.copy(e.raw, 'line') },
      ...(note ? [{ label: 'Copy note', action: () => this.copy(note, 'note') }] : []),
      { label: 'Report with notes and bookmarks…', action: () => this.reportDialog() },
      { sep: true },
      ...(note ? [{ label: 'Remove note', action: () => this.setNote(e, null) }] : []),
      { label: 'Remove bookmark', hint: 'M', action: () => this.setBookmark([e], null) },
      { label: `Clear bookmarks and notes (${fmtN(this.bookmarks.size)})`, action: () => this.clearBookmarks() },
    ];
  }

  /** Watch in the sidebar or the status bar. */
  private watchMenu(w: WatchDefinition, def: WatchDefinition): MenuItem[] {
    const cfg = this.store.isConfigWatch(def.name) && !this.store.runtimeWatches.some((x) => x.name === def.name);
    return this.itemMenu('watches', def, () => this.watchAction(w, 'edit'), () => this.watchAction(w, 'del'), cfg, [
      { label: 'Next hit', hint: 'H', action: () => this.watchAction(w, 'next') },
      { label: 'Previous hit', hint: 'Shift+H', action: () => this.watchAction(w, 'prev') },
      { label: 'Show only these lines', action: () => this.watchAction(w, 'only') },
      { label: 'Notifications', checked: !!this.notifyOf(w), action: () => this.watchAction(w, 'bell') },
      { sep: true },
    ], [{ label: 'Add watch…', action: () => this.editWatch() }, ...(this.store.hiddenConfigWatches.length ? [{ label: `Show hidden watches (${this.store.hiddenConfigWatches.length})`, action: () => this.showHidden('watches') }] : [])]);
  }

  /** Timeline: jump, zoom, focus the time slice under the pointer. */
  private timelineMenu(clientX: number): MenuItem[] {
    const b = this.timeline.at(clientX);
    const items: MenuItem[] = [{ heading: b ? `Timeline · ${this.formatKey(b.t)}` : 'Timeline' }];
    if (b) {
      items.push({ label: 'Jump to the first line here', hint: 'click', disabled: b.first < 0, action: () => this.jumpToId(this.result?.view[b.first]?.id ?? null) },
        { label: 'Focus this time slice', action: () => this.setTimeRange(b.from, b.to) });
    }
    items.push(...this.zoomItems(b?.t), { sep: true }, { label: 'Show timeline', checked: this.showTimeline, action: () => { this.showTimeline = !this.showTimeline; this.renderTimeline(); this.stateChanged(); } });
    return items;
  }

  /** Zoom in / out around a time, show everything, clear the time range. */
  private zoomItems(t?: number | null): MenuItem[] {
    const r = this.zoom ?? { from: this.fullRange.min, to: this.fullRange.max };
    const mid = t ?? (r.from + r.to) / 2;
    return [
      { label: t != null ? 'Zoom in here' : 'Zoom in', hint: 'Ctrl+wheel', action: () => this.zoomBy(0.5, mid) },
      { label: 'Zoom out', disabled: !this.zoom, action: () => this.zoomBy(2, mid) },
      { label: 'Show everything (reset zoom)', hint: 'Dbl-click', disabled: !this.zoom, action: () => this.setZoom(null) },
      ...(this.timeRange.from !== undefined ? [{ label: this.timeMode === 'dim' ? 'Hide lines outside the time range' : 'Show lines outside dimmed', action: () => { this.timeMode = this.timeMode === 'dim' ? 'hide' : 'dim'; this.scrollToRange = true; this.refresh(); } }] : []),
    ];
  }

  /** Add / show hidden / show-hide all for charts or state machines. */
  private panelItems(kind: 'metrics' | 'stateMachines'): MenuItem[] {
    if (kind === 'metrics') {
      return [
        { label: 'Add chart…', action: () => this.editMetric(undefined, { by: this.defaultSplit() }) },
        { label: `Show hidden charts${this.hiddenMetrics.size ? ` (${this.hiddenMetrics.size})` : ''}`, disabled: !this.hiddenMetrics.size, action: () => this.showHidden('metrics') },
        { label: 'Show charts', checked: this.showCharts && this.metrics().length > 0, disabled: !this.metrics().length, action: () => { this.showCharts = !this.showCharts; this.renderCharts(); this.stateChanged(); } },
      ];
    }
    return [
      { label: 'Add state machine…', action: () => this.editMachine(undefined, { key: this.defaultSplit() }) },
      { label: `Show hidden state machines${this.hiddenMachines.size ? ` (${this.hiddenMachines.size})` : ''}`, disabled: !this.hiddenMachines.size, action: () => this.showHidden('stateMachines') },
      { label: 'Show state machines', checked: this.showStates && this.machines().length > 0, disabled: !this.machines().length, action: () => { this.showStates = !this.showStates; this.renderCharts(); this.stateChanged(); } },
    ];
  }

  /** Zoom bar, the gap between charts and the resize handle below them. */
  private panelsMenu(): MenuItem[] {
    return [
      { heading: 'Timeline & charts' }, ...this.zoomItems(), { sep: true },
      ...this.panelItems('metrics'), ...this.panelItems('stateMachines'),
      { label: 'Show timeline', checked: this.showTimeline, action: () => { this.showTimeline = !this.showTimeline; this.renderTimeline(); this.stateChanged(); } },
      { label: 'Automatic height', disabled: this.panelsHeight === undefined, action: () => { this.panelsHeight = undefined; this.applyPanelsHeight(); this.renderCharts(); this.stateChanged(); } },
    ];
  }

  private jumpToId(id: number | null) {
    const e = id == null ? undefined : this.store.entries.find((x) => x.id === id);
    if (!e) return;
    this.follow = false; this.syncFollow();
    if (this.result?.view.includes(e)) this.selectEntry(e); else this.showInContext(e);
  }

  private chartPanelMenu(hit: { name: string; metrics: string[]; t: number | null; nearest: number | null }): MenuItem[] {
    const defs = hit.metrics.map((n) => this.metrics().find((m) => m.name === n)).filter(Boolean) as MetricDefinition[];
    const own = new Set(this.runtimeMetrics.map((m) => m.name));
    const one = defs.length === 1;
    const file = this.getAttribute('config-save');
    const items: MenuItem[] = [{ heading: `📈 ${hit.name}${hit.t != null ? ` · ${this.formatKey(hit.t)}` : ''}` }];
    if (hit.t != null) items.push({ label: 'Jump to the nearest line', hint: 'click', disabled: hit.nearest == null, action: () => this.jumpToId(hit.nearest) });
    items.push(...this.zoomItems(hit.t), { sep: true });
    for (const d of defs) {
      const sfx = one ? '' : ` “${short(d.name, 20)}”`;
      items.push({ label: `${own.has(d.name) ? 'Edit' : 'Edit (as your own copy)'}${sfx}…`, action: () => this.editMetric(d) },
        { label: `Copy${sfx} as JSON`, hint: 'metrics', action: () => void this.copyItem('metrics', d) },
        ...(file ? [{ label: `Save${sfx} to ${file}`, hint: 'team', action: () => this.saveItemToConfig('metrics', d) }] : []));
    }
    items.push(...this.panelItems('metrics'), { sep: true });
    for (const d of defs) items.push({ label: `${own.has(d.name) ? 'Remove' : 'Hide'}${one ? ' chart' : ` “${short(d.name, 20)}”`}`, action: () => this.removeItemUI('metrics', d.name) });
    return items;
  }

  private machinePanelMenu(hit: { name: string; violations: number; t: number | null; key: string | null; state: string | null; nearest: number | null }): MenuItem[] {
    const def = this.machines().find((m) => m.name === hit.name);
    const own = this.runtimeMachines.some((m) => m.name === hit.name);
    const file = this.getAttribute('config-save');
    const where = hit.state ? ` · ${hit.key ? `${short(hit.key, 16)}: ` : ''}${short(hit.state, 16)}` : '';
    const items: MenuItem[] = [{ heading: `🚦 ${hit.name}${where}` }];
    if (hit.t != null) items.push({ label: 'Jump to where this state began', hint: 'click', disabled: hit.nearest == null, action: () => this.jumpToId(hit.nearest) });
    if (hit.violations) items.push({ label: `Next unexpected transition (${fmtN(hit.violations)})`, action: () => this.lanes.nextViolation(hit.name) });
    items.push(...this.zoomItems(hit.t), { sep: true });
    if (def) {
      items.push({ label: own ? 'Edit…' : 'Edit (as your own copy)…', action: () => this.editMachine(def) },
        { label: 'Copy as JSON', hint: 'stateMachines', action: () => void this.copyItem('stateMachines', def) },
        ...(file ? [{ label: `Save to ${file}`, hint: 'team', action: () => this.saveItemToConfig('stateMachines', def) }] : []));
    }
    items.push(...this.panelItems('stateMachines'), { sep: true }, { label: own ? 'Remove state machine' : 'Hide state machine', action: () => this.removeItemUI('stateMachines', hit.name) });
    return items;
  }

  /** Toolbar controls: each its own menu; the rest of the toolbar gets the ⋯ menu. */
  private toolbarMenu(t: HTMLElement): MenuItem[] {
    const b = t.closest<HTMLElement>('[data-k]');
    switch (b?.dataset.k) {
      case 'sideBtn': return this.sidebarMenu();
      case 'viewBtn': return this.viewMenu();
      case 'lvlBtn': return this.levelMenu();
      case 'liveBtn': return this.liveItems();
      case 'followBtn': return [
        { heading: 'Follow' },
        { label: 'Follow the end of the log', hint: 'End', checked: this.follow, action: () => this.setFollow(!this.follow) },
        { label: 'Go to top', hint: 'Home', action: () => this.goTop() },
        ...this.liveItems().slice(1),
      ];
      default: return this.actionsMenu();
    }
  }

  private themeItems(): MenuItem[] {
    return [
      { label: 'Theme: automatic', checked: this.themeMode === 'auto', action: () => { this.theme = 'auto'; } },
      { label: 'Theme: light', checked: this.themeMode === 'light', action: () => { this.theme = 'light'; } },
      { label: 'Theme: dark', checked: this.themeMode === 'dark', action: () => { this.theme = 'dark'; } },
    ];
  }

  /** A filter chip: remove it, change it where it is set, clear all. */
  private chipMenu(id: string): MenuItem[] {
    const chip = this.filterList().find(([x]) => x === id);
    const field = /^(inc|exc):/.test(id) ? id.slice(4) : null;
    const items: MenuItem[] = [{ heading: short(chip?.[1] ?? 'Filter', 40) }, { label: 'Remove this filter', action: () => this.removeChip(id) }];
    if (field && this.isFacet(field)) items.push({ label: 'Edit in the sidebar', action: () => this.revealFacet(field) }, { label: 'Invert', action: () => this.setFacetAll(field, 'inv') });
    if (id === 'time') items.push({ label: 'Others dimmed (not hidden)', checked: this.timeMode === 'dim', action: () => { this.timeMode = this.timeMode === 'dim' ? 'hide' : 'dim'; this.scrollToRange = true; this.refresh(); } }, ...this.zoomItems().slice(0, 2));
    if (id === 'context') items.push({ label: 'Context lines', submenu: this.contextMenu() });
    if (id === 'only') items.push({ label: 'Edit search', hint: 'Ctrl+F', action: () => this.focusSearch() });
    if (id.startsWith('txt:')) { const t = this.excludeText[+id.slice(4)]; if (t != null) items.push({ label: 'Search for this text instead', action: () => { this.excludeText.splice(+id.slice(4), 1); this.setSearch(t); } }); }
    return [...items, { sep: true }, ...this.chipsMenu()];
  }

  private chipsMenu(): MenuItem[] {
    return [
      { label: 'Clear filters', disabled: !this.hasFilters(), action: () => this.clearFiltersUI() },
      { label: 'Reset filters to defaults', action: () => this.clearFiltersUI(true) },
      { label: 'Save as view…', action: () => this.openMenu(this.viewsMenu(), this.menuAnchor(this.els.viewBtn)) },
    ];
  }

  /** Open the sidebar at the facet of `field`. */
  private revealFacet(field: string) {
    if (this.sideHidden) { this.sideHidden = false; this.applyLayout(); this.renderTimeline(); this.stateChanged(); }
    if (this.els.root.classList.contains('narrow')) { this.els.root.classList.add('side-open'); this.syncSideBtn(); }
    if (this.collapsed.has(`facet:${field}`)) this.toggleSection(`facet:${field}`);
    requestAnimationFrame(() => {
      const h = this.els.facets.querySelector<HTMLElement>(`h4[data-sec="facet:${CSS.escape(field)}"]`);
      h?.scrollIntoView({ block: 'start' });
      h?.parentElement?.querySelector<HTMLElement>('input, li[data-f] input')?.focus({ preventScroll: true });
    });
  }

  /** Line details: fields, raw text, JSON tree, note, header. */
  private dockMenu(t: HTMLElement): MenuItem[] {
    const e = this.lastDetail;
    const dockItems: MenuItem[] = [
      { heading: 'Line details' },
      { label: this.dockFolded() ? 'Expand' : 'Collapse', hint: 'Dbl-click header', action: () => this.toggleDock() },
      { label: 'Default height', disabled: this.dockHeight === 220, action: () => { this.dockHeight = 220; this.applyLayout(); this.stateChanged(); } },
      { label: 'Hide line details', action: () => { this.dockClosedByUser = true; this.detail = 'none'; this.stateChanged(); } },
    ];
    if (!e || !this.els.detail.contains(t) || t.closest('.empty')) {
      return e ? [...this.lineItems(e), { sep: true }, ...dockItems] : dockItems;
    }
    const jp = t.closest<HTMLElement>('[data-jp]');
    if (jp) return [...this.jsonNodeItems(e, jp), { sep: true }, ...this.lineItems(e)];
    if (t.closest('.notebox')) {
      const note = this.notes.get(e.id) ?? '';
      return [{ heading: 'Note' }, { label: 'Edit note…', hint: 'N', action: () => void this.editNote(e) }, { label: 'Copy note', action: () => this.copy(note, 'note') }, { sep: true }, { label: 'Remove note', action: () => this.setNote(e, null) }];
    }
    const tr = t.closest<HTMLElement>('tr');
    const f = tr?.dataset.df;
    if (f && e.fields[f] != null) {
      const v = e.fields[f];
      const col = this.columnsAll().find((c) => c.field === f);
      const hiddenCol = col && !this.columns().includes(col);
      return [{ heading: `${this.fieldLabel(f)}: ${short(this.store.display(e, f, v), 28)}` }, ...this.valueItems(e, f, v, f === 'file'),
        { label: 'Copy field name', action: () => this.copy(f, 'field name') },
        ...(hiddenCol ? [{ label: `Show column “${col.label ?? f}”`, action: () => { this.takeColumns(); this.hiddenColumns.delete(this.colKey(col)); if (this.autoHidden(col)) this.shownColumns.add(this.colKey(col)); this.renderHeader(); this.renderRows(); this.stateChanged(); } }] : []),
        { sep: true }, ...this.lineItems(e)];
    }
    if (tr) return [{ label: 'Copy this row', action: () => this.copy(tr.innerText.replace(/\t/g, ': ').trim(), 'row') }, { sep: true }, ...this.lineItems(e)];
    return [...this.lineItems(e), { sep: true }, ...dockItems];
  }

  /** The line shown in the details: copy, note, show it in the table. */
  private lineItems(e: LogEntry): MenuItem[] {
    return [
      { heading: `Line ${fmtN(e.line + 1)}` },
      { label: 'Copy raw line', action: () => this.copy(e.raw, 'line') },
      { label: 'Copy as JSON', action: () => this.copy(this.asJson([e]), 'line as JSON') },
      { label: 'Show in the table', action: () => this.revealLine(e.line) },
      { label: this.notes.has(e.id) ? 'Edit note…' : 'Add note…', hint: 'N', action: () => void this.editNote(e) },
      this.colorMenu('Bookmark', this.bookmarks.get(e.id), (c) => this.setBookmark([e], c), 'Remove bookmark', 'M'),
      ...(e.fields.file ? [{ label: 'Open source location', action: () => this.openSource(e) }] : []),
    ];
  }

  /** A node of a JSON tree in the details: copy path or subtree, filter by the field, expand or collapse. */
  private jsonNodeItems(e: LogEntry, node: HTMLElement): MenuItem[] {
    const path = node.dataset.jp ?? '';
    const box = node.closest<HTMLElement>('[data-st]');
    const root = box ? this.structures(e)[+box.dataset.st!]?.value : undefined;
    let v: unknown = root;
    for (const k of path ? path.split('.') : []) v = v != null && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
    const isObj = v !== null && typeof v === 'object';
    const field = path && e.fields[path] != null && !isObj ? path : null;
    const details = node.closest('details');
    const items: MenuItem[] = [{ heading: path || 'JSON' },
      { label: 'Copy path', disabled: !path, action: () => this.copy(path, 'path') },
      ...(field ? [] : [{ label: isObj ? 'Copy subtree as JSON' : 'Copy value', action: () => this.copy(isObj ? JSON.stringify(v, null, 2) : String(v), isObj ? 'JSON' : 'value') }])];
    if (field) items.push({ sep: true }, ...this.valueItems(e, field, e.fields[field]));
    else if (path && !isObj) items.push({ label: 'Search for this value', action: () => this.setSearch(String(v)) });
    if (details) {
      items.push({ sep: true },
        { label: 'Expand all below', action: () => { details.open = true; details.querySelectorAll('details').forEach((d) => { d.open = true; }); } },
        { label: 'Collapse', action: () => { details.open = false; } });
    }
    return items;
  }

  /** Status bar items: watches, clock offsets, live status. */
  private statusMenu(t: HTMLElement): MenuItem[] {
    const w = t.closest<HTMLElement>('[data-wname]');
    if (w) {
      const st = this.store.watchStatus().find((x) => x.name === w.dataset.wname);
      const def = st && (this.store.runtimeWatches.find((x) => x.name === st.name) ?? (this.store.config.watches ?? []).find((x) => x.name === st.name));
      if (st && def) return this.watchMenu(st, def);
    }
    const off = t.closest<HTMLElement>('[data-toff]');
    if (off) {
      const o = off.dataset.toff!;
      return [{ heading: `Clock of ${o || 'this log'}` },
        { label: 'Set time offset…', action: () => { void this.askTimeOffset(o); } },
        { label: 'Reset offset', disabled: !(o in this.store.runtimeTimeOffsets), action: () => this.applyTimeOffset(o, null) }];
    }
    return [
      { heading: 'Status' },
      ...(this.stopSource || this.paused ? [{ label: this.paused ? `Resume (${fmtN(this.pausedBuffer.length)} buffered)` : 'Pause incoming lines', hint: 'P', action: () => this.setPaused(!this.paused) }] : []),
      { label: 'Follow the end of the log', hint: 'End', checked: this.follow, action: () => { this.follow = !this.follow; this.syncFollow(); if (this.follow) this.toEnd(); } },
      { label: 'Show line details panel', checked: this.detailMode === 'panel', action: () => { this.dockClosedByUser = this.detailMode === 'panel'; this.detail = this.detailMode === 'panel' ? 'none' : 'panel'; if (this.lastDetail) this.renderDetail(this.lastDetail); this.stateChanged(); } },
      ...(this.anchors.length ? [{ label: 'Clear time anchors', action: () => { this.anchors = []; this.renderRows(); this.renderStatus(); this.stateChanged(); } }] : []),
      { label: 'Copy status text', action: () => this.copy(this.els.status.innerText.replace(/\s+/g, ' ').trim(), 'status') },
    ];
  }

  /** Banners above the toolbar: their buttons as items, copy the text. */
  private bannerMenu(t: HTMLElement): MenuItem[] {
    const bn = t.closest<HTMLElement>('.info-banner, .err-banner');
    if (!bn) return this.actionsMenu();
    const text = bn.querySelector('span')?.innerText ?? bn.innerText;
    const buttons = [...bn.querySelectorAll<HTMLButtonElement>('button[data-bn]')];
    return [...buttons.map((b) => ({ label: b.dataset.bn!.startsWith('close') ? 'Hide this hint' : b.innerText.trim(), action: () => b.click() })),
      { label: 'Copy text', action: () => this.copy(text.trim(), 'text') }];
  }

  /** Watch notification card: show the line, edit, mute, close. */
  private noticeMenu(card: HTMLElement): MenuItem[] {
    const name = card.dataset.w!;
    const st = this.store.watchStatus().find((x) => x.name === name);
    const def = st && (this.store.runtimeWatches.find((x) => x.name === name) ?? (this.store.config.watches ?? []).find((x) => x.name === name));
    const btn = (n: string) => card.querySelector<HTMLButtonElement>(`[data-n="${n}"]`);
    return [
      { heading: `🔔 ${name}` },
      { label: 'Show this line', hint: 'click', action: () => card.querySelector<HTMLElement>('.nb')?.click() },
      ...(st ? [{ label: 'Show only these lines', action: () => this.showOnlyWatch(st) }] : []),
      ...(def ? [{ label: 'Edit watch…', action: () => this.editWatch(def) }] : []),
      { sep: true },
      { label: 'Turn notifications off', action: () => btn('mute')?.click() },
      { label: 'Close (snooze 5 minutes)', action: () => btn('close')?.click() },
    ];
  }

  private selectedText(): string {
    const sel = (this.shadow as ShadowRoot & { getSelection?: () => Selection | null }).getSelection?.() ?? document.getSelection();
    return sel?.toString().trim() ?? '';
  }

  /**
   * Right-click on a line. Kept short: the common actions at the top level, the rest in submenus, and always a
   * “Log” group at the end (clear filters, export, clear log).
   */
  private rowMenu(e: LogEntry, col?: ColumnDefinition): MenuItem[] {
    const items: MenuItem[] = [];
    const targets = this.targetEntries(e);
    const n = targets.length;
    const lines = n > 1 ? `${n} lines` : 'line';
    const text = this.selectedText();

    if (text) {
      const [head, copy, search, ...more] = this.selectionItems(text);
      items.push(head, copy, search, { label: 'More for the selection', submenu: more }, { sep: true });
    }

    // the clicked value
    const field = col?.render === 'location' ? 'file' : col?.field;
    const value = field ? e.fields[field] : undefined;
    if (!e.unparsed && col && col.render !== 'time' && field && value != null && field !== 'msg') {
      const shown = this.store.display(e, field, value, this.modeOf(field));
      const [only, exclude, ...more] = this.valueItems(e, field, value, false);
      items.push({ heading: `${this.fieldLabel(field)}: ${short(shown, 28)}` }, only, exclude);
      if (col.render === 'location' && e.fields.file) items.push({ label: 'Open source location', hint: 'Double-click', action: () => this.openSource(e) });
      items.push({ label: 'More for this value', submenu: more }, { sep: true });
    } else if (!e.unparsed && field === 'msg' && value) {
      items.push({ heading: 'Message' },
        { label: 'Show only similar messages', hint: 'pattern', action: () => { this.included.pattern = new Set([this.store.value(e, 'pattern')!]); this.refresh(); } },
        { label: 'Hide similar messages', hint: 'pattern', action: () => this.excludeValue('pattern', this.store.value(e, 'pattern')!) },
        { label: 'More for this message', submenu: [
          { label: 'Hide lines with exactly this message', action: () => { this.excludeText.push(value); this.refresh(); } },
          { label: 'Search for this message', hint: 'adds to the search', action: () => this.searchFor(value) },
          { label: 'Copy message', action: () => this.copy(value, 'message') },
        ] },
        { sep: true });
    } else if (e.unparsed) {
      items.push({ heading: 'Unparsed line' },
        { label: 'Hide lines like this', action: () => { this.excludeText.push(e.raw); this.refresh(); } },
        { label: 'Create a format from this line…', action: () => this.formatStudio(this.unparsedSamples(e)) },
        { sep: true });
    }

    // line(s)
    const more: MenuItem[] = [
      this.chartMenu(e),
      this.stateMenu(e),
      { label: this.anchors.includes(e) ? 'Remove time anchor' : 'Set time anchor', hint: 'A · ⚓ at the time', disabled: e.unparsed, action: () => this.toggleAnchor(e) },
      ...this.windowItems(e),
      ...this.clockMenu(e),
      ...(this.notes.has(e.id) ? [{ label: 'Remove note', action: () => this.setNote(e, null) }] : []),
      ...(e.format && !e.unparsed && (this.userConfig.formats ?? []).some((f) => f.id === e.format!.id && (f.kind ?? 'regex') === 'regex')
        ? [{ label: `Edit format “${e.format.name}”…`, action: () => this.formatStudio([e.raw.split('\n')[0], ...this.sampleLines(e.format!.id)], this.userConfig.formats!.find((f) => f.id === e.format!.id)) }] : []),
      { sep: true },
      { label: 'Hide lines before this', action: () => { this.range.from = e; this.refresh(); } },
      { label: 'Hide lines after this', action: () => { this.range.to = e; this.follow = false; this.syncFollow(); this.refresh(); } },
      ...this.removeMenu(e).submenu!.slice(0, 1),
    ];
    items.push(
      { heading: n > 1 ? `${n} selected lines` : 'Line' },
      { label: `Copy ${lines}`, hint: 'Ctrl+C', action: () => this.copy(targets.map((x) => x.raw).join('\n'), lines) },
      { label: 'Copy as', submenu: [
        { label: `Copy ${lines} as shown`, action: () => this.copy(this.asShown(targets).trimEnd(), `${lines} as shown`) },
        { label: `Copy ${lines} as JSON`, action: () => this.copy(this.asJson(targets), `${lines} as JSON`) },
      ] },
      this.colorMenu(n > 1 ? `Bookmark ${n} lines` : 'Bookmark', this.bookmarks.get(e.id), (c) => this.setBookmark(targets, c), 'Remove bookmark', 'M'),
      { label: this.notes.has(e.id) ? 'Edit note…' : 'Add note…', hint: 'N', action: () => this.editNote(e) },
      { label: 'More for this line', submenu: more },
      { sep: true },
      ...this.logItems(e),
    );
    return items;
  }

  /** The “Log” group of the line and table menus: filters, export, clear. */
  private logItems(e?: LogEntry): MenuItem[] {
    const filtered = this.hasFilters();
    return [
      { heading: 'Log' },
      ...(filtered && e ? [{ label: 'Show this line in context', hint: 'clears filters', action: () => this.showInContext(e) }] : []),
      { label: 'Clear filters', disabled: !filtered, hint: filtered ? undefined : 'none set', action: () => this.clearFiltersUI() },
      this.exportMenu(),
      { label: `Clear log (${fmtN(this.store.entries.length)} lines)`, hint: 'undo', disabled: !this.store.entries.length, action: () => this.clearWithUndo() },
    ];
  }

  /** “Time window around this line”: ± seconds/minutes as the time range, other filters stay (Undo in the toast). */
  private windowItems(e: LogEntry): MenuItem[] {
    const k = this.store.timeKey(e);
    if (e.unparsed || k == null) return [];
    const set = (ms: number, label: string) => {
      const before = { ...this.timeRange }, mode = this.timeMode;
      this.timeMode = 'hide';
      this.setTimeRange(k - ms, k + ms, false);
      const i = this.result?.view.indexOf(e) ?? -1;
      if (i >= 0) this.selectEntry(e);
      this.toast(`Showing ${label} around line ${fmtN(e.line + 1)}`, { undo: () => { this.timeMode = mode; if (before.from !== undefined) this.setTimeRange(before.from, before.to!, false); else this.setTimeRange(null, null); } });
    };
    return [{ label: 'Time window around this line', submenu: [
      { label: '± 10 seconds', action: () => set(10_000, '±10 s') },
      { label: '± 1 minute', action: () => set(60_000, '±1 min') },
      { label: '± 5 minutes', action: () => set(300_000, '±5 min') },
      { label: '± 30 minutes', action: () => set(1_800_000, '±30 min') },
    ] }];
  }

  /** Export submenu: the dialog, the common quick exports and the report. */
  private exportMenu(): MenuItem {
    const sel = this.selection.size;
    return { label: 'Export / save', submenu: [
      { label: 'Export… (format, lines, redaction)', action: () => this.showExportDialog() },
      { label: 'Save whole log (.log)', action: () => this.export('raw', 'all') },
      { label: 'Save visible lines (.log)', action: () => this.export('raw', 'visible') },
      { label: 'Save visible as shown (.tsv)', action: () => this.export('shown', 'visible') },
      { label: 'Save visible as JSON', action: () => this.export('json', 'visible') },
      ...(sel ? [{ label: `Save selected lines (${fmtN(sel)})`, action: () => this.export('raw', 'selected') }] : []),
      { sep: true },
      { label: 'Report: notes & bookmarks (.md)', action: () => void this.exportReport('md') },
      { label: 'Report: interactive page (.html)', action: () => void this.exportReport('html') },
    ] };
  }

  /** Time key of the line to align a source with: the selected line of another source, or the time a split pane synced to. */
  private alignReference(e: LogEntry): { key: number; what: string } | null {
    const o = e.fields.origin ?? '';
    const sel = this.alignFrom;
    if (sel && sel !== e && (sel.fields.origin ?? '') !== o) {
      const k = this.store.timeKey(sel);
      if (k != null) return { key: k, what: `the selected line of ${sel.fields.origin ?? 'the log'}` };
    }
    if (this.syncKey != null) return { key: this.syncKey, what: 'the line selected in the other pane' };
    return null;
  }

  /** Right-click on a line: align its source's clock with another source, or set the offset by hand. */
  private clockMenu(e: LogEntry): MenuItem[] {
    if (e.unparsed || this.store.timeKey(e) == null) return [];
    const o = e.fields.origin ?? '';
    const cur = this.store.timeOffset(o);
    if (this.store.origins.size < 2 && this.syncKey == null && !cur) return [];
    const name = o || 'this log';
    const ref = this.alignReference(e);
    const items: MenuItem[] = [];
    if (ref) {
      const next = cur + (ref.key - this.store.timeKey(e)!);
      items.push({ label: `Align ${short(name, 24)} here (${formatOffset(next)})`, action: () => this.applyTimeOffset(o, next, `with ${ref.what}`) });
    } else items.push({ label: `Align ${short(name, 24)} here…`, disabled: true, hint: 'select a line of another source first' });
    items.push({ label: `Set time offset of ${short(name, 24)}…`, hint: cur ? formatOffset(cur) : undefined, action: () => { void this.askTimeOffset(o); } });
    if (o in this.store.runtimeTimeOffsets) items.push({ label: 'Reset offset', hint: (this.store.config.time?.offsets ?? {})[o] != null ? 'to the configuration' : undefined, action: () => this.applyTimeOffset(o, null) });
    return [{ label: 'Clock of this source', hint: cur ? formatOffset(cur) : undefined, submenu: items }];
  }

  private async askTimeOffset(origin: string) {
    const cur = this.store.timeOffset(origin);
    const v = await this.dialogs.ask(`Time offset of ${origin || 'this log'}`, 'Added to every timestamp of this source, e.g. -1.8s, +250ms, 2m or a number of milliseconds (0: none). Merged and side-by-side logs line up with it; shifted times are marked ⇄.', cur ? formatOffset(cur).replace('−', '-').replace(/ /g, '') : '');
    if (v == null) return;
    const ms = v.trim() === '' ? 0 : parseDuration(v.replace('−', '-'));
    if (ms == null) { this.toast(`“${esc(v)}” is no duration – e.g. -1.8s, +250ms or 2m`); return; }
    this.applyTimeOffset(origin, ms);
  }

  private applyTimeOffset(origin: string, ms: number | null, why = '') {
    const before = this.store.runtimeTimeOffsets[origin];
    const sel = this.selected != null ? this.store.entries.find((x) => x.id === this.selected) : undefined;
    this.store.setTimeOffset(origin, ms);
    this.refresh();
    if (sel) this.selectEntry(sel);
    const now = this.store.timeOffset(origin);
    this.toast(`Clock of ${esc(origin || 'this log')}: ${now ? esc(formatOffset(now)) : 'no offset'}${why ? ` (aligned ${esc(why)})` : ''}`, {
      undo: () => { this.store.setTimeOffset(origin, before ?? null); this.refresh(); },
    });
  }

  private facetMenu(field: string, value: string): MenuItem[] {
    const fr = this.result?.facets.find((f) => f.field === field);
    const label = fr?.values.find((v) => v.value === value)?.label ?? value;
    return [
      { heading: `${this.fieldLabel(field)}: ${short(label, 28)}` },
      { label: 'Show only this', hint: 'Alt+click', action: () => this.onlyValue(field, value) },
      { label: 'Exclude this', action: () => this.excludeValue(field, value) },
      { label: 'Search for this value', hint: 'adds to the search', action: () => this.searchFor(value) },
      ...(this.search.query ? [{ label: 'Search only for this value', hint: 'replaces the search', action: () => this.searchFor(value, { replace: true }) }] : []),
      { label: 'Copy value', action: () => this.copy(value, 'value') },
      { label: 'Copy name', disabled: label === value, action: () => this.copy(label, 'name') },
      this.displayMenu(field),
      ...(field === 'span' && this.store.spanNames.includes(value) ? [{ label: `Span analysis “${short(value, 20)}”…`, action: () => this.showSpans(value) }] : []),
      { label: 'Watch this value (count & notify)…', action: () => this.editWatch(undefined, { name: `${this.fieldLabel(field)}=${short(label, 18)}`, field, regex: `^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$` }) },
      ...(/^-?\d+(?:[.,]\d+)?\s*\S{0,3}$/.test(value) ? [{ label: `Chart ${this.fieldLabel(field)} over time…`, action: () => this.editMetric(undefined, { name: field, field, regex: '(-?\\d+(?:[.,]\\d+)?)', by: this.defaultSplit() }) }] : []),
      { sep: true },
      { heading: this.fieldLabel(field) },
      { label: 'Include all', action: () => this.setFacetAll(field, 'all') },
      { label: 'Include none', action: () => this.setFacetAll(field, 'none') },
      { label: 'Invert', action: () => this.setFacetAll(field, 'inv') },
      { label: 'Collapse section', action: () => this.toggleSection(`facet:${field}`) },
      { label: 'Clear all filters', disabled: !this.hasFilters(), action: () => this.clearFiltersUI() },
    ];
  }

  private formatMenu(id: string): MenuItem[] {
    const slot = this.store.compiled.slots.find((s) => s.def.id === id)!;
    return [
      { heading: slot.def.name },
      ...(['off', 'plain', 'emoji'] as const).map((v) => ({ label: v === 'off' ? 'Off' : v === 'plain' ? 'Plain' : 'Emoji', checked: slot.variant === v, action: () => this.setFormatVariant(id, v) })),
      { sep: true },
      { label: 'Show only this format', action: () => this.onlyValue('fmt', id) },
      { label: 'Exclude this format', action: () => this.excludeValue('fmt', id) },
      ...(slot.custom ? [
        { sep: true },
        { label: 'Edit in studio…', disabled: (slot.def.kind ?? 'regex') !== 'regex', action: () => this.formatStudio([...this.sampleLines(id), ...(slot.def.samples ?? [])], this.userConfig.formats?.find((f) => f.id === id) ?? slot.def) },
        { label: 'Delete format', action: () => this.deleteFormat(id) },
      ] : []),
    ];
  }

  /** Remove a custom format (Undo in the toast brings it back). Dispatches `logbuch:save-format` with the new list. */
  deleteFormat(id: string): void {
    const list = [...(this.userConfig.formats ?? [])];
    const i = list.findIndex((f) => f.id === id);
    if (i < 0) return;
    const [def] = list.splice(i, 1);
    const apply = (formats: FormatDefinition[]) => {
      this.setConfig({ ...this.userConfig, formats });
      this.dispatchEvent(new CustomEvent('logbuch:save-format', { detail: { format: null, formats, deleted: id }, bubbles: true, composed: true }));
    };
    apply(list);
    this.toast(`Format “${esc(def.name)}” deleted`, { undo: () => { const l = [...(this.userConfig.formats ?? [])]; l.splice(Math.min(i, l.length), 0, def); apply(l); } });
  }

  /** Resolved badge look: column menu choice > column config > global config > auto. */
  private badgeLook(c: ColumnDefinition, text: string, auto: Exclude<BadgeStyle, 'auto'> = 'filled'): Exclude<BadgeStyle, 'auto'> {
    const s = this.badgeStyles[this.colKey(c)] ?? c.badgeStyle ?? this.store.config.badgeStyle ?? 'auto';
    if (s !== 'auto') return s;
    return /\p{Extended_Pictographic}/u.test(text) ? 'plain' : auto;
  }

  private badgeMenu(col: ColumnDefinition): MenuItem {
    const k = this.colKey(col);
    const cur = this.badgeStyles[k];
    const set = (s: BadgeStyle | undefined) => { if (s) this.badgeStyles[k] = s; else delete this.badgeStyles[k]; this.lastFacetHtml = ''; this.renderRows(); this.renderFacets(); this.stateChanged(); };
    const opts: [BadgeStyle | undefined, string][] = [[undefined, `As configured (${col.badgeStyle ?? this.store.config.badgeStyle ?? 'auto'})`], ['auto', 'Automatic: emoji without box, text in a box'], ['plain', 'Only emoji / text, no background'], ['outline', 'Coloured outline'], ['filled', 'Coloured box']];
    return { label: 'Badge background', submenu: opts.map(([s, label]) => ({ label, checked: cur === s, action: () => set(s) })) };
  }

  private columnMenu(col?: ColumnDefinition): MenuItem[] {
    const items: MenuItem[] = [];
    if (col) {
      items.push({ label: `Hide "${col.label ?? col.field}"`, action: () => { this.hideColumn(this.colKey(col)); } });
      items.push({ label: 'Move and size', submenu: this.columnArrangeItems(col) });
      if (col.render === 'badge' || col.render === 'tag') items.push(this.badgeMenu(col));
      if (col.field && !['time', 'level'].includes(col.render ?? '') && col.render !== 'badge' && col.render !== 'time') items.push(this.displayMenu(col.field));
      if ((col.field === 'duration' || col.field === 'span') && this.store.spanNames.length) items.push({ label: 'Span analysis…', action: () => this.showSpans() });
      if (col.render === 'time') {
        items.push({ label: 'Time format', submenu: this.timeFormatMenu() });
        if (this.anchors.length) items.push({ label: `Remove time anchors (${this.anchors.length})`, action: () => { this.anchors = []; this.renderRows(); this.renderStatus(); this.stateChanged(); } });
      }
      items.push({ sep: true });
    }
    items.push({ heading: this.compactColumns() ? 'Columns (compact for this narrow pane)' : 'Columns' });
    for (const c of this.columnsAll()) {
      const k = this.colKey(c);
      const shown = this.columns().includes(c);
      items.push({ label: `${c.label ?? c.field ?? k}${!shown && this.autoHidden(c) ? ' (no values in this log)' : ''}`, checked: shown, action: () => {
        this.takeColumns();
        if (!shown) { this.hiddenColumns.delete(k); if (this.autoHidden(c)) this.shownColumns.add(k); this.renderHeader(); this.renderRows(); this.stateChanged(); } else this.hideColumn(k);
      } });
    }
    items.push({ sep: true },
      { label: 'Move and size', hint: 'keyboard', submenu: this.columns().map((c) => ({ label: c.label ?? c.field ?? this.colKey(c), submenu: this.columnArrangeItems(c) })) },
      { label: 'Show all columns', action: () => { this.userColumns = true; this.hiddenColumns.clear(); for (const c of this.columnsAll()) this.shownColumns.add(this.colKey(c)); this.renderHeader(); this.renderRows(); this.stateChanged(); } },
      { label: 'Reset widths and order', disabled: !Object.keys(this.colWidths).length && !this.colOrder.length, action: () => { this.colWidths = {}; this.colOrder = []; this.renderHeader(); this.renderRows(); this.stateChanged(); } },
      { label: 'Wrap long messages (3 lines)', checked: this.wrap, action: () => { this.setWrap(!this.wrap); this.stateChanged(); } });
    return items;
  }

  /** Keyboard / menu alternatives to dragging a column header or its edge. */
  private columnArrangeItems(col: ColumnDefinition): MenuItem[] {
    const key = this.colKey(col);
    const shown = this.columns().map((c) => this.colKey(c));
    const i = shown.indexOf(key);
    const move = (d: number) => {
      const order = this.orderedKeys(this.columnsAll().map((c) => this.colKey(c)));
      const vis = order.filter((k) => shown.includes(k));
      const j = vis.indexOf(key), other = vis[j + d];
      if (other == null) return;
      const a = order.indexOf(key), b = order.indexOf(other);
      [order[a], order[b]] = [order[b], order[a]];
      this.colOrder = order; this.renderHeader(); this.renderRows(); this.stateChanged();
      this.announce(`${col.label ?? key} moved ${d < 0 ? 'left' : 'right'}`);
    };
    const cur = (): number => { const w = this.colWidths[key] ?? this.width(col); return typeof w === 'number' ? w : this.shownWidthPx(key); };
    const size = (px: number | null) => {
      if (px == null) delete this.colWidths[key]; else this.colWidths[key] = Math.max(40, Math.round(px));
      this.renderHeader(); this.renderRows(); this.stateChanged();
    };
    return [
      { label: 'Move left', disabled: i <= 0, action: () => move(-1) },
      { label: 'Move right', disabled: i < 0 || i >= shown.length - 1, action: () => move(1) },
      { sep: true },
      { label: 'Wider', hint: '+40 px', action: () => size(cur() + 40) },
      { label: 'Narrower', hint: '−40 px', action: () => size(cur() - 40) },
      { label: 'Width…', action: async () => { const v = await this.dialogs.ask('Column width', `Width of “${col.label ?? key}” in pixels (empty: default)`, String(Math.round(cur()))); if (v == null) return; size(v.trim() ? +v || null : null); } },
      { label: 'Default width', disabled: this.colWidths[key] == null, action: () => size(null) },
    ];
  }

  /** The rendered width of a column in px (its header cell), for flexible columns. */
  private shownWidthPx(key: string): number {
    const i = this.columns().findIndex((c) => this.colKey(c) === key);
    const cell = this.els.hdr.children[i] as HTMLElement | undefined;
    return cell?.getBoundingClientRect().width || 160;
  }

  private hideColumn(k: string) {
    this.takeColumns();
    if (k === 'origin') this.userHiddenOrigin = true;
    this.hiddenColumns.add(k); this.shownColumns.delete(k);
    this.renderHeader(); this.renderRows(); this.stateChanged();
  }

  private viewsMenu(): MenuItem[] {
    const cfgViews = this.store.config.views ?? [];
    const items: MenuItem[] = [];
    if (cfgViews.length) items.push({ heading: 'From configuration' }, ...cfgViews.map((v) => ({ label: v.name, action: () => this.applyView(v) })));
    if (this.savedViews.length) items.push({ sep: true }, { heading: 'Saved' }, ...this.savedViews.map((v) => ({ label: v.name, action: () => this.applyView(v) })));
    if (!items.length) items.push({ label: 'No saved views yet', disabled: true });
    items.push({ sep: true },
      { label: 'Save current view…', action: async () => { const n = await this.dialogs.ask('Save view', 'Name of the view'); if (n) this.saveView(n); } },
      { label: 'Delete a saved view…', disabled: !this.savedViews.length, action: () => this.openMenu(this.savedViews.map((v) => ({ label: `Delete “${v.name}”`, action: () => { this.savedViews = this.savedViews.filter((x) => x !== v); this.stateChanged(); } })), this.menuAnchor(this.els.viewBtn)) },
      { label: 'Copy views as JSON', disabled: !this.savedViews.length, action: () => this.copy(JSON.stringify(this.savedViews, null, 2), 'views for the config ("views": …)') },
      { label: 'Reset to defaults', action: () => { this.clearFiltersUI(true); this.hiddenColumns = new Set(this.columnsAll().filter((c) => c.visible === false).map((c) => this.colKey(c))); this.context = 0; this.refresh(); } });
    return items;
  }

  /** Compare the current log with another one by message pattern. */
  async compareWith(other: string | string[], name = 'other log'): Promise<PatternDiff[]> {
    const tmp = new LogStore(this.store.config, { builtins: this.store.builtinFormats });
    await tmp.loadAsync(other);
    const diff = comparePatterns(tmp.entries, this.store.entries);
    this.lastCompare = { diff, name, filter: diff.some((d) => d.status === 'new') ? 'new' : 'all' };
    this.showCompare();
    return diff;
  }

  private pickFileAndCompare() {
    // hosts without file inputs (e.g. VS Code) can cancel this event and call compareWith themselves
    const ev = new CustomEvent('logbuch:pick-compare', { cancelable: true, bubbles: true, composed: true });
    if (!this.dispatchEvent(ev)) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      if (!f) return;
      // same decoders as opening files: .gz, .zip, .tar, UTF-16, rotated parts
      const { logs, errors } = await decodeFiles([{ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }]);
      if (!logs.length) { this.toast(`Could not read ${esc(f.name)}${errors.length ? `: ${esc(errors.join(' · '))}` : ''}`); return; }
      await this.compareWith(groupRotated(logs).map((g) => g.text).join('\n'), f.name);
    });
    input.click();
  }

  /** The last comparison (⋯ → Compare results) – reopened with the tab that was chosen last. */
  private showCompare() {
    const last = this.lastCompare;
    if (!last) return;
    const { diff, name } = last;
    const counts = (st: string) => diff.filter((d) => st === 'all' || d.status === st).length;
    const body = this.dialogs.show(`Compare: ${name} (A) → current log (B)`, '');
    const tips: Record<string, string> = {
      new: 'only in the current log (B)', gone: 'only in the other log (A)', more: 'at least twice as often in B as in A',
      fewer: 'at most half as often in B as in A', same: 'in both, less than a factor of 2 apart', all: 'every pattern',
    };
    const draw = () => {
      const filter = last.filter;
      const rows = diff.filter((d) => filter === 'all' || d.status === filter).slice(0, 500);
      body.innerHTML = `<div class="tabs">${(['new', 'gone', 'more', 'fewer', 'same', 'all'] as const).map((st) => `<button class="btn ${filter === st ? 'on' : ''}" data-st="${st}" title="${esc(tips[st])}">${st} (${counts(st)})</button>`).join('')}</div>
        <p class="hint">Lines are grouped into patterns that ignore numbers, ids, addresses and times; counts are A → B. <b>new</b> / <b>gone</b>: only in one log · <b>more</b> / <b>fewer</b>: at least twice / at most half as often in B · <b>same</b>: less than a factor of 2 apart. Click a row to show those lines in the current log; ⋯ → Compare results opens this again.</p>
        <table class="diff">${rows.map((d, i) => `<tr data-i="${i}"><td><span class="st ${d.status}">${d.status}</span></td><td style="white-space:nowrap">${d.a} → ${d.b}</td><td class="p">${esc(d.pattern)}</td></tr>`).join('')}</table>`;
      body.querySelectorAll<HTMLButtonElement>('[data-st]').forEach((b) => b.addEventListener('click', () => { last.filter = b.dataset.st as typeof last.filter; draw(); }));
      body.querySelectorAll<HTMLElement>('tr[data-i]').forEach((tr) => tr.addEventListener('click', () => {
        const d = rows[+tr.dataset.i!];
        if (!d.b) { this.toast('This pattern only occurs in the other log'); return; }
        this.dialogs.dismiss();
        this.included.pattern = new Set([d.pattern]);
        this.refresh();
      }));
    };
    draw();
  }

  /** Collapse runs of lines with the same message pattern into one row with “× n”. */
  setCollapseRepeats(on: boolean): void {
    this.collapseRepeats = on;
    this.expandedRuns.clear();
    this.refresh();
  }

  private toggleRun(id: number) {
    if (this.expandedRuns.has(id)) this.expandedRuns.delete(id); else this.expandedRuns.add(id);
    if (this.expandedRuns.size > 5000) this.expandedRuns.clear();
    this.follow = false; this.syncFollow();
    this.refresh();
  }

  /** Jump to a line: select it, or – when filters hide it – show it in context (undoable). */
  private revealEntry(e: LogEntry) {
    this.dialogs.dismiss();
    this.follow = false; this.syncFollow();
    if (this.result?.view.includes(e)) this.selectEntry(e);
    else this.showInContext(e);
  }

  /** Span analysis: count, p50/p95/max, slowest instances and open spans per span definition. */
  showSpans(name?: string) {
    const names = this.store.spanNames;
    if (!names.length) { this.toast('No spans are configured – add <code>spans</code> to the configuration (start and end line of a duration)'); return; }
    let cur = name && names.includes(name) ? name : this.lastSpanTab && names.includes(this.lastSpanTab) ? this.lastSpanTab : names[0];
    const body = this.dialogs.show('Span analysis', '');
    body.closest('.dialog')?.classList.add('wide');
    const draw = () => {
      this.lastSpanTab = cur;
      const within = this.spansAll ? undefined : this.filteredEntries();
      const filtered = !!within && within.length < this.store.entries.length;
      const st = this.store.spanStats({ name: cur, slowest: 25, within })[0];
      const lastKey = this.store.entries.length ? this.store.timeKey(this.store.entries[this.store.entries.length - 1]) : null;
      const time = (e: LogEntry) => esc(this.store.timeText(e, this.timeZone));
      const what = (e: LogEntry) => esc(short(e.fields.msg ?? e.raw, 90));
      const keyOf = (e: LogEntry) => { const def = (this.store.config.spans ?? []).find((x) => x.name === cur); return def?.key ? e.fields[def.key] ?? '' : ''; };
      const slow = st.slowest.map((e, i) => {
        const start = this.store.spanStartOf(e);
        return `<tr data-end="${i}"><td class="num">${esc(fmtMs(+e.fields.duration))}</td><td class="nw">${start ? time(start) : '–'}</td><td class="nw">${esc(keyOf(e))}</td><td class="p">${what(e)}</td><td class="nw">${start ? `<button class="lnk" data-start="${i}" title="Jump to the start line">start</button> · ` : ''}<button class="lnk" data-end="${i}" title="Jump to the end line">end</button></td></tr>`;
      }).join('');
      const open = st.open.slice(0, 200).map((e, i) => {
        const k = this.store.timeKey(e);
        const age = k != null && lastKey != null ? `${fmtMs(Math.max(0, lastKey - k))} before the last line` : '';
        return `<tr data-open="${i}"><td class="nw">${time(e)}</td><td class="nw">${esc(keyOf(e))}</td><td class="p">${what(e)}</td><td class="nw muted">${esc(age)}</td></tr>`;
      }).join('');
      const stat = (label: string, v: number | null, tip: string) => `<div class="sp-stat" title="${esc(tip)}"><span>${label}</span><b>${v == null ? '–' : esc(fmtMs(v))}</b></div>`;
      body.innerHTML = (names.length > 1 ? `<div class="tabs">${names.map((n) => `<button class="btn ${n === cur ? 'on' : ''}" data-span="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : '')
        + `<div class="sp-stats"><div class="sp-stat"><span>count</span><b>${fmtN(st.count)}</b></div>${stat('p50', st.p50, 'Median: half of the spans were faster')}${stat('p95', st.p95, '95 % of the spans were at most this long')}${stat('max', st.max, 'Slowest span')}${stat('mean', st.mean == null ? null : Math.round(st.mean), 'Average')}<div class="sp-stat${st.open.length ? ' warn' : ''}" title="Started, but no end line (yet)"><span>open</span><b>${fmtN(st.open.length)}</b></div></div>`
        + `<div class="seg sp-scope" role="group" aria-label="Lines used"><button class="btn${this.spansAll ? '' : ' on'}" data-scope="visible" aria-pressed="${!this.spansAll}" title="Only spans whose end line (open spans: start line) passes the current filters, search and time range">Visible lines</button><button class="btn${this.spansAll ? ' on' : ''}" data-scope="all" aria-pressed="${this.spansAll}" title="Every loaded line, filters do not apply">All lines</button></div>`
        + `<p class="hint">${this.spansAll ? `Computed over all ${fmtN(this.store.entries.length)} loaded lines (filters do not apply).` : filtered ? `Computed over the ${fmtN(within!.length)} visible lines of ${fmtN(this.store.entries.length)} (filters, search and time range apply).` : `Computed over the visible lines – no filter is active, so these are all ${fmtN(this.store.entries.length)} lines.`} Click a row to jump to its end line – hidden lines are shown in context. <button class="lnk" data-only>Show only “${esc(cur)}” end lines</button></p>`
        + `<h4>Slowest${st.count > st.slowest.length ? ` ${st.slowest.length} of ${fmtN(st.count)}` : ''}</h4>`
        + (slow ? `<table class="diff spans"><tr class="th"><td>duration</td><td>started</td><td>key</td><td>end line</td><td></td></tr>${slow}</table>` : `<p class="muted">${within ? 'No complete span among the visible lines.' : 'No complete span yet.'}</p>`)
        + `<h4>Open – no end line${st.open.length > 200 ? ' (first 200)' : ''}</h4>`
        + (open ? `<table class="diff spans"><tr class="th"><td>started</td><td>key</td><td>start line</td><td></td></tr>${open}</table>` : '<p class="muted">Every span that started also ended.</p>');
      body.querySelectorAll<HTMLButtonElement>('[data-span]').forEach((b) => b.addEventListener('click', () => { cur = b.dataset.span!; draw(); }));
      body.querySelectorAll<HTMLButtonElement>('[data-scope]').forEach((b) => b.addEventListener('click', () => { this.spansAll = b.dataset.scope === 'all'; draw(); body.querySelector<HTMLButtonElement>(`[data-scope="${b.dataset.scope}"]`)?.focus(); }));
      body.querySelector('[data-only]')?.addEventListener('click', () => { this.dialogs.dismiss(); this.included.span = new Set([cur]); this.refresh(); });
      body.querySelectorAll<HTMLElement>('tr[data-end], tr[data-open]').forEach((tr) => tr.addEventListener('click', (ev) => {
        const t = (ev.target as HTMLElement).closest<HTMLElement>('[data-start],[data-end],[data-open]')!;
        if (t.dataset.start !== undefined) { const s0 = this.store.spanStartOf(st.slowest[+t.dataset.start]); if (s0) this.revealEntry(s0); return; }
        if (t.dataset.end !== undefined) { this.revealEntry(st.slowest[+t.dataset.end]); return; }
        this.revealEntry(st.open[+t.dataset.open!]);
      }));
    };
    draw();
  }

  /** Toolbar controls hidden in narrow layouts (see the container queries in the styles) move into the ⋯ menu. */
  /** The toolbar button a menu belongs to, or ⋯ when that button is hidden in a narrow layout. */
  private menuAnchor(btn: HTMLElement): HTMLElement { return btn.getClientRects().length ? btn : this.els.actBtn; }

  /**
   * The ⋯ menu: a few groups instead of one long list. Live controls and Export/Report sit at the top (reachable
   * without pausing), everything else in submenus; items for features that are not in use are left out.
   */
  private actionsMenu(): MenuItem[] {
    const sel = this.selection.size;
    const selEntry = this.selected !== null ? this.store.entries.find((x) => x.id === this.selected) : undefined;
    const visible = this.result?.view.length ?? 0;
    const live = this.liveItems();
    return [
      ...(live.length > 1 ? [...live, { sep: true }] : []),
      { label: 'Export…', hint: 'format, lines, time', action: () => this.showExportDialog() },
      { label: 'Report…', hint: 'notes & bookmarks', action: () => this.reportDialog() },
      { label: 'Copy & quick export', submenu: [
        { heading: 'Copy' },
        { label: `Copy selected lines (${fmtN(sel)})`, hint: 'Ctrl+C', disabled: !sel, action: () => this.copy(this.entriesFor('selected').map((e) => e.raw).join('\n'), `${sel} lines`) },
        { label: `Copy visible lines (${fmtN(visible)})`, action: () => this.copy(this.entriesFor('visible').map((e) => e.raw).join('\n'), `${fmtN(visible)} lines`) },
        { label: 'Copy visible lines as shown', action: () => this.copy(this.asShown(this.entriesFor('visible'), true), 'visible lines as shown') },
        { sep: true },
        { heading: 'Save a file' },
        { label: 'Export visible lines (.log)', action: () => this.export('raw', 'visible') },
        { label: 'Export visible as shown (.tsv)', action: () => this.export('shown', 'visible') },
        { label: 'Export visible as JSON', action: () => this.export('json', 'visible') },
        ...(sel ? [{ label: `Export selected lines (${fmtN(sel)})`, action: () => this.export('raw', 'selected') }] : []),
        { label: 'Export whole log (.log)', action: () => this.export('raw', 'all') },
        { sep: true },
        { label: 'Report: notes & bookmarks (.md)', action: () => void this.exportReport('md') },
        { label: 'Report: interactive page (.html)', action: () => void this.exportReport('html') },
      ] },
      { sep: true },
      { label: 'Go to', submenu: this.goToItems() },
      { label: 'Search & filters', submenu: [
        { label: 'Clear filters', disabled: !this.hasFilters(), action: () => this.clearFiltersUI() },
        { label: 'Reset filters to defaults', action: () => this.clearFiltersUI(true) },
        { label: 'Context lines around hits', hint: this.context ? `±${this.context}` : 'like grep -C', submenu: this.contextMenu() },
        { label: 'Saved views', submenu: this.viewsMenu() },
        { label: 'Collapse repeated lines (× n)', hint: 'same pattern', checked: this.collapseRepeats, action: () => this.setCollapseRepeats(!this.collapseRepeats) },
        { sep: true },
        ...this.searchMenu().slice(2),
      ] },
      { label: 'Analyse', submenu: this.analyseItems() },
      { label: 'View', submenu: this.viewMenu() },
      ...(this.bookmarks.size ? [{ label: `Clear bookmarks and notes (${fmtN(this.bookmarks.size)})`, action: () => this.clearBookmarks() }] : []),
      ...(this.anchors.length ? [{ label: 'Clear time anchors', action: () => { this.anchors = []; this.renderRows(); this.renderStatus(); this.renderChips(); this.stateChanged(); } }] : []),
      ...(this.marks.length ? [{ label: `Clear color marks (${this.marks.length})`, action: () => { this.marks = []; this.renderRows(); this.stateChanged(); } }] : []),
      this.removeMenu(selEntry),
      { sep: true },
      { label: 'Keyboard shortcuts', hint: '?', action: () => this.showHelp() },
    ];
  }

  /** Pause/resume and the connection state (only while the log is live). */
  private liveItems(): MenuItem[] {
    if (!this.live && !this.isPaused) return [];
    const held = this.pausedBuffer.length;
    return [
      { heading: `Live · ${this.liveLabel()}` },
      { label: this.isPaused ? `Resume (${fmtN(held)} held back)` : 'Pause incoming lines', hint: 'P', action: () => this.togglePause() },
      ...(this.follow ? [] : [{ label: 'Follow the end again', hint: 'End', action: () => this.setFollow(true) }]),
    ];
  }

  /** P, the Live pill and the menus: pause or resume, with a toast that says what happens. */
  private togglePause() {
    if (!this.live && !this.isPaused) { this.toast('Nothing to pause – this log gets no live lines'); return; }
    this.setPaused(!this.isPaused);
    this.toast(this.isPaused ? 'Paused – new lines are held back (Export still works)' : 'Resumed');
  }

  /** Human words for the connection state. */
  private liveLabel(): string {
    const s = this.sourceStatus;
    if (this.isPaused) return `Paused · ${fmtN(this.pausedBuffer.length)} new`;
    if (s === 'connecting') return this.lostAt != null ? 'Reconnecting…' : 'Connecting…';
    if ((s === 'closed' || s === 'error') && this.stopSource) return s === 'error' ? 'Connection error' : 'Reconnecting…';
    if (s === 'closed' || s === 'error') return 'Stopped';
    return 'Live';
  }

  /** The Live pill in the toolbar (only while lines arrive): state, held lines, a click pauses or resumes. */
  private renderLive() {
    if (!this.els) return;
    const b = this.els.liveBtn, live = this.live || this.isPaused;
    if (b.hidden === live) b.hidden = !live;
    this.syncFollow();
    if (live) {
      const label = this.liveLabel();
      const st = this.isPaused ? 'paused' : label === 'Live' ? 'on' : label === 'Stopped' ? 'off' : 'wait';
      const html = `<i class="dot ${st}" aria-hidden="true"></i>${esc(label)}${this.isPaused ? '' : ' <span class="lv-act" aria-hidden="true">⏸</span>'}`;
      if (b.innerHTML !== html) b.innerHTML = html;
      b.className = `btn livebtn s-${st}`;
      b.setAttribute('aria-pressed', String(this.isPaused));
      b.title = this.isPaused ? `Paused: ${plural(this.pausedBuffer.length, 'new line is', 'new lines are')} held back${this.pausedDropped ? ` (${fmtN(this.pausedDropped)} older ones dropped – limit maxLines)` : ''} – click or P to resume` : `${label}${this.sourceDetail ? ` – ${this.sourceDetail}` : ''} – click or P to pause (export works without pausing)`;
    }
    // “↓ n new lines”: Follow is off and lines arrived since
    const nb = this.els.newBtn, n = this.follow ? 0 : this.newSinceUnfollow;
    nb.classList.toggle('on', n > 0);
    if (n > 0) { const t = `↓ ${plural(n, 'new line')}`; if (nb.textContent !== t) nb.textContent = t; }
  }

  /** Errors and warnings in the current view (for the toolbar button). */
  private levelCounts(): { err: number; warn: number } {
    const view = this.result?.view ?? [];
    const cache = this.levelCache;
    if (cache && cache.view === view) return cache;
    const order = this.store.compiled.levelOrder;
    const errR = order.indexOf('ERROR'), warnR = order.indexOf('WARN');
    let err = 0, warn = 0;
    const rank = new Map<string, number>();
    if (errR >= 0) for (const e of view) {
      const v = e.fields.level;
      if (v == null) continue;
      let r = rank.get(v);
      if (r === undefined) { r = order.indexOf(levelAlias(v)); rank.set(v, r); }
      if (r >= errR) err++; else if (warnR >= 0 && r >= warnR) warn++;
    }
    this.levelCache = { view, err, warn };
    return this.levelCache;
  }
  private levelCache: { view: LogEntry[]; err: number; warn: number } | null = null;

  /** Toolbar: “✖ 313 ⚠ 310 ▾” – the most important numbers at a glance; hidden when the view has neither. */
  private renderLevelButton() {
    const b = this.els.lvlBtn;
    const { err, warn } = this.levelCounts();
    const on = err + warn > 0;
    if (b.hidden === on) b.hidden = !on;
    if (!on) return;
    const html = `${err ? `<span class="lv-e">✖ ${fmtN(err)}</span>` : ''}${warn ? `<span class="lv-w">⚠ ${fmtN(warn)}</span>` : ''}<span class="lv-more" aria-hidden="true">▾</span>`;
    if (b.innerHTML !== html) b.innerHTML = html;
    b.setAttribute('aria-label', `${plural(err, 'error')}, ${plural(warn, 'warning')} in view – next ${err ? 'error' : 'warning'}`);
  }

  /** The errors button's menu: jumps and a quick filter. */
  private levelMenu(): MenuItem[] {
    const { err, warn } = this.levelCounts();
    const only = /(^|\s)level:>=warn(\s|$)/.test(this.search.query);
    return [
      { heading: `${plural(err, 'error')} · ${plural(warn, 'warning')} in view` },
      { label: 'Next error', hint: 'E', disabled: !err, action: () => this.jumpLevel('error', 1) },
      { label: 'Previous error', hint: 'Shift+E', disabled: !err, action: () => this.jumpLevel('error', -1) },
      { label: 'Next warning', hint: 'W', disabled: !warn, action: () => this.jumpLevel('warn', 1) },
      { label: 'Previous warning', hint: 'Shift+W', disabled: !warn, action: () => this.jumpLevel('warn', -1) },
      { sep: true },
      { label: 'Only errors and warnings', hint: 'level:>=warn', checked: only, action: () => this.setSearch(only ? this.search.query.replace(/(^|\s)level:>=warn(?=\s|$)/, '').trim() : `level:>=warn ${this.search.query}`.trim()) },
    ];
  }

  /** Context lines (±N) as menu items. */
  private contextMenu(): MenuItem[] {
    return [0, 2, 5, 10, 25].map((n) => ({ label: n ? `±${n} lines around every hit` : 'No context lines', checked: this.context === n, action: () => this.setContext(n) }));
  }

  /** Neighbour lines around every visible line (like grep -C); 0 = none. Shown as a filter chip. */
  setContext(n: number): void { this.context = Math.max(0, Math.round(n) || 0); this.refresh(); }

  private timeZoneMenu(): MenuItem[] {
    const zones = [...TIME_ZONES];
    if (!zones.includes(this.timeZone)) zones.push(this.timeZone);
    const label = (z: string) => (z === 'source' ? 'As logged' : z === 'utc' ? 'UTC' : z === 'local' ? 'Local time' : z);
    return [...zones.map((z) => ({ label: label(z), checked: z === this.timeZone, action: () => { this.setTimeZone(z); this.stateChanged(); } })), { sep: true },
      { label: 'Other zone…', hint: 'e.g. Europe/Berlin', action: async () => {
        const z = await this.dialogs.ask('Time zone', 'IANA time zone, e.g. Europe/Berlin or America/New_York', this.timeZone.includes('/') ? this.timeZone : '');
        if (!z) return;
        try { new Intl.DateTimeFormat('en', { timeZone: z }); this.setTimeZone(z); this.stateChanged(); } catch { this.toast(`Unknown time zone “${esc(z)}”`); }
      } }];
  }

  /** View ▾: how the log is shown – time, columns, context, views, panels, theme. Nothing here filters by itself. */
  private viewMenu(): MenuItem[] {
    const tz = this.timeZone === 'source' ? 'as logged' : this.timeZone === 'utc' ? 'UTC' : this.timeZone === 'local' ? 'local' : this.timeZone;
    const tf = TIME_FORMATS.find((f) => f.id === this.timeFormat)?.label ?? this.timeFormat;
    const charts = this.metrics().length, machines = this.machines().length;
    return [
      { heading: 'Time' },
      { label: 'Time zone', hint: tz, submenu: this.timeZoneMenu() },
      { label: 'Time format', hint: tf.toLowerCase(), submenu: this.timeFormatMenu() },
      { label: 'Go to line or time…', hint: 'Ctrl+G', action: () => { void this.goToPrompt(); } },
      ...(this.anchors.length ? [{ label: `Clear time anchors (${this.anchors.length})`, action: () => { this.anchors = []; this.renderRows(); this.renderStatus(); this.renderChips(); this.stateChanged(); } }] : []),
      { sep: true },
      { heading: 'Table' },
      { label: 'Columns', submenu: this.columnMenu() },
      { label: 'Context lines', hint: this.context ? `±${this.context}` : 'none', submenu: this.contextMenu() },
      { label: 'Saved views', hint: this.savedViews.length + (this.store.config.views?.length ?? 0) ? String(this.savedViews.length + (this.store.config.views?.length ?? 0)) : undefined, submenu: this.viewsMenu() },
      { label: 'Wrap long messages (3 lines)', checked: this.wrap, action: () => { this.setWrap(!this.wrap); this.stateChanged(); } },
      { label: 'Collapse repeated lines (× n)', checked: this.collapseRepeats, action: () => this.setCollapseRepeats(!this.collapseRepeats) },
      this.displayMenu(null),
      { sep: true },
      { heading: 'Panels' },
      { label: 'Timeline', checked: this.showTimeline, action: () => { this.showTimeline = !this.showTimeline; this.renderTimeline(); this.stateChanged(); } },
      ...(charts || machines ? [{ label: `Charts and state lanes${charts + machines > 2 ? '' : ''}`, hint: [charts ? `${charts} ${charts === 1 ? 'chart' : 'charts'}` : '', machines ? `${machines} state` : ''].filter(Boolean).join(' · '), submenu: [
        { label: 'Folded into one line', checked: this.panelsAreFolded(), action: () => { this.panelsFolded = !this.panelsAreFolded(); this.renderCharts(); this.stateChanged(); } },
        ...(charts ? this.panelItems('metrics').slice(1) : []),
        ...(machines ? this.panelItems('stateMachines').slice(1) : []),
      ] }] : []),
      { label: 'Line details', checked: this.detailMode === 'panel', action: () => { this.dockClosedByUser = this.detailMode === 'panel'; this.detail = this.detailMode === 'panel' ? 'none' : 'panel'; if (this.lastDetail) this.renderDetail(this.lastDetail); this.stateChanged(); } },
      { label: 'Filters sidebar', checked: !this.sideHidden, action: () => { this.sideHidden = !this.sideHidden; this.applyLayout(); this.renderTimeline(); this.stateChanged(); } },
      { label: this.sideRight ? 'Sidebar on the left' : 'Sidebar on the right', action: () => { this.sideRight = !this.sideRight; this.applyLayout(); this.stateChanged(); } },
      ...(this.hasAttribute('no-theme-toggle') ? [] : [{ sep: true } as MenuItem, { label: 'Theme', hint: this.themeMode === 'auto' ? 'automatic' : this.themeMode, submenu: this.themeItems() }]),
    ];
  }

  /** Go to ▸ in the ⋯ menu. */
  private goToItems(): MenuItem[] {
    return [
      { label: 'Top', hint: 'Home', action: () => this.goTop() },
      { label: 'End and follow', hint: 'End', action: () => this.setFollow(true) },
      { label: 'Line or time…', hint: 'Ctrl+G', action: () => { void this.goToPrompt(); } },
      { sep: true },
      { label: 'Next error', hint: 'E', action: () => this.jumpLevel('error', 1) },
      { label: 'Next warning', hint: 'W', action: () => this.jumpLevel('warn', 1) },
      ...(this.search.query ? [{ label: 'Next match', hint: 'Enter / n', action: () => this.nextMatch(1) }] : []),
      ...(this.store.watchStatus().length ? [{ label: `Next hit of “${short(this.currentWatch ?? this.store.watchStatus()[0].name, 20)}”`, hint: 'H', action: () => this.jumpCurrentWatch(1) }] : []),
      ...(this.bookmarks.size ? [
        { label: 'Next bookmark', hint: 'F2', action: () => this.jumpBookmark(1) },
        { label: 'Previous bookmark', hint: 'Shift+F2', action: () => this.jumpBookmark(-1) },
      ] : []),
    ];
  }

  /** Analyse ▸: features that build on the log; span analysis only when the log has spans. */
  private analyseItems(): MenuItem[] {
    return [
      { label: 'Add watch (count & notify)…', action: () => this.editWatch() },
      { label: 'Add chart…', action: () => this.editMetric(undefined, { by: this.defaultSplit() }) },
      { label: 'Add state machine…', action: () => this.editMachine(undefined, { key: this.defaultSplit() }) },
      ...(this.store.spanNames.length ? [{ label: 'Span analysis…', hint: 'durations', action: () => this.showSpans() }] : []),
      { sep: true },
      { label: 'Compare with another log…', action: () => this.pickFileAndCompare() },
      ...(this.lastCompare ? [{ label: `Compare results (${short(this.lastCompare.name, 24)})…`, action: () => this.showCompare() }] : []),
      { label: 'Format studio…', hint: 'own formats', action: () => this.formatStudio(this.result && this.result.unparsed > 0 ? this.unparsedLines() : undefined) },
      ...(this.store.runtimeWatches.length ? [{ sep: true } as MenuItem, ...this.store.runtimeWatches.map((w) => ({ label: `Remove watch “${w.name}”`, action: () => this.removeItemUI('watches', w.name) }))] : []),
    ];
  }

  /** “＋ Watch, chart or state machine…” in the sidebar. */
  private addMenu(): MenuItem[] {
    return [
      { heading: 'Add' },
      { label: 'Watch – count lines and get notified…', action: () => this.editWatch() },
      { label: 'Chart – a number over time…', action: () => this.editMetric(undefined, { by: this.defaultSplit() }) },
      { label: 'State machine – states over time…', action: () => this.editMachine(undefined, { key: this.defaultSplit() }) },
      { sep: true },
      { label: 'Tip: right-click a value or a line', disabled: true, hint: 'it fills the form' },
    ];
  }

  /** The “＋ Add” link shows where the empty sections were; “Show unparsed lines” only when there are some. */
  private renderAddLink() {
    const r = this.result!;
    const row = this.els.unparsedRow as HTMLElement;
    const show = r.unparsed > 0 || !this.showUnparsed;
    if (row.hidden === show) row.hidden = !show;
  }

  private goTop() {
    this.follow = false; this.syncFollow();
    this.els.scroller.scrollTop = 0;
    // the selection goes along, so E, ↓ and F2 continue from the top (as in less / lnav)
    const view = this.result?.view ?? [];
    if (view.length) this.clickSelect(0, {} as MouseEvent);
  }

  /** Charts and lanes start folded into a summary line when there are more than two of them. */
  private panelsAreFolded(): boolean { return this.panelsFolded ?? this.metrics().length + this.machines().length > 2; }

  /** Notes of the query parser (no field …, `or` read as OR …) – muted, below the box; errors stay red. */
  private renderHints() {
    const el = this.els.qhint;
    const hints = this.querySyntax && this.search.query.trim() && !this.queryErrors.length ? this.parsedQuery().hints ?? [] : [];
    const text = hints.join(' · ');
    if (el.textContent !== text) el.textContent = text;
    this.els.searchBox.classList.toggle('hinted', !!text);
    const q = this.els.q;
    if (this.queryErrors.length || this.result?.searchError) q.setAttribute('aria-invalid', 'true'); else q.removeAttribute('aria-invalid');
  }

  /** The keyboard shortcut list (the `?` key). */
  showShortcuts(): void { this.showHelp(); }

  private showHelp() {
    const keys: [string, string][] = [
      ['Ctrl/⌘ F', 'search · level:error -module:mqtt -"text" /re/'], ['Query', 'status:>=500 · level:>=warn · time:>09:12 · a OR b · ( … ) · -( … )'], ['Timeline', 'click: jump · drag: time filter · dbl-click: reset'], ['Enter / ⇧ Enter', 'next / previous match'], ['↑ ↓ PgUp PgDn', 'move selection (⇧ extends)'],
      ['Ctrl/⌘ click, ⇧ click', 'multi-select'], ['Ctrl/⌘ C', 'copy selected lines'], ['Ctrl/⌘ A', 'select all visible lines'],
      ['Alt click a value', 'filter by that value'], ['A · ⚓ at a time', 'set or remove a time anchor (later times show the difference)'], ['Double-click a location', 'open the source'], ['M', 'bookmark'], ['N · ⇧ M', 'note on the line (N: with a search active, next match)'], ['/', 'search (less, vim)'], ['n / ⇧ N', 'next / previous match when searching'], ['g / ⇧ G', 'top / end and follow'], ['F2 / ⇧ F2', 'next / previous bookmark'], ['E / ⇧ E', 'next / previous error'], ['W / ⇧ W', 'next / previous warning'], ['H / ⇧ H', 'next / previous hit of the current watch (last used in the Watches list)'], ['Ctrl/⌘ G', 'go to line number or time'], ['P', 'pause / resume live input'],
      ['Home / End', 'top (selects the first line) / end and follow'], ['Esc', 'close menu, panel or selection'], ['Right-click / long press', 'own context menu everywhere (text fields: cut, copy, paste)'], ['Shift+F10 / menu key', 'context menu of the focused element – in the table: of the selected line'],
    ];
    this.dialogs.show('Keyboard shortcuts', `<div class="help">${keys.map(([k, v]) => `<kbd>${esc(k)}</kbd><span>${esc(v)}</span>`).join('')}</div>`);
    this.dialogs.el.querySelector<HTMLElement>('.foot [data-dlg-close]')?.focus();
  }

  /* ================= keyboard ================= */

  private onKey(ev: KeyboardEvent) {
    const path = ev.composedPath();
    const inInput = path.some((n) => n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement || n instanceof HTMLSelectElement);
    const mod = ev.ctrlKey || ev.metaKey;
    const menuOpen = this.els.ctx.classList.contains('on');
    const inMenu = menuOpen && path.some((n) => n === this.els.ctx || n === this.els.ctx2 || this.subMenus.some((m) => m.el === n));
    if (menuOpen && (!this.dialogs.open || inMenu) && this.menuKey(ev)) { ev.preventDefault(); ev.stopPropagation(); return; }
    // Shift+F10 / menu key: the context menu of the focused element (also in text fields and dialogs)
    if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) { ev.preventDefault(); ev.stopPropagation(); this.keyboardMenu(); return; }
    if (mod && !ev.shiftKey && ev.key.toLowerCase() === 'z' && !inInput && this.toastUndo) { ev.preventDefault(); this.runUndo(); return; }
    if (mod && ev.key.toLowerCase() === 'f') { ev.preventDefault(); (this.els.q as HTMLInputElement).focus(); (this.els.q as HTMLInputElement).select(); return; }
    if (mod && !ev.altKey && ev.key.toLowerCase() === 'g' && !this.dialogs.open) { ev.preventDefault(); ev.stopPropagation(); void this.goToPrompt(); return; }
    if (ev.key === 'Escape') {
      if (this.dialogs.open) this.dialogs.escape();
      else if (this.els.ctx.classList.contains('on')) this.closeMenu();
      else if (this.selection.size) { this.selection.clear(); this.selected = null; this.activeCol = -1; this.renderRows(); this.renderStatus(); }
      return;
    }
    if (inInput || this.dialogs.open) return;
    const view = this.result?.view ?? [];
    const page = Math.max(1, Math.floor(this.els.scroller.clientHeight / this.rowH) - 1);
    const handled = (() => {
      if (mod && ev.key.toLowerCase() === 'c') {
        if (this.selectedText()) return false; // let the browser copy selected text
        if (!this.selection.size) return false;
        this.copy(this.entriesFor('selected').map((e) => e.raw).join('\n'), `${this.selection.size} lines`);
        return true;
      }
      if (mod && ev.key.toLowerCase() === 'a') { this.selection = new Set(view.map((e) => e.id)); this.renderRows(); this.renderStatus(); return true; }
      switch (ev.key) {
        case 'ArrowDown': this.moveSelection(1, ev.shiftKey); return true;
        case 'ArrowUp': this.moveSelection(-1, ev.shiftKey); return true;
        case 'ArrowRight': return !mod && this.moveCell(1);
        case 'ArrowLeft': return !mod && this.moveCell(-1);
        case 'PageDown': this.moveSelection(page, ev.shiftKey); return true;
        case 'PageUp': this.moveSelection(-page, ev.shiftKey); return true;
        case 'Home': this.goTop(); return true;
        case 'End': this.follow = true; this.syncFollow(); this.toEnd(); return true;
        case 'F2': this.jumpBookmark(ev.shiftKey ? -1 : 1); return true;
        case 'Enter': { const e = view.find((x) => x.id === this.selected); if (e) this.renderDetail(e); return !!e; }
      }
      if (mod || ev.altKey) return false;
      switch (ev.key.toLowerCase()) {
        case 'm': {
          const e = this.store.entries.find((x) => x.id === this.selected); if (!e) return false;
          if (ev.shiftKey) void this.editNote(e); else this.toggleBookmark(this.targetEntries(e));
          return true;
        }
        case 'n': {
          // with a search: next / previous match (less, vim, lnav); without one: a note on the selected line
          if (this.search.query && this.result?.matches.length) { this.nextMatch(ev.shiftKey ? -1 : 1); return true; }
          const e = this.store.entries.find((x) => x.id === this.selected); if (!e) return false; void this.editNote(e); return true;
        }
        case 'a': { const e = this.store.entries.find((x) => x.id === this.selected); if (!e || e.unparsed) return false; this.toggleAnchor(e); return true; }
        case 'g': if (ev.shiftKey) this.setFollow(true); else this.goTop(); return true;
        case '/': ev.preventDefault(); this.focusSearch(); return true;
        case 'p': this.togglePause(); return true;
        case 'e': this.jumpLevel('error', ev.shiftKey ? -1 : 1); return true;
        case 'w': this.jumpLevel('warn', ev.shiftKey ? -1 : 1); return true;
        case 'h': this.jumpCurrentWatch(ev.shiftKey ? -1 : 1); return true;
        case '?': this.showHelp(); return true;
      }
      return false;
    })();
    if (handled) { ev.preventDefault(); ev.stopPropagation(); }
  }

  /** Keys while a menu is open: arrows move inside the menu (→ / ← open and close submenus), Enter/Space activate. */
  private menuKey(ev: KeyboardEvent): boolean {
    const active = this.shadow.activeElement as HTMLElement | null;
    // the deepest open menu that has the focus (or the menu itself)
    let level = this.menuLevel(active);
    if (level < 0) level = 0;
    const menu = level === 0 ? this.els.ctx : this.subMenus[level - 1].el;
    const items = [...menu.querySelectorAll<HTMLButtonElement>('.mi:not([disabled])')];
    const cur = items.indexOf(active as HTMLButtonElement);
    const focus = (b?: HTMLElement | null) => b?.focus({ preventScroll: false });
    const openSubOf = (b: HTMLElement) => {
      const item = this.itemsAt(level)[+b.dataset.mi!];
      if (!item?.submenu) return false;
      this.openSub(b, item.submenu);
      focus(this.subMenus[level]?.el.querySelector<HTMLElement>('.mi:not([disabled])'));
      return true;
    };
    const back = () => { const a = this.subMenus[level - 1]?.anchor; this.closeSub(level - 1); focus(a); };
    switch (ev.key) {
      case 'ArrowDown': case 'ArrowUp': {
        if (!items.length) return true;
        const d = ev.key === 'ArrowDown' ? 1 : -1;
        focus(items[cur < 0 ? (d > 0 ? 0 : items.length - 1) : (cur + d + items.length) % items.length]);
        this.closeSub(level);
        return true;
      }
      case 'Home': focus(items[0]); return true;
      case 'End': focus(items[items.length - 1]); return true;
      case 'ArrowRight': if (cur >= 0) openSubOf(items[cur]); return true;
      case 'ArrowLeft': if (level > 0) back(); return true;
      case 'Enter': case ' ':
        if (cur < 0) return true;
        if (openSubOf(items[cur])) return true;
        items[cur].click();
        return true;
      case 'Escape':
        if (level > 0) back(); else this.closeMenu();
        return true;
      case 'Tab': this.closeMenu(); return false;
    }
    return !(ev.ctrlKey || ev.metaKey); // letters (M, N, P …) must not act on the table behind the menu
  }

  /* ================= detail & status ================= */

  /** Serializable details of an entry. */
  describe(e: LogEntry): EntryDetail {
    return {
      line: e.line + 1,
      format: e.format?.name ?? null,
      variant: e.format?.variant ?? null,
      fields: Object.entries(e.fields).map(([name, value]) => ({ name, value, shown: this.store.display(e, name, value) })),
      resolvedTime: e.ts != null ? this.store.timeText(e, 'utc') : null,
      raw: e.raw,
      continuation: e.extra?.length ?? 0,
      file: e.fields.file,
      fileLine: e.fields.line ? +e.fields.line : undefined,
      note: this.notes.get(e.id),
      structures: this.structures(e),
    };
  }

  /** Nested JSON of a line for the details: the whole JSON line, and JSON objects inside field values (a message). */
  private structures(e: LogEntry): { label: string; value: object }[] {
    const out: { label: string; value: object }[] = [];
    let whole: object | null = null;
    if (e.format?.kind === 'json') {
      try { const v = JSON.parse(e.raw); if (isNested(v)) whole = v; } catch { /* not one JSON line */ }
      if (whole) out.push({ label: 'JSON', value: whole });
    }
    const keys = Object.keys(e.fields);
    for (const k of keys) {
      if (k === 'fmt' || (whole && keys.some((x) => x.startsWith(k + '.')))) continue;
      const v = e.fields[k];
      if (v.length < 2 || (!v.includes('{') && !v.includes('['))) continue;
      const j = embeddedJson(v);
      if (j) out.push({ label: `${k}${j.prefix ? ` after “${short(j.prefix, 24)}”` : ''}`, value: j.value });
    }
    return out;
  }

  private structuresHtml(e: LogEntry): string {
    return this.structures(e).map((s, i) => `<div class="jt-box" data-st="${i}"><div class="jt-title">${esc(s.label)} <span class="muted">– structure (▸ expands)</span></div>${jsonTreeHtml(s.value)}</div>`).join('');
  }

  private noteHtml(e: LogEntry): string {
    const note = this.notes.get(e.id);
    return note ? `<div class="notebox" data-note-edit title="Click to edit">📝 ${esc(note)}</div>` : '';
  }

  private renderDetail(e: LogEntry, quiet = false) {
    this.charts?.setMarker(this.store.timeKey(e));
    this.lanes?.setMarker(this.store.timeKey(e));
    if (!quiet) this.dispatchEvent(new CustomEvent('logbuch:detail', { detail: this.describe(e), bubbles: true, composed: true }));
    const wasFolded = this.dockFolded();
    this.lastDetail = e;
    if (this.detailMode === 'none') return;
    if (wasFolded !== this.dockFolded()) this.applyLayout();
    const d = this.els.detail, title = this.els.dockTitle;
    if (e.unparsed) {
      title.innerHTML = `Line <b>${fmtN(e.line + 1)}</b> · <span style="color:var(--lb-unparsed)">unparsed – no enabled format matched</span>`;
      d.innerHTML = `${this.noteHtml(e)}${this.structuresHtml(e)}<div class="raw">${esc(e.raw)}</div>`;
      return;
    }
    const rows = Object.entries(e.fields).map(([k, v]) => {
      const dv = this.store.display(e, k, v);
      return `<tr data-df="${esc(k)}"><td>${esc(k)}</td><td>${esc(v)}${dv !== v ? ` <span style="color:var(--lb-accent)">→ ${esc(dv)}</span>` : ''}</td></tr>`;
    }).join('');
    const off = this.store.timeOffset(e.fields.origin);
    const ts = (e.ts != null ? `<tr><td>resolved</td><td>${esc(this.store.timeText(e, 'utc'))}</td></tr>` : '')
      + (off ? `<tr><td>clock</td><td>⇄ shifted by ${esc(formatOffset(off))} (time offset of ${esc(e.fields.origin ?? 'this log')})</td></tr>` : '');
    title.innerHTML = `Line <b>${fmtN(e.line + 1)}</b> · format <b>${esc(e.format!.name)}</b> · ${esc(e.format!.variant)}${e.extra ? ` · ${e.extra.length} continuation lines` : ''}`;
    d.innerHTML = `${this.noteHtml(e)}<table>${rows}${ts}</table>${this.structuresHtml(e)}<div class="raw">${esc(e.raw)}</div>`;
  }

  private renderStatus() {
    const r = this.result;
    if (!r) return;
    this.announceStatus();
    const s = this.store;
    const conn = this.sourceStatus ? `<span class="conn" title="${esc(`Live source: ${this.sourceStatus}${this.sourceDetail ? ` – ${this.sourceDetail}` : ''}`)}"><i class="dot ${this.sourceStatus}"></i>${esc(this.isPaused ? (this.stopSource ? 'Live' : 'Stopped') : this.liveLabel())}</span>` : '';
    const watches = this.store.watchStatus().map((w) => { const r = this.watchRate(w.name); return `<span class="wchip" data-wname="${esc(w.name)}" title="Watch “${esc(w.name)}” – click: show matching lines"><i class="wdot" style="background:${esc(w.color ?? '#f5a524')}"></i><span class="wl-k">watch</span> ${esc(w.name)} <b>${fmtN(w.count)}</b>${r ? ` <span class="rate up">+${r}/min</span>` : ''}</span>`; }).join('');
    this.els.status.innerHTML = `${conn}`
      + (this.loading != null ? `<span class="paused">loading ${Math.round(this.loading * 100)}%</span>` : '')
      + watches
      + (this.isPaused ? `<span class="paused" title="New lines are held back until you resume (P)${this.pausedDropped ? ` – ${fmtN(this.pausedDropped)} older held lines were dropped (at most maxLines ${fmtN(this.store.maxLines)} are held)` : ''}">⏸ paused · ${fmtN(this.pausedBuffer.length)} buffered${this.pausedDropped ? ` · ${fmtN(this.pausedDropped)} dropped` : ''}</span>` : '')
      + `<span title="Visible lines of all loaded lines${s.lastLoadMs ? ` · last load ${s.lastLoadMs.toFixed(0)} ms` : ''}">${r.view.length === r.total ? `<b>${fmtN(r.total)}</b> lines` : `<b>${fmtN(r.view.length)}</b> of <b>${fmtN(r.total)}</b> lines`}</span>`
      + (r.unparsed ? `<span title="Lines no format matched">unparsed <b>${fmtN(r.unparsed)}</b></span>` : '')
      + (this.inRange.first >= 0 ? `<span title="Lines inside the time range (the others are dimmed)">in time range <b>${fmtN(this.inRange.last - this.inRange.first + 1)}</b></span>` : this.timeRange.from !== undefined && this.timeMode === 'dim' ? '<span>in time range <b>0</b></span>' : '')
      + (this.selection.size > 1 ? `<span>selected <b>${fmtN(this.selection.size)}</b></span>` : '')
      + (this.bookmarks.size ? `<span>bookmarks <b>${this.bookmarks.size}</b></span>` : '')
      + (this.anchors.length ? `<span>anchors <b>${this.anchors.length}</b></span>` : '')
      + Object.entries(s.timeOffsets()).filter(([o]) => (o ? s.origins.has(o) : !s.origins.size)).map(([o, ms]) => `<span class="toffs" data-toff="${esc(o)}" title="Clock of ${esc(o || 'this log')} shifted by ${esc(formatOffset(ms))} – click to change">⇄ ${esc(o || 'clock')} <b>${esc(formatOffset(ms))}</b></span>`).join('')
      + (s.dropped ? `<span class="dropped" title="The line limit (maxLines ${fmtN(s.maxLines)}) is reached: the oldest lines are removed as new ones arrive${s.loadDropped ? ` – ${fmtN(s.loadDropped)} of them while loading` : ''}">⚠ dropped <b>${fmtN(s.dropped)}</b> oldest · limit ${fmtN(s.maxLines)}</span>` : '')
      + (this.dockClosedByUser && this.detailMode === 'none' ? '<span style="margin-left:auto"><button class="dock-open" data-open-dock>▴ Line details</button></span>' : '');
  }

  private syncToggles() {
    this.shadow.querySelectorAll<HTMLButtonElement>('[data-t]').forEach((b) => {
      const k = b.dataset.t!;
      const on = k === 'onlyMatches' ? this.onlyMatches : !!(this.search as Record<string, unknown>)[k];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }
  private syncFollow() {
    const b = this.els.followBtn;
    b.classList.toggle('on', this.follow); b.setAttribute('aria-pressed', String(this.follow));
    // Follow only matters while lines arrive (a static file has nothing to follow: End / Go to ▸ End)
    const show = this.live || this.isPaused;
    if (b.hidden === show) b.hidden = !show;
    if (this.follow && this.newSinceUnfollow) { this.newSinceUnfollow = 0; this.els.newBtn?.classList.remove('on'); }
  }
  /** ☰ Filters: whether the sidebar is shown (an overlay on narrow layouts). */
  private syncSideBtn() {
    const root = this.els.root;
    const shown = root.classList.contains('narrow') ? root.classList.contains('side-open') : !this.sideHidden;
    this.els.sideBtn.setAttribute('aria-expanded', String(shown));
  }
  /** Virtual pixels per scrolled pixel: 1, or more when the rows are higher than `MAX_SCROLL_PX`. */
  private scrollScale(): number {
    const h = (this.result?.view.length ?? 0) * this.rowH;
    if (h <= MAX_SCROLL_PX) return 1;
    const ch = this.els.scroller.clientHeight;
    return Math.max(1, (h + 26 - ch) / Math.max(1, MAX_SCROLL_PX + 26 - ch));
  }
  /** Scroll position in row space (`index × rowH`), also when the scroll space is scaled. */
  private vScrollTop(): number { const k = this.scrollScale(); const t = this.els.scroller.scrollTop; return k === 1 ? t : t * k; }
  private setVScrollTop(y: number) { this.els.scroller.scrollTop = y / this.scrollScale(); }
  private toEnd() { const s = this.els.scroller; this.autoScroll = true; s.scrollTop = s.scrollHeight; this.renderRows(); }
  private scrollToIndex(i: number) {
    const s = this.els.scroller, y = i * this.rowH, vTop = this.vScrollTop();
    if (y < vTop + 26 || y > vTop + s.clientHeight - 2 * this.rowH) { this.autoScroll = true; this.setVScrollTop(Math.max(0, y - s.clientHeight / 3)); }
    this.renderRows();
  }
}

export function defineLogbuchViewer(tag = 'logbuch-viewer') {
  if (!customElements.get(tag)) customElements.define(tag, tag === 'logbuch-viewer' ? LogbuchViewer : class extends LogbuchViewer {});
}

declare global {
  interface HTMLElementTagNameMap { 'logbuch-viewer': LogbuchViewer }
}
