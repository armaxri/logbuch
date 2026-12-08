import {
  LogStore, BUILTIN_REDACTIONS, compileRedactions, type CompiledRedaction, redactJson, redactRulesFromText, redactRulesToText, type RedactRule, collectMetrics, collectStates, compileMachine, type CompiledMachine, decodeFiles, groupRotated, type InputFile, compileMetric, comparePatterns, connectSource, fillTemplate, flattenTerms, formatOffset, formatTimestamp, inferFormat, TIME_FORMATS, type TimeFormat, dayOf, queryEffect, querySearch, levelAlias, parseDuration, parseQueryTime, type ParsedQuery, parseQuery, resolveExternalMappings, suggestMetrics, webSocketSource,
  type CompiledMetric, type MetricDefinition, type StateMachineDefinition, stateOf,
  type ColumnDefinition, type FormatDefinition, type LogEntry, type LogSource, type LogSourceText, type LogbuchConfig,
  type BadgeStyle, type DisplayMode, type PatternDiff, type QueryResult, type QueryState, type SourceStatus, type Variant, type ViewDefinition, type WatchDefinition, type HighlightDefinition, type HighlightRule,
  type LineRecord, type LogInput, type ValueResolver, type InputFilter, type LoadSummary, isSafeColor, safeColor,
} from '@logbuch/core';
import { BUILTIN_FORMATS, withDefaults } from '@logbuch/formats';
import { STYLES } from './styles';
import { Dialogs } from './dialog';
import { Timeline } from './timeline';
import { Charts } from './charts';
import { StateLanes } from './states';
import { openFormatStudio } from './studio';
import { notesMarkdown, sharePage, type ShareData, type ShareLine } from './share';
import { hydrateStyles, addRecent, cleanMenu, copyText, download, esc, fmtMs, hue, isTextField, labelIconButtons, menuHtml, nextIndex, onActivate, onPress, overlayScrollbars, parseGoTo, plainError, rewrite, recentMatches, short, textFieldMenu, valueFilterLabel, type MenuItem } from './util';
import { embeddedJson, isNested, jsonTreeHtml } from './jsontree';
import { I18n } from './i18n';
import type { StringOverrides } from './strings';
import type { IconOverrides } from './icons';
import { DEFAULT_FEATURES, SHORTCUTS, type Feature, type Features, type ShortcutId, type Shortcuts } from './features';

/** Row height without a measured font (tests, hidden viewers); the real height follows the font, see `measureRows`. */
const ROW_H = 22;
/** Wrapped rows show three lines: their height relative to a normal row. */
const WRAP_FACTOR = 52 / 22;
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
const colorHex = (name: string) => COLORS.find(([n]) => n === name)?.[1] ?? safeColor(name, '#9aa5b5');
/** A mark / bookmark colour for the page: the theme's palette variable (`--logbuch-palette-<n>`), or a checked colour. */
const colorVar = (name: string) => { const i = COLORS.findIndex(([n]) => n === name); return i >= 0 ? `var(--lb-pal-${i + 1})` : safeColor(name, 'var(--lb-pal-13)'); };
const tint = (name: string) => `color-mix(in srgb, ${colorVar(name)} 24%, transparent)`;
/** Alignment of a column (only the three known values reach the page). */
const alignOf = (c: ColumnDefinition): 'left' | 'right' | 'center' => (c.align === 'right' || c.align === 'center' ? c.align : 'left');
/**
 * Badge colours of a value: the level's theme variables (`--logbuch-level-<id>-bg` / `-fg`) over the configured colour.
 * Returns `[background, text colour on it]`.
 */
const badgeColors = (field: string, value: string, color: string | undefined): [string, string] => {
  const c = safeColor(color, 'var(--lb-badge-neutral)');
  if (field !== 'level' || !/^[\w-]{1,40}$/.test(value)) return [c, 'var(--lb-badge-fg)'];
  const id = value.toLowerCase();
  return [`var(--logbuch-level-${id}-bg,${c})`, `var(--logbuch-level-${id}-fg,var(--lb-badge-fg))`];
};
const DEFAULT_BOOKMARK = 'purple';
/** A colour used as text (outline/plain badges): darkened in the light theme so it stays readable on white. */
const textOn = (color: string | undefined) => (color ? `color-mix(in srgb,${color} var(--lb-colmix),black)` : 'inherit');
const EMOJI = /\p{Extended_Pictographic}/u;
const RECENT_SEARCHES = 15;
const WATCH_COLORS = ['#f5a524', '#c084fc', '#46c37b', '#5aa9ff', '#ff6b6b', '#7fc8c2'];
/** Colour of a watch without one (overridable with `--logbuch-watch`). */
const WATCH_DEFAULT = 'var(--lb-watch)';
/** A watch / mark / bookmark colour that may reach the page (validated; see `safeColor`). */
const watchColor = (c: string | undefined) => safeColor(c, WATCH_DEFAULT);
/** A colour at full strength, for swatches of faint row tints (`rgba(…, .08)`, `#rrggbbaa`, `hsla(…)`). */
const opaque = (c: string): string => {
  const fn = /^(rgb|hsl)a?\(\s*([^,)\s]+)[\s,]+([^,)\s]+)[\s,]+([^,)\s/]+)/i.exec(c);
  if (fn) return `${fn[1].toLowerCase()}(${fn[2]}, ${fn[3]}, ${fn[4]})`;
  if (/^#[0-9a-f]{8}$/i.test(c)) return c.slice(0, 7);
  if (/^#[0-9a-f]{4}$/i.test(c)) return c.slice(0, 4);
  return c;
};
const TIME_ZONES = ['source', 'utc', 'local'];
/** URL of the script that defined the viewer (IIFE build) – embedded into interactive pages. */
const CURRENT_SCRIPT = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null) : null;
const SCRIPT_URL = CURRENT_SCRIPT?.src || undefined;
/** Inline copy (e.g. inside an interactive page), so a page can be shared again from a page. */
const SCRIPT_TEXT = CURRENT_SCRIPT && !CURRENT_SCRIPT.src ? CURRENT_SCRIPT.textContent ?? undefined : undefined;
/** The self-contained ES module (`logbuch.bundle.js`) knows its own URL; set by its build, undefined elsewhere. */
declare const LOGBUCH_MODULE_URL: string | undefined;
const MODULE_URL = typeof LOGBUCH_MODULE_URL === 'string' ? LOGBUCH_MODULE_URL : undefined;
/** The script embedded in an interactive page (classic or module; `document.currentScript` is null for modules). */
const embeddedBundle = () => (typeof document !== 'undefined' ? document.getElementById('logbuch-bundle')?.textContent || undefined : undefined);

export interface OpenSourceDetail { file: string; line?: number; entry: LogEntry }
export interface ExportDetail {
  filename: string; mime: string; content: string;
  /** What was exported: lines (`raw`, `shown`, `json`), the notes summary (`notes`) or the interactive page (`page`). */
  format: ExportFormat;
  /** Exported lines; for `notes` and `page` the number of bookmarks. */
  lines: number;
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
/** Everything the Export dialog makes: lines (`ExportKind`), the Markdown summary of notes and bookmarks, the interactive page. */
export type ExportFormat = ExportKind | 'notes' | 'page';
/** `range`: visible lines in the time range · `last`: visible lines of the last minutes · `since`: from the selected line on. */
export type ExportScope = 'visible' | 'selected' | 'all' | 'range' | 'last' | 'since';
/** Configuration keys of items that can be saved to the team configuration from the UI. */
export type ConfigItemKind = 'watches' | 'metrics' | 'stateMachines' | 'highlights';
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

/**
 * Dialogs and messages supplied by the host (`viewer.ui`), so destructive confirmations look like the rest of the
 * host application and screen readers get one live region. Both are optional.
 */
export interface HostUi {
  /** Ask before a destructive action; resolve true to go ahead. */
  confirm?(options: { title: string; message: string; confirmLabel: string; cancelLabel: string; danger: boolean }): Promise<boolean> | boolean;
  /**
   * Show a short message (plain text). `undo` is set when the action can be undone: offer it as a button. A toast
   * that cannot undo returns `false` for such messages – the viewer then shows that one itself (with its Undo button);
   * any other return value (or none) means the host showed it.
   */
  toast?(text: string, options: { kind: 'info' | 'error'; undo?: () => void; ms?: number }): void | boolean;
}

/** Where the viewer keeps its UI state (`persist-key`) and the open/closed help boxes; default `localStorage`. */
export interface HostStorage {
  /** Stored text for a key (`<persist-key>` or `help:<id>`), null/undefined when there is none. */
  get(key: string): string | null | undefined | Promise<string | null | undefined>;
  set(key: string, value: string): void | Promise<void>;
}

/** Version of `ViewerState` written by `getState`; older states are migrated by `setState` / `migrateState`. */
export const VIEWER_STATE_VERSION = 1;

/**
 * Bring a stored `ViewerState` to the current version (`v`). States without `v` (before 0.2) are version 0; their
 * fields are the same and are kept. Unknown fields stay, so a state written by a newer version keeps what this
 * version understands instead of being reset.
 */
export function migrateState(raw: unknown): ViewerState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { v: VIEWER_STATE_VERSION };
  const st = { ...(raw as Record<string, unknown>) } as ViewerState & Record<string, unknown>;
  const v = typeof st.v === 'number' ? st.v : 0;
  // version 0 → 1: same fields; `bookmarks` may be plain line numbers or objects (both stay valid)
  if (v < 1) {
    if (st.bookmarks != null && !Array.isArray(st.bookmarks)) delete st.bookmarks;
    if (st.anchors != null && !Array.isArray(st.anchors)) delete st.anchors;
  }
  // drop fields of the wrong type instead of failing on them
  for (const k of ['hiddenColumns', 'shownColumns', 'colOrder', 'excludeText', 'collapsed', 'recentSearches', 'hiddenMetrics', 'hiddenWatches', 'hiddenStateMachines', 'watches', 'views', 'metrics', 'stateMachines', 'marks'] as const) {
    if (st[k] != null && !Array.isArray(st[k])) delete st[k];
  }
  for (const k of ['excluded', 'included', 'colWidths', 'displayModes', 'badgeStyles', 'watchNotify', 'timeOffsets'] as const) {
    if (st[k] != null && (typeof st[k] !== 'object' || Array.isArray(st[k]))) delete st[k];
  }
  st.v = Math.max(v, VIEWER_STATE_VERSION);
  return st;
}

/** Everything the user changed in the UI; restore it with `setState`. */
export interface ViewerState {
  /** Version of the state (see `VIEWER_STATE_VERSION`); absent in states written before 0.2. */
  v?: number;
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
  /** Long lines scroll horizontally instead of being cut off with … (`wrap` wins when both are set). */
  hscroll?: boolean;
  /** `cut`: the user chose to cut long lines off (only stored when chosen; `wrap` / `hscroll` say the other choices). */
  longLines?: 'cut';
  /** `false`: no pause markers between lines that are far apart in time (`time.gapMs`). */
  gaps?: boolean;
  /** `false`: rows are not tinted by the configuration's `highlights` rules (e.g. errors in red). Marks stay. */
  rowColors?: boolean;
  /** `highlights` rules switched off one by one (`field=regex`, see `HighlightRule.key`); the next matching rule colours the row. */
  hiddenHighlights?: string[];
  /** Row colour rules added in the viewer (View ▾ › Row colours › New rule…); tried before the configuration's. */
  highlights?: HighlightDefinition[];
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
 * Attributes and events: see the tables in docs/embedding.md (`src`, `ws`, `config-src`, `persist-key`, `theme`, `sidebar`,
 * `detail`, `formats`, `no-builtins`, `no-drop`, `no-theme-toggle`, `notify`, `page-bundle`, `compact-columns`,
 * `config-save`; `logbuch:select`, `logbuch:detail`, `logbuch:export`, `logbuch:state`, `logbuch:watch` …).
 */
/** Sidebar sections that start folded: watches, charts and state machines take room before the filters. */
const DEFAULT_COLLAPSED = ['watches', 'charts', 'states'];

/** Fields computed from the line (not parsed), so a column of them is never empty. */
const VIRTUAL_COLUMN_FIELDS: Record<string, true> = { pattern: true };
/** Parts of the timestamp as their own columns (`time.date`, `time.clock`); shown when the log has times. */
const TIME_PART_FIELDS = new Set(['time.date', 'time.clock']);

export class LogbuchViewer extends HTMLElement {
  static get observedAttributes() { return ['src', 'ws', 'detail', 'config-src', 'formats', 'theme', 'sidebar', 'persist-key', 'landmark', 'heading-level']; }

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
  /** Lines held back by Pause, with their origin. */
  private pausedBuffer: { line: string | LineRecord; origin?: string }[] = [];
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
  private lastLoad: { text?: LogInput; origin?: string; sources?: LogSourceText[] } | null = null;
  private lastBannerHtml = '';
  private rowH = ROW_H;
  /** Measured height of a row, of a wrapped row and of the header (they follow the table font, see `measureRows`). */
  private baseRowH = ROW_H;
  private wrapH = Math.round(ROW_H * WRAP_FACTOR);
  private hdrH = 26;
  private wrap = false;
  /** Long lines: scroll horizontally (the message column is as wide as the longest message) instead of cutting them off. */
  private hscroll = false;
  /** Pause markers between lines far apart in time (`time.gapMs`); switchable in View ▾. */
  private showGaps = true;
  /** Row tints from the configuration's `highlights` rules; switchable in View ▾. */
  private showRowColors = true;
  /** Keys of `highlights` rules switched off in View ▾ › Colour rows. */
  private hiddenHighlights = new Set<string>();
  /** Width of the longest message in the view (horizontal scrolling), cached per view. */
  private msgWidthCache: { view: LogEntry[] | null; px: number } = { view: null, px: 0 };
  private charW = 0;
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

  /* ---------------- host integration ---------------- */

  /** Texts, number locale and icons (`strings`, `locale`, `icons`); shared with dialogs, charts and lanes. */
  readonly i18n = new I18n();
  private featureMap: Features = {};
  private shortcutMap: Shortcuts = {};
  /** Dialogs and messages of the host (see `HostUi`). */
  ui: HostUi | null = null;
  private storageAdapter: HostStorage | null = null;
  /**
   * Host hook for “Remove lines before …”: awaited before anything is removed. Resolve true to let the viewer remove
   * the lines (there is no Undo then: the host deleted them as well); false or a rejection keeps them (a rejection is
   * shown as an error). The viewer asks for confirmation first. Not used for logs opened from files (`loadFiles`).
   */
  onRemoveBefore: ((entry: LogEntry, count: number) => boolean | Promise<boolean>) | null = null;
  /**
   * Host hook for “Clear log”: awaited before the log is cleared, like `onRemoveBefore` (confirmation first, no Undo,
   * a rejection keeps the lines). Not used for logs opened from files.
   */
  onClear: ((count: number) => boolean | Promise<boolean>) | null = null;
  /** A host hook is running (its menu entry is disabled meanwhile). */
  private hostPending: 'remove' | 'clear' | null = null;
  /** The log came from files (`loadFiles`): removing and clearing stay local. */
  private fromFiles = false;
  /** Last scroll position of the table (kept for a move in the DOM, which resets it). */
  private lastScroll = { top: 0, left: 0 };
  /** Set once the first `connectedCallback` ran (attributes read, state restored, sources started). */
  private started = false;
  /** Listeners, observers and timers are attached (between `connectedCallback` and the teardown). */
  private attached = false;
  /** The element was really removed (not just moved): sources were stopped. */
  private tornDown = false;
  /** Waiting for the next idle moment (see `whenIdle`). */
  private idleWaiters: (() => void)[] = [];

  /** All connected viewers, for page-wide keys (Ctrl/⌘+F goes to the one used last). */
  private static live = new Set<LogbuchViewer>();
  private static lastUsed: LogbuchViewer | null = null;

  /**
   * Visible texts by key, merged over `DEFAULT_STRINGS` (see `StringOverrides`): `viewer.strings = { 'remove.before':
   * ({ count, line }) => \`Delete ${count} older lines (up to line ${line})\` }`.
   */
  get strings(): StringOverrides { return this.i18n.strings; }
  set strings(s: StringOverrides) { this.i18n.strings = s; }

  /** Locale for numbers and clock times (`de-DE` → 12.345); default `en`. */
  get locale(): string { return this.i18n.locale; }
  set locale(l: string) { this.i18n.locale = l; }

  /** Icons of the chrome by key (SVG string or element), merged over the default glyphs (see `DEFAULT_ICONS`). */
  get icons(): IconOverrides { return this.i18n.icons; }
  set icons(i: IconOverrides) { this.i18n.icons = i; }

  /** Switch parts of the viewer off (see `DEFAULT_FEATURES`); merged over the defaults (all on). */
  get features(): Required<Features> {
    const out = { ...DEFAULT_FEATURES };
    for (const k of Object.keys(out) as Feature[]) out[k] = this.has(k);
    return out;
  }
  set features(f: Features) {
    this.featureMap = { ...(f ?? {}) };
    this.applyFeatures();
  }

  /** Switch keyboard shortcuts off (see `SHORTCUTS`), e.g. `{ find: false }` when the host owns Ctrl/⌘+F. */
  get shortcuts(): Shortcuts { return { ...this.shortcutMap }; }
  set shortcuts(s: Shortcuts) { this.shortcutMap = { ...(s ?? {}) }; }

  /** Where UI state (`persist-key`) and help boxes are kept; default `localStorage` under `logbuch:<key>`. */
  get storage(): HostStorage | null { return this.storageAdapter; }
  set storage(s: HostStorage | null) { this.storageAdapter = s; }

  /**
   * Names for field values from the host, asked when the configured mappings have none:
   * `viewer.resolveValue = (field, value) => field === 'module' ? names.lookup(value) : undefined`. The name is
   * shown and searchable (`module:Network*`); filters and facets keep using the value. Call `refreshMappings()`
   * after the host's names changed.
   */
  get resolveValue(): ValueResolver | null { return this.store.resolveValue; }
  set resolveValue(fn: ValueResolver | null) { this.store.resolveValue = fn ?? null; this.refreshMappings(); }

  /**
   * The host's line filter: every line passes through it once wherever it enters – `load`, `appendLines`, opened,
   * dropped and pasted files (also `.gz`, archives, rotated parts) – before `input.terminal`. Return the text to keep,
   * or null to drop the line: `viewer.inputFilter = (line, { origin }) => sanitizeLine(line)`. Lines already shown are
   * not filtered again; set it before loading. In a configuration file: `input.filter` with `registerInputFilter`.
   */
  get inputFilter(): InputFilter | null { return this.store.inputFilter; }
  set inputFilter(fn: InputFilter | null) { this.store.inputFilter = typeof fn === 'function' ? fn : null; }

  /** Carriage returns reach the store (terminal text, an input filter) instead of being dropped when text is split. */
  private keepsCarriageReturns(): boolean {
    const input = this.store.config.input;
    return !!(input?.terminal || input?.filter || this.store.inputFilter);
  }

  /** Show field names again after the host's names (`resolveValue`) or mapping tables changed – without parsing again. */
  refreshMappings(): void {
    this.lastFacetHtml = '';
    for (const el of this.rowEls.values()) (el as HTMLElement & { _h?: string })._h = undefined;
    this.store.refreshMappings();
  }

  /** Whether a feature is on (see `features`; the `no-*` attributes switch theirs off as well). */
  has(f: Feature): boolean {
    if (this.featureMap[f] === false) return false;
    const attr: Partial<Record<Feature, string>> = { detectFormat: 'no-detect', dropFiles: 'no-drop', paste: 'no-paste', themeToggle: 'no-theme-toggle' };
    const a = attr[f];
    if (a && this.hasAttribute(a)) return false;
    if (f === 'formatSelector' && this.userConfig.showFormatSelector === false) return false;
    if (f === 'configSave' && !this.getAttribute('config-save')) return false;
    return true;
  }

  /** The team configuration file of “Save to …” (`config-save`), or null when that feature is off. */
  private saveFile(): string | null { return this.has('configSave') ? this.getAttribute('config-save') : null; }

  /** `items` when the feature is on, else nothing (for menus). */
  private when<T>(f: Feature, items: T[]): T[] { return this.has(f) ? items : []; }

  /** Whether a keyboard shortcut is on (switched on, and its feature too). */
  private key(id: ShortcutId): boolean {
    if (this.shortcutMap[id] === false) return false;
    const sc = SHORTCUTS.find((x) => x.id === id) as { feature?: Feature } | undefined;
    return !sc?.feature || this.has(sc.feature);
  }

  /** Features changed: the store drops what is off (watches, charts …), the UI renders again. */
  private applyFeatures() {
    try { this.store.setConfig(this.storeConfig()); this.configError = ''; } catch (e) { this.configError = (e as Error).message; }
    this.lastFacetHtml = ''; this.lastFmtHtml = ''; this.lastBannerHtml = ''; this.lastEmptyHtml = '';
    if (!this.has('bookmarks')) { this.bookmarks.clear(); this.notes.clear(); }
    if (!this.has('anchors')) this.anchors = [];
    if (this.els) { this.renderStaticTexts(); this.refresh(); }
  }

  /**
   * Resolves once pending work is done: a scheduled refresh (live lines, typing), a load in slices and the rows
   * of the current view are rendered. For host tests: `await viewer.whenIdle()` after `appendLines`.
   */
  whenIdle(): Promise<void> {
    if (!this.pending && !this.searchTimer && this.loading == null) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private settleIdle() {
    if (this.pending || this.searchTimer || this.loading != null || !this.idleWaiters.length) return;
    const w = this.idleWaiters; this.idleWaiters = [];
    for (const fn of w) fn();
  }

  /** Read stored text (host storage, else localStorage `logbuch:<key>`). */
  private readStore(key: string): string | null | Promise<string | null | undefined> {
    try { return this.storageAdapter ? this.storageAdapter.get(key) ?? null : localStorage.getItem(`logbuch:${key}`); } catch { return null; }
  }

  private writeStore(key: string, value: string) {
    try { if (this.storageAdapter) void this.storageAdapter.set(key, value); else localStorage.setItem(`logbuch:${key}`, value); } catch { /* storage unavailable */ }
  }

  constructor() {
    super();
    this.shadow = this.attachShadow({ mode: 'open' });
    this.i18n.onChange = () => this.rerenderAll();
    this.store = new LogStore(withDefaults({}), { builtins: this.hasAttribute('no-builtins') ? [] : BUILTIN_FORMATS });
    this.store.onChange(() => this.scheduleRefresh());
    this.store.onWatch((w, e) => this.onWatchHit(w, e));
    this.render();
    this.applyConfigDefaults();
    // accessible names for icon-only buttons (✕, ✎, 🔔 …), also in parts that are re-rendered later
    let labelFrame = 0;
    new MutationObserver((records) => {
      // inline styles of re-rendered parts (`data-css`, see hydrateStyles) – before the next paint
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) hydrateStyles(n as Element);
      if (labelFrame) return;
      labelFrame = requestAnimationFrame(() => { labelFrame = 0; labelIconButtons(this.shadow); });
    }).observe(this.shadow, { childList: true, subtree: true, attributes: true, attributeFilter: ['title'] });
    this.mql?.addEventListener('change', () => this.applyTheme());
    // theme is applied in connectedCallback: custom element constructors must not add attributes
  }

  /** Renders every part again (texts, icons or heading levels changed). */
  private rerenderAll() {
    if (!this.els) return;
    this.lastFacetHtml = ''; this.lastFmtHtml = ''; this.lastBannerHtml = ''; this.lastEmptyHtml = ''; this.lastHdrHtml = '';
    for (const el of this.rowEls.values()) (el as HTMLElement & { _h?: string })._h = undefined;
    this.renderStaticTexts(); this.applyLayout(); this.refresh();
  }

  /**
   * Heading level of the viewer's own titles (sidebar sections, the empty view), from the `heading-level` attribute
   * (1–6). Without it they are plain labels: a component does not claim a place in the page's heading outline.
   */
  private headingLevel(): number | null {
    const n = Number(this.getAttribute('heading-level'));
    return Number.isInteger(n) && n >= 1 && n <= 6 ? n : null;
  }
  /** ` role="heading" aria-level="N"` with `heading-level`, else nothing. */
  private headingAttrs(): string {
    const n = this.headingLevel();
    return n ? ` role="heading" aria-level="${n}"` : '';
  }
  private applyHeadingLevel() {
    const n = this.headingLevel();
    // parts rendered once (and not re-rendered by `rerenderAll`) are updated in place
    for (const h of this.shadow.querySelectorAll<HTMLElement>('aside .hd, .ev-box .hd')) {
      if (n) { h.setAttribute('role', 'heading'); h.setAttribute('aria-level', String(n)); } else { h.removeAttribute('role'); h.removeAttribute('aria-level'); }
    }
    this.rerenderAll();
  }
  /**
   * The table area is no landmark by default (the page owns its `<main>`). `landmark="main"` makes it the page's main
   * landmark (a page that is only the viewer), `landmark="region"` a region named by `landmark.label`.
   */
  private applyLandmark() {
    const el = this.els?.main;
    if (!el) return;
    const mode = this.getAttribute('landmark');
    el.removeAttribute('aria-label');
    if (mode === 'main') el.setAttribute('role', 'main');
    else if (mode === 'region') { el.setAttribute('role', 'region'); el.setAttribute('aria-label', this.getAttribute('aria-label') || this.i18n.t('landmark.label')); }
    else el.removeAttribute('role');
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
      this.applyLongLines();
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
    // switched-off features leave no trace: no marks, counts, durations or lanes from the configuration
    if (!this.has('watches')) delete merged.watches;
    if (!this.has('charts')) delete merged.metrics;
    if (!this.has('stateMachines')) delete merged.stateMachines;
    if (!this.has('spans')) { delete merged.spans; if (merged.facets) merged.facets = merged.facets.filter((f) => f.field !== 'span'); }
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
    if (this.detected || this.detectOff || !this.has('detectFormat') || this.userConfig.detectFormat === false) return false;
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
    const base = this.i18n.t('formats.detectedName', { name: src ? short(src, 40) : fields.length ? fields.join(' · ') : this.i18n.t('formats.detectedLines') });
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
      this.toast(this.i18n.html('toast.detectedDropped'));
      return;
    }
    const own = { ...def, id: `detected-${Date.now().toString(36)}`, name: def.name, columns: def.columns };
    if (action === 'edit') { this.formatStudio(def.samples, own); return; }
    this.detected = null;
    this.saveFormat(own);
  }

  /**
   * Replace the content. Very large logs are parsed in slices with a progress bar (and `logbuch:progress` events with
   * `{ done, total }`). Resolves with what was loaded – lines, unparsed lines, lines per format, lines dropped by the
   * limit or the input filter – which `logbuch:loaded` carries as well.
   */
  async load(text: LogInput, origin?: string, keepLimit = false): Promise<LoadSummary> {
    this.forgetDetected();
    this.resetMarks();
    this.fromFiles = false;
    if (!keepLimit) this.store.maxLinesOverride = null;
    this.lastLoad = { text, origin };
    const n = typeof text === 'string' ? text.length / 80 : text.length;
    if (n > 50_000) {
      this.loading = 0; this.renderStatus();
      await this.store.loadAsync(text, { origin, onProgress: (d, t) => { this.loading = d / t; this.renderProgress(); this.progressEvent(d, t); } });
      this.loading = null; this.renderProgress();
    } else this.store.load(text, origin);
    return this.afterLoad();
  }

  /** `logbuch:progress` with `{ done, total }` (lines) while a large log is parsed. */
  private progressEvent(done: number, total: number) {
    this.dispatchEvent(new CustomEvent('logbuch:progress', { detail: { done, total }, bubbles: true, composed: true }));
  }

  /**
   * Show pasted text as the log. Dispatches `logbuch:paste` with `{ text }` first (cancel it to handle the text
   * yourself); a viewer that already shows lines asks before replacing them.
   */
  pasteLog(text: string): void {
    if (!this.dispatchEvent(new CustomEvent('logbuch:paste', { detail: { text }, cancelable: true, bubbles: true, composed: true }))) return;
    const lines = this.keepsCarriageReturns() ? text.split(/\r?\n/) : text.replace(/\r/g, '').split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const go = () => { this.disconnect(); void this.load(lines); this.toast(this.i18n.html('toast.pasted', { count: lines.length })); };
    if (!this.store.entries.length) { go(); return; }
    this.dialogs.show(this.i18n.t('paste.replaceTitle'), `<p>${this.i18n.html('paste.replaceText', { count: lines.length, current: this.store.entries.length })}</p>`,
      `<button class="btn" data-dlg-close>${esc(this.i18n.t('common.cancel'))}</button><button class="btn on" data-replace>${esc(this.i18n.t('paste.replace'))}</button>`);
    this.shadow.querySelector('[data-replace]')!.addEventListener('click', () => { this.dialogs.dismiss(); go(); });
  }

  /** Load several logs at once, merged by timestamp; each entry gets an `origin` field. */
  /**
   * Load files: compressed (`.gz`), archives (`.zip`, `.tar`, `.tgz`), your own formats (see `registerDecoder`)
   * and plain text. Rotated parts (`app.log`, `app.log.1`, `app.log.2.gz`) are joined oldest first; several
   * different logs are merged by time. Dispatches `logbuch:files` with `{ sources: [{ name, parts }], errors }`.
   */
  async loadFiles(files: (File | InputFile)[] | FileList, options: { rotated?: boolean } = {}): Promise<{ sources: { name: string; parts: string[] }[]; errors: string[]; summary: LoadSummary | null }> {
    const input: InputFile[] = await Promise.all([...files].map(async (f) =>
      typeof (f as File).arrayBuffer === 'function' ? { name: (f as File).name, data: new Uint8Array(await (f as File).arrayBuffer()) } : (f as InputFile)));
    this.loading = 0; this.renderProgress();
    const { logs, errors } = await decodeFiles(input);
    this.loading = null; this.renderProgress();
    const groups = options.rotated === false ? logs.map((l) => ({ ...l, parts: [l.name] })) : groupRotated(logs);
    let summary: LoadSummary | null = null;
    if (groups.length === 1) summary = await this.load(groups[0].text);
    else if (groups.length) summary = this.loadSources(groups.map((g) => ({ name: g.name, text: g.text })));
    if (groups.length) this.fromFiles = true;
    if (errors.length) this.toast(esc(errors.join(' · ')));
    else if (groups.some((g) => g.parts.length > 1 || g.parts[0] !== g.name)) this.toast(esc(groups.map((g) => (g.parts.length > 1 ? this.i18n.t('files.withParts', { name: g.name, count: g.parts.length }) : g.name)).join(', ')));
    const sources = groups.map((g) => ({ name: g.name, parts: g.parts }));
    this.dispatchEvent(new CustomEvent('logbuch:files', { detail: { sources, errors, summary }, bubbles: true, composed: true }));
    return { sources, errors, summary };
  }

  /** Load several logs at once, merged by time; resolves like `load` (`logbuch:loaded`). */
  loadSources(sources: LogSourceText[], keepLimit = false): LoadSummary {
    this.forgetDetected();
    this.resetMarks();
    if (!keepLimit) this.store.maxLinesOverride = null;
    this.lastLoad = { sources };
    this.store.loadSources(sources);
    return this.afterLoad();
  }

  /** What the last load brought (see `load`). */
  get loadSummary(): LoadSummary { return this.store.loadSummary(); }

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

  private afterLoad(): LoadSummary {
    this.detectFormat();
    // keep the text only while lines were dropped (for “Load all”), not for every load
    if (!this.store.loadDropped) this.lastLoad = null;
    if (this.pendingBookmarkLines.length) {
      this.applyPendingBookmarks();
      this.pendingBookmarkLines = [];
    }
    if (this.pendingAnchorLines.length || this.pendingTimeRange) this.applyPendingMarks();
    this.refresh();
    const summary = this.store.loadSummary();
    this.dispatchEvent(new CustomEvent('logbuch:loaded', { detail: summary, bubbles: true, composed: true }));
    return summary;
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

  /**
   * Append lines: text (split on newlines), an array of lines, or line records `{ text, seq?, fields? }` – `seq`
   * stays on the entry (and its events), `fields` work like parsed ones (with `dedupe: "seq"` in the configuration,
   * records at or below the last `seq` are ignored). Held back while paused (at most `maxLines` of them).
   */
  appendLines(data: string | (string | LineRecord)[], origin?: string): void {
    let lines: (string | LineRecord)[];
    if (typeof data === 'string') {
      // terminal text and an input filter keep carriage returns (they overwrite, see `input.terminal`); otherwise they are dropped
      lines = this.keepsCarriageReturns() ? data.split(/\r?\n/) : data.replace(/\r/g, '').split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
    } else lines = data;
    if (!lines.length) return;
    this.liveInput = true;
    // lines from a source that never reported its state: it is evidently connected
    if (this.sourceStatus === 'connecting' && this.stopSource) this.sourceStatus = 'open';
    if (this.isPaused) {
      // no push(...lines): spreading >~120k arguments throws RangeError
      const buf = this.pausedBuffer;
      for (const l of lines) buf.push(origin ? { line: l, origin } : { line: l });
      // bounded like the ring buffer: a long pause keeps the newest maxLines lines, not all of them
      const over = buf.length - this.store.maxLines;
      if (over > 0) { buf.splice(0, over); this.pausedDropped += over; }
      this.renderStatus(); this.renderLive(); return;
    }
    this.appendNow(lines, origin);
  }

  /** Lines into the store: keeps the line under the reader in place when the ring buffer drops old ones. */
  private appendNow(lines: (string | LineRecord)[], origin?: string) {
    const entries = this.store.entries;
    const lastId = entries.length ? entries[entries.length - 1].id : -1;
    // the first line in view (follow off): its position must not move when older lines are dropped
    const taken = this.store.append(lines, origin);
    if (!taken) return;
    if (this.reconnectPending != null) {
      const first = this.store.entries.find((e) => e.id > lastId);
      if (first) this.reconnectMarks.set(first.id, this.i18n.t('live.reconnected', { duration: fmtMs(this.reconnectPending, this.i18n) }));
      this.reconnectPending = null;
    }
    if (!this.follow) this.newSinceUnfollow += taken;
    // a live log that started empty: try to detect its format once enough lines are there
    if (!this.detectTriedLive && this.store.entries.length >= 50) { this.detectTriedLive = true; if (this.detectFormat()) this.refresh(); }
    this.renderLive();
  }

  /**
   * The ring buffer dropped lines: bookmarks, notes, anchors, the selection and folded runs that pointed at them go
   * too, so a long stream does not pile them up.
   */
  private forgetDropped() {
    const first = this.store.entries[0];
    if (!first) return;
    const gone = (id: number) => id < first.id && !this.store.entries.some((e) => e.id === id);
    for (const id of [...this.bookmarks.keys()]) if (gone(id)) { this.bookmarks.delete(id); this.notes.delete(id); }
    for (const id of [...this.notes.keys()]) if (gone(id)) this.notes.delete(id);
    for (const id of [...this.selection]) if (gone(id)) this.selection.delete(id);
    for (const id of [...this.expandedRuns]) if (gone(id)) this.expandedRuns.delete(id);
    for (const id of [...this.reconnectMarks.keys()]) if (gone(id)) this.reconnectMarks.delete(id);
    this.anchors = this.anchors.filter((a) => !gone(a.id));
  }

  /** `store.dropped` at the last refresh: lines dropped since then shift the rows under the reader. */
  private droppedAtRefresh = 0;
  private droppedToastAt = 0;
  /** Scroll so that `keep.entry` is where it was; says so once in a while when the line itself was dropped. */
  private restoreTop(keep: { entry: LogEntry; offset: number }) {
    const i = this.result!.view.indexOf(keep.entry);
    if (i < 0) {
      if (Date.now() - this.droppedToastAt > 30_000 && this.store.entries.indexOf(keep.entry) < 0) { this.droppedToastAt = Date.now(); this.toast(this.i18n.html('toast.readingDropped', { limit: this.store.maxLines })); }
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

  /** Remove all entries (without asking the host – `onClear` is for the user's “Clear log”). */
  clear(): void { this.resetMarks(); this.pausedBuffer = []; this.pausedDropped = 0; this.newSinceUnfollow = 0; this.reconnectMarks.clear(); this.store.clear(); }

  /**
   * Connect a live source: a WebSocket URL, or any `LogSource`. Returns a stop function. The state goes
   * `connecting` → `open` (sources that never report a state count as open) → `closed`/`error`; after a lost
   * connection comes back, a marker row says how long it was gone.
   */
  connect(source: string | URL | LogSource, options: { intervalMs?: number; origin?: string; keepOthers?: boolean } = {}): () => void {
    if (!options.keepOthers) this.disconnect();
    this.fromFiles = false;
    const src: LogSource = typeof source === 'string' || source instanceof URL ? webSocketSource(source) : source;
    this.follow = true;
    this.liveInput = true;
    this.syncFollow();
    this.sourceStatus = 'connecting';
    this.hostStatus = false;
    this.lostAt = null; this.reconnectPending = null;
    let reported = false;
    this.renderStatus(); this.renderLive();
    const prevStop = options.keepOthers ? this.stopSource : null;
    const stop = connectSource(src, (lines) => this.appendLines(lines, options.origin), {
      intervalMs: options.intervalMs ?? 100,
      onStatus: (s, d) => { reported = true; this.applySourceStatus(s, d, options.origin); },
    });
    this.stopSource = prevStop ? () => { prevStop(); stop(); } : stop;
    if (!reported && this.sourceStatus === 'connecting') { this.sourceStatus = 'open'; this.renderStatus(); this.renderLive(); }
    return () => this.disconnect();
  }

  /** A state reported by a source (or the host, see `setSourceStatus`): the Live pill, reconnect marks, the event. */
  private applySourceStatus(s: SourceStatus, d: unknown, origin?: string) {
    if (s === 'open' && this.lostAt != null) { this.reconnectPending = Date.now() - this.lostAt; this.lostAt = null; }
    else if ((s === 'closed' || s === 'error') && this.sourceStatus === 'open') this.lostAt = Date.now();
    this.sourceStatus = s; this.sourceDetail = typeof d === 'string' ? d : d instanceof Error ? d.message : '';
    this.renderStatus(); this.renderLive();
    this.dispatchEvent(new CustomEvent('logbuch:status', { detail: { status: s, detail: d, origin } }));
  }

  /**
   * The state of the host's own transport, for hosts that push lines with `appendLines` (serial ports, their own
   * WebSocket): `connecting`, `open`, `closed` or `error`, with a detail shown in the Live pill's tooltip and the
   * status bar (e.g. `"idle · no port configured"`). Once called, `appendLines` no longer counts as “live” by itself;
   * a lost and regained connection gets a reconnect marker like a connected source. `null` hands the state back.
   */
  setSourceStatus(status: SourceStatus | null, detail?: string | Error): void {
    if (status == null) { this.hostStatus = false; this.sourceStatus = null; this.sourceDetail = ''; this.lostAt = null; this.renderStatus(); this.renderLive(); return; }
    this.hostStatus = true;
    this.liveInput = true;
    if (this.sourceStatus === status && this.sourceDetail === (detail instanceof Error ? detail.message : detail ?? '')) return;
    this.applySourceStatus(status, detail);
  }
  /** The host reports the state of its transport (`setSourceStatus`). */
  private hostStatus = false;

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
      let cur: (string | LineRecord)[] = [], origin: string | undefined;
      const flush = () => { if (cur.length) this.appendNow(cur, origin); cur = []; };
      for (const x of b) {
        if (x.origin !== origin) { flush(); origin = x.origin; }
        cur.push(x.line);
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
    if (had) this.toast(defaults ? this.i18n.html('toast.filtersReset') : this.i18n.html('toast.filtersCleared'), { undo: () => { this.context = context; this.restoreFilters(before); } });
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
      this.configError = this.i18n.t('error.loadConfig', { url, message: (e as Error).message });
      this.refresh();
      return this.configError;
    }
  }

  /** Current UI state (filters, layout, bookmarks …). */
  getState(): ViewerState {
    const sets = (o: Record<string, Set<string>>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v.size).map(([k, v]) => [k, [...v]]));
    const ids = this.bookmarks;
    return {
      v: VIEWER_STATE_VERSION,
      query: this.search.query || undefined, excluded: sets(this.excluded), included: sets(this.included),
      excludeText: this.excludeText.length ? [...this.excludeText] : undefined, onlyMatches: this.onlyMatches || undefined,
      showUnparsed: this.showUnparsed ? undefined : false, context: this.context || undefined, timeZone: this.timeZone, timeFormat: this.timeFormat,
      hiddenColumns: [...this.hiddenColumns], shownColumns: this.shownColumns.size ? [...this.shownColumns] : undefined, colWidths: { ...this.colWidths }, colOrder: [...this.colOrder],
      wrap: this.longLinesChoice === 'wrap' || undefined, hscroll: this.longLinesChoice === 'scroll' || undefined, longLines: this.longLinesChoice === 'cut' ? 'cut' : undefined, gaps: this.showGaps ? undefined : false, rowColors: this.showRowColors ? undefined : false, hiddenHighlights: this.hiddenHighlights.size ? [...this.hiddenHighlights] : undefined, collapseRepeats: this.collapseRepeats || undefined, timeline: this.showTimeline ? undefined : false, querySyntax: this.querySyntax ? undefined : false,
      bookmarks: this.store.entries.filter((e) => ids.has(e.id)).map((e) => {
        const color = ids.get(e.id)!, note = this.notes.get(e.id);
        return color === DEFAULT_BOOKMARK && !note ? e.line : { line: e.line, ...(color !== DEFAULT_BOOKMARK ? { color } : {}), ...(note ? { note } : {}) };
      }),
      marks: this.marks.length ? [...this.marks] : undefined,
      watches: this.store.runtimeWatches.length ? this.store.runtimeWatches : undefined,
      highlights: this.store.runtimeHighlights.length ? this.store.runtimeHighlights : undefined,
      views: this.savedViews.length ? [...this.savedViews] : undefined,
      // with the theme toggle off the host owns the theme: it is not part of the user's state
      theme: this.themeMode === 'auto' || !this.has('themeToggle') ? undefined : this.themeMode,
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

  /**
   * Restore a state from `getState` (bookmarks are re-applied after the next load as well). States of older versions
   * are migrated (`migrateState`), so an upgrade keeps the user's layout.
   */
  setState(state: ViewerState): void {
    const st = migrateState(state);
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
    this.longLinesChoice = st.wrap ? 'wrap' : st.hscroll ? 'scroll' : st.longLines === 'cut' ? 'cut' : null;
    this.applyLongLines();
    this.showGaps = st.gaps !== false;
    this.showRowColors = st.rowColors !== false;
    this.hiddenHighlights = new Set(st.hiddenHighlights ?? []);
    this.store.setRuntimeHighlights(st.highlights ?? []);
    this.collapseRepeats = !!st.collapseRepeats;
    this.showTimeline = st.timeline !== false;
    this.querySyntax = st.querySyntax !== false;
    this.search.query = st.query ?? '';
    (this.els.q as HTMLInputElement).value = this.search.query;
    // recent searches follow the user from log to log: the remembered ones first, then those of this session
    if (st.recentSearches) this.recentQueries = addRecent(this.recentQueries, st.recentSearches, RECENT_SEARCHES);
    this.marks = [...(st.marks ?? [])];
    if (this.has('watches')) for (const w of st.watches ?? []) if (!this.store.runtimeWatches.some((x) => x.name === w.name)) this.store.addWatch(w);
    this.savedViews = [...(st.views ?? [])];
    if (!this.hasAttribute('theme') && this.has('themeToggle')) { this.themeMode = st.theme ?? 'auto'; this.applyTheme(); }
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
    this.toast(this.i18n.html('toast.viewApplied', { name: v.name }));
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
    this.toast(this.i18n.html('toast.viewSaved', { name }));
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
      const text = a.last ? this.i18n.t('notice.absentLast', { duration: fmtMs(a.silentMs, this.i18n), last: short(a.last.fields.msg ?? a.last.raw, 100) }) : this.i18n.t('notice.absent', { duration: fmtMs(a.silentMs, this.i18n) });
      if (notify) {
        if (this.getAttribute('notify') !== 'host' && (this.noticeSnooze.get(w.name) ?? 0) < Date.now()) this.showNotice(w, a.last, 0, text);
        if (notify === 'system' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try { new Notification(this.i18n.t('notice.systemMissing', { name: w.name }), { body: text, tag: `logbuch-${w.name}-absent` }); } catch { /* not allowed here */ }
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
          try { new Notification(this.i18n.t('notice.system', { name: w.name }), { body: `${w.threshold ? this.i18n.t('notice.systemRate', { rate }) : ''}${e.raw.slice(0, 180)}`, tag: `logbuch-${w.name}` }); } catch { /* not allowed here */ }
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
      const t = this.i18n;
      card.innerHTML = `<div class="nh"><b></b><span></span><button data-n="mute" title="${esc(t.t('notice.muteTitle'))}">${t.icon('bellOff')}</button><button data-n="close" title="${esc(t.t('notice.closeTitle'))}">${t.icon('close')}</button></div><div class="nb" title="${esc(t.t('notice.bodyTitle'))}"></div>`;
      const c = card;
      onPress(c, (_ev, b) => {
        if (b.dataset.n === 'mute') { this.watchNotify[w.name] = false; this.renderWatches(); this.stateChanged(); this.toast(this.i18n.html('toast.notificationsOff', { name: w.name })); }
        else { this.noticeSnooze.set(w.name, Date.now() + 5 * 60_000); this.renderWatches(); }
        c.remove();
      }, 'button[data-n]'); // not the card itself: it keeps its hit count in data-n
      host.appendChild(card);
    }
    // top right of the table, below its header: away from the dock buttons and the status bar
    const root = this.els.root.getBoundingClientRect(), table = this.els.scroller.getBoundingClientRect();
    host.style.top = `${Math.max(8, table.top - root.top + 34)}px`;
    host.style.right = `${Math.max(8, root.right - table.right + 18)}px`;
    const n = +(card.dataset.n ?? 0) + 1;
    card.dataset.n = String(n);
    card.style.borderLeftColor = watchColor(w.color);
    card.querySelector('b')!.innerHTML = `${this.i18n.icon('bell')} ${esc(w.name)}${n > 1 ? `  ×${esc(this.i18n.n(n))}` : ''}`;
    card.querySelector('.nh span')!.textContent = text ? this.i18n.t('notice.missing') : w.threshold ? this.i18n.t('notice.rateThreshold', { rate, threshold: w.threshold }) : this.i18n.t('notice.rate', { rate });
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
    if (!this.jumpTo(dir, (e) => { const v = w.field ? e.fields[w.field] : e.raw; return v != null && re.test(v); })) this.toast(this.i18n.html('toast.noWatchHit', { name: w.name }));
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
    if (!this.jumpTo(dir, pred)) this.toast(kind === 'error' ? this.i18n.html('toast.noError') : this.i18n.html('toast.noWarning'));
  }

  /** H / ⇧H: next/previous hit of the current watch (the one used last in the list, or the selected line's). */
  jumpCurrentWatch(dir: 1 | -1): void {
    const list = this.store.watchStatus();
    if (!list.length) { this.toast(this.i18n.html('toast.noWatches')); return; }
    const sel = this.selected != null ? this.store.entries.find((x) => x.id === this.selected) : undefined;
    const w = list.find((x) => x.name === this.currentWatch) ?? (sel ? this.store.watchOf(sel) : undefined) ?? list[0];
    if (this.currentWatch !== w.name) { this.currentWatch = w.name; this.renderWatches(); }
    this.jumpWatch(w, dir);
  }

  /** Ctrl/⌘+G: a line number or a time (clock time or date and time in the display zone). */
  async goToPrompt(): Promise<void> {
    const v = await this.dialogs.ask(this.i18n.t('goTo.title'), this.i18n.t('goTo.text'), '');
    if (v == null) return;
    const msg = this.goTo(v);
    if (msg) this.toast(esc(msg));
  }

  /** Jump to a line number or time; returns an error message or ''. Hidden lines are shown in context. */
  goTo(text: string): string {
    const g = parseGoTo(text);
    const entries = this.store.entries;
    if (!g) return this.i18n.t('goTo.invalid', { text });
    if (!entries.length) return this.i18n.t('goTo.noLines');
    let target: LogEntry | undefined;
    if ('rel' in g) {
      const sel = this.selected !== null ? entries.find((e) => e.id === this.selected) : undefined;
      const base = sel ? this.store.timeKey(sel) : null;
      if (base == null) return this.i18n.t('goTo.needSelection');
      const want = base + g.rel;
      target = g.rel >= 0 ? entries.find((e) => { const k = this.store.timeKey(e); return k != null && k >= want; })
        : [...entries].reverse().find((e) => { const k = this.store.timeKey(e); return k != null && k <= want; });
      if (!target) return g.rel >= 0 ? this.i18n.t('goTo.endsBefore') : this.i18n.t('goTo.startsAfter');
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
      if (!t) return this.i18n.t('goTo.noTime', { text: g.time });
      // several days: a clock time means that time on the day of the selected line (or of the time range, or the first day)
      const ref = 'tod' in t ? this.referenceDay(zone) : undefined;
      if (ref) t = parseQueryTime(`${ref.day}T${g.time}`, zone) ?? t;
      if ('time' in t) {
        target = entries.find((e) => { const k = this.store.timeKey(e); return k != null && k >= t.time; });
        if (!target) return this.i18n.t('goTo.endsBefore');
      } else {
        const tod = this.store.timeOfDayIn(z);
        target = entries.find((e) => { const k = tod(e); return k != null && k >= t.tod; });
        if (!target) return this.i18n.t('goTo.noTimeOfDay');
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
    const t = this.i18n;
    const body = this.dialogs.show(existing ? t.t('watch.dialog.edit', { name: w.name }) + (isConfig ? t.t('dialog.fromConfigSuffix') : '') : t.t('watch.dialog.new'), `
      <div class="form">
        ${this.helpBox('watch', `<p>${t.html('watch.help.intro')}</p>
          <p>${t.html('common.examples')} ${this.ex(t.t('watch.ex.timeouts'), { name: 'timeouts', regex: 'timed out|timeout', field: '' })} ${this.ex(t.t('watch.ex.http5xx'), { name: 'server errors', regex: 'HTTP 5\\d\\d', field: '' })} ${this.ex(t.t('watch.ex.errors'), { name: 'errors', regex: '^(ERROR|FATAL)$', field: 'level' })} ${this.ex(t.t('watch.ex.host'), { name: 'gw-02', regex: '^gw-02$', field: 'host' })}</p>`)}
        <label>${esc(t.t('watch.name'))}<input type="text" data-f="name" value="${esc(w.name)}" placeholder="${esc(t.t('watch.namePlaceholder'))}" ><span class="fhint">${t.html('watch.nameHint')}</span></label>
        <label>${esc(t.t('watch.pattern'))}<input type="text" data-f="regex" value="${esc(w.regex)}" placeholder="${esc(t.t('watch.patternPlaceholder'))}" spellcheck="false" ><span class="fhint">${t.html('watch.patternHint')}</span></label>
        <label>${esc(t.t('watch.lookIn'))}<select data-f="field" ><option value="">${esc(t.t('watch.wholeLine'))}</option>${fields.map((f) => `<option value="${esc(f)}" ${w.field === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select><span class="fhint">${t.html('watch.lookInHint')}</span></label>
        <div class="lbl">${esc(t.t('common.colour'))}</div><div class="swatches">${WATCH_COLORS.map((c) => `<button class="swb ${w.color === c ? 'on' : ''}" data-color="${c}" data-css="background:${c}" aria-label="${esc(t.t('common.colourNamed', { name: c }))}" aria-pressed="${w.color === c}"></button>`).join('')}</div>
        <label>${esc(t.t('watch.notify'))}<select data-f="notify"><option value="">${esc(t.t('watch.notifyNo'))}</option><option value="app" ${notify === true ? 'selected' : ''}>${esc(t.t('watch.notifyApp'))}</option><option value="system" ${notify === 'system' ? 'selected' : ''}>${esc(t.t('watch.notifySystem'))}</option></select><span class="fhint">${t.html('watch.notifyHint')}</span></label>
        <label>${esc(t.t('watch.threshold'))}<input type="text" inputmode="numeric" data-f="threshold" value="${w.threshold ?? ''}" placeholder="${esc(t.t('watch.thresholdPlaceholder'))}" ><span class="fhint">${t.html('watch.thresholdHint')}</span></label>
        <label>${esc(t.t('watch.absentFor'))}<input type="text" data-f="absentFor" value="${esc(w.absentFor ?? '')}" placeholder="${esc(t.t('watch.absentForPlaceholder'))}" spellcheck="false"><span class="fhint">${t.html('watch.absentForHint')}</span></label>
        <div class="hint" data-f="test"></div>
      </div>`, this.itemFoot());
    let color = w.color ?? WATCH_COLORS[this.store.watchStatus().length % WATCH_COLORS.length];
    const get = (k: string) => body.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-f="${k}"]`)!;
    const test = () => {
      try {
        const re = new RegExp(get('regex').value, 'i');
        const n = this.store.entries.reduce((c, e) => c + ((get('field').value ? e.fields[get('field').value] : e.raw)?.match(re) ? 1 : 0), 0);
        get('test').textContent = get('regex').value ? t.t('watch.test', { count: n, total: this.store.entries.length }) : '';
      } catch (err) { get('test').textContent = plainError((err as Error).message, t); }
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
      if (!regex) { get('test').textContent = t.t('watch.needPattern'); return; }
      try { new RegExp(regex, 'i'); } catch (err) { get('test').textContent = plainError((err as Error).message, t); return; }
      const thr = parseInt(get('threshold').value, 10);
      const absentFor = get('absentFor').value.trim();
      const absentMs = absentFor ? parseDuration(absentFor) : null;
      if (absentFor && (absentMs == null || absentMs <= 0)) { get('test').textContent = t.t('watch.badDuration', { text: absentFor }); return; }
      const def: WatchDefinition = { name: get('name').value.trim() || short(regex, 24), regex, field: get('field').value || undefined, color, notify: notifyVal || undefined, threshold: thr > 0 ? thr : undefined, absentFor: absentFor || undefined };
      if (isConfig) { this.store.setWatchHidden(existing!.name, true); delete this.watchNotify[existing!.name]; this.addWatch(def); }
      else if (existing) { this.store.updateWatch(existing.name, def); delete this.watchNotify[existing.name]; }
      else this.addWatch(def);
      this.dialogs.dismiss();
      this.stateChanged();
      const count = this.store.watchStatus().find((x) => x.name === def.name)?.count ?? 0;
      this.toast(existing ? t.html('toast.watchSaved', { name: def.name, count }) : t.html('toast.watchAdded', { name: def.name, count }));
      this.afterItemSaved('watches', def, then);
    });
  }

  private renderWatches() {
    if (!this.has('watches')) { if (this.els.watches.innerHTML) this.els.watches.innerHTML = ''; return; }
    const list = this.store.watchStatus();
    const hidden = this.store.hiddenConfigWatches;
    const host = this.els.watches;
    const t = this.i18n;
    const head = this.secHead('watches', `${esc(t.t('watches.heading'))} <span class="n">(${esc(t.n(list.length))})</span>`, `<button class="ib" data-wadd title="${esc(t.t('watches.addTitle'))}">${esc(t.t('side.addButton'))}</button>`);
    // no watches: no section (the “＋ Watch, chart or state machine…” link at the end of the sidebar adds one)
    if (!list.length && !hidden.length) { if (host.innerHTML) host.innerHTML = ''; return; }
    rewrite(host, `<div class="facet${this.collapsed.has('watches') ? ' closed' : ''}">${head}<ul class="wl">${list.map((w, i) => {
      const rate = this.watchRate(w.name), notify = this.notifyOf(w), cfg = this.store.isConfigWatch(w.name);
      const snooze = this.noticeSnooze.get(w.name) ?? 0;
      const snoozed = notify && snooze > Date.now() ? t.t('watches.snoozed', { time: t.clock(snooze) }) : '';
      const absent = w.absentFor ? `<span class="absent${w.silentMs !== undefined ? ' on' : ''}" title="${esc(w.silentMs !== undefined ? t.t('watches.silentTitle', { duration: fmtMs(w.silentMs, t) }) : t.t('watches.heartbeatTitle', { duration: String(w.absentFor) }))}">${w.silentMs !== undefined ? `${t.icon('warning')} ${esc(fmtMs(Math.round(w.silentMs / 1000) * 1000, t))}` : t.icon('timer')}</span>` : '';
      return `<li data-wi="${i}"${w.name === this.currentWatch ? ' class="cur"' : ''} title="${esc(w.field ? `${w.field}: ` : '')}/${esc(w.regex)}/${esc(w.threshold ? t.t('watches.notifyAt', { count: w.threshold }) : '')}${esc(w.absentFor ? t.t('watches.notifyMissing', { duration: String(w.absentFor) }) : '')}${esc(cfg ? t.t('watches.fromConfig') : '')}${esc(snoozed)}">
        <i class="wdot" data-css="background:${esc(watchColor(w.color))}"></i><span class="lbl">${esc(w.name)}</span>${absent}
        <span class="c">${esc(t.n(w.count))}</span><span class="rate ${rate ? 'up' : ''}">${rate ? esc(t.t('watches.rate', { count: rate })) : ''}</span>
        <span class="wb"><button data-wa="bell" title="${esc(notify ? t.t('watches.notifyOn') : t.t('watches.notifyOff'))}">${notify ? t.icon('bell') : t.icon('bellOff')}</button><button data-wa="prev" title="${esc(t.t('watches.prevHit'))}">${t.icon('prev')}</button><button data-wa="next" title="${esc(t.t('watches.nextHit'))}">${t.icon('next')}</button><button data-wa="only" title="${esc(t.t('watches.only'))}">${t.icon('onlyMatches')}</button><button data-wa="edit" title="${esc(cfg ? t.t('watches.editConfig') : t.t('common.edit'))}">${t.icon('edit')}</button><button data-wa="del" title="${esc(cfg ? t.t('common.hideConfig') : t.t('common.remove'))}">${t.icon('close')}</button></span></li>`;
    }).join('')}${hidden.map((w) => `<li class="off" data-whid="${esc(w.name)}" title="${esc(t.t('watches.hiddenTitle'))}"><i class="wdot" data-css="background:${esc(watchColor(w.color))}"></i><span class="lbl">${esc(w.name)}</span><span class="wb"><button data-wa="show" title="${esc(t.t('common.showAgain'))}">${t.icon('show')}</button></span></li>`).join('')}</ul></div>`);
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
    if (sel?.ts != null) return { day: dayOf(sel.ts, zone), why: this.i18n.t('query.daySelected') };
    if (this.timeRange.from != null && this.timeRange.from > 86400000) return { day: dayOf(this.timeRange.from, zone), why: this.i18n.t('query.dayRange') };
    return { day: dayOf(r.min, zone), why: this.i18n.t('query.dayFirst') };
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

  /** The state remembered under the current `persist-key` (null without one); a promise with an async `storage`. */
  private persistedState(): ViewerState | null | Promise<ViewerState | null> {
    const key = this.getAttribute('persist-key');
    if (!key) return null;
    const parse = (raw: string | null | undefined) => { try { return raw ? migrateState(JSON.parse(raw)) : null; } catch { return null; } };
    const raw = this.readStore(key);
    return raw instanceof Promise ? raw.then(parse, () => null) : parse(raw);
  }

  /** Restore the remembered state (also when the host's storage answers later). */
  private restorePersisted(): void {
    const saved = this.persistedState();
    if (saved instanceof Promise) { const key = this.getAttribute('persist-key'); void saved.then((st) => { if (st && this.getAttribute('persist-key') === key) this.setState(st); }); }
    else if (saved) this.setState(saved);
  }

  /**
   * `persist-key` changed (e.g. another log is opened): save the state under the old key, then restore the one of
   * the new key – or start without the filters, search and marks of the previous log.
   */
  private switchPersistKey(old: string | null) {
    if (this.stateTimer && old) {
      clearTimeout(this.stateTimer); this.stateTimer = undefined;
      this.writeStore(old, JSON.stringify(this.getState()));
    }
    const fresh = () => {
      this.search.query = ''; (this.els.q as HTMLInputElement).value = '';
      this.pendingBookmarkLines = []; this.pendingAnchorLines = []; this.pendingTimeRange = null;
      this.clearFilters(true);
    };
    const saved = this.persistedState();
    if (saved instanceof Promise) { fresh(); void saved.then((st) => { if (st) this.setState(st); }); return; }
    if (saved) { this.setState(saved); return; }
    fresh();
  }

  private stateChanged() {
    if (this.restoring) return;
    clearTimeout(this.stateTimer);
    this.stateTimer = setTimeout(() => {
      this.stateTimer = undefined;
      const state = this.getState();
      const key = this.getAttribute('persist-key');
      if (key) this.writeStore(key, JSON.stringify(state));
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
    this.els.sideBtn.title = this.sideHidden ? this.i18n.t('toolbar.showSidebar') : this.i18n.t('toolbar.hideSidebar');
    this.syncSideBtn();
    const dock = this.els.dock;
    dock.style.setProperty('--dock-h', `${this.dockHeight}px`);
    dock.classList.toggle('hidden', this.detailMode === 'none');
    const folded = this.dockFolded();
    dock.classList.toggle('collapsed', folded);
    const t = this.i18n;
    this.els.dockFold.innerHTML = folded ? `${t.icon('unfold')} ${esc(t.t('dock.expand'))}` : `${t.icon('expanded')} ${esc(t.t('dock.collapse'))}`;
    root.classList.toggle('side-right', this.sideRight);
    this.els.sideTab.innerHTML = this.sideRight ? `${t.icon('prev')} ${esc(t.t('side.tab'))}` : `${esc(t.t('side.tab'))} ${t.icon('next')}`;
    this.els.dockFold.title = folded ? t.t('dock.expand') : t.t('dock.collapse');
    if (!this.lastDetail) this.els.dockTitle.innerHTML = `${esc(t.t('dock.title'))} <span class="dim">${esc(t.t('dock.selectLine'))}</span>`;
    this.syncResizers();
    this.renderStatus();
    this.renderRows();
  }

  /**
   * The three resizers are focusable `separator`s, so they carry a value (ARIA requires `aria-valuenow`):
   * the sidebar width, the height of the line details and of the charts area, in pixels.
   */
  private syncResizers() {
    if (!this.els?.sideRz) return;
    const set = (el: HTMLElement, now: number, min: number, max: number) => {
      const v = String(Math.round(now));
      if (el.getAttribute('aria-valuenow') !== v) el.setAttribute('aria-valuenow', v);
      el.setAttribute('aria-valuemin', String(Math.round(min)));
      el.setAttribute('aria-valuemax', String(Math.round(Math.max(min, max, now))));
      el.setAttribute('aria-valuetext', this.i18n.t('a11y.pixels', { px: Math.round(now) }));
    };
    set(this.els.sideRz, this.sideWidth, 180, 700);
    const rootH = this.els.root.clientHeight || 0;
    set(this.els.dockRz, this.dockHeight, 60, Math.max(120, rootH - 160));
    const ph = this.panelsHeight ?? (this.els.panels.getBoundingClientRect().height || 0);
    set(this.els.panelsRz, ph, 0, Math.max(40, rootH));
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
    const t = this.i18n;
    const missing = [
      dropped ? t.t('export.missingDropped', { count: dropped, limit: this.store.maxLines }) : '',
      heldOut ? t.t('export.missingHeld', { count: heldOut }) : '',
    ].filter(Boolean);
    let content: string;
    if (kind === 'json') {
      const list = JSON.parse(this.asJson(entries)) as object[];
      for (const l of held) list.push({ raw: l });
      content = JSON.stringify(red ? redactJson(list, red) : list, null, 2);
    } else if (kind === 'shown') content = this.asShown(entries, true) + held.map((l) => `${l.replace(/\t/g, ' ')}\n`).join('');
    else {
      const head = options.header ? `# ${t.t('export.header', { count: entries.length + held.length })}${span ? ` · ${span.from} – ${span.to}` : ''}${missing.length ? ` · ${t.t('export.headerIncomplete', { missing: missing.join(' · ') })}` : ''}\n` : '';
      content = head + entries.map((e) => e.raw).concat(held).join('\n') + '\n';
    }
    if (red && kind !== 'json') content = red.apply(content);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const detail: ExportDetail = {
      filename: this.exportName(scope === 'visible' ? 'filtered' : scope, stamp, kind === 'json' ? 'json' : kind === 'shown' ? 'tsv' : 'log'),
      mime: kind === 'json' ? 'application/json' : kind === 'shown' ? 'text/tab-separated-values' : 'text/plain',
      content, format: kind, lines: entries.length + held.length, ...(red ? { redacted: true } : {}), ...(dropped ? { dropped } : {}),
      ...(heldOut ? { heldBack: heldOut } : {}), ...(held.length ? { held: held.length } : {}),
      ...(span ? { from: span.fromIso, to: span.toIso } : {}), snapshotAt: new Date().toISOString(),
    };
    const ev = new CustomEvent('logbuch:export', { detail, cancelable: true, bubbles: true, composed: true });
    if (this.dispatchEvent(ev)) {
      download(detail.filename, detail.content, detail.mime);
      this.toast(t.html('toast.exported', { count: detail.lines, file: detail.filename, redacted: !!red }) + (missing.length ? t.html('toast.exportIncomplete', { missing: missing.join(', ') }) : ''), missing.length ? { ms: 8000 } : {});
    }
    return detail;
  }

  /**
   * File name of an export: `<export-name>_<what>_<stamp>.<ext>` with the `export-name` attribute (e.g.
   * `device-a_serial_filtered_2026-12-04-10-00-00.log`), else `logbuch-<what>-<stamp>.<ext>`.
   */
  private exportName(what: string, stamp: string, ext: string): string {
    const base = (this.getAttribute('export-name') ?? '').trim().replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').slice(0, 120);
    return base ? `${base}_${what}_${stamp}.${ext}` : `logbuch-${what === 'filtered' ? 'visible' : what}-${stamp}.${ext}`;
  }

  /** Text of the lines held back by Pause. */
  private heldLines(): string[] {
    return this.pausedBuffer.map((x) => (typeof x.line === 'string' ? x.line : String(x.line.text ?? '')));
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

  /** The redaction part of the Export dialog: checkbox, editable patterns and a preview. */
  private redactHtml(): string {
    const rules = this.redactRules();
    const t = this.i18n;
    return `<div class="redact"><label class="chk"><input type="checkbox" data-red ${this.redactDefault() ? 'checked' : ''}> ${esc(t.t('redact.label'))}</label>
      <details data-red-more><summary>${esc(t.t('redact.summary', { count: rules.length }))}</summary>
        <textarea data-red-rules rows="6" spellcheck="false" aria-label="${esc(t.t('redact.rulesLabel'))}">${esc(redactRulesToText(rules))}</textarea>
        <div class="fhint">${t.html('redact.hint')} <button class="lnk" data-red-reset>${esc(t.t('redact.reset'))}</button></div>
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
      prev.innerHTML = (c.errors.length ? `<div class="hint bad">${c.errors.map((e) => esc(plainError(e, this.i18n))).join('<br>')}</div>` : '')
        + (n ? `<div class="fhint">${this.i18n.html('redact.changed', { count: n })}</div>${changed.map(([a, b]) => `<div class="red-line"><s>${esc(short(a, 140))}</s><span>${esc(short(b, 140))}</span></div>`).join('')}`
          : `<div class="fhint">${this.i18n.html('redact.nothing')}</div>`);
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
   * Export dialog: format – lines (`raw`, `shown`, `json`), the notes summary (`notes`, see `exportNotes`) or the
   * interactive page (`page`, see `exportPage`) –, lines (visible, selected, whole log, time range, last minutes, from the selected line),
   * what is missing (dropped by the line limit, held back by Pause) and redaction with a preview. Works during a
   * live stream without pausing: the counts follow the stream while the dialog is open; the file is the moment
   * Export is pressed.
   */
  showExportDialog(kind: ExportFormat = 'raw', scope: ExportScope = 'visible'): void {
    if (this.pending || this.searchTimer) this.refresh();
    const hasRange = this.timeRange.from !== undefined;
    const hasTimes = this.fullRange.max > this.fullRange.min && this.store.entries.some((e) => this.store.timeKey(e) != null);
    const t = this.i18n;
    const body = this.dialogs.show(t.t('export.title'), `<div class="form">
        <label>${esc(t.t('export.format'))}<select data-x="kind"><option value="raw">${esc(t.t('export.kind.raw'))}</option><option value="shown">${esc(t.t('export.kind.shown'))}</option><option value="json">${esc(t.t('export.kind.json'))}</option>${this.has('share') ? `<option value="page">${esc(t.t('export.kind.page'))}</option><option value="notes">${esc(t.t('export.kind.notes'))}</option>` : ''}</select></label>
        <div class="fhint" data-x="pagenote" hidden>${t.html('export.pageNote')}</div>
        <div class="fhint" data-x="notesnote" hidden>${t.html('export.notesNote', { count: this.bookmarks.size })}</div>
        <label>${esc(t.t('export.lines'))}<select data-x="scope"></select></label>
        <label data-x="minrow" hidden>${esc(t.t('export.minutes'))}<input type="number" data-x="minutes" min="1" max="100000" value="15" class="num-in"></label>
        <div class="xnote" data-x="note" aria-live="polite"></div>
        <label class="chk xchk" data-x="heldrow" hidden><input type="checkbox" data-x="held" checked> <span data-x="heldtxt"></span></label>
        <label class="chk xchk" data-x="headrow"><input type="checkbox" data-x="header"> ${t.html('export.headerOption')}</label>
        ${this.redactHtml()}
      </div>`, `<button class="btn" data-dlg-close>${esc(t.t('common.cancel'))}</button><button class="btn on" data-save>${esc(t.t('export.button'))}</button>`);
    const q = <T extends HTMLElement>(x: string) => body.querySelector<T>(`[data-x="${x}"]`)!;
    const k = q<HTMLSelectElement>('kind'), sc = q<HTMLSelectElement>('scope'), minutes = q<HTMLInputElement>('minutes');
    const heldBox = q<HTMLInputElement>('held'), header = q<HTMLInputElement>('header');
    k.value = kind;
    const mins = () => Math.max(1, +minutes.value || 15);
    const options = () => {
      const sel = this.selection.size, view = this.result?.view.length ?? 0, n = (s: ExportScope) => this.entriesFor(s, mins()).length;
      const range = hasRange ? `${this.formatKey(this.timeRange.from!)} – ${this.formatKey(this.timeRange.to!)}` : '';
      const selLine = this.selected !== null ? this.store.entries.find((e) => e.id === this.selected) : undefined;
      return [
        ['visible', t.t('export.scope.visible', { count: view }), true],
        ['selected', t.t('export.scope.selected', { count: sel }), sel > 0],
        ['all', t.t('export.scope.all', { count: this.store.entries.length, held: this.pausedBuffer.length }), true],
        ['range', hasRange ? t.t('export.scope.range', { range, count: n('range') }) : t.t('export.scope.rangeNone'), hasRange],
        ['last', t.t('export.scope.last', { minutes: mins(), count: n('last') }), hasTimes],
        ['since', selLine ? t.t('export.scope.since', { line: selLine.line + 1, count: n('since') }) : t.t('export.scope.sinceNone'), !!selLine && this.result!.view.includes(selLine)],
      ] as [ExportScope, string, boolean][];
    };
    const fill = () => {
      const cur = sc.value || (scope === 'selected' && !this.selection.size ? 'visible' : scope);
      sc.innerHTML = options().map(([v, label, ok]) => `<option value="${v}" ${ok ? '' : 'disabled'}>${esc(label)}</option>`).join('');
      const pick = options().find(([v, , ok]) => v === cur && ok);
      sc.value = pick ? cur : 'visible';
    };
    const note = () => {
      const page = k.value === 'page', notes = k.value === 'notes', whole = page || notes;
      sc.closest('label')!.hidden = whole; q('pagenote').hidden = !page; q('notesnote').hidden = !notes;
      if (whole) { q('minrow').hidden = true; q('heldrow').hidden = true; q('headrow').hidden = true; q('note').innerHTML = ''; return; }
      const s = sc.value as ExportScope, held = this.pausedBuffer.length, dropped = this.store.dropped;
      q('minrow').hidden = s !== 'last';
      q('heldrow').hidden = !(held && s === 'all');
      q('heldtxt').textContent = t.t('export.includeHeld', { count: held });
      const parts: string[] = [];
      if (dropped && s !== 'selected') parts.push(`<div class="dlg-warn">${t.icon('warning')} ${t.html('export.noteDropped', { count: dropped, limit: this.store.maxLines })}</div>`);
      if (held && (s !== 'all' || !heldBox.checked)) parts.push(`<div class="fhint">${t.icon('pause')} ${t.html('export.noteHeld', { count: held, resume: s !== 'all' })}</div>`);
      if (s === 'visible' && hasRange && this.timeMode === 'dim') parts.push(`<div class="fhint">${t.html('export.noteDim')}</div>`);
      if (this.live) parts.push(`<div class="fhint">${t.html('export.noteLive', { count: this.store.entries.length })}</div>`);
      const html = parts.join('');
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
    if (k.value !== 'raw') q('headrow').hidden = true;
    minutes.addEventListener('input', () => { fill(); changed(); });
    heldBox.addEventListener('change', note);
    // counts follow a live stream while the dialog is open
    const timer = setInterval(() => { if (!body.isConnected || !this.dialogs.open) { clearInterval(timer); return; } if (this.live) { fill(); note(); } }, 1000);
    this.dialogs.el.querySelector('[data-save]')!.addEventListener('click', () => {
      const redact = option();
      clearInterval(timer);
      this.dialogs.dismiss();
      if (k.value === 'page') { void this.exportPage({ redact }); return; }
      if (k.value === 'notes') { this.exportNotes({ redact }); return; }
      this.export(k.value as ExportKind, sc.value as ExportScope, { redact, minutes: mins(), held: heldBox.checked, header: k.value === 'raw' && header.checked });
    });
  }

  /** Data for the notes summary and the page; line numbers refer to `sources` as returned by `shareSources`. */
  private shareData(title: string, lineMap: Map<number, number>): ShareData {
    const view = this.result?.view ?? [];
    const levels = new Map<string, number>();
    let unparsed = 0;
    for (const e of view) { if (e.unparsed) { unparsed++; continue; } const l = e.fields.level ?? ''; if (l) levels.set(l, (levels.get(l) ?? 0) + 1); }
    const bookmarks: ShareLine[] = this.store.entries.filter((e) => this.bookmarks.has(e.id)).map((e) => ({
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
      filters: [...this.filterList().map(([, , full]) => full), ...(this.search.query ? [this.i18n.t('share.searchFilter', { query: this.search.query })] : [])],
      totals: { entries: this.store.entries.length, visible: view.length, unparsed },
      incomplete: [
        ...(this.store.dropped ? [this.i18n.t('share.incompleteDropped', { count: this.store.dropped, limit: this.store.maxLines })] : []),
        ...(this.pausedBuffer.length ? [this.i18n.t('share.incompleteHeld', { count: this.pausedBuffer.length })] : []),
      ],
      levels: [...levels].sort((a, b) => b[1] - a[1]),
      bookmarks,
      watches: this.store.watchStatus().map((w) => ({ name: w.name, count: w.count })),
    };
  }

  /** The log grouped by origin (in the order first seen) and the new line number of every entry after reloading it. */
  private shareSources(): { sources: { name?: string; text: string }[]; lineMap: Map<number, number> } {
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

  /** Title of an export: the given one, else "Log – <sources>". */
  private shareTitle(title?: string): string {
    const origins = [...this.store.origins];
    return title ?? (origins.length ? this.i18n.t('share.defaultTitleSources', { sources: origins.join(', ') }) : this.i18n.t('share.defaultTitle'));
  }

  /** Dispatch `logbuch:export` and download unless a host cancelled it (then the host saves the file). */
  private deliver(detail: ExportDetail, toast: string): ExportDetail {
    const ev = new CustomEvent('logbuch:export', { detail, cancelable: true, bubbles: true, composed: true });
    if (this.dispatchEvent(ev)) { download(detail.filename, detail.content, detail.mime); this.toast(toast); }
    return detail;
  }

  /**
   * The notes summary: a Markdown file with the bookmarks and their notes, the active filters, level and watch counts –
   * for tickets, chats and wikis. Dispatches `logbuch:export` (`format: 'notes'`) like `export()`; downloads unless the
   * event is cancelled.
   */
  exportNotes(options: { title?: string; redact?: RedactOption } = {}): ExportDetail {
    const red = this.redaction(options.redact);
    const plain = this.shareData(this.shareTitle(options.title), this.shareSources().lineMap);
    const data = red ? redactJson(plain, red) : plain;
    const md = notesMarkdown(data, this.i18n);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const detail: ExportDetail = {
      filename: this.exportName('notes', stamp, 'md'), mime: 'text/markdown', format: 'notes',
      content: red ? red.apply(md) : md, lines: data.bookmarks.length, ...(red ? { redacted: true } : {}),
    };
    return this.deliver(detail, this.i18n.html('toast.notesSaved', { file: detail.filename, count: data.bookmarks.length, redacted: !!red }));
  }

  /**
   * The interactive page: one HTML file with the viewer, the whole log, the configuration and the current state –
   * filters, search, bookmarks and notes, marks, watches, time anchors and range – that opens in any browser with the
   * selected line in view and can still be filtered: an investigation to hand to someone else.
   * The viewer script is read from the `page-bundle` attribute (URL) or from the script that loaded Logbuch (the IIFE
   * or the ES module `logbuch.bundle.js`; a page embeds either one), or passed as `bundle`.
   * Dispatches `logbuch:export` (`format: 'page'`) like `export()`; downloads unless the event is cancelled. `null` when
   * the viewer script could not be found.
   */
  async exportPage(options: { title?: string; bundle?: string; redact?: RedactOption } = {}): Promise<ExportDetail | null> {
    const red = this.redaction(options.redact);
    const rs = this.shareSources();
    const sources = red ? rs.sources.map((x) => ({ ...x, text: red.apply(x.text) })) : rs.sources;
    const lineMap = rs.lineMap;
    const plain = this.shareData(this.shareTitle(options.title), lineMap);
    // everything taken from the log is redacted: lines, messages, notes, filters (the embedded log above)
    const data = red ? redactJson(plain, red) : plain;
    let bundle = options.bundle ?? (this.hasAttribute('page-bundle') ? undefined : SCRIPT_TEXT ?? embeddedBundle());
    if (!bundle) {
      // the IIFE (`<script src>`) or the ES module bundle find themselves; with a bundler set `page-bundle`
      const url = this.getAttribute('page-bundle') ?? SCRIPT_URL ?? MODULE_URL;
      try {
        if (!url) throw new Error(this.i18n.t('share.unknownScript'));
        const r = await fetch(url);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        bundle = await r.text();
      } catch (err) {
        this.toast(this.i18n.html('toast.pageNoBundle', { message: (err as Error).message }), { err: true });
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
    const sel = this.selected !== null ? this.store.entries.find((e) => e.id === this.selected) : undefined;
    const focus = sel ? lineMap.get(sel.id) : undefined;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const detail: ExportDetail = {
      filename: this.exportName('page', stamp, 'html'), mime: 'text/html', format: 'page',
      content: sharePage(data, { config: this.userConfig, sources, state, ...(focus != null ? { focus } : {}) }, bundle, this.i18n),
      lines: data.bookmarks.length, ...(red ? { redacted: true } : {}),
    };
    return this.deliver(detail, this.i18n.html('toast.pageSaved', { file: detail.filename, redacted: !!red }));
  }

  /* ================= lifecycle ================= */

  /**
   * Ctrl/⌘+F while nothing has the focus (e.g. right after loading): the search box of the viewer used last – or, when
   * none was used yet, of the first visible one. Off with `shortcuts.find = false`.
   */
  private docKey = (ev: KeyboardEvent) => {
    if (ev.defaultPrevented || !(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.key.toLowerCase() !== 'f') return;
    const a = document.activeElement;
    if (a && a !== document.body && a !== document.documentElement) return;
    if (LogbuchViewer.findTarget() !== this || !this.key('find')) return;
    ev.preventDefault();
    this.focusSearch();
  };

  /** The viewer that takes page-wide keys: the one used last while it is visible, else the first visible one. */
  private static findTarget(): LogbuchViewer | null {
    const visible = (v: LogbuchViewer) => v.isConnected && v.getClientRects().length > 0;
    const last = LogbuchViewer.lastUsed;
    if (last && visible(last)) return last;
    for (const v of LogbuchViewer.live) if (visible(v)) return v;
    return null;
  }

  private markUsed = () => { LogbuchViewer.lastUsed = this; };

  private outsideClick = (ev: MouseEvent) => {
    if (ev.button !== 0 || ev.composedPath().includes(this)) return;
    this.closeMenu();
  };

  /** The table keeps its scroll position when the element is moved (a move resets it). */
  private keepScroll = () => { const sc = this.els.scroller; this.lastScroll = { top: sc.scrollTop, left: sc.scrollLeft }; };

  connectedCallback() {
    this.applyTheme();
    this.attachRuntime();
    if (this.started) {
      // moved in the DOM (re-parented into another pane): everything is still there – only the scroll position of the
      // table was reset by the move; a source that was stopped because the element was really removed comes back
      // when it is the `ws` attribute
      const was = this.tornDown;
      this.tornDown = false;
      if (was) { const ws = this.getAttribute('ws'); if (ws && !this.stopSource) this.connect(ws); }
      requestAnimationFrame(() => this.restoreScroll());
      return;
    }
    this.started = true;
    if (this.hasAttribute('detail')) this.detail = this.getAttribute('detail') as 'panel' | 'none';
    const sb = this.getAttribute('sidebar');
    if (sb) { this.sideRight = sb === 'right'; this.sideHidden = sb === 'hidden'; this.applyLayout(); }
    this.restorePersisted();
    const cfgSrc = this.getAttribute('config-src');
    if (cfgSrc) this.loadConfig(cfgSrc);
    const src = this.getAttribute('src');
    if (src) this.fetchSrc(src);
    const ws = this.getAttribute('ws');
    if (ws) this.connect(ws);
  }

  /**
   * Moving the element (`appendChild` into another container) calls `disconnectedCallback` and right after it
   * `connectedCallback`: the teardown waits a microtask and is skipped when the element is back in the document, so
   * a live source, the view state and the scroll position survive the move.
   */
  disconnectedCallback() {
    queueMicrotask(() => { if (!this.isConnected) this.teardown(); });
  }

  /** The element was removed for good: stop timers, observers, page listeners and the live source. */
  private teardown() {
    this.detachRuntime();
    this.disconnect();
    this.tornDown = true;
    if (LogbuchViewer.lastUsed === this) LogbuchViewer.lastUsed = null;
  }

  /** Page listeners, observers and timers (idempotent). */
  private attachRuntime() {
    LogbuchViewer.live.add(this);
    if (this.attached) return;
    this.attached = true;
    clearInterval(this.absenceTimer);
    this.absenceTimer = setInterval(() => this.checkAbsence(), 1000);
    this.resizeObs.observe(this);
    this.resizeObs.observe(this.els.scroller); // charts, lanes or the dock change the table height
    this.rowObs?.observe(this.els.rowProbe);
    document.addEventListener('mousedown', this.outsideClick, true);
    document.addEventListener('keydown', this.docKey);
    this.addEventListener('focusin', this.markUsed);
    this.addEventListener('pointerdown', this.markUsed);
    this.els.scroller.addEventListener('scroll', this.keepScroll, { passive: true });
    this.measureRows();
  }

  private detachRuntime() {
    LogbuchViewer.live.delete(this);
    if (!this.attached) return;
    this.attached = false;
    clearInterval(this.absenceTimer);
    cancelAnimationFrame(this.resizeFrame); this.resizeFrame = 0;
    this.resizeObs.disconnect();
    this.rowObs?.disconnect();
    document.removeEventListener('mousedown', this.outsideClick, true);
    document.removeEventListener('keydown', this.docKey);
    this.removeEventListener('focusin', this.markUsed);
    this.removeEventListener('pointerdown', this.markUsed);
    this.els.scroller.removeEventListener('scroll', this.keepScroll);
  }

  /** After a move: the table where it was (or at the end while following). */
  private restoreScroll() {
    if (!this.isConnected || !this.els) return;
    const sc = this.els.scroller;
    if (this.follow && this.result) { this.toEnd(); return; }
    if (sc.scrollTop !== this.lastScroll.top) { this.autoScroll = true; sc.scrollTop = this.lastScroll.top; }
    if (sc.scrollLeft !== this.lastScroll.left) sc.scrollLeft = this.lastScroll.left;
    this.renderRows();
  }

  /**
   * Row and header heights follow the table font (`--logbuch-font-size`, browser zoom, an app's text size) or
   * `--logbuch-row-height`: a hidden probe of one row's height is measured when rendering starts and whenever its
   * size changes. The line at the top of the table stays in place.
   */
  private measureRows() {
    if (!this.els) return;
    const h = Math.round(this.els.rowProbe.getBoundingClientRect().height);
    const base = h >= 10 ? h : ROW_H;
    const hdr = Math.round(this.els.hdr.getBoundingClientRect().height) || 26;
    if (base === this.baseRowH && hdr === this.hdrH) return;
    const keep = this.result ? this.topVisibleEntry() : null;
    this.baseRowH = base; this.wrapH = Math.round(base * WRAP_FACTOR); this.hdrH = hdr;
    this.rowH = this.wrap ? this.wrapH : this.baseRowH;
    if (!this.result) return;
    this.renderHeader();
    if (this.follow) this.toEnd(); else if (keep) this.restoreTop(keep);
    this.renderRows();
  }
  private rowObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.measureRows()) : null;

  attributeChangedCallback(name: string, old: string | null, val: string | null) {
    if (name === 'detail') { this.detail = (val ?? 'panel') as 'panel' | 'none'; return; }
    if (name === 'formats') { this.setConfig(this.userConfig); return; }
    if (name === 'sidebar') { this.sideRight = val === 'right'; this.sideHidden = val === 'hidden'; this.applyLayout(); return; }
    if (name === 'theme') { this.theme = (val ?? 'auto') as 'auto' | 'light' | 'dark'; return; }
    if (name === 'persist-key') { if (this.isConnected && old !== val) this.switchPersistKey(old); return; }
    if (name === 'landmark') { this.applyLandmark(); return; }
    if (name === 'heading-level') { if (this.els && old !== val) { this.applyHeadingLevel(); } return; }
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
  /** Whether scrollbars are drawn over the content here (see `overlayScrollbars`); measured on the first resize. */
  private overlaySb: boolean | undefined;
  private resizeObs = new ResizeObserver(() => {
    if (this.resizeFrame) return;
    this.resizeFrame = requestAnimationFrame(() => {
      this.resizeFrame = 0;
      if (!this.isConnected || !this.els) return;
      this.els.root.classList.toggle('narrow', this.clientWidth < 760);
      // measured once laid out (a probe in a hidden element measures 0)
      if (this.overlaySb === undefined && this.clientWidth) this.els.root.classList.toggle('overlay-sb', this.overlaySb = overlayScrollbars(this.els.root));
      this.syncSideBtn();
      if (this.result) this.renderHeader();
      if (this.follow && this.result) this.toEnd(); // keep the end in view when the table gets smaller
      this.renderRows();
      this.renderTimeline();
      this.updatePanelsMore();
    });
  });

  private async fetchSrc(url: string) {
    try { this.load(await (await fetch(url)).text()); } catch (e) { this.configError = this.i18n.t('error.loadSrc', { url, message: (e as Error).message }); this.refresh(); }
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
    if (this.els) { this.els.detail.innerHTML = `<div class="empty">${esc(this.i18n.t('detail.empty'))}</div>`; this.applyLayout(); }
  }

  /* ================= skeleton & events ================= */

  /**
   * Texts and icons of the skeleton by key: `data-s` (text), `data-st` (title), `data-sa` (aria-label), `data-sp`
   * (placeholder), `data-ic` (an icon in front of the text). Run after rendering and whenever strings or icons change.
   */
  private renderStaticTexts() {
    const t = (k: string) => this.i18n.text(k);
    for (const el of this.shadow.querySelectorAll<HTMLElement>('[data-s],[data-st],[data-sa],[data-sp],[data-ic]')) {
      if (el.closest('.dialog')) continue;
      const ic = el.dataset.ic ? this.i18n.icon(el.dataset.ic as never) : '';
      if (el.dataset.s) {
        // icon, a space and the text: the text content reads “✕ Hide” as before
        const html = ic ? `${ic} <span class="tl">${esc(t(el.dataset.s))}</span>` : esc(t(el.dataset.s));
        if (el.innerHTML !== html) el.innerHTML = html;
      } else if (ic && el.dataset.icOnly != null && el.innerHTML !== ic) el.innerHTML = ic;
      if (el.dataset.st) el.title = t(el.dataset.st);
      if (el.dataset.sa) el.setAttribute('aria-label', t(el.dataset.sa));
      if (el.dataset.sp) el.setAttribute('placeholder', t(el.dataset.sp));
    }
    const hint = this.els?.fmtHint;
    if (hint) hint.textContent = this.i18n.t('formats.hint', { plain: this.i18n.glyph('plainVariant'), emoji: this.i18n.glyph('emojiVariant') });
    this.applyLandmark();
  }

  /** Styles inside the shadow root: a constructed style sheet where supported (no inline `<style>`, CSP `style-src 'self'`). */
  private adoptStyles(): string {
    const root = this.shadow as ShadowRoot & { adoptedStyleSheets?: CSSStyleSheet[] };
    try {
      if (typeof CSSStyleSheet !== 'undefined' && 'replaceSync' in CSSStyleSheet.prototype && Array.isArray(root.adoptedStyleSheets)) {
        LogbuchViewer.sheet ??= (() => { const sh = new CSSStyleSheet(); sh.replaceSync(STYLES); return sh; })();
        root.adoptedStyleSheets = [LogbuchViewer.sheet];
        return '';
      }
    } catch { /* fall back to a style element */ }
    return `<style>${STYLES}</style>`;
  }
  private static sheet: CSSStyleSheet | undefined;

  private render() {
    this.shadow.innerHTML = `${this.adoptStyles()}
<div class="root" part="root">
  <div class="side-wrap"><aside part="sidebar" id="lb-side" data-sa="side.ariaLabel">
    <div class="side-head"><span class="t" data-s="side.heading"></span>
      <button class="ib" data-k="sideSwap" data-st="side.swapTitle" data-ic="swap" data-s="side.swap"></button>
      <button class="ib" data-k="sideHide" data-st="side.hideTitle" data-ic="close" data-s="side.hide"></button></div>
    <div data-k="bmarks"></div>
    <div data-k="facets"></div>
    <div data-k="watches"></div>
    <div data-k="mlist"></div>
    <div data-k="slist"></div>
    <button class="ib addlink" data-k="addLink" aria-haspopup="menu" data-st="side.addTitle" data-ic="add" data-s="side.add"></button>
    <label class="chk" data-k="unparsedRow" hidden><input type="checkbox" data-k="unparsed" checked> <span data-s="side.showUnparsed"></span></label>
    <details class="fmtbox" data-k="fmtBox"><summary data-k="fmtSum">${esc(this.i18n.t('formats.heading'))}</summary>
      <div class="fmts" data-k="fmts"></div>
      <div class="hint" data-k="fmtHint"></div>
      <button class="ib" data-k="studioBtn" data-st="formats.newTitle" data-ic="add" data-s="formats.new"></button>
    </details>
    <div class="side-rz" data-k="sideRz" role="separator" tabindex="0" aria-orientation="vertical" data-sa="side.resize" aria-controls="lb-side" data-st="side.resizeTitle"></div>
  </aside></div>
  <button class="side-tab" data-k="sideTab" data-st="side.tabTitle"></button>
  <div class="main" data-k="main">
    <div data-k="banner"></div>
    <div class="toolbar" part="toolbar">
      <button class="btn side-btn on" data-k="sideBtn" aria-expanded="true" aria-controls="lb-side"><span data-ic="sidebar" data-ic-only></span><span class="tb-l"> <span data-s="toolbar.filters"></span></span></button>
      <div class="search" data-k="searchBox">
        <input data-k="q" part="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="lb-qsug" data-sa="search.label" aria-describedby="lb-qinfo lb-qerr lb-qhint" data-sp="search.placeholder" spellcheck="false" autocomplete="off">
        <span class="cnt" data-k="qcnt" aria-hidden="true"></span>
        <span class="qmode" data-k="qmode"></span>
        <button class="tg tg-adv" data-t="caseSensitive" data-st="search.matchCase" data-sa="search.matchCase" aria-pressed="false">Aa</button>
        <button class="tg tg-adv" data-t="wholeWord" data-st="search.wholeWord" data-sa="search.wholeWord" aria-pressed="false">\\b</button>
        <button class="tg tg-adv" data-t="regex" data-st="search.regex" data-sa="search.regex" aria-pressed="false">.*</button>
        <button class="tg tg-only" data-t="onlyMatches" aria-pressed="false" data-st="search.onlyMatchesTitle"><span data-ic="onlyMatches" data-ic-only></span><span class="tb-l"> <span data-s="search.onlyMatches"></span></span></button>
        <div class="qsug" data-k="qsug" id="lb-qsug" role="listbox" data-sa="search.suggestions"></div>
        <div class="qerr" data-k="qerr" id="lb-qerr" role="alert"></div>
        <div class="qhint" data-k="qhint" id="lb-qhint"></div>
        <div class="qinfo" data-k="qinfo" id="lb-qinfo" aria-live="polite"></div>
      </div>
      <button class="btn lvlbtn" data-k="lvlBtn" hidden aria-haspopup="menu" aria-expanded="false" data-st="toolbar.levelsTitle"></button>
      <button class="btn livebtn" data-k="liveBtn" hidden aria-pressed="false" data-st="toolbar.liveTitle"></button>
      <button class="btn" data-k="followBtn" hidden data-st="toolbar.followTitle" aria-pressed="true" data-s="toolbar.follow"></button>
      <button class="btn" data-k="viewBtn" data-st="toolbar.viewTitle" aria-haspopup="menu" aria-expanded="false"><span data-s="toolbar.view"></span> <span data-ic="expanded" data-ic-only></span></button>
      <button class="btn actbtn" data-k="actBtn" data-st="toolbar.moreTitle" aria-haspopup="menu" aria-expanded="false" data-ic="menu" data-ic-only></button>
    </div>
    <div class="chips" data-k="chips"></div>
    <div data-k="tlHost"></div>
    <button class="psum" data-k="psum" hidden aria-expanded="false"></button>
    <div class="panels" data-k="panels"><div class="zoombar" data-k="zoombar"></div><div data-k="smHost"></div><div data-k="chHost"></div><div class="pmore" data-k="pmore"></div></div>
    <div class="panels-rz" data-k="panelsRz" role="separator" tabindex="0" aria-orientation="horizontal" data-sa="panels.resize" data-st="panels.resizeTitle"></div>
    <div class="tablewrap"><div class="scroller" data-k="scroller" part="table" tabindex="0" role="grid" data-sa="table.label" aria-multiselectable="true"><div class="rowprobe" data-k="rowProbe" aria-hidden="true"></div><div class="progress" data-k="progress" aria-hidden="true"></div><div class="grid hdr" data-k="hdr" role="row" aria-rowindex="1"></div><div class="spacer" data-k="spacer" role="rowgroup"></div></div><div class="rj top"><button data-k="rjUp" data-st="table.rangeAboveTitle" data-ic="up" data-s="table.rangeEnd"></button></div><div class="emptyview" data-k="emptyView"></div><div class="rj bottom"><button data-k="rjDown" data-st="table.rangeBelowTitle" data-ic="down" data-s="table.rangeStart"></button></div><div class="rj newl"><button data-k="newBtn" data-st="table.followEndTitle"></button></div></div>
    <div class="dock" data-k="dock" part="detail">
      <div class="dock-rz" data-k="dockRz" role="separator" tabindex="0" aria-orientation="horizontal" data-sa="dock.resize" data-st="dock.resizeTitle"></div>
      <div class="dock-head"><span class="t" data-k="dockTitle">${esc(this.i18n.t('dock.title'))}</span>
        <button class="ib" data-k="dockFold"></button><button class="ib" data-k="dockClose" data-st="dock.hideTitle" data-ic="close" data-s="dock.hide"></button></div>
      <div class="detail" data-k="detail"><div class="empty">${esc(this.i18n.t('detail.empty'))}</div></div>
    </div>
    <div class="status" data-k="status" part="status"></div>
  </div>
  <div class="ctx" data-k="ctx" role="menu"></div>
  <div class="ctx sub" data-k="ctx2" role="menu"></div>
  <div class="toast" data-k="toast" role="status" aria-live="polite" aria-atomic="true"></div>
  <div class="notices" data-k="notices" role="log" aria-live="polite" data-sa="notices.label"></div>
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
      i18n: this.i18n,
    });
    this.els.tlHost.replaceWith(this.timeline.el);
    this.charts = new Charts({
      onJump: (id) => { const e = this.store.entries.find((x) => x.id === id); if (e) { this.follow = false; this.syncFollow(); this.selectEntry(e); } },
      onCursor: (t) => { this.charts.setCursor(t); this.lanes.setCursor(t); },
      onEdit: (name) => { const m = this.metrics().find((x) => x.name === name); if (m) this.editMetric(m); },
      onRemove: (name) => this.removeItemUI('metrics', name),
      formatTime: (k) => this.formatKey(k),
      ...this.zoomCallbacks(),
      i18n: this.i18n,
    });
    this.els.chHost.replaceWith(this.charts.el);
    this.lanes = new StateLanes({
      onJump: (id) => { const e = this.store.entries.find((x) => x.id === id); if (e) { this.follow = false; this.syncFollow(); this.selectEntry(e); } },
      onCursor: (t) => { this.charts.setCursor(t); this.lanes.setCursor(t); },
      onEdit: (name) => { const m = this.machines().find((x) => x.name === name); if (m) this.editMachine(m); },
      onRemove: (name) => this.removeItemUI('stateMachines', name),
      formatTime: (k) => this.formatKey(k),
      ...this.zoomCallbacks(),
      i18n: this.i18n,
    });
    this.els.smHost.replaceWith(this.lanes.el);
    onPress(this.els.zoombar, (_ev, b) => {
      if (b.dataset.z === 'reset') this.setZoom(null);
      else if (b.dataset.z === 'chart') this.editMetric(undefined, { by: this.defaultSplit() });
      else if (b.dataset.z === 'state') this.editMachine(undefined, { key: this.defaultSplit() });
      else if (b.dataset.z === 'in' || b.dataset.z === 'out') { const r = this.zoom ?? { from: this.fullRange.min, to: this.fullRange.max }; this.zoomBy(b.dataset.z === 'in' ? 0.5 : 2, (r.from + r.to) / 2); }
    }, '[data-z]');
    this.dialogs = new Dialogs(this.i18n);
    // after any dialog: keyboard back on the table (arrows, M, N …) unless the focus moved on by itself
    this.dialogs.onClosed = () => {
      const a = this.shadow.activeElement;
      if (!a || a === this.els.root) this.els.scroller.focus({ preventScroll: true });
    };
    this.els.root.appendChild(this.dialogs.el);
    this.bind();
    this.renderStaticTexts();
    this.applyLayout();
  }

  private bind() {
    // drop files onto the viewer (disable with the no-drop attribute)
    const root = this.els.root;
    const hasFiles = (ev: DragEvent) => this.has('dropFiles') && [...(ev.dataTransfer?.types ?? [])].includes('Files');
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
      if (!this.has('paste') || t?.closest?.('input, textarea, [contenteditable]')) return;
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
      if (ev.key !== 'Enter' || !this.key('nextMatch')) return;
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
    this.dragResize(this.els.sideRz, (dx) => { this.sideWidth = Math.max(180, Math.min(700, sideW0 + (this.sideRight ? -dx : dx))); this.els.root.style.setProperty('--side-w', `${this.sideWidth}px`); this.syncResizers(); });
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
    keyResize(this.els.sideRz, (d) => { this.sideWidth = d == null ? 290 : Math.max(180, Math.min(700, this.sideWidth + (this.sideRight ? -d : d))); this.applyLayout(); this.announce(this.i18n.t('announce.sidebarWidth', { px: this.sideWidth })); }, true);
    keyResize(this.els.panelsRz, (d) => { this.panelsHeight = d == null ? undefined : Math.max(40, (this.panelsHeight ?? this.els.panels.getBoundingClientRect().height) + d); this.applyPanelsHeight(); this.renderCharts(); this.announce(d == null ? this.i18n.t('announce.chartsAuto') : this.i18n.t('announce.chartsHeight', { px: this.panelsHeight! })); }, false);
    keyResize(this.els.dockRz, (d) => { this.dockHeight = d == null ? 220 : Math.max(60, Math.min(Math.max(120, this.els.root.clientHeight - 160), this.dockHeight - d)); this.applyLayout(); this.announce(this.i18n.t('announce.dockHeight', { px: this.dockHeight })); }, false);
    this.dragResize(this.els.panelsRz, (_dx, dy) => {
      // the table keeps at least 35 % of the height (its CSS min-height)
      const room = panelsH0 + tableH0 - Math.ceil(this.els.main.clientHeight * 0.35);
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
      this.syncResizers();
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
      if (b.dataset.evClear === 'all') { const q = this.search.query; this.clearFiltersUI(); if (this.search.query) { this.search.query = ''; (this.els.q as HTMLInputElement).value = ''; this.refresh(); } const undo = this.toastUndo; if (undo) this.toast(this.i18n.html('toast.filtersSearchCleared'), { undo: () => { undo(); if (q) this.setSearch(q); } }); return; }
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
      // scrolled (back) to the end of a live log: follow again – a connected source and lines pushed by the host alike
      // only a scroll the user made (not the viewer bringing a clicked line into view)
      if (atEnd && !this.follow && !this.autoScroll && performance.now() - this.userScrollAt < 1000) this.refollowAtEnd();
      this.autoScroll = false;
    });
    // already at the end (e.g. after clicking a line there), scrolling down fires no scroll event: the wheel does
    const userScroll = () => { this.userScrollAt = performance.now(); };
    scroller.addEventListener('touchmove', userScroll, { passive: true });
    scroller.addEventListener('keydown', userScroll);
    // the scrollbar (a press on the scroller itself, not on a line)
    scroller.addEventListener('mousedown', (ev) => { if (ev.target === scroller) userScroll(); });
    scroller.addEventListener('wheel', (ev) => {
      userScroll();
      if (ev.deltaY > 0 && !this.follow && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) this.refollowAtEnd();
    }, { passive: true });
    scroller.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      // Shift+click (and Ctrl/⌘+click) on a line selects lines, not text: keep the browser from extending a text
      // selection across the rows (and drop one left from before), and keep the focus in the table
      if ((ev.shiftKey || ev.ctrlKey || ev.metaKey) && (ev.target as HTMLElement).closest?.('.row') && !(ev.target as HTMLElement).closest('button, a, input')) {
        ev.preventDefault();
        if (this.tableTextSelected()) ((this.shadow as ShadowRoot & { getSelection?: () => Selection | null }).getSelection?.() ?? document.getSelection())?.removeAllRanges();
        if (this.shadow.activeElement !== scroller) scroller.focus({ preventScroll: true });
      }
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
      if (target.closest('.anc-h, .anc') && !e.unparsed && this.has('anchors') && !this.tableTextSelected()) { this.toggleAnchor(e); this.activeCol = -1; this.clickSelect(i, {} as MouseEvent); scroller.focus({ preventScroll: true }); return; }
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
    onPress(this.els.status, (_ev, el) => { if (this.has('clockOffsets')) void this.askTimeOffset(el.dataset.toff!); }, '[data-toff]');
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
      if (t.closest('[data-bexport]')) { this.showExportDialog('notes'); return true; }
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
      const h = t.closest<HTMLElement>('[data-sec]');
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
      const id = b.closest<HTMLElement>('[data-sec]')!.dataset.sec!;
      this.toggleSection(id);
      // the sidebar was re-rendered: keep the keyboard on the same section header
      this.shadow.querySelector<HTMLElement>(`aside [data-sec="${CSS.escape(id)}"] .sec-t`)?.focus();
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
    // checking a value while all others are unchecked (after “None”) means “only this one”: an inclusion, so values
    // that appear later (live lines, a reload) stay hidden instead of showing up checked
    if (ex.has(value) && this.facetValues(field).every((v) => ex.has(v))) {
      delete this.excluded[field];
      this.included[field] = new Set([value]);
      this.refresh(); return;
    }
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
    if (undoable) this.toast(why ? this.i18n.html('toast.shownInContextWhy', { why: short(why, 80) }) : this.i18n.html('toast.shownInContext'), { undo: () => this.restoreFilters(before) });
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
    if (this.idleWaiters.length) queueMicrotask(() => this.settleIdle());
  }

  private refreshInner() {
    this.store.setTimeDisplay(this.timeZone, this.timeFormat);
    const state = this.queryState();
    const search = state.search!;
    if (this.store.origins.size > 1 && !this.userHiddenOrigin) this.hiddenColumns.delete('origin');
    // follow off and the ring buffer dropped old lines: keep the line the user reads at the same place
    const keep = !this.follow && this.store.dropped !== this.droppedAtRefresh && this.result ? this.topVisibleEntry() : null;
    if (this.store.dropped !== this.droppedAtRefresh) this.forgetDropped();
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
    this.els.searchBox.title = err ?? (this.noHits ? this.i18n.t('search.noHitTitle', { query: search.query }) : this.i18n.t('search.title'));
    const qerr = err ? `${this.queryErrors.length && !this.result.searchError ? this.i18n.t('search.notApplied') : ''}${err}` : '';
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
    const t = this.i18n;
    let html = this.configError ? `<div class="err-banner">${t.html('banner.configError', { message: this.configError })}</div>` : '';
    const s = this.store;
    if (s.loadDropped && !this.dropBannerOff && this.loading == null) {
      const total = s.entries.length + s.loadDropped;
      html += `<div class="info-banner warn-banner"><span>${t.icon('warning')} ${t.html('banner.dropped', { total, shown: s.entries.length, dropped: s.loadDropped, limit: s.maxLines })}</span>`
        + (this.lastLoad ? `<button class="btn on" data-bn="loadall" title="${esc(t.t('banner.loadAllTitle'))}">${esc(t.t('banner.loadAll', { count: total }))}</button>` : '')
        + `<button class="ib" data-bn="closedrop" title="${esc(t.t('banner.hideTitle'))}">${t.icon('close')}</button></div>`;
    }
    if (this.detected && !this.detectBannerOff && this.loading == null && this.has('detectFormat')) {
      const fields = [...new Set([...this.detected.patterns!.join(' ').matchAll(/\(\?<(\w+)>/g)].map((m) => m[1]))];
      const used = this.result?.formatCounts.get(this.detected.id) ?? 0;
      html += `<div class="info-banner"><span>${t.icon('detected')} ${t.html('banner.detected', { fields: fields.join(', '), count: used })}</span>`
        + (this.has('formatStudio') ? `<button class="btn" data-bn="det-edit" title="${esc(t.t('banner.detEditTitle'))}">${esc(t.t('banner.detEdit'))}</button>` : '')
        + `<button class="btn on" data-bn="det-keep" title="${esc(t.t('banner.detKeepTitle'))}">${esc(t.t('banner.detKeep'))}</button>`
        + `<button class="btn" data-bn="det-drop" title="${esc(t.t('banner.detDropTitle'))}">${esc(t.t('banner.detDrop'))}</button>`
        + `<button class="ib" data-bn="det-close" title="${esc(t.t('banner.detCloseTitle'))}">${t.icon('close')}</button></div>`;
    }
    if (!this.unparsedBannerOff && r.total >= 3 && r.unparsed / r.total > 0.5 && this.loading == null && this.has('formatStudio')) {
      html += `<div class="info-banner"><span>${t.html('banner.unparsed', { count: r.unparsed, total: r.total })}</span>`
        + `<button class="btn on" data-bn="studio" title="${esc(t.t('banner.createFormatTitle'))}">${esc(t.t('banner.createFormat'))}</button><button class="ib" data-bn="close" title="${esc(t.t('banner.hideTitle'))}">${t.icon('close')}</button></div>`;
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
      if (field === 'level') {
        const order = this.store.compiled.levelOrder;
        items = items.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
        head = this.i18n.t('suggest.levels', { field: this.fieldLabel(field), orEqual: op.includes('='), above: op[0] === '>' });
      } else {
        const nums = items.filter(([v]) => Number.isFinite(parseFloat(v))).sort((a, b) => parseFloat(a[0]) - parseFloat(b[0]));
        if (!nums.length) { this.hideSuggest(); return; }
        head = this.i18n.t('suggest.numbers', { field: this.fieldLabel(field), from: nums[0][0], to: nums[nums.length - 1][0] });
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
    const t = this.i18n;
    this.els.qsug.innerHTML = `<div class="qh" role="presentation">${esc(head ?? t.t('suggest.values', { field: this.fieldLabel(field) }))} ${esc(t.t('suggest.keys'))}</div>` + items.map(([v, n], i) =>
      `<div class="qi${i === index ? ' on' : ''}" role="option" id="lb-qs-${i}" aria-selected="${i === index}" data-sv="${esc(v)}"><span>${esc(shown(v))}</span>${recent ? '' : `<b aria-label="${esc(t.t('common.lines', { count: n }))}">${esc(t.n(n))}</b>`}</div>`).join('');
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
      const t = this.i18n;
      const html = `<div class="ev-box"><div class="hd"${this.headingAttrs()}>${esc(live ? (wait ? t.t('empty.connecting') : t.t('empty.waiting')) : t.t('empty.noLines'))}</div>`
        + `<p class="muted">${t.html(live ? 'empty.liveHint' : this.has('dropFiles') ? 'empty.dropHint' : 'empty.pasteHint')}</p>`
        + (live || !this.has('openFiles') ? '' : `<p><button class="btn" data-ev-open>${esc(t.t('empty.open'))}</button></p>`) + '</div>';
      if (html !== this.lastEmptyHtml) { this.lastEmptyHtml = html; el.innerHTML = html; }
      el.classList.add('on');
      return;
    }
    if (!r || r.view.length || !this.store.entries.length) { el.classList.remove('on'); if (this.lastEmptyHtml) { el.innerHTML = ''; this.lastEmptyHtml = ''; } return; }
    const hints: string[] = [], i18n = this.i18n;
    if (this.querySyntax && this.search.query) {
      for (const h of this.parsedQuery().hints ?? []) hints.push(`<p class="muted">${esc(h)}</p>`);
      const all = this.parsedQuery().terms;
      if (all.some((t) => t.any)) hints.push(`<p class="muted">${i18n.html('empty.orHint')}</p>`);
      for (const t of flattenTerms(all)) {
        if (t.op && t.field && t.num != null && !t.negate) {
          // numeric comparison: tell the range that exists, or that the field holds no numbers
          let min = Infinity, max = -Infinity;
          for (const e of this.store.entries) { const v = this.store.value(e, t.field); if (v == null) continue; const n = parseFloat(v); if (Number.isFinite(n)) { if (n < min) min = n; if (n > max) max = n; } }
          const label = this.fieldLabel(t.field);
          hints.push(isFinite(min) ? `<p>${i18n.html('empty.range', { field: label, min, max, op: t.op, num: t.num })}</p>`
            : `<p>${i18n.html('empty.noNumbers', { field: label, op: t.op, num: t.num })}</p>`);
          continue;
        }
        if ((t.tod != null || t.time != null) && !t.negate) {
          hints.push(`<p>${i18n.html('empty.covers', { from: this.formatKey(this.fullRange.min), to: this.formatKey(this.fullRange.max), zone: this.timeZone === 'source' ? i18n.t('empty.timesAsWritten') : this.timeZone })}</p>`);
          continue;
        }
        if (!t.field || t.negate || !t.values?.length || t.field === 'level') continue;
        const counts = this.valueCounts(t.field);
        const known = new Set(counts.map(([v]) => v.toLowerCase()));
        for (const v of t.values) {
          if (v.includes('*') || known.has(v.toLowerCase())) continue;
          const close = counts.filter(([x]) => x.toLowerCase().includes(v.toLowerCase())).slice(0, 6);
          const label = this.fieldLabel(t.field);
          hints.push(`<p>${i18n.html('empty.noExact', { field: label, value: v })}</p>`
            + (close.length ? `<p>${i18n.html('empty.containing', { value: v })} ${close.map(([x, n]) => `<button class="lnk" data-eq="${esc(v)}" data-ev="${esc(x)}">${esc(x)}</button> (${esc(i18n.n(n))})`).join(', ')}</p>` : '')
            + `<p><button class="btn" data-eq="${esc(v)}" data-ev="*${esc(v)}*">${esc(i18n.t('empty.useContains', { field: label, value: v }))}</button></p>`);
        }
      }
    }
    const causes = [...(this.search.query ? [i18n.t('empty.searchCause', { query: this.search.query })] : []), ...this.filterList().map(([, , full]) => full)];
    const html = `<div class="ev-box"><div class="hd"${this.headingAttrs()}>${esc(i18n.t('empty.noMatch'))}</div>${hints.join('')}`
      + `<p class="muted">${i18n.html('empty.loaded', { count: this.store.entries.length, causes: causes.join(' · ') })}</p>`
      + `<p>${this.search.query ? `<button class="btn" data-ev-clear="search">${esc(i18n.t('empty.clearSearch'))}</button> ` : ''}${this.hasFilters() ? `<button class="btn" data-ev-clear="all">${esc(i18n.t('empty.clearAll'))}</button>` : ''}</p></div>`;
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
      copy: (t) => this.copy(t, this.i18n.t('copy.formatJson')),
      i18n: this.i18n,
    });
  }

  /** Add or replace a custom format (by id) and re-parse. */
  saveFormat(def: FormatDefinition): void {
    if (def.id.startsWith('detected')) this.detected = null; // kept: it is a format of the configuration now
    const list = [...(this.userConfig.formats ?? [])];
    const i = list.findIndex((f) => f.id === def.id);
    if (i >= 0) list[i] = def; else list.unshift(def);
    const err = this.setConfig({ ...this.userConfig, formats: list });
    if (err) { this.toast(esc(err)); return; }
    this.toast(this.i18n.html('toast.formatSaved', { name: def.name, count: this.store.entries.filter((e) => e.format?.id === def.id).length }));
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
    if (!this.has('charts')) return [];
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
      for (const d of defs) { try { list.push(compileMetric(d)); } catch (err) { this.toast(esc((err as Error).message)); } }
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
    hint.classList.toggle('on', charts + lanes > 0);
    if (charts + lanes) { const html = `${this.i18n.icon('expanded')} ${esc(this.i18n.t('panels.below', { charts, machines: lanes }))}`; if (hint.innerHTML !== html) hint.innerHTML = html; }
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
    const t = this.i18n;
    const parts = [charts ? `${t.icon('chart')} ${esc(t.t('panels.charts', { count: charts }))}` : '', machines ? `${t.icon('stateMachine')} ${esc(t.t('panels.machines', { count: machines }))}` : ''].filter(Boolean).join(' · ');
    const html = folded ? `<span class="car" aria-hidden="true">${t.icon('expand')}</span>${parts}${viol ? ` <span class="viol">${t.icon('warning')} ${esc(t.t('panels.unexpected', { count: viol }))}</span>` : ''} <span class="dim">${esc(t.t('panels.clickToShow'))}</span>`
      : `<span class="car" aria-hidden="true">${t.icon('expanded')}</span>${parts} <span class="dim">${esc(t.t('panels.clickToFold'))}</span>`;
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
      for (const d of defs) { try { list.push(compileMachine(d)); } catch (err) { this.toast(esc((err as Error).message)); } }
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
    if (!this.has('stateMachines')) return [];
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
    const t = this.i18n;
    if (kv) items.push({ label: t.t('menu.state.track', { name: kv[1], value: kv[2] }), action: () => this.editMachine(undefined, { name: kv[1], regex: `${kv[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[=:]\\s*(\\w+)`, key }) });
    items.push({ label: t.t('menu.state.new'), action: () => this.editMachine(undefined, { name: '', events: [{ match: pattern, state: '' }], key }) });
    const own = this.machines().filter((m) => m.events && !m.regex);
    if (own.length) items.push({ sep: true }, ...own.map((m) => ({ label: t.t('menu.state.addTo', { name: m.name }), action: () => this.editMachine(m, { events: [...(m.events ?? []), { match: pattern, state: '' }] }) })));
    return { label: t.t('menu.state.title'), submenu: items };
  }

  /** Dialog to add or edit a state machine, with a live preview of instances, states and transitions. */
  editMachine(existing?: StateMachineDefinition, preset: Partial<StateMachineDefinition> = {}): void {
    const m: StateMachineDefinition = { name: '', ...existing, ...preset };
    const fields = [...new Set(['msg', ...this.columnsAll().map((c) => c.field).filter(Boolean) as string[]])].filter((f) => f !== 'pattern');
    const splits = this.splitFields();
    const byRules = !m.regex;
    const isCfg = !!existing && (this.store.config.stateMachines ?? []).some((x) => x.name === existing.name) && !this.runtimeMachines.some((x) => x.name === existing.name);
    const rules = (m.events ?? []).map((ev) => `${ev.match} => ${ev.state}`).join('\n');
    const t = this.i18n;
    const body = this.dialogs.show(existing ? t.t('machine.dialog.edit', { name: m.name }) + (isCfg ? t.t('dialog.fromConfigSuffix') : '') : t.t('machine.dialog.new'), `
      <div class="form">
        ${this.helpBox('state', `<p>${t.html('machine.help.intro')}</p>
          <p>${t.html('machine.help.modes')}</p>
          <p>${t.html('common.examplesShort')} ${this.ex(t.t('machine.ex.rules'), { name: 'connection', mode: 'rules', rules: 'connected to broker => ONLINE\npeer reset connection => RECONNECTING\ntimed out => OFFLINE' })} ${this.ex(t.t('machine.ex.value'), { name: 'service state', mode: 'regex', regex: 'state=(\\w+)' })}</p>
          <p>${t.html('machine.help.transitions')}</p>`)}
        <label>${esc(t.t('machine.name'))}<input type="text" data-f="name" value="${esc(m.name)}" placeholder="${esc(t.t('machine.namePlaceholder'))}"><span class="fhint">${t.html('machine.nameHint')}</span></label>
        <label>${esc(t.t('machine.mode'))}<select data-f="mode">
          <option value="rules" ${byRules ? 'selected' : ''}>${esc(t.t('machine.mode.rules'))}</option>
          <option value="regex" ${byRules ? '' : 'selected'}>${esc(t.t('machine.mode.regex'))}</option></select></label>
        <label data-only="rules">${esc(t.t('machine.rules'))}<textarea data-f="rules" rows="5" spellcheck="false" placeholder="${esc(t.t('machine.rulesPlaceholder'))}">${esc(rules)}</textarea></label>
        <label data-only="regex">${esc(t.t('machine.regex'))}<input type="text" data-f="regex" value="${esc(m.regex ?? '')}" spellcheck="false" placeholder="state=(\\w+)"></label>
        <label>${esc(t.t('watch.lookIn'))}<select data-f="field"><option value="raw" ${m.field === 'raw' ? 'selected' : ''}>${esc(t.t('watch.wholeLine'))}</option>${fields.map((f) => `<option value="${esc(f)}" ${(m.field ?? 'msg') === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select></label>
        <label>${esc(t.t('machine.key'))}<select data-f="key"><option value="">${esc(t.t('machine.oneLane'))}</option>${splits.map((f) => `<option value="${esc(f)}" ${m.key === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select></label>
        <label>${esc(t.t('machine.transitions'))}<textarea data-f="trans" rows="3" spellcheck="false" placeholder="${esc(t.t('machine.transitionsPlaceholder'))}">${esc((m.transitions ?? []).join('\n'))}</textarea></label>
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
        name: get('name').value.trim() || (mode === 'rules' ? t.t('machine.defaultName') : short(get('regex').value, 24)),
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
    const problem = (msg: string) => { const el = get('test'); el.classList.toggle('bad', touched); el.textContent = touched ? plainError(msg, this.i18n) : ''; };
    const test = () => {
      showMode();
      get('test').classList.remove('bad');
      try {
        const def = read();
        if (def.events?.some((ev) => !ev.state)) { problem(t.t('machine.needState')); return; }
        const cm = compileMachine(def);
        const counts = new Map<string, number>();
        for (const e of this.store.entries) { const st = stateOf(cm, e); if (st) counts.set(st.state, (counts.get(st.state) ?? 0) + 1); }
        const [r] = collectStates(this.store.entries, [cm], (e) => this.store.timeKey(e));
        const tr = r.instances.reduce((a, i) => a + i.transitions.length, 0);
        get('test').innerHTML = counts.size
          ? `${esc(t.t('machine.test.lanes', { count: r.instances.length }))}${def.key ? ` (${esc(r.instances.map((i) => i.key || '–').slice(0, 8).join(', '))})` : ''} · ${esc(t.t('machine.test.states'))} ${[...counts].map(([k, n]) => `<b>${esc(k)}</b> ${esc(t.t('machine.test.times', { count: n }))}`).join(', ')} · ${esc(t.t('machine.test.transitions', { count: tr }))}${r.violations ? ` · <span class="bad-t">${esc(t.t('machine.test.notAllowed', { count: r.violations }))}</span>` : ''}`
          : esc(t.t('machine.test.none'));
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
      if (def.events?.some((ev) => !ev.state)) { problem(t.t('machine.needState')); return; }
      if (def.regex !== undefined && !def.regex.trim()) { problem(t.t('machine.needRegex')); return; }
      try { compileMachine(def); } catch (err) { problem((err as Error).message); return; }
      if (existing && existing.name !== def.name) this.runtimeMachines = this.runtimeMachines.filter((x) => x.name !== existing.name);
      this.dialogs.dismiss();
      this.addMachine(def);
      this.revealPanel(`.smachine[data-machine="${CSS.escape(def.name)}"]`, existing ? t.html('toast.machineSaved', { name: def.name }) : t.html('toast.machineAdded', { name: def.name }), t.html('toast.noStateYet'));
      this.afterItemSaved('stateMachines', def, then);
    });
  }

  /* ---------------- items for the team configuration ---------------- */

  /** Which button of an item editor was pressed: plain Save, Copy as JSON or Save to the config file. */
  private saveThen: 'copy' | 'config' | null = null;

  /** Foot of the watch, chart and state machine editors. */
  private itemFoot(): string {
    const file = this.saveFile();
    const t = this.i18n;
    return `<button class="btn" data-dlg-close>${esc(t.t('common.cancel'))}</button>`
      + `<button class="btn" data-then="copy" title="${esc(t.t('item.copyJsonTitle'))}">${esc(t.t('item.copyJson'))}</button>`
      + (file ? `<button class="btn" data-then="config" title="${esc(t.t('item.saveToTitle', { file }))}">${esc(t.t('item.saveTo', { file }))}</button>` : '')
      + `<button class="btn on" data-save>${esc(t.t('common.save'))}</button>`;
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
    this.toast(ok ? this.i18n.html('toast.copiedJson', { kind }) : this.i18n.html('toast.copyFailed'));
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
    const file = this.saveFile(), t = this.i18n;
    return [
      { heading: def.name },
      ...extra,
      { label: fromConfig ? t.t('menu.item.editOwn') : t.t('menu.item.edit'), action: edit },
      { label: t.t('item.copyJson'), hint: kind, action: () => void this.copyItem(kind, def) },
      ...(file ? [{ label: t.t('item.saveTo', { file }), hint: t.t('menu.item.teamHint'), action: () => this.saveItemToConfig(kind, def) }] : []),
      ...more,
      { sep: true },
      { label: fromConfig ? t.t('common.hide') : t.t('common.remove'), action: remove },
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
      const t = this.i18n;
      return [{ heading: t.t('menu.hiddenHeading', { name }) }, { label: t.t('common.showAgain'), action: () => this.showHidden('watches', [name]) }, { label: t.t('menu.showAllHiddenWatches'), action: () => this.showHidden('watches') },
        ...(def ? [{ label: t.t('item.copyJson'), hint: 'watches', action: () => void this.copyItem('watches', def) }] : []), { label: t.t('menu.addWatch'), action: () => this.editWatch() }];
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
        hidden ? [{ label: this.i18n.t('common.showAgain'), action: () => this.showHidden(kind, [name]) }, { sep: true }] : [],
        this.panelItems(kind)).filter((x) => !(hidden && x.label === this.i18n.t('common.hide')));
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
    const t = this.i18n;
    let info: string, title: string;
    if (!z) {
      title = t.t('zoom.hint');
      info = esc(title);
    } else {
      const secs = (z.to - z.from) / 1000;
      const span = secs < 10 ? secs.toFixed(2) : secs < 120 ? secs.toFixed(1) : String(Math.round(secs));
      const a = { from: this.formatKey(z.from), to: this.formatKey(z.to), span, dimmed: this.timeMode === 'dim' };
      info = `${t.icon('search')} ${t.html('zoom.info', a)}`;
      title = t.t('zoom.title', a);
    }
    bar.classList.toggle('on', !!z);
    const html = `<span class="zinfo" title="${esc(title)}">${info}</span>`
      + `<button class="ib" data-z="in" title="${esc(t.t('zoom.inTitle'))}">${t.icon('add')}</button><button class="ib" data-z="out" title="${esc(t.t('zoom.outTitle'))}">${t.icon('remove')}</button>`
      + `<button class="ib" data-z="reset" ${z ? '' : 'disabled'} title="${esc(t.t('zoom.resetTitle'))}">${t.icon('close')}<span class="zl"> ${esc(t.t('zoom.showAll'))}</span></button>`
      + (this.has('charts') ? `<button class="ib" data-z="chart" title="${esc(t.t('zoom.chartTitle'))}">${t.icon('add')}<span class="zl"> ${esc(t.t('zoom.chart'))}</span></button>` : '')
      + (this.has('stateMachines') ? `<button class="ib" data-z="state" title="${esc(t.t('zoom.stateTitle'))}">${t.icon('add')}<span class="zl"> ${esc(t.t('zoom.state'))}</span></button>` : '');
    if (bar.innerHTML !== html) bar.innerHTML = html;
  }

  private applyPanelsHeight() {
    const p = this.els.panels;
    p.classList.toggle('sized', this.panelsHeight != null);
    p.style.height = this.panelsHeight != null ? `${this.panelsHeight}px` : '';
    this.syncResizers();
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
    const t = this.i18n;
    const body = this.dialogs.show(existing ? t.t('chart.dialog.edit', { name: m.name }) : t.t('chart.dialog.new'), `
      <div class="form">
        ${this.helpBox('chart', `<p>${t.html('chart.help.intro')}</p>
          <p>${t.html('chart.help.split')}</p>
          <p>${t.html('common.examplesShort')} ${this.ex('temperature=21.4C', { name: 'temperature', regex: 'temperature=(-?\\d+(?:\\.\\d+)?)', unit: '°C' })} ${this.ex('took 312 ms', { name: 'duration', regex: 'took (\\d+) ms', unit: 'ms' })} ${this.ex(t.t('chart.ex.count'), { name: 'HTTP 503', regex: 'HTTP 503', unit: '' })} ${this.ex('queue=123', { name: 'queue depth', regex: 'queue=(\\d+)', unit: '' })}</p>`)}
        <label>${esc(t.t('chart.name'))}<input type="text" data-f="name" value="${esc(m.name)}" placeholder="${esc(t.t('chart.namePlaceholder'))}"><span class="fhint">${t.html('chart.nameHint')}</span></label>
        <label>${esc(t.t('chart.pattern'))}<input type="text" data-f="regex" value="${esc(m.regex)}" spellcheck="false" placeholder="${esc(t.t('chart.patternPlaceholder'))}"><span class="fhint">${t.html('chart.patternHint')}</span></label>
        <label>${esc(t.t('watch.lookIn'))}<select data-f="field"><option value="raw" ${m.field === 'raw' ? 'selected' : ''}>${esc(t.t('watch.wholeLine'))}</option>${fields.map((f) => `<option value="${esc(f)}" ${(m.field ?? 'msg') === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select></label>
        <label>${esc(t.t('chart.by'))}<select data-f="by"><option value="">${esc(t.t('chart.oneLine'))}</option>${splits.map((f) => `<option value="${esc(f)}" ${m.by === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select></label>
        <label>${esc(t.t('chart.unit'))}<input type="text" data-f="unit" value="${esc(m.unit ?? '')}" placeholder="${esc(t.t('chart.unitPlaceholder'))}"><span class="fhint">${t.html('chart.unitHint')}</span></label>
        <label>${esc(t.t('chart.share'))}<input type="text" data-f="chart" value="${esc(m.chart ?? '')}" placeholder="${esc(t.t('chart.sharePlaceholder'))}"><span class="fhint">${t.html('chart.shareHint')}</span></label>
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
    const problem = (msg: string) => { const el = get('test'); el.classList.toggle('bad', touched); el.textContent = touched ? plainError(msg, this.i18n) : ''; };
    const test = () => {
      get('test').classList.remove('bad');
      try {
        const def = read();
        if (!def.regex) { get('test').textContent = ''; return; }
        const series = collectMetrics(this.store.entries, [compileMetric(def)], (e) => this.store.timeKey(e));
        const n = series.reduce((a, x) => a + x.v.length, 0);
        const vals = series.flatMap((x) => x.v);
        get('test').textContent = n
          ? t.t('chart.test', { count: n, series: series.length, keys: series.map((x) => x.key || '–').join(', '), counted: series[0].kind !== 'value', min: series[0].kind === 'value' ? Math.min(...vals) : 0, max: series[0].kind === 'value' ? Math.max(...vals) : 0 })
          : t.t('chart.test.none');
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
      if (!def.regex.trim()) { problem(t.t('chart.needPattern')); return; }
      try { compileMetric(def); } catch (err) { problem((err as Error).message); return; }
      if (existing && existing.name !== def.name) this.runtimeMetrics = this.runtimeMetrics.filter((x) => x.name !== existing.name);
      this.dialogs.dismiss();
      this.addMetric(def);
      this.revealPanel(`.chart[data-chart="${CSS.escape(def.chart ?? def.name)}"]`, existing ? t.html('toast.chartSaved', { name: def.name }) : t.html('toast.chartAdded', { name: def.name }), t.html('toast.noChartLineYet'));
      this.afterItemSaved('metrics', def, then);
    });
  }

  private renderTimeline(unlessSame = false) {
    this.scheduleCharts();
    if (!this.result || !this.timeline) return;
    const view = this.result.view;
    // make it visible before drawing: a hidden canvas has no size and would stay blank
    const show = this.showTimeline && this.has('timeline');
    this.timeline.el.classList.toggle('off', !show);
    if (!show) { this.lastTimelineKey = null; return; }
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

  /** Long lines scroll horizontally (off: cut off with …). Switches wrapping off. */
  private setHScroll(on: boolean) {
    this.hscroll = on;
    if (on && this.wrap) this.setWrap(false);
    this.els.root.classList.toggle('hscroll', on);
    if (this.result) { this.renderHeader(); this.renderRows(); }
  }

  /** How long lines are shown: cut off with … (default), wrapped to three lines, or scrolled horizontally. */
  private setLongLines(mode: 'cut' | 'wrap' | 'scroll') {
    this.longLinesChoice = mode;
    this.applyLongLines();
    this.stateChanged();
  }
  /** The user's choice (View ▾ › Long lines, kept in the state), else the configuration's `longLines`, else `cut`. */
  private longLinesChoice: 'cut' | 'wrap' | 'scroll' | null = null;
  private applyLongLines() {
    if (!this.els) return;
    const mode = this.longLinesChoice ?? this.store.config.longLines ?? 'cut';
    if (mode === 'wrap') { if (!this.wrap) this.setWrap(true); } else { if (this.wrap) this.setWrap(false); if (this.hscroll !== (mode === 'scroll')) this.setHScroll(mode === 'scroll'); }
  }
  private longLinesItems(): MenuItem[] {
    const t = this.i18n, cur = this.wrap ? 'wrap' : this.hscroll ? 'scroll' : 'cut';
    return (['cut', 'wrap', 'scroll'] as const).map((m) => ({ label: t.text(`menu.longLines.${m}`), checked: cur === m, action: () => this.setLongLines(m) }));
  }

  /** Pixels of the longest message in the view (for horizontal scrolling); monospace, so characters × width. */
  private msgScrollWidth(): number {
    const view = this.result?.view ?? null;
    if (this.msgWidthCache.view === view) return this.msgWidthCache.px;
    if (!this.charW && this.els?.rowProbe) {
      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
      probe.textContent = '0'.repeat(100);
      this.els.scroller.appendChild(probe);
      this.charW = probe.getBoundingClientRect().width / 100;
      probe.remove();
    }
    let max = 0;
    for (const e of view ?? []) {
      const m = e.fields.msg ?? e.raw;
      const nl = m.indexOf('\n');
      const len = nl < 0 ? m.length : nl;
      if (len > max) max = len;
    }
    // very long lines (minified JSON) stay readable to a point; the details show the rest
    const px = Math.ceil(Math.min(max, 5000) * (this.charW || 7.3)) + 16;
    this.msgWidthCache = { view, px };
    return px;
  }

  private setWrap(on: boolean) {
    this.wrap = on;
    if (on && this.hscroll) { this.hscroll = false; this.els.root.classList.remove('hscroll'); }
    this.rowH = on ? this.wrapH : this.baseRowH;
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
    const { qmode, qinfo } = this.els, t = this.i18n;
    let mode = '', tip = '', info = '';
    if (this.search.query.trim() && !bad) {
      const lines: string[] = [];
      if (this.querySyntax) {
        const pq = this.parsedQuery();
        const fx = queryEffect(pq);
        for (const h of pq.hints ?? []) lines.push(`<span class="muted">${t.icon('info')} ${esc(h)}</span>`);
        mode = fx.filters && fx.highlight ? 'filter + highlight' : fx.filters ? 'filter' : 'highlight';
        if (fx.filters) lines.push(t.html('query.filters', { onlyMatches: this.onlyMatches && !!fx.highlight }));
        if (fx.highlight) lines.push(t.html('query.highlights', { text: short(fx.highlight, 60), onlyMatches: this.onlyMatches }));
        if (fx.textFilters.length) lines.push(t.html('query.textFilters', { list: fx.textFilters.map((x) => `\`${short(x, 30)}\``).join(', ') }));
        if (pq.resolvedTimes.length) {
          const why = this.queryDay?.why ?? '';
          for (const r of pq.resolvedTimes) lines.push(t.html('query.resolvedTime', { text: r.text, time: formatTimestamp(r.time, this.queryZone()).replace(/\.000(Z?)$/, '$1'), why }));
        }
      } else {
        mode = this.onlyMatches ? 'filter' : 'highlight';
        lines.push(this.onlyMatches ? t.html('query.plainFilter') : t.html('query.plainHighlight'));
      }
      if (this.onlyMatches && mode === 'highlight') mode = 'filter';
      info = lines.join('<br>');
      tip = info.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    }
    const label = mode === 'filter + highlight' ? t.t('query.mode.both') : mode === 'filter' ? t.t('query.mode.filter') : mode ? t.t('query.mode.highlight') : '';
    if (qmode.textContent !== label) { qmode.textContent = label; qmode.className = `qmode${mode ? ` m-${mode.startsWith('filter') ? 'f' : 'h'}` : ''}`; }
    qmode.title = tip;
    if (qinfo.innerHTML !== info) qinfo.innerHTML = info;
  }

  private renderSearchCount() {
    const r = this.result!;
    const t = this.i18n;
    this.els.qcnt.textContent = this.search.query ? (r.searchError || this.queryErrors.length ? t.t('search.count.invalid') : this.noHits ? t.t('search.count.noMatch') : r.matches.length || !this.queryTermsActive() ? t.t('search.count', { index: this.matchIndex >= 0 ? this.matchIndex + 1 : 0, total: r.matches.length, folded: r.hiddenMatches ?? 0 }) : '') : '';
    this.els.qcnt.title = r.hiddenMatches ? t.t('search.foldedTitle', { count: r.hiddenMatches }) : '';
    // announce the count when the search (or the current match) changed – a while after typing stops – but not
    // because live lines changed the count
    const s = this.search, sig = `${s.query}\u0000${!!s.caseSensitive}${!!s.wholeWord}${!!s.regex}${this.onlyMatches}\u0000${this.matchIndex}`;
    if (sig === this.searchSig) return;
    this.searchSig = sig;
    if (!s.query) { clearTimeout(this.announceTimer); return; }
    const text = r.searchError || this.queryErrors.length ? t.t('announce.invalidSearch')
      : this.noHits ? t.t('announce.noMatch')
      : r.matches.length ? (this.matchIndex >= 0 ? t.t('announce.matchOf', { index: this.matchIndex + 1, total: r.matches.length }) : t.t('announce.matches', { count: r.matches.length }))
      : t.t('announce.linesShown', { count: r.view.length });
    this.announce(text, this.matchIndex >= 0 ? 150 : 700);
  }

  /** Time format choices for menus (column header, ⋯ in narrow layouts). */
  private timeFormatMenu(): MenuItem[] {
    return TIME_FORMATS.map((f) => ({ label: this.i18n.text(`timeFormat.${f.id}`), hint: f.example || undefined, checked: f.id === this.timeFormat, action: () => { this.setTimeFormat(f.id); this.stateChanged(); } }));
  }

  private renderFormats() {
    const counts = this.result!.formatCounts;
    const slots = this.store.compiled.slots;
    const on = slots.filter((x) => x.variant !== 'off').length;
    this.els.fmtBox.hidden = !this.has('formatSelector') || slots.length < 2;
    const t = this.i18n;
    const sum = t.t('formats.summary', { on, total: slots.length });
    if (this.els.fmtSum.textContent !== sum) this.els.fmtSum.textContent = sum;
    const hint = t.t('formats.hint', { plain: t.glyph('plainVariant'), emoji: t.glyph('emojiVariant') });
    if (this.els.fmtHint.textContent !== hint) this.els.fmtHint.textContent = hint;
    const fmtHtml = this.store.compiled.slots.map((s, i) => {
      const c = counts.get(s.def.id) ?? 0;
      return `<div class="fmt ${s.variant === 'off' ? 'off' : ''}" data-fid="${esc(s.def.id)}"><span class="p">${i + 1}</span>
        <span class="nm" title="${esc(s.def.name)}${s.custom ? esc(t.t('formats.customTitle')) : ''}">${esc(s.def.name)}${s.custom ? `<i>${esc(t.t('formats.custom'))}</i>` : ''}</span><span class="c">${c ? esc(t.n(c)) : ''}</span>
        <span class="seg">${(['off', 'plain', 'emoji'] as const).map((v) => `<button data-var="${v}" class="${s.variant === v ? 'on' : ''}" title="${esc(t.text(`formats.variant.${v}`))}">${v === 'off' ? esc(t.t('formats.off')) : v === 'plain' ? t.icon('plainVariant') : t.icon('emojiVariant')}</button>`).join('')}</span></div>`;
    }).join('');
    if (fmtHtml !== this.lastFmtHtml) { this.lastFmtHtml = fmtHtml; this.els.fmts.innerHTML = fmtHtml; }
  }

  private renderFacets() {
    const host = this.els.facets;
    const scroll: Record<string, number> = {};
    host.querySelectorAll<HTMLElement>('ul[data-ul]').forEach((u) => { scroll[u.dataset.ul!] = u.scrollTop; });
    const focused = (this.shadow.activeElement as HTMLElement | null)?.dataset?.fq;
    const t = this.i18n;
    let html = '';
    for (const fr of this.result!.facets) {
      if (!fr.values.length) continue;
      // a log of one format: the Format list would have a single entry – nothing to choose, so no section
      if (fr.field === 'fmt' && fr.values.length < 2 && !this.excluded.fmt?.size && !this.included.fmt?.size) continue;
      const q = (this.facetQ[fr.field] ?? '').toLowerCase();
      const sel = fr.values.filter((v) => !this.valueOff(fr.field, v.value, v.excluded)).length;
      const seg = `<span class="seg"><button data-a="all" data-f="${esc(fr.field)}" title="${esc(t.t('facet.allTitle'))}">${esc(t.t('facet.all'))}</button><button data-a="none" data-f="${esc(fr.field)}" title="${esc(t.t('facet.noneTitle'))}">${esc(t.t('facet.none'))}</button><button data-a="inv" data-f="${esc(fr.field)}" title="${esc(t.t('facet.invert'))}">${t.icon('swap')}</button>${fr.field === 'span' && this.store.spanNames.length ? `<button data-a="spans" title="${esc(t.t('facet.spansTitle'))}">${t.icon('timer')}</button>` : ''}</span>`;
      // without a filter field the All/None/Invert buttons sit in the heading row
      html += `<div class="facet${this.collapsed.has(`facet:${fr.field}`) ? ' closed' : ''}">${this.secHead(`facet:${fr.field}`, `${esc(fr.label)} <span class="n">(${esc(t.n(sel))}/${esc(t.n(fr.values.length))})</span>`, fr.search ? '' : seg)}`;
      if (fr.search) html += `<div class="ctl"><input data-fq="${esc(fr.field)}" placeholder="${esc(t.t('facet.filterPlaceholder'))}" value="${esc(this.facetQ[fr.field] ?? '')}">${seg}</div>`;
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
          const [bgc, fgc] = badgeColors(fr.field, v.value, v.color);
          const css = look === 'filled' ? `background:${bgc};color:${fgc}` : look === 'outline' ? `border-color:${bgc};color:${textOn(bgc)}` : `color:${textOn(bgc)}`;
          badge = `<span class="badge ${look}${EMOJI.test(v.badge) ? ' emo' : ''}" data-css="${esc(css)}">${esc(v.badge)}</span>`;
        }
        html += `<li part="facet" class="${v.count ? '' : 'zero'}" data-f="${esc(fr.field)}" data-v="${esc(v.value)}" title="${esc(t.t('facet.valueTitle'))}"><input type="checkbox" ${this.valueOff(fr.field, v.value, v.excluded) ? '' : 'checked'} aria-label="${esc(`${fr.label}: ${v.label} (${t.n(v.count)})`)}">${badge}<span class="lbl">${esc(v.label)}</span><span class="c">${esc(t.n(v.count))}</span></li>`;
      }
      if (hidden) html += `<li class="more">${esc(t.t('facet.more', { count: hidden }))}</li>`;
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
    if (field === 'pattern') return this.i18n.t('field.pattern');
    return (this.store.config.facets ?? []).find((f) => f.field === field)?.label
      ?? this.columnsAll().find((c) => c.field === field)?.label ?? field;
  }

  /** Active filters as `[id, short text, full text]` (chips and shared exports). */
  private filterList(): [string, string, string][] {
    const out: [string, string, string][] = [];
    const chip = (id: string, text: string, title = text) => out.push([id, text, title]);
    const i18n = this.i18n;
    for (const [f, set] of Object.entries(this.included)) if (set.size) chip(`inc:${f}`, `${this.fieldLabel(f)} = ${short([...set].join(', '), 28)}`);
    for (const [f, set] of Object.entries(this.excluded)) {
      if (!set.size) continue;
      // “only this value” is stored as exclusions of all others: say what is shown, not what is hidden
      const fr = this.result?.facets.find((x) => x.field === f);
      const names = new Map(fr?.values.map((v) => [v.value, v.label]) ?? []);
      const { text, title } = valueFilterLabel(this.fieldLabel(f), fr?.values.map((v) => v.value) ?? [], set, (v) => names.get(v) ?? v, i18n);
      chip(`exc:${f}`, text, title);
    }
    this.excludeText.forEach((t, i) => chip(`txt:${i}`, i18n.t('chip.without', { text: short(t, 26) }), i18n.t('chip.without', { text: t })));
    if (this.range.from) chip('from', i18n.t('chip.from', { line: this.range.from.line + 1 }));
    if (this.range.to) chip('to', i18n.t('chip.until', { line: this.range.to.line + 1 }));
    if (this.timeRange.from !== undefined) chip('time', i18n.t('chip.time', { from: this.formatKey(this.timeRange.from), to: this.formatKey(this.timeRange.to!) }));
    if (this.context) chip('context', i18n.t('chip.context', { count: this.context }));
    if (this.onlyMatches && this.search.query) chip('only', i18n.t('chip.only', { query: short(this.search.query, 20) }));
    if (!this.showUnparsed) chip('unparsed', i18n.t('chip.unparsedHidden'));
    return out;
  }

  private renderChips() {
    const t = this.i18n, dim = this.timeMode === 'dim';
    const chips = this.filterList().map(([id, text, title]) => `<span class="chip" data-chipid="${esc(id)}" title="${esc(title)}"><span>${esc(text)}</span>${id === 'time'
      ? `<button class="tmode" data-tmode="1" title="${esc(dim ? t.t('chip.timeModeDimTitle') : t.t('chip.timeModeHideTitle'))}">${esc(dim ? t.t('chip.othersDimmed') : t.t('chip.othersHidden'))} ${t.icon('swap')}</button>` : ''}<button data-chip="${esc(id)}" title="${esc(t.t('common.remove'))}">${t.icon('close')}</button></span>`);
    const clear = chips.length ? `<button class="clear" data-clear="1">${esc(t.t('chip.clear'))}</button>` : '';
    // time anchors are no filter, but they change every time shown: say so where filters are listed
    if (this.anchors.length) {
      const a = this.anchors[0];
      chips.push(`<span class="chip anchor" data-chipid="anchors" title="${esc(t.t('chip.anchorTitle'))}"><span>${esc(t.t('chip.anchor', { time: this.store.timeText(a, this.timeZone, this.timeFormat), more: this.anchors.length - 1 }))}</span><button data-chip="anchors" title="${esc(t.t('chip.removeAnchors'))}">${t.icon('close')}</button></span>`);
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
    if (c.field && TIME_PART_FIELDS.has(c.field)) return !present.has('time') && !present.has(c.field);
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
    return this.columns().map((c) => { const w = this.shownWidth(c, fit); return typeof w === 'number' ? `${w}px` : `minmax(${this.flexMin(c, fit)}px,${w})`; }).join(' ');
  }
  private minWidth() { const fit = this.fitColumns(); return this.columns().reduce((s, c) => { const w = this.shownWidth(c, fit); return s + (typeof w === 'number' ? w : this.flexMin(c, fit)); }, 0); }
  /** Least width of a flexible column; with horizontal scrolling the message column is as wide as its longest line. */
  private flexMin(c: ColumnDefinition, fit: { flexMin: number }): number {
    return this.hscroll && c.field === 'msg' ? Math.max(fit.flexMin, this.msgScrollWidth()) : fit.flexMin;
  }

  /** Header cells; rewritten only when columns, widths or order change (live refreshes keep drag and double-click working). */
  private renderHeader() {
    const { hdr, spacer } = this.els;
    const cols = this.gridCols(), minW = `${this.minWidth()}px`;
    if (hdr.style.gridTemplateColumns !== cols) hdr.style.gridTemplateColumns = cols;
    if (hdr.style.minWidth !== minW) hdr.style.minWidth = minW;
    const html = this.columns().map((c, i) => `<div role="columnheader" data-h="${i}" draggable="true" title="${esc(this.i18n.t('table.headerTitle'))}" class="al-${alignOf(c)}">${esc(c.label ?? c.field)}<span class="rz" data-rz="${i}"></span></div>`).join('');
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

  /**
   * Difference of a line's time to its anchor in ms: lines after an anchor relate to the anchor before them, lines
   * before the first anchor to the first one (negative). Null for the anchor itself and without a comparable time.
   */
  private anchorDelta(e: LogEntry): number | null {
    if (!this.anchors.length) return null;
    const ai = this.anchorFor(e);
    const a = this.anchors[ai >= 0 ? ai : 0];
    if (a === e) return null;
    return e.ts != null && a.ts != null ? e.ts - a.ts : e.tod != null && a.tod != null ? e.tod - a.tod : null;
  }

  private anchorFor(e: LogEntry): number {
    let best = -1;
    for (let i = 0; i < this.anchors.length; i++) { if (this.anchors[i].id <= e.id) best = i; else break; }
    return best;
  }

  /** Plain text of a cell exactly as shown (used for rendering, copying and export). */
  private cellText(e: LogEntry, c: ColumnDefinition): string {
    const v = c.field ? this.store.value(e, c.field) : undefined;
    if (c.render === 'badge') return v == null ? '' : this.store.display(e, c.field!, v);
    if (c.render === 'tag') return v ?? '';
    if (c.render === 'time') {
      const d = this.anchorDelta(e);
      if (d != null) return `${d < 0 ? '-' : '+'}${(Math.abs(d) / 1000).toFixed(3)}s`;
      return this.store.timeText(e, this.timeZone, this.timeFormat);
    }
    if (c.template) return fillTemplate(c.template, e.fields).replace(/^:|:$/g, '');
    if (c.mapped === false && !this.modeOf(c.field!)) return v ?? '';
    return this.store.display(e, c.field!, v, this.modeOf(c.field!));
  }

  /** `data-field` of a cell (stable test hook): the field, or the template of a composed column. */
  private fieldAttr(c: ColumnDefinition): string { return ` data-field="${esc(c.field ?? c.template ?? '')}"`; }

  private cell(e: LogEntry, c: ColumnDefinition, ci: number): string {
    const st = `${alignOf(c) !== 'left' ? `text-align:${alignOf(c)};` : ''}${isSafeColor(c.color) ? `color:color-mix(in srgb,${c.color} var(--lb-colmix),black)` : ''}`;
    const v = c.field ? this.store.value(e, c.field) : undefined;
    switch (c.render) {
      case 'badge': {
        if (v == null) return `<div role="gridcell" part="cell"${this.fieldAttr(c)} data-c="${ci}"></div>`;
        const m = this.store.meta(e, c.field!, v);
        const text = this.oneLevelLanguage(c.field!, m?.badge ?? v);
        const [color, fg] = badgeColors(c.field!, v, m?.color);
        const look = this.badgeLook(c, text);
        const css = look === 'filled' ? `background:${color};color:${fg}` : look === 'outline' ? `border-color:${color};color:${textOn(color)}` : `color:${textOn(color)}`;
        return `<div role="gridcell" part="cell"${this.fieldAttr(c)} data-c="${ci}"><span class="badge ${look}${EMOJI.test(text) ? ' emo' : ''}" data-css="${esc(css)}" title="${esc(this.store.display(e, c.field!, v))}">${esc(text)}</span></div>`;
      }
      case 'tag': {
        if (v == null) return `<div role="gridcell" part="cell"${this.fieldAttr(c)} data-c="${ci}"></div>`;
        const h = hue(v);
        const look = this.badgeLook(c, v, 'outline');
        const css = look === 'filled' ? `background:hsl(${h} 55% 45%);color:var(--lb-on-accent);border-color:transparent` : look === 'plain' ? `color:hsl(${h} 70% var(--lb-tag-l));border-color:transparent;padding:0` : `color:hsl(${h} 70% var(--lb-tag-l));border-color:hsl(${h} 50% var(--lb-tag-b))`;
        return `<div role="gridcell" part="cell"${this.fieldAttr(c)} data-c="${ci}"><span class="tag" data-css="${css}" title="${esc(this.store.display(e, c.field!, v))}">${esc(v)}</span></div>`;
      }
      case 'time': {
        const ai = this.anchorFor(e);
        const txt = this.cellText(e, c);
        const isAnchor = ai >= 0 && this.anchors[ai] === e;
        const t = this.i18n;
        const d = isAnchor ? null : this.anchorDelta(e);
        // after the anchor: green (+), before it: red (-)
        const inner = isAnchor ? `<span class="anc" title="${esc(t.t('table.anchorTitle', { n: ai + 1 }))}">${ai + 1}</span>${this.hl(txt)}` : d != null ? `<span class="rel${d < 0 ? ' neg' : ''}">${esc(txt)}</span>` : this.hl(txt);
        const off = this.store.timeOffset(e.fields.origin);
        const mark = off ? `<span class="toff">${t.icon('clockShift')}</span>` : '';
        const handle = isAnchor || e.unparsed || !this.has('anchors') ? '' : `<span class="anc-h" aria-hidden="true" title="${esc(t.t('table.setAnchorTitle'))}"></span>`;
        const tip = off ? t.t('table.clockShifted', { origin: e.fields.origin ?? t.t('table.thisLog'), offset: formatOffset(off), logged: e.fields.time ?? '' }) : (e.fields.time ?? '');
        return `<div role="gridcell" part="cell"${this.fieldAttr(c)} class="ct" data-c="${ci}" title="${esc(tip)}">${mark}${inner}${handle}</div>`;
      }
      default: {
        const txt = this.cellText(e, c), t = this.i18n;
        let extra = c.field === 'msg' && e.extra ? `<span class="more-l">${t.icon('continuation')} ${esc(t.n(e.extra.length))}</span>` : '';
        const rep = c.field === 'msg' ? this.result?.repeats.get(e.id) : undefined;
        const repHtml = !rep ? '' : `<button class="rep${rep.expanded ? ' open' : ''}${rep.hits ? ' hits' : ''}" data-rep="${e.id}" title="${esc(rep.expanded ? t.t('rep.collapseTitle') : t.t('rep.expandTitle', { more: rep.count - 1, hits: rep.hits ?? 0 }))}">${rep.expanded ? t.icon('expanded') : t.icon('expand')} × ${esc(t.n(rep.count))}${rep.hits ? `<span class="rep-hits">${esc(t.n(rep.hits))} ${t.icon('search')}</span>` : ''}</button>`;
        if (c.field === 'msg' && e.fields.duration && this.hiddenColumns.has('duration')) extra += `<span class="dur">${t.icon('timer')} ${esc(this.store.display(e, 'duration'))}${e.fields.span ? ` · ${esc(e.fields.span)}` : ''}</span>`;
        const cls = c.render === 'location' && txt ? ' class="cl"' : c.field === 'msg' ? ' class="msgc"' : '';
        const tip = c.render === 'location' && txt ? t.t('table.locationTitle', { text: txt }) : txt;
        return `<div role="gridcell" part="cell"${this.fieldAttr(c)}${cls} data-c="${ci}"${st ? ` data-css="${esc(st)}"` : ''} title="${esc(tip)}">${repHtml}${this.hl(txt)}${extra}</div>`;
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
    const gapMs = this.showGaps ? this.store.config.time?.gapMs ?? 2000 : 0;
    const ctxIds = this.result.contextIds;
    const next = new Map<number, HTMLElement>(), t = this.i18n;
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
      let gap: string | null = null, gapDesc = '';
      const withGlyph = (g: string, text: string) => (g ? `${g} ${text}` : text);
      const rc = this.reconnectMarks.size ? this.reconnectMarks.get(e.id) : undefined;
      if (rc) { cls.push('gap', 'absent', 'reconn'); gap = withGlyph(t.glyph('reconnect'), rc); gapDesc = rc; }
      else if (e.absence) { cls.push('gap', 'absent'); gapDesc = t.t('table.absentGap', { watch: e.absence.watch, duration: fmtMs(e.absence.ms, t) }); gap = withGlyph(t.glyph('warning'), gapDesc); }
      else if (gapMs > 0 && i > 0) {
        const k = this.store.timeKey(e), pk = this.store.timeKey(view[i - 1]);
        if (k != null && pk != null && k - pk >= gapMs) { cls.push('gap'); const d = k - pk >= 60000 ? fmtMs(k - pk, t) : `${((k - pk) / 1000).toFixed(k - pk >= 10000 ? 0 : 1)} s`; gap = withGlyph(t.glyph('pause'), d); gapDesc = t.t('table.pauseBefore', { duration: d }); }
      }
      if (this.selected === e.id) cls.push('sel');
      else if (this.selection.has(e.id)) cls.push('multi');
      if (isMatch) cls.push('match');
      if (this.flashing.has(e.id)) cls.push('synced');
      const bm = this.bookmarks.get(e.id);
      const hlRule = this.showRowColors && !e.unparsed ? this.store.rowHighlight(e, this.hiddenHighlights) : undefined;
      const mark = this.markOf(e);
      const bg = mark ?? (hlRule ? safeColor(hlRule.background, '') : '');
      // only named rules explain themselves on the row – the colour of an unnamed one (errors) speaks for itself, and a
      // regular expression is no explanation; View ▾ › Row colours shows the patterns
      const hlName = !mark && bg && hlRule?.name ? hlRule.name : '';
      const hlDesc = hlName ? t.t('row.highlight', { name: hlName }) : '';
      const w = this.store.watchOf(e);
      const stripes = [bm ? `inset 4px 0 0 ${colorVar(bm)}` : '', w ? `inset ${bm ? 7 : 3}px 0 0 ${watchColor(w.color)}` : ''].filter(Boolean);
      if (stripes.length && isMatch) stripes.push(`inset ${bm && w ? 10 : 7}px 0 0 var(--lb-hl)`);
      const shadow = stripes.length ? `box-shadow:${stripes.join(',')};` : '';
      const note = bm ? this.notes.get(e.id) : undefined;
      const style = `top:${i * this.rowH - shift}px;height:${this.rowH}px;grid-template-columns:${cols};${bg ? `--lb-rowbg:${bg};` : ''}${shadow}`;
      const inner = e.unparsed ? `<div role="gridcell" part="cell" data-field="raw" aria-colspan="${columns.length}">${this.hl(e.raw) || '&nbsp;'}</div>` : columns.map((c, ci) => this.cell(e, c, ci)).join('');
      let el = this.rowEls.get(e.id);
      if (!el) { el = document.createElement('div'); el.setAttribute('role', 'row'); el.setAttribute('part', 'row'); spacer.appendChild(el); }
      const className = cls.join(' ');
      if (el.className !== className) el.className = className;
      attr(el, 'data-i', String(i));
      attr(el, 'part', isMatch ? 'row match' : 'row');
      attr(el, 'data-match', isMatch ? '' : null);
      attr(el, 'aria-rowindex', String(i + 2));
      attr(el, 'aria-selected', this.selection.has(e.id) || this.selected === e.id ? 'true' : 'false');
      attr(el, 'data-gap', gap);
      attr(el, 'data-note', note ? short(note.replace(/\s+/g, ' '), 60) : null);
      // what the stripes and badges at the edge say, for assistive technology
      const desc = [bm ? t.t('row.bookmarked') : '', note ? t.t('row.note', { note: short(note.replace(/\s+/g, ' '), 80) }) : '', isMatch ? t.t('row.match') : '', w ? t.t('row.watch', { name: w.name }) : '', ctxIds.has(e.id) ? t.t('row.context') : '', hlDesc, gapDesc].filter(Boolean).join(', ');
      attr(el, 'aria-description', desc || null);
      attr(el, 'title', note ? withGlyph(t.glyph('note'), note) : hlName ? t.t('row.highlightTitle', { name: hlName }) : null);
      if ((el as HTMLElement & { _s?: string })._s !== style) { el.style.cssText = style; (el as HTMLElement & { _s?: string })._s = style; }
      if ((el as HTMLElement & { _h?: string })._h !== inner) { el.innerHTML = inner; (el as HTMLElement & { _h?: string })._h = inner; hydrateStyles(el); }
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
    this.toast(ok ? this.i18n.html('toast.copied', { what }) : this.i18n.html('toast.copyBlocked'), { err: !ok });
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
    if (before) this.toast(this.i18n.html('toast.bookmarkNotesRemoved', { count: notes }), { undo: () => this.restoreMarks({ ...before, anchors: [], range: {}, buffer: [] }) });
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
    const text = await this.dialogs.ask(this.notes.has(e.id) ? this.i18n.t('note.edit') : this.i18n.t('note.add'), this.i18n.t('note.prompt', { line: e.line + 1 }), this.notes.get(e.id) ?? '', { multiline: true });
    if (text === null) return;
    this.setNote(e, text);
  }

  /** Header of a collapsible sidebar section. */
  private secHead(id: string, title: string, buttons = ''): string {
    const closed = this.collapsed.has(id);
    const t = this.i18n;
    return `<div class="hd" data-sec="${esc(id)}"${this.headingAttrs()} title="${esc(closed ? t.t('side.sectionExpand') : t.t('side.sectionCollapse'))}"><button class="sec-t" aria-expanded="${!closed}"><span class="car" aria-hidden="true">${closed ? t.icon('expand') : t.icon('expanded')}</span>${title}</button><span class="grow"></span>${buttons}</div>`;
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
    if (!this.has('charts')) { if (host.innerHTML) host.innerHTML = ''; return; }
    const own = new Set(this.runtimeMetrics.map((m) => m.name));
    const list = [...(this.store.config.metrics ?? []).map((m) => ({ m, cfg: !own.has(m.name), hidden: this.hiddenMetrics.has(m.name) && !own.has(m.name) })), ...this.runtimeMetrics.map((m) => ({ m, cfg: false, hidden: false }))]
      .filter((x, i, a) => a.findIndex((y) => y.m.name === x.m.name && !y.hidden) === i || x.hidden);
    const t = this.i18n;
    const head = this.secHead('charts', `${esc(t.t('charts.heading'))} <span class="n">(${esc(t.n(list.filter((x) => !x.hidden).length))})</span>`, `<button class="ib" data-madd title="${esc(t.t('charts.addTitle'))}">${esc(t.t('side.addButton'))}</button>`);
    if (!list.length) { if (host.innerHTML) host.innerHTML = ''; return; }
    const body = list.length
      ? `<ul class="wl ml">${list.map(({ m, cfg, hidden }) => `<li class="${hidden ? 'off' : ''}" data-mname="${esc(m.name)}" title="${esc(`${m.field ? `${m.field}: ` : ''}/${m.regex}/${m.by ? t.t('charts.perValue', { field: m.by }) : ''}${cfg ? t.t('watches.fromConfig') : ''}`)}"><span class="lbl">${t.icon('chart')} ${esc(m.name)}${m.unit ? ` <span class="n">(${esc(m.unit)})</span>` : ''}</span>`
        + `<span class="wb">${hidden ? `<button data-ma="show" title="${esc(t.t('common.showAgain'))}">${t.icon('show')}</button>` : `<button data-ma="edit" title="${esc(t.t('common.edit'))}">${t.icon('edit')}</button><button data-ma="del" title="${esc(cfg ? t.t('common.hideConfig') : t.t('common.remove'))}">${t.icon('close')}</button>`}</span></li>`).join('')}</ul>`
      : `<div class="sec-empty">${t.html('charts.empty')}</div>`;
    rewrite(host, `<div class="facet${this.collapsed.has('charts') ? ' closed' : ''}">${head}${body}</div>`);
  }

  /** Sidebar list of state machines: add, edit, hide or remove. */
  private renderMachineList() {
    const host = this.els.slist;
    if (!host) return;
    if (!this.has('stateMachines')) { if (host.innerHTML) host.innerHTML = ''; return; }
    const own = new Set(this.runtimeMachines.map((m) => m.name));
    const list = [...(this.store.config.stateMachines ?? []).filter((m) => !own.has(m.name)).map((m) => ({ m, cfg: true, hidden: this.hiddenMachines.has(m.name) })), ...this.runtimeMachines.map((m) => ({ m, cfg: false, hidden: false }))];
    const t = this.i18n;
    const head = this.secHead('states', `${esc(t.t('machines.heading'))} <span class="n">(${esc(t.n(list.filter((x) => !x.hidden).length))})</span>`, `<button class="ib" data-sadd title="${esc(t.t('machines.addTitle'))}">${esc(t.t('side.addButton'))}</button>`);
    if (!list.length) { if (host.innerHTML) host.innerHTML = ''; return; }
    const body = list.length
      ? `<ul class="wl ml">${list.map(({ m, cfg, hidden }) => `<li class="${hidden ? 'off' : ''}" data-sname="${esc(m.name)}" title="${esc(`${m.regex ? `/${m.regex}/` : t.t('machines.rules', { count: m.events?.length ?? 0 })}${m.key ? t.t('machines.perValue', { field: m.key }) : ''}${cfg ? t.t('watches.fromConfig') : ''}`)}"><span class="lbl">${t.icon('stateMachine')} ${esc(m.name)}</span>`
        + `<span class="wb">${hidden ? `<button data-sa2="show" title="${esc(t.t('common.showAgain'))}">${t.icon('show')}</button>` : `<button data-sa2="edit" title="${esc(t.t('common.edit'))}">${t.icon('edit')}</button><button data-sa2="del" title="${esc(cfg ? t.t('common.hideConfig') : t.t('common.remove'))}">${t.icon('close')}</button>`}</span></li>`).join('')}</ul>`
      : `<div class="sec-empty">${t.html('machines.empty')}</div>`;
    rewrite(host, `<div class="facet${this.collapsed.has('states') ? ' closed' : ''}">${head}${body}</div>`);
  }

  /**
   * Collapsible “How does this work?” box for dialogs; remembers open/closed per dialog. Examples are buttons
   * with `data-ex` (JSON of field values) that fill the form.
   */
  private helpBox(id: string, html: string): string {
    let open = true;
    const v = this.readStore(`help:${id}`);
    if (!(v instanceof Promise)) open = v !== 'closed';
    return `<details class="dhelp" data-help="${esc(id)}" ${open ? 'open' : ''}><summary>${esc(this.i18n.t('dialog.helpSummary'))}</summary><div class="dhelp-b">${html}</div></details>`;
  }

  /** Wire help box toggling and example buttons of the open dialog; `fill` sets one field. */
  private bindHelp(body: HTMLElement, fill: (field: string, value: string) => void, after: () => void) {
    const d = body.querySelector<HTMLDetailsElement>('details[data-help]');
    d?.addEventListener('toggle', () => this.writeStore(`help:${d.dataset.help}`, d.open ? 'open' : 'closed'));
    body.querySelectorAll<HTMLElement>('[data-ex]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.preventDefault();
      const values = JSON.parse(b.dataset.ex!) as Record<string, string>;
      for (const [k, v] of Object.entries(values)) fill(k, v);
      this.dialogs.markDirty();
      after();
    }));
  }

  private ex(label: string, values: Record<string, string>): string {
    return `<button class="ex" data-ex="${esc(JSON.stringify(values))}" title="${esc(this.i18n.t('dialog.exampleTitle'))}">${esc(label)}</button>`;
  }

  private renderBookmarks() {
    const host = this.els.bmarks;
    if (!host) return;
    const list = this.has('bookmarks') ? this.store.entries.filter((e) => this.bookmarks.has(e.id)) : [];
    if (!list.length) { host.innerHTML = ''; return; }
    const shown = list.slice(0, 300), t = this.i18n, ng = t.glyph('note');
    rewrite(host, `<div class="facet${this.collapsed.has('bookmarks') ? ' closed' : ''}">${this.secHead('bookmarks', `${esc(t.t('bookmarks.heading'))} <span class="n">(${esc(t.n(list.length))})</span>`, this.has('share') ? `<button class="ib" data-bexport title="${esc(t.t('bookmarks.exportTitle'))}">${esc(t.t('bookmarks.export'))}</button>` : '')}<ul class="wl bl">${shown.map((e) => {
      const note = this.notes.get(e.id), msg = e.unparsed ? e.raw : (e.fields.msg ?? e.raw);
      return `<li data-bid="${e.id}" tabindex="0" role="button" title="${esc(note ? `${ng ? `${ng} ` : ''}${note}\n\n` : '')}${esc(short(e.raw, 300))}"><i class="wdot" data-css="background:${esc(colorVar(this.bookmarks.get(e.id)!))}"></i><span class="lbl">${note ? `${t.icon('note')} ${esc(short(note, 60))}` : esc(short(msg, 60))}</span><span class="c">#${esc(t.n(e.line + 1))}</span></li>`;
    }).join('')}${list.length > shown.length ? `<li class="more">${esc(t.t('bookmarks.more', { count: list.length - shown.length }))}</li>` : ''}</ul></div>`);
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
    const by = this.defaultSplit(), t = this.i18n;
    return {
      label: t.t('menu.chart.title'), submenu: [
        ...sugg.map((s) => ({ label: `${s.name}  (${s.value}${s.unit ?? ''})`, action: () => this.editMetric(undefined, { name: s.name, regex: s.regex, unit: s.unit, by, ...(e.unparsed ? { field: 'raw' } : {}) }) })),
        ...(sugg.length ? [{ sep: true } as MenuItem] : []),
        { label: t.t('menu.chart.count'), action: () => this.editMetric(undefined, { name: short(text, 20), regex: text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\d+/g, '\\d+'), by }) },
        { label: t.t('menu.chart.custom'), action: () => this.editMetric(undefined, { by }) },
      ],
    };
  }

  /** Submenu with colour swatches; `current` is checked, `onPick(null)` removes. */
  private colorMenu(label: string, current: string | undefined, onPick: (color: string | null) => void, removeLabel: string, hint?: string): MenuItem {
    return {
      label, hint, submenu: [
        ...COLORS.map(([name, hex]) => ({ label: this.i18n.text(`colour.${name}`), swatch: hex, checked: current === name, action: () => onPick(name) })),
        { sep: true },
        { label: removeLabel, disabled: !current, action: () => onPick(null) },
      ],
    };
  }

  private jumpBookmark(dir: 1 | -1) {
    const view = this.result!.view;
    if (!this.bookmarks.size) { this.toast(this.i18n.html('toast.noBookmarks')); return; }
    const cur = this.selected === null ? (dir > 0 ? -1 : view.length) : view.findIndex((x) => x.id === this.selected);
    for (let k = 1; k <= view.length; k++) {
      const i = (cur + dir * k + view.length * 2) % view.length;
      if (this.bookmarks.has(view[i].id)) { this.follow = false; this.syncFollow(); this.clickSelect(i, {} as MouseEvent); this.scrollToIndex(i); return; }
    }
    const why = this.hiddenBy();
    this.toast(why ? this.i18n.html('toast.noBookmarkVisibleWhy', { why }) : this.i18n.html('toast.noBookmarkVisible'), { undo: undefined });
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

  /**
   * Destructive actions live in their own submenu, away from the harmless ones. Locally both can be undone from the
   * toast; with the host hooks (`onRemoveBefore`, `onClear`) they ask first and cannot be undone.
   */
  private removeMenu(e: LogEntry | undefined): MenuItem {
    const older = e ? this.store.entries.indexOf(e) : -1;
    const t = this.i18n;
    return {
      label: t.t('remove.menu'), submenu: [
        { label: this.hostPending === 'remove' ? t.t('remove.pending') : older > 0 && e ? t.t('remove.before', { count: older, line: e.line + 1 }) : t.t('remove.beforeSelection'), disabled: !e || older <= 0 || this.hostPending != null, action: () => { if (e) void this.removeOlder(e); } },
        this.clearItem(),
      ],
    };
  }

  /** “Clear n lines before this”: drop everything older than this line – handy to start over on a live stream. */
  private clearBeforeItem(e: LogEntry): MenuItem {
    const older = this.store.entries.indexOf(e), t = this.i18n;
    return {
      label: this.hostPending === 'remove' ? t.t('remove.pending') : older > 0 ? t.t('remove.beforeThis', { count: older }) : t.t('remove.beforeThisNone'),
      hint: this.hostDecides('remove') ? undefined : t.t('menu.hint.undo'),
      disabled: older <= 0 || this.hostPending != null,
      action: () => { void this.removeOlder(e); },
    };
  }

  /** “Clear log (n lines)”: disabled while a host hook runs. */
  private clearItem(hint?: string): MenuItem {
    const n = this.store.entries.length;
    return { label: this.hostPending === 'clear' ? this.i18n.t('clear.pending') : this.i18n.t('clear.menu', { count: n }), hint, disabled: !n || this.hostPending != null, action: () => { void this.clearWithUndo(); } };
  }

  /** The host decides about removing and clearing (`onRemoveBefore`, `onClear`) – not for logs opened from files. */
  private hostDecides(kind: 'remove' | 'clear'): boolean {
    return !this.fromFiles && !!(kind === 'remove' ? this.onRemoveBefore : this.onClear);
  }

  /** Confirmation before an action that cannot be undone: the host's dialog (`ui.confirm`) or the viewer's own. */
  private async confirmDanger(title: string, message: string, confirmLabel: string): Promise<boolean> {
    const o = { title, message, confirmLabel, cancelLabel: this.i18n.t('common.cancel'), danger: true };
    if (this.ui?.confirm) { try { return !!(await this.ui.confirm(o)); } catch { return false; } }
    return this.dialogs.confirm(o);
  }

  /** Run a host hook: confirm, wait for it (menu entry disabled meanwhile), report a refusal or an error. */
  private async runHostHook(kind: 'remove' | 'clear', confirm: [string, string, string], hook: () => boolean | Promise<boolean>, apply: () => void, kept: string, failed: (m: string) => string): Promise<void> {
    if (this.hostPending) return;
    if (!(await this.confirmDanger(...confirm))) return;
    this.hostPending = kind;
    this.renderStatus();
    try {
      const ok = await hook();
      if (ok === false) { this.toast(esc(kept)); return; }
      apply();
    } catch (err) {
      const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : String(err ?? '');
      this.toast(esc(failed(msg)), { err: true });
    } finally {
      this.hostPending = null;
      this.renderStatus();
    }
  }

  private async removeOlder(e: LogEntry) {
    const idx = this.store.entries.indexOf(e);
    if (idx <= 0) { this.toast(this.i18n.html('remove.nothing')); return; }
    if (this.hostDecides('remove')) {
      const t = this.i18n, hook = this.onRemoveBefore!;
      await this.runHostHook('remove', [t.t('remove.confirmTitle'), t.t('remove.confirmText', { count: idx, line: e.line + 1 }), t.t('remove.confirmButton')],
        () => hook(e, idx),
        () => {
          // lines may have arrived meanwhile: remove what is before the line now (no Undo – the host deleted them)
          const n = this.store.entries.indexOf(e);
          if (n > 0) this.dropBefore(e);
          this.toast(t.html('remove.done', { count: Math.max(0, n) }));
        },
        t.t('remove.kept'), (message) => t.t('remove.failed', { message }));
      return;
    }
    const removed = this.store.entries.slice(0, idx), marks = this.marksSnapshot();
    this.dropBefore(e);
    this.toast(this.i18n.html('remove.doneLocal', { count: removed.length }), { undo: () => { this.store.restore(removed); this.restoreMarks({ ...marks, buffer: [] }); this.refresh(); } });
  }

  /** Remove the lines before `e` and what pointed at them (anchors, the line range). */
  private dropBefore(e: LogEntry) {
    this.store.removeBefore(e);
    this.anchors = this.anchors.filter((a) => a.id >= e.id);
    if (this.range.from && this.range.from.id < e.id) delete this.range.from;
    this.refresh();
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


  /** Show a short message in the viewer (plain text). */
  showMessage(text: string, ms?: number): void { this.toast(esc(text), { ms }); }

  private toast(html: string, opts: { undo?: () => void; ms?: number; err?: boolean } = {}) {
    if (this.ui?.toast) {
      // the host shows it (one live region in the host app): plain text, the Undo action is passed along
      const text = htmlText(html);
      // `false`: the host declined this one (e.g. its toast has no Undo button) – the viewer's own toast shows it
      try { if (this.ui.toast(text, { kind: opts.err ? 'error' : 'info', ...(opts.undo ? { undo: opts.undo } : {}), ...(opts.ms ? { ms: opts.ms } : {}) }) !== false) return; } catch { /* the viewer's own toast */ }
    }
    const t = this.els.toast;
    t.innerHTML = html + (opts.undo ? ` <button class="lnk" data-undo title="${esc(this.i18n.t('toast.undoTitle'))}">${esc(this.i18n.t('common.undo'))}</button>` : '');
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
      const t = this.i18n;
      const words: Record<string, string> = { connecting: t.t('announce.connecting'), open: t.t('announce.connected'), error: t.t('announce.error', { detail: this.sourceDetail }), closed: t.t('announce.disconnected') };
      if (sig.conn || conn !== 'closed') if (words[conn]) this.announce(words[conn]);
      sig.conn = conn;
    }
    const loading = this.loading != null;
    if (loading !== sig.loading) { this.announce(loading ? this.i18n.t('announce.loading') : this.i18n.t('announce.loaded', { count: this.result?.total ?? 0 }), 300); sig.loading = loading; }
    const dropped = s.dropped > 0;
    if (dropped !== sig.dropped) { if (dropped) this.announce(this.i18n.t('announce.limitReached', { limit: s.maxLines })); sig.dropped = dropped; }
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

  /**
   * Clear the log; Undo in the toast puts the lines (and their bookmarks) back. With `onClear` the host decides
   * (after a confirmation, without Undo).
   */
  private async clearWithUndo() {
    const removed = this.store.entries.slice();
    if (!removed.length) { this.clear(); return; }
    const t = this.i18n;
    if (this.hostDecides('clear')) {
      const hook = this.onClear!, n = removed.length;
      await this.runHostHook('clear', [t.t('clear.confirmTitle'), t.t('clear.confirmText', { count: n }), t.t('clear.confirmButton')],
        () => hook(n), () => { this.clear(); this.toast(t.html('clear.done', { count: n })); }, t.t('clear.kept'), (message) => t.t('clear.failed', { message }));
      return;
    }
    const marks = this.marksSnapshot();
    this.clear();
    this.toast(t.html('clear.done', { count: removed.length }), { undo: () => { this.store.restore(removed); this.restoreMarks(marks); this.refresh(); this.toast(t.html('clear.restored')); } });
  }

  private clearBookmarks() {
    const marks = this.marksSnapshot();
    const n = this.bookmarks.size;
    this.bookmarks.clear(); this.notes.clear(); this.bookmarksChanged();
    this.toast(this.i18n.html('toast.bookmarksRemoved', { count: n, notes: marks.notes.size }), { undo: () => this.restoreMarks({ ...marks, anchors: [], range: {}, buffer: [] }) });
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
    const t = this.i18n;
    return {
      label: field ? t.t('menu.display.field') : t.t('menu.display.all'), submenu: [
        opt('append', t.t('menu.display.append')),
        opt('replace', t.t('menu.display.replace')),
        opt('prefix', t.t('menu.display.prefix')),
        opt('raw', t.t('menu.display.raw')),
        { sep: true },
        { label: field ? t.t('menu.display.configured') : t.t('menu.display.configuredAll'), checked: !cur, action: () => this.setDisplayMode(field, undefined) },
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
      const i18n = this.i18n;
      if (tr) items.push({ label: i18n.t('menu.open'), hint: i18n.t('menu.hint.click'), action: () => tr.click() }, { label: i18n.t('menu.copyRow'), action: () => this.copy(tr.innerText.replace(/\t/g, '  ').trim(), i18n.t('copied.row')) });
      if (text) items.push({ label: i18n.t('menu.copySelection'), hint: 'Ctrl+C', action: () => this.copy(text, i18n.t('copied.selection')) });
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
    const sec = at('[data-sec]') ?? at('.facet')?.querySelector<HTMLElement>('[data-sec]');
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
    if (this.els.toast.contains(t)) return { items: [...(this.toastUndo ? [{ label: this.i18n.t('common.undo'), hint: 'Ctrl+Z', action: () => this.runUndo() }] : []), { label: this.i18n.t('menu.dismiss'), action: () => this.els.toast.classList.remove('on', 'act') }] };
    return { items: sel(this.actionsMenu()) };
  }

  /** Cut / Copy / Paste / Select all, plus items for the search box and the facet filter fields. */
  private textMenu(el: HTMLInputElement | HTMLTextAreaElement): MenuItem[] {
    const items = textFieldMenu(el, (text) => { void copyText(text, this.els.root); }, (msg) => this.toast(esc(msg), { ms: 5000 }), this.i18n);
    if (el === this.els.q) return [...items, { sep: true }, ...this.searchMenu()];
    if (el.dataset.fq) {
      const f = el.dataset.fq;
      return [...items, { sep: true }, { label: this.i18n.t('menu.clearFilterField'), disabled: !el.value, action: () => { this.facetQ[f] = ''; this.renderFacets(); } }];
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
    this.sugg = { items: items.map((x) => [x, 0]), index: -1, field: '', from: 0, to: input.value.length, head: this.i18n.t('search.recent'), recent: true };
    this.drawSuggest();
    return true;
  }

  /** Search options: clear, toggles, recent searches, syntax help. */
  private searchMenu(): MenuItem[] {
    const s = this.search as unknown as Record<string, boolean>;
    const toggle = (k: 'caseSensitive' | 'wholeWord' | 'regex', label: string): MenuItem => ({ label, checked: !!s[k], action: () => { s[k] = !s[k]; this.syncToggles(); this.refresh(); } });
    const recent = this.recentQueries.filter((q) => q !== this.search.query);
    const t = this.i18n;
    return [
      { heading: t.t('menu.search.heading') },
      { label: t.t('empty.clearSearch'), disabled: !this.search.query, action: () => this.setSearch('') },
      {
        label: t.t('search.recent'), disabled: !recent.length, hint: recent.length ? t.n(recent.length) : t.t('menu.search.noneYet'),
        submenu: [...recent.map((q) => ({ label: short(q, 50), action: () => this.setSearch(q) })), { sep: true }, { label: t.t('menu.search.forget'), action: () => { this.recentQueries = []; this.stateChanged(); } }],
      },
      { label: t.t('menu.search.onlyMatches'), checked: this.onlyMatches, action: () => { this.onlyMatches = !this.onlyMatches; this.syncToggles(); this.refresh(); } },
      toggle('caseSensitive', t.t('search.matchCase')), toggle('wholeWord', t.t('search.wholeWord')), toggle('regex', t.t('search.regex')),
      { label: t.t('menu.search.syntax'), checked: this.querySyntax, action: () => { this.querySyntax = !this.querySyntax; this.refresh(); } },
      { label: t.t('menu.search.syntaxHelp'), action: () => this.showQueryHelp() },
    ];
  }

  private showQueryHelp() {
    const t = this.i18n;
    const rows: [string, string][] = [
      ['timeout', t.t('querySyntax.freeText')], ['"queue full"', t.t('querySyntax.phrase')], ['level:error,warn', t.t('querySyntax.oneOf')],
      ['-module:mqtt', t.t('querySyntax.excludeValue')], ['-"queue full"', t.t('querySyntax.excludeText')], ['thread:worker-*', t.t('querySyntax.wildcards')], ['file:/client\\.c$/', t.t('querySyntax.regex')],
      ['status:>=500', t.t('querySyntax.numbers')], ['level:>=warn', t.t('querySyntax.level')], ['time:>09:12:30', t.t('querySyntax.time')], ['a OR b', t.t('querySyntax.or')], ['( … ) · -( … )', t.t('querySyntax.group')],
    ];
    this.dialogs.show(t.t('querySyntax.title'), `<div class="help">${rows.map(([k, v]) => `<kbd>${esc(k)}</kbd><span>${esc(v)}</span>`).join('')}</div><p class="hint">${t.html('querySyntax.hint')}</p>`);
    this.dialogs.el.querySelector<HTMLElement>('.foot [data-dlg-close]')?.focus();
  }

  /** Items for text selected in a line, the details or anywhere else. */
  private selectionItems(text: string): MenuItem[] {
    const t = this.i18n;
    return [{ heading: t.t('menu.sel.heading', { text: short(text, 30) }) },
      { label: t.t('menu.copySelection'), hint: 'Ctrl+C', action: () => this.copy(text, t.t('copied.selection')) },
      { label: t.t('menu.sel.search'), hint: t.t('menu.hint.addsToSearch'), action: () => this.searchFor(text) },
      { label: t.t('menu.sel.only'), action: () => this.searchFor(text, { onlyMatches: true }) },
      { label: t.t('menu.sel.hide'), action: () => { this.excludeText.push(text); this.refresh(); } },
      ...this.when('watches', [{ label: t.t('menu.sel.watch'), action: () => this.editWatch(undefined, { name: short(text, 24), regex: text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }) }]),
      this.colorMenu(t.t('menu.sel.mark'), this.marks.find((m) => !m.field && m.value === text)?.color, (c) => (c ? this.addMark(undefined, text, c) : this.removeMark(undefined, text)), t.t('menu.removeMark'))];
  }

  /** Actions for one value of a line (table cell, line details). */
  private valueItems(e: LogEntry, field: string, value: string, location = false): MenuItem[] {
    const shown = this.store.display(e, field, value, this.modeOf(field));
    const mark = this.marks.find((m) => m.field === field && m.value === value);
    const t = this.i18n;
    return [
      { label: t.t('menu.value.filter'), hint: t.t('menu.hint.altClick'), action: () => this.onlyValue(field, value) },
      { label: t.t('menu.value.exclude'), action: () => this.excludeValue(field, value) },
      { label: t.t('menu.value.search'), hint: t.t('menu.hint.addsToSearch'), action: () => this.searchFor(value) },
      ...(this.search.query ? [{ label: t.t('menu.value.searchOnly'), hint: t.t('menu.hint.replacesSearch'), action: () => this.searchFor(value, { replace: true }) }] : []),
      { label: t.t('menu.value.copy'), action: () => this.copy(value, t.t('copied.value')) },
      ...(shown !== value ? [{ label: t.t('menu.value.copyShown'), action: () => this.copy(shown, t.t('copied.text')) }] : []),
      this.displayMenu(field),
      ...(this.has('charts') && field !== 'msg' && /^-?\d+(?:[.,]\d+)?\s*\S{0,3}$/.test(value) ? [{ label: t.t('menu.value.chart', { field: this.fieldLabel(field) }), action: () => this.editMetric(undefined, { name: field, field, regex: '(-?\\d+(?:[.,]\\d+)?)', by: this.defaultSplit() }) }] : []),
      ...this.when('watches', [{ label: t.t('menu.value.watch'), action: () => this.editWatch(undefined, { name: `${this.fieldLabel(field)}=${short(shown, 18)}`, field, regex: `^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$` }) }]),
      this.colorMenu(t.t('menu.value.mark'), mark?.color, (c) => (c ? this.addMark(field, value, c) : this.removeMark(field, value)), t.t('menu.removeMark')),
      { label: t.t('menu.value.colourRule'), action: () => this.editHighlight(undefined, { name: `${this.fieldLabel(field)}=${short(shown, 18)}`, field, regex: `^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$` }) },
      ...(location && e.fields.file ? [{ label: t.t('menu.value.openSource'), hint: t.t('menu.hint.doubleClick'), action: () => this.openSource(e) }] : []),
    ];
  }

  /** Blank table area and the “no line matches” box. */
  private tableMenu(): MenuItem[] {
    const empty = !this.store.entries.length, t = this.i18n;
    return [
      { heading: empty ? t.t('menu.table.noLog') : t.t('menu.table.heading') },
      ...this.when('openFiles', [{ label: t.t('empty.open'), hint: t.t('menu.hint.orDrop'), action: () => this.pickFiles() }]),
      ...(empty ? [] : [
        { label: t.t('empty.clearSearch'), disabled: !this.search.query, action: () => this.setSearch('') },
        { label: t.t('chip.clear'), disabled: !this.hasFilters(), action: () => this.clearFiltersUI() },
        { label: t.t('menu.table.toEnd'), hint: 'End', action: () => { this.follow = true; this.syncFollow(); this.toEnd(); } },
        { label: t.t('menu.table.selectAll'), hint: 'Ctrl+A', action: () => { this.selection = new Set((this.result?.view ?? []).map((e) => e.id)); this.renderRows(); this.renderStatus(); } },
      ]),
      { sep: true },
      { label: t.t('menu.table.more', { icon: t.glyph('menu') }), submenu: this.actionsMenu() },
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
    const t = this.i18n;
    const msg = (own: boolean) => t.html(own ? 'toast.itemRemoved' : 'toast.itemHidden', { kind, name });
    if (kind === 'watches') {
      const own = this.store.runtimeWatches.find((x) => x.name === name);
      const notify = this.watchNotify[name];
      if (!own && this.store.isConfigWatch(name)) this.store.setWatchHidden(name, true);
      else { this.store.removeWatch(name); delete this.watchNotify[name]; }
      this.stateChanged();
      this.toast(msg(!!own), { undo: () => { if (own) { this.addWatch(own); if (notify !== undefined) this.watchNotify[name] = notify; } else this.store.setWatchHidden(name, false); this.stateChanged(); } });
      return;
    }
    const list = kind === 'metrics' ? this.runtimeMetrics : this.runtimeMachines;
    const own = (list as { name: string }[]).find((x) => x.name === name);
    if (kind === 'metrics') this.removeMetric(name); else this.removeMachine(name);
    this.toast(msg(!!own), {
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
    const t = this.i18n;
    const collapse: MenuItem = { label: this.collapsed.has(id) ? t.t('menu.section.expand') : t.t('menu.section.collapse'), action: () => this.toggleSection(id) };
    const items: MenuItem[] = [];
    if (id === 'watches') {
      const hidden = this.store.hiddenConfigWatches.length;
      items.push({ heading: t.t('watches.heading') }, { label: t.t('menu.section.addWatch'), action: () => this.editWatch() },
        { label: t.t('menu.section.showHiddenWatches', { count: hidden }), disabled: !hidden, action: () => this.showHidden('watches') });
      const list = this.store.watchStatus();
      if (list.length) items.push({ label: t.t('menu.section.notificationsOff'), disabled: !list.some((w) => this.notifyOf(w)), action: () => { for (const w of list) this.watchNotify[w.name] = false; this.renderWatches(); this.stateChanged(); } });
    } else if (id === 'charts') {
      items.push({ heading: t.t('charts.heading') }, ...this.panelItems('metrics'));
    } else if (id === 'states') {
      items.push({ heading: t.t('machines.heading') }, ...this.panelItems('stateMachines'));
    } else if (id === 'bookmarks') {
      items.push({ heading: t.t('bookmarks.heading') },
        { label: t.t('menu.bookmarks.next'), hint: 'F2', disabled: !this.bookmarks.size, action: () => this.jumpBookmark(1) },
        { label: t.t('menu.bookmarks.prev'), hint: 'Shift+F2', disabled: !this.bookmarks.size, action: () => this.jumpBookmark(-1) },
        ...this.when('share', [{ label: t.t('menu.bookmarks.export'), action: () => this.showExportDialog('notes') }]));
    } else if (id.startsWith('facet:')) {
      const f = id.slice(6);
      items.push({ heading: this.fieldLabel(f) },
        { label: t.t('menu.facet.all'), action: () => this.setFacetAll(f, 'all') },
        { label: t.t('menu.facet.none'), action: () => this.setFacetAll(f, 'none') },
        { label: t.t('facet.invert'), action: () => this.setFacetAll(f, 'inv') },
        this.displayMenu(f),
        ...(f === 'span' && this.store.spanNames.length ? [{ label: t.t('menu.facet.spans'), action: () => this.showSpans() }] : []));
    }
    items.push(collapse, { label: t.t('menu.section.collapseAll'), action: () => this.collapseAll(true) }, { label: t.t('menu.section.expandAll'), action: () => this.collapseAll(false) });
    if (id === 'bookmarks') items.push({ sep: true }, { label: t.t('menu.bookmarks.clear', { count: this.bookmarks.size }), disabled: !this.bookmarks.size, action: () => this.clearBookmarks() });
    return items;
  }

  private collapseAll(on: boolean) {
    for (const h of this.shadow.querySelectorAll<HTMLElement>('aside [data-sec]')) if (this.collapsed.has(h.dataset.sec!) !== on) { if (on) this.collapsed.add(h.dataset.sec!); else this.collapsed.delete(h.dataset.sec!); }
    this.lastFacetHtml = '';
    this.renderWatches(); this.renderMetricList(); this.renderMachineList(); this.renderBookmarks(); this.renderFacets();
    this.stateChanged();
  }

  /** Sidebar head, resize handle, tab: position and visibility. */
  private sidebarMenu(): MenuItem[] {
    const t = this.i18n;
    return [
      { heading: t.t('menu.sidebar.heading') },
      { label: t.t('toolbar.showSidebar'), checked: !this.sideHidden, action: () => { this.sideHidden = !this.sideHidden; this.applyLayout(); this.renderTimeline(); this.stateChanged(); } },
      { label: this.sideRight ? t.t('menu.sidebar.left') : t.t('menu.sidebar.right'), action: () => { this.sideRight = !this.sideRight; this.applyLayout(); this.stateChanged(); } },
      { label: t.t('menu.sidebar.defaultWidth'), disabled: this.sideWidth === 290, action: () => { this.sideWidth = 290; this.applyLayout(); this.renderTimeline(); this.stateChanged(); } },
      { label: t.t('side.showUnparsed'), checked: this.showUnparsed, action: () => { this.showUnparsed = !this.showUnparsed; this.shadow.querySelector<HTMLInputElement>('[data-k="unparsed"]')!.checked = this.showUnparsed; this.refresh(); } },
      { sep: true },
      { label: t.t('menu.section.collapseAll'), action: () => this.collapseAll(true) },
      { label: t.t('menu.section.expandAll'), action: () => this.collapseAll(false) },
      { label: t.t('chip.clear'), disabled: !this.hasFilters(), action: () => this.clearFiltersUI() },
    ];
  }

  private formatsBoxMenu(): MenuItem[] {
    const box = this.els.fmtBox as HTMLDetailsElement, t = this.i18n;
    return [
      { heading: t.t('formats.heading') },
      ...this.when('formatStudio', [{ label: t.t('formats.new'), action: () => this.formatStudio() }]),
      ...(this.has('formatStudio') && this.result?.unparsed ? [{ label: t.t('menu.formats.fromUnparsed', { count: this.result.unparsed }), action: () => this.formatStudio(this.unparsedLines()) }] : []),
      { label: box.open ? t.t('menu.formats.collapse') : t.t('menu.formats.expand'), action: () => { box.open = !box.open; } },
    ];
  }

  private bookmarkMenu(e: LogEntry): MenuItem[] {
    const note = this.notes.get(e.id), t = this.i18n;
    return [
      { heading: t.t('menu.bookmark.heading', { line: e.line + 1 }) },
      { label: t.t('menu.bookmark.goTo'), hint: 'Enter', action: () => this.revealLine(e.line) },
      { label: note ? t.t('menu.note.edit') : t.t('menu.note.add'), hint: 'N', action: () => void this.editNote(e) },
      this.colorMenu(t.t('common.colour'), this.bookmarks.get(e.id), (c) => this.setBookmark([e], c), t.t('menu.bookmark.remove')),
      { label: t.t('menu.copyLine'), action: () => this.copy(e.raw, t.t('copied.line')) },
      ...(note ? [{ label: t.t('menu.note.copy'), action: () => this.copy(note, t.t('copied.note')) }] : []),
      ...this.when('share', [{ label: t.t('menu.bookmarks.export'), action: () => this.showExportDialog('notes') }]),
      { sep: true },
      ...(note ? [{ label: t.t('menu.note.remove'), action: () => this.setNote(e, null) }] : []),
      { label: t.t('menu.bookmark.remove'), hint: 'M', action: () => this.setBookmark([e], null) },
      { label: t.t('menu.bookmarks.clear', { count: this.bookmarks.size }), action: () => this.clearBookmarks() },
    ];
  }

  /** Watch in the sidebar or the status bar. */
  private watchMenu(w: WatchDefinition, def: WatchDefinition): MenuItem[] {
    const cfg = this.store.isConfigWatch(def.name) && !this.store.runtimeWatches.some((x) => x.name === def.name);
    const t = this.i18n;
    return this.itemMenu('watches', def, () => this.watchAction(w, 'edit'), () => this.watchAction(w, 'del'), cfg, [
      { label: t.t('watches.nextHit'), hint: 'H', action: () => this.watchAction(w, 'next') },
      { label: t.t('watches.prevHit'), hint: 'Shift+H', action: () => this.watchAction(w, 'prev') },
      { label: t.t('watches.only'), action: () => this.watchAction(w, 'only') },
      { label: t.t('menu.watch.notifications'), checked: !!this.notifyOf(w), action: () => this.watchAction(w, 'bell') },
      { sep: true },
    ], [{ label: t.t('menu.addWatch'), action: () => this.editWatch() }, ...(this.store.hiddenConfigWatches.length ? [{ label: t.t('menu.section.showHiddenWatches', { count: this.store.hiddenConfigWatches.length }), action: () => this.showHidden('watches') }] : [])]);
  }

  /** Timeline: jump, zoom, focus the time slice under the pointer. */
  private timelineMenu(clientX: number): MenuItem[] {
    const b = this.timeline.at(clientX);
    const t = this.i18n;
    const items: MenuItem[] = [{ heading: b ? t.t('menu.timeline.headingAt', { time: this.formatKey(b.t) }) : t.t('menu.timeline.heading') }];
    if (b) {
      items.push({ label: t.t('menu.timeline.jump'), hint: t.t('menu.hint.click'), disabled: b.first < 0, action: () => this.jumpToId(this.result?.view[b.first]?.id ?? null) },
        { label: t.t('menu.timeline.focus'), action: () => this.setTimeRange(b.from, b.to) });
    }
    items.push(...this.zoomItems(b?.t), { sep: true }, ...this.when('timeline', [{ label: t.t('menu.timeline.show'), checked: this.showTimeline, action: () => { this.showTimeline = !this.showTimeline; this.renderTimeline(); this.stateChanged(); } }]));
    return items;
  }

  /** Zoom in / out around a time, show everything, clear the time range. */
  private zoomItems(t?: number | null): MenuItem[] {
    const r = this.zoom ?? { from: this.fullRange.min, to: this.fullRange.max };
    const mid = t ?? (r.from + r.to) / 2, i18n = this.i18n;
    return [
      { label: t != null ? i18n.t('menu.zoom.inHere') : i18n.t('menu.zoom.in'), hint: i18n.t('menu.hint.ctrlWheel'), action: () => this.zoomBy(0.5, mid) },
      { label: i18n.t('zoom.outTitle'), disabled: !this.zoom, action: () => this.zoomBy(2, mid) },
      { label: i18n.t('menu.zoom.reset'), hint: i18n.t('menu.hint.dblClick'), disabled: !this.zoom, action: () => this.setZoom(null) },
      ...(this.timeRange.from !== undefined ? [{ label: this.timeMode === 'dim' ? i18n.t('menu.zoom.hideOutside') : i18n.t('menu.zoom.dimOutside'), action: () => { this.timeMode = this.timeMode === 'dim' ? 'hide' : 'dim'; this.scrollToRange = true; this.refresh(); } }] : []),
    ];
  }

  /** Add / show hidden / show-hide all for charts or state machines. */
  private panelItems(kind: 'metrics' | 'stateMachines'): MenuItem[] {
    const t = this.i18n;
    if (kind === 'metrics') {
      return [
        ...this.when('charts', [{ label: t.t('menu.panels.addChart'), action: () => this.editMetric(undefined, { by: this.defaultSplit() }) }]),
        { label: t.t('menu.panels.showHiddenCharts', { count: this.hiddenMetrics.size }), disabled: !this.hiddenMetrics.size, action: () => this.showHidden('metrics') },
        { label: t.t('menu.panels.showCharts'), checked: this.showCharts && this.metrics().length > 0, disabled: !this.metrics().length, action: () => { this.showCharts = !this.showCharts; this.renderCharts(); this.stateChanged(); } },
      ];
    }
    return [
      ...this.when('stateMachines', [{ label: t.t('menu.panels.addMachine'), action: () => this.editMachine(undefined, { key: this.defaultSplit() }) }]),
      { label: t.t('menu.panels.showHiddenMachines', { count: this.hiddenMachines.size }), disabled: !this.hiddenMachines.size, action: () => this.showHidden('stateMachines') },
      { label: t.t('menu.panels.showMachines'), checked: this.showStates && this.machines().length > 0, disabled: !this.machines().length, action: () => { this.showStates = !this.showStates; this.renderCharts(); this.stateChanged(); } },
    ];
  }

  /** Zoom bar, the gap between charts and the resize handle below them. */
  private panelsMenu(): MenuItem[] {
    const t = this.i18n;
    return [
      { heading: t.t('menu.panels.heading') }, ...this.zoomItems(), { sep: true },
      ...this.panelItems('metrics'), ...this.panelItems('stateMachines'),
      ...this.when('timeline', [{ label: t.t('menu.timeline.show'), checked: this.showTimeline, action: () => { this.showTimeline = !this.showTimeline; this.renderTimeline(); this.stateChanged(); } }]),
      { label: t.t('menu.panels.autoHeight'), disabled: this.panelsHeight === undefined, action: () => { this.panelsHeight = undefined; this.applyPanelsHeight(); this.renderCharts(); this.stateChanged(); } },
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
    const file = this.saveFile(), t = this.i18n, cg = t.glyph('chart');
    const items: MenuItem[] = [{ heading: `${cg ? `${cg} ` : ''}${hit.name}${hit.t != null ? ` · ${this.formatKey(hit.t)}` : ''}` }];
    if (hit.t != null) items.push({ label: t.t('menu.chartPanel.nearest'), hint: t.t('menu.hint.click'), disabled: hit.nearest == null, action: () => this.jumpToId(hit.nearest) });
    items.push(...this.zoomItems(hit.t), { sep: true });
    for (const d of defs) {
      const name = one ? '' : short(d.name, 20);
      items.push({ label: own.has(d.name) ? t.t('menu.chartPanel.edit', { name }) : t.t('menu.chartPanel.editOwn', { name }), action: () => this.editMetric(d) },
        { label: t.t('menu.chartPanel.copyJson', { name }), hint: 'metrics', action: () => void this.copyItem('metrics', d) },
        ...(file ? [{ label: t.t('menu.chartPanel.saveTo', { name, file }), hint: t.t('menu.item.teamHint'), action: () => this.saveItemToConfig('metrics', d) }] : []));
    }
    items.push(...this.panelItems('metrics'), { sep: true });
    for (const d of defs) { const name = one ? '' : short(d.name, 20); items.push({ label: own.has(d.name) ? t.t('menu.chartPanel.remove', { name }) : t.t('menu.chartPanel.hide', { name }), action: () => this.removeItemUI('metrics', d.name) }); }
    return items;
  }

  private machinePanelMenu(hit: { name: string; violations: number; t: number | null; key: string | null; state: string | null; nearest: number | null }): MenuItem[] {
    const def = this.machines().find((m) => m.name === hit.name);
    const own = this.runtimeMachines.some((m) => m.name === hit.name);
    const file = this.saveFile();
    const where = hit.state ? ` · ${hit.key ? `${short(hit.key, 16)}: ` : ''}${short(hit.state, 16)}` : '';
    const t = this.i18n, sg = t.glyph('stateMachine');
    const items: MenuItem[] = [{ heading: `${sg ? `${sg} ` : ''}${hit.name}${where}` }];
    if (hit.t != null) items.push({ label: t.t('menu.machinePanel.began'), hint: t.t('menu.hint.click'), disabled: hit.nearest == null, action: () => this.jumpToId(hit.nearest) });
    if (hit.violations) items.push({ label: t.t('menu.machinePanel.nextViolation', { count: hit.violations }), action: () => this.lanes.nextViolation(hit.name) });
    items.push(...this.zoomItems(hit.t), { sep: true });
    if (def) {
      items.push({ label: own ? t.t('menu.item.edit') : t.t('menu.item.editOwn'), action: () => this.editMachine(def) },
        { label: t.t('item.copyJson'), hint: 'stateMachines', action: () => void this.copyItem('stateMachines', def) },
        ...(file ? [{ label: t.t('item.saveTo', { file }), hint: t.t('menu.item.teamHint'), action: () => this.saveItemToConfig('stateMachines', def) }] : []));
    }
    items.push(...this.panelItems('stateMachines'), { sep: true }, { label: own ? t.t('menu.machinePanel.remove') : t.t('menu.machinePanel.hide'), action: () => this.removeItemUI('stateMachines', hit.name) });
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
        { heading: this.i18n.t('toolbar.follow') },
        { label: this.i18n.t('menu.follow.end'), hint: 'End', checked: this.follow, action: () => this.setFollow(!this.follow) },
        { label: this.i18n.t('menu.follow.top'), hint: 'Home', action: () => this.goTop() },
        ...this.liveItems().slice(1),
      ];
      default: return this.actionsMenu();
    }
  }

  private themeItems(): MenuItem[] {
    return [
      { label: this.i18n.t('menu.theme.auto'), checked: this.themeMode === 'auto', action: () => { this.theme = 'auto'; } },
      { label: this.i18n.t('menu.theme.light'), checked: this.themeMode === 'light', action: () => { this.theme = 'light'; } },
      { label: this.i18n.t('menu.theme.dark'), checked: this.themeMode === 'dark', action: () => { this.theme = 'dark'; } },
    ];
  }

  /** A filter chip: remove it, change it where it is set, clear all. */
  private chipMenu(id: string): MenuItem[] {
    const chip = this.filterList().find(([x]) => x === id);
    const field = /^(inc|exc):/.test(id) ? id.slice(4) : null;
    const i18n = this.i18n;
    const items: MenuItem[] = [{ heading: short(chip?.[1] ?? i18n.t('menu.chip.filter'), 40) }, { label: i18n.t('menu.chip.remove'), action: () => this.removeChip(id) }];
    if (field && this.isFacet(field)) items.push({ label: i18n.t('menu.chip.edit'), action: () => this.revealFacet(field) }, { label: i18n.t('facet.invert'), action: () => this.setFacetAll(field, 'inv') });
    if (id === 'time') items.push({ label: i18n.t('menu.chip.dimmed'), checked: this.timeMode === 'dim', action: () => { this.timeMode = this.timeMode === 'dim' ? 'hide' : 'dim'; this.scrollToRange = true; this.refresh(); } }, ...this.zoomItems().slice(0, 2));
    if (id === 'context') items.push({ label: i18n.t('menu.context.title'), submenu: this.contextMenu() });
    if (id === 'only') items.push({ label: i18n.t('menu.chip.editSearch'), hint: 'Ctrl+F', action: () => this.focusSearch() });
    if (id.startsWith('txt:')) { const t = this.excludeText[+id.slice(4)]; if (t != null) items.push({ label: i18n.t('menu.chip.searchInstead'), action: () => { this.excludeText.splice(+id.slice(4), 1); this.setSearch(t); } }); }
    return [...items, { sep: true }, ...this.chipsMenu()];
  }

  private chipsMenu(): MenuItem[] {
    return [
      { label: this.i18n.t('chip.clear'), disabled: !this.hasFilters(), action: () => this.clearFiltersUI() },
      { label: this.i18n.t('menu.chip.reset'), action: () => this.clearFiltersUI(true) },
      ...this.when('views', [{ label: this.i18n.t('menu.views.saveAs'), action: () => this.openMenu(this.viewsMenu(), this.menuAnchor(this.els.viewBtn)) }]),
    ];
  }

  /** Open the sidebar at the facet of `field`. */
  private revealFacet(field: string) {
    if (this.sideHidden) { this.sideHidden = false; this.applyLayout(); this.renderTimeline(); this.stateChanged(); }
    if (this.els.root.classList.contains('narrow')) { this.els.root.classList.add('side-open'); this.syncSideBtn(); }
    if (this.collapsed.has(`facet:${field}`)) this.toggleSection(`facet:${field}`);
    requestAnimationFrame(() => {
      const h = this.els.facets.querySelector<HTMLElement>(`[data-sec="facet:${CSS.escape(field)}"]`);
      h?.scrollIntoView({ block: 'start' });
      h?.parentElement?.querySelector<HTMLElement>('input, li[data-f] input')?.focus({ preventScroll: true });
    });
  }

  /** Line details: fields, raw text, JSON tree, note, header. */
  private dockMenu(t: HTMLElement): MenuItem[] {
    const e = this.lastDetail, i18n = this.i18n;
    const dockItems: MenuItem[] = [
      { heading: i18n.t('dock.title') },
      { label: this.dockFolded() ? i18n.t('dock.expand') : i18n.t('dock.collapse'), hint: i18n.t('menu.hint.dblClickHeader'), action: () => this.toggleDock() },
      { label: i18n.t('menu.dock.defaultHeight'), disabled: this.dockHeight === 220, action: () => { this.dockHeight = 220; this.applyLayout(); this.stateChanged(); } },
      { label: i18n.t('menu.dock.hide'), action: () => { this.dockClosedByUser = true; this.detail = 'none'; this.stateChanged(); } },
    ];
    if (!e || !this.els.detail.contains(t) || t.closest('.empty')) {
      return e ? [...this.lineItems(e), { sep: true }, ...dockItems] : dockItems;
    }
    const jp = t.closest<HTMLElement>('[data-jp]');
    if (jp) return [...this.jsonNodeItems(e, jp), { sep: true }, ...this.lineItems(e)];
    if (t.closest('.notebox')) {
      const note = this.notes.get(e.id) ?? '';
      return [{ heading: i18n.t('menu.note.heading') }, { label: i18n.t('menu.note.edit'), hint: 'N', action: () => void this.editNote(e) }, { label: i18n.t('menu.note.copy'), action: () => this.copy(note, i18n.t('copied.note')) }, { sep: true }, { label: i18n.t('menu.note.remove'), action: () => this.setNote(e, null) }];
    }
    const tr = t.closest<HTMLElement>('tr');
    const f = tr?.dataset.df;
    if (f && e.fields[f] != null) {
      const v = e.fields[f];
      const col = this.columnsAll().find((c) => c.field === f);
      const hiddenCol = col && !this.columns().includes(col);
      return [{ heading: `${this.fieldLabel(f)}: ${short(this.store.display(e, f, v), 28)}` }, ...this.valueItems(e, f, v, f === 'file'),
        { label: i18n.t('menu.dock.copyFieldName'), action: () => this.copy(f, i18n.t('copied.fieldName')) },
        ...(hiddenCol ? [{ label: i18n.t('menu.dock.showColumn', { name: col.label ?? f }), action: () => { this.takeColumns(); this.hiddenColumns.delete(this.colKey(col)); if (this.autoHidden(col)) this.shownColumns.add(this.colKey(col)); this.renderHeader(); this.renderRows(); this.stateChanged(); } }] : []),
        { sep: true }, ...this.lineItems(e)];
    }
    if (tr) return [{ label: i18n.t('menu.dock.copyRow'), action: () => this.copy(tr.innerText.replace(/\t/g, ': ').trim(), i18n.t('copied.row')) }, { sep: true }, ...this.lineItems(e)];
    return [...this.lineItems(e), { sep: true }, ...dockItems];
  }

  /** The line shown in the details: copy, note, show it in the table. */
  private lineItems(e: LogEntry): MenuItem[] {
    const t = this.i18n;
    return [
      { heading: t.t('menu.line.heading', { line: e.line + 1 }) },
      { label: t.t('menu.line.copyRaw'), action: () => this.copy(e.raw, t.t('copied.line')) },
      { label: t.t('item.copyJson'), action: () => this.copy(this.asJson([e]), t.t('copied.lineJson')) },
      { label: t.t('menu.line.showInTable'), action: () => this.revealLine(e.line) },
      ...this.when('bookmarks', [{ label: this.notes.has(e.id) ? t.t('menu.note.edit') : t.t('menu.note.add'), hint: 'N', action: () => void this.editNote(e) }]),
      ...this.when('bookmarks', [this.colorMenu(t.t('menu.bookmark.title'), this.bookmarks.get(e.id), (c) => this.setBookmark([e], c), t.t('menu.bookmark.remove'), 'M')]),
      ...(e.fields.file ? [{ label: t.t('menu.value.openSource'), action: () => this.openSource(e) }] : []),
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
    const t = this.i18n;
    const items: MenuItem[] = [{ heading: path || 'JSON' },
      { label: t.t('menu.json.copyPath'), disabled: !path, action: () => this.copy(path, t.t('copied.path')) },
      ...(field ? [] : [{ label: isObj ? t.t('menu.json.copySubtree') : t.t('menu.value.copy'), action: () => this.copy(isObj ? JSON.stringify(v, null, 2) : String(v), isObj ? t.t('copied.json') : t.t('copied.value')) }])];
    if (field) items.push({ sep: true }, ...this.valueItems(e, field, e.fields[field]));
    else if (path && !isObj) items.push({ label: t.t('menu.value.search'), action: () => this.setSearch(String(v)) });
    if (details) {
      items.push({ sep: true },
        { label: t.t('menu.json.expandAll'), action: () => { details.open = true; details.querySelectorAll('details').forEach((d) => { d.open = true; }); } },
        { label: t.t('dock.collapse'), action: () => { details.open = false; } });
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
      const o = off.dataset.toff!, i18n = this.i18n;
      return [{ heading: i18n.t('menu.clock.heading', { origin: o || i18n.t('table.thisLog') }) },
        { label: i18n.t('menu.clock.set'), action: () => { void this.askTimeOffset(o); } },
        { label: i18n.t('menu.clock.reset'), disabled: !(o in this.store.runtimeTimeOffsets), action: () => this.applyTimeOffset(o, null) }];
    }
    const i18n = this.i18n;
    return [
      { heading: i18n.t('menu.status.heading') },
      ...(this.stopSource || this.paused ? [{ label: this.paused ? i18n.t('menu.live.resumeBuffered', { count: this.pausedBuffer.length }) : i18n.t('menu.live.pause'), hint: 'P', action: () => this.setPaused(!this.paused) }] : []),
      { label: i18n.t('menu.follow.end'), hint: 'End', checked: this.follow, action: () => { this.follow = !this.follow; this.syncFollow(); if (this.follow) this.toEnd(); } },
      { label: i18n.t('menu.status.detailsPanel'), checked: this.detailMode === 'panel', action: () => { this.dockClosedByUser = this.detailMode === 'panel'; this.detail = this.detailMode === 'panel' ? 'none' : 'panel'; if (this.lastDetail) this.renderDetail(this.lastDetail); this.stateChanged(); } },
      ...(this.anchors.length ? [{ label: i18n.t('menu.status.clearAnchors'), action: () => { this.anchors = []; this.renderRows(); this.renderStatus(); this.stateChanged(); } }] : []),
      { label: i18n.t('menu.status.copy'), action: () => this.copy(this.els.status.innerText.replace(/\s+/g, ' ').trim(), i18n.t('copied.status')) },
    ];
  }

  /** Banners above the toolbar: their buttons as items, copy the text. */
  private bannerMenu(t: HTMLElement): MenuItem[] {
    const bn = t.closest<HTMLElement>('.info-banner, .err-banner');
    if (!bn) return this.actionsMenu();
    const text = bn.querySelector('span')?.innerText ?? bn.innerText;
    const buttons = [...bn.querySelectorAll<HTMLButtonElement>('button[data-bn]')];
    return [...buttons.map((b) => ({ label: b.dataset.bn!.startsWith('close') ? this.i18n.t('menu.banner.hide') : b.innerText.trim(), action: () => b.click() })),
      { label: this.i18n.t('menu.banner.copy'), action: () => this.copy(text.trim(), this.i18n.t('copied.text')) }];
  }

  /** Watch notification card: show the line, edit, mute, close. */
  private noticeMenu(card: HTMLElement): MenuItem[] {
    const name = card.dataset.w!;
    const st = this.store.watchStatus().find((x) => x.name === name);
    const def = st && (this.store.runtimeWatches.find((x) => x.name === name) ?? (this.store.config.watches ?? []).find((x) => x.name === name));
    const btn = (n: string) => card.querySelector<HTMLButtonElement>(`[data-n="${n}"]`);
    const t = this.i18n, bg = t.glyph('bell');
    return [
      { heading: `${bg ? `${bg} ` : ''}${name}` },
      { label: t.t('menu.notice.show'), hint: t.t('menu.hint.click'), action: () => card.querySelector<HTMLElement>('.nb')?.click() },
      ...(st ? [{ label: t.t('watches.only'), action: () => this.showOnlyWatch(st) }] : []),
      ...(def ? [{ label: t.t('menu.notice.edit'), action: () => this.editWatch(def) }] : []),
      { sep: true },
      { label: t.t('menu.notice.mute'), action: () => btn('mute')?.click() },
      { label: t.t('menu.notice.close'), action: () => btn('close')?.click() },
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
    const n = targets.length, t = this.i18n;
    const text = this.selectedText();

    if (text) {
      const [head, copy, search, ...more] = this.selectionItems(text);
      items.push(head, copy, search, { label: t.t('menu.row.moreSelection'), submenu: more }, { sep: true });
    }

    // the clicked value
    const field = col?.render === 'location' ? 'file' : col?.field;
    const value = field ? e.fields[field] : undefined;
    if (!e.unparsed && col && col.render !== 'time' && field && value != null && field !== 'msg') {
      const shown = this.store.display(e, field, value, this.modeOf(field));
      const [only, exclude, ...more] = this.valueItems(e, field, value, false);
      items.push({ heading: `${this.fieldLabel(field)}: ${short(shown, 28)}` }, only, exclude);
      if (col.render === 'location' && e.fields.file) items.push({ label: t.t('menu.value.openSource'), hint: t.t('menu.hint.doubleClick'), action: () => this.openSource(e) });
      items.push({ label: t.t('menu.row.moreValue'), submenu: more }, { sep: true });
    } else if (!e.unparsed && field === 'msg' && value) {
      items.push({ heading: t.t('menu.msg.heading') },
        { label: t.t('menu.msg.onlySimilar'), hint: t.t('menu.hint.pattern'), action: () => { this.included.pattern = new Set([this.store.value(e, 'pattern')!]); this.refresh(); } },
        { label: t.t('menu.msg.hideSimilar'), hint: t.t('menu.hint.pattern'), action: () => this.excludeValue('pattern', this.store.value(e, 'pattern')!) },
        { label: t.t('menu.msg.more'), submenu: [
          { label: t.t('menu.msg.hideExact'), action: () => { this.excludeText.push(value); this.refresh(); } },
          { label: t.t('menu.msg.search'), hint: t.t('menu.hint.addsToSearch'), action: () => this.searchFor(value) },
          { label: t.t('menu.msg.copy'), action: () => this.copy(value, t.t('copied.message')) },
        ] },
        { sep: true });
    } else if (!e.unparsed && col?.render === 'time') {
      // the time column: how times are shown, and anchors (also where the ⚓ handle does not fit)
      const tz = this.timeZone === 'source' ? t.t('menu.view.zoneSource') : this.timeZone === 'utc' ? t.t('zone.utc') : this.timeZone === 'local' ? t.t('menu.view.zoneLocal') : this.timeZone;
      const tf = TIME_FORMATS.some((f) => f.id === this.timeFormat) ? t.text(`timeFormat.${this.timeFormat}`) : this.timeFormat;
      items.push({ heading: t.t('menu.view.time') },
        ...this.when('anchors', [{ label: this.anchors.includes(e) ? t.t('menu.anchor.remove') : t.t('menu.anchor.set'), hint: 'A', action: () => this.toggleAnchor(e) }]),
        ...(this.has('anchors') && this.anchors.length > (this.anchors.includes(e) ? 1 : 0) ? [{ label: t.t('menu.column.removeAnchors', { count: this.anchors.length }), action: () => { this.anchors = []; this.renderRows(); this.renderStatus(); this.renderChips(); this.stateChanged(); } }] : []),
        { label: t.t('menu.column.timeFormat'), hint: tf.toLowerCase(), submenu: this.timeFormatMenu() },
        { label: t.t('zone.title'), hint: tz, submenu: this.timeZoneMenu() },
        ...this.windowItems(e),
        { sep: true });
    } else if (e.unparsed) {
      items.push({ heading: t.t('menu.unparsed.heading') },
        { label: t.t('menu.unparsed.hide'), action: () => { this.excludeText.push(e.raw); this.refresh(); } },
        ...this.when('formatStudio', [{ label: t.t('menu.unparsed.createFormat'), action: () => this.formatStudio(this.unparsedSamples(e)) }]),
        { sep: true });
    }

    // line(s)
    const more: MenuItem[] = [
      ...this.when('charts', [this.chartMenu(e)]),
      ...this.when('stateMachines', [this.stateMenu(e)]),
      ...this.when('anchors', [{ label: this.anchors.includes(e) ? t.t('menu.anchor.remove') : t.t('menu.anchor.set'), hint: t.t('menu.anchor.hint', { icon: t.glyph('anchor') }), disabled: e.unparsed, action: () => this.toggleAnchor(e) }]),
      ...this.windowItems(e),
      ...this.when('clockOffsets', this.clockMenu(e)),
      ...this.when('bookmarks', [...(this.notes.has(e.id) ? [{ label: t.t('menu.note.remove'), action: () => this.setNote(e, null) }] : [])]),
      ...(this.has('formatStudio') && e.format && !e.unparsed && (this.userConfig.formats ?? []).some((f) => f.id === e.format!.id && (f.kind ?? 'regex') === 'regex')
        ? [{ label: t.t('menu.row.editFormat', { name: e.format.name }), action: () => this.formatStudio([e.raw.split('\n')[0], ...this.sampleLines(e.format!.id)], this.userConfig.formats!.find((f) => f.id === e.format!.id)) }] : []),
    ];
    items.push(
      { heading: n > 1 ? t.t('menu.row.headingMany', { count: n }) : t.t('menu.row.heading') },
      { label: t.t('menu.row.copy', { count: n }), hint: 'Ctrl+C', action: () => this.copy(targets.map((x) => x.raw).join('\n'), t.t('copied.lines', { count: n })) },
      { label: t.t('menu.row.copyAs'), submenu: [
        { label: t.t('menu.row.copyShown', { count: n }), action: () => this.copy(this.asShown(targets).trimEnd(), t.t('copied.linesShown', { count: n })) },
        { label: t.t('menu.row.copyJson', { count: n }), action: () => this.copy(this.asJson(targets), t.t('copied.linesJson', { count: n })) },
      ] },
      // several lines selected: save just those (the dialog offers format and redaction)
      ...(n > 1 && targets.every((x) => this.selection.has(x.id)) ? [{ label: t.t('menu.row.exportSelected', { count: n }), action: () => this.showExportDialog('raw', 'selected') }] : []),
      ...this.when('bookmarks', [this.colorMenu(n > 1 ? t.t('menu.row.bookmarkMany', { count: n }) : t.t('menu.bookmark.title'), this.bookmarks.get(e.id), (c) => this.setBookmark(targets, c), t.t('menu.bookmark.remove'), 'M')]),
      ...this.when('bookmarks', [{ label: this.notes.has(e.id) ? t.t('menu.note.edit') : t.t('menu.note.add'), hint: 'N', action: () => this.editNote(e) }]),
      // cut the log at this line – directly here, not only under “More”
      { label: t.t('menu.row.hideBefore'), disabled: this.range.from === e, action: () => { this.range.from = e; this.refresh(); } },
      { label: t.t('menu.row.hideAfter'), disabled: this.range.to === e, action: () => { this.range.to = e; this.follow = false; this.syncFollow(); this.refresh(); } },
      { label: t.t('menu.row.more'), submenu: more },
      { sep: true },
      ...this.logItems(e),
    );
    return items;
  }

  /** The “Log” group of the line and table menus: filters, export, clear. */
  private logItems(e?: LogEntry): MenuItem[] {
    const filtered = this.hasFilters(), t = this.i18n;
    return [
      { heading: t.t('menu.log.heading') },
      ...(filtered && e ? [{ label: t.t('menu.log.inContext'), hint: t.t('menu.hint.clearsFilters'), action: () => this.showInContext(e) }] : []),
      { label: t.t('chip.clear'), disabled: !filtered, hint: filtered ? undefined : t.t('menu.hint.noneSet'), action: () => this.clearFiltersUI() },
      this.exportMenu(),
      ...(e ? [this.clearBeforeItem(e)] : []),
      this.clearItem(this.hostDecides('clear') ? undefined : t.t('menu.hint.undo')),
    ];
  }

  /** “Time window around this line”: ± seconds/minutes as the time range, other filters stay (Undo in the toast). */
  private windowItems(e: LogEntry): MenuItem[] {
    const k = this.store.timeKey(e);
    if (e.unparsed || k == null) return [];
    const t = this.i18n;
    const set = (ms: number, label: string) => {
      const before = { ...this.timeRange }, mode = this.timeMode;
      this.timeMode = 'hide';
      this.setTimeRange(k - ms, k + ms, false);
      const i = this.result?.view.indexOf(e) ?? -1;
      if (i >= 0) this.selectEntry(e);
      this.toast(t.html('toast.timeWindow', { window: label, line: e.line + 1 }), { undo: () => { this.timeMode = mode; if (before.from !== undefined) this.setTimeRange(before.from, before.to!, false); else this.setTimeRange(null, null); } });
    };
    return [{ label: t.t('menu.window.title'), submenu: [
      { label: t.t('menu.window.10s'), action: () => set(10_000, t.t('window.10s')) },
      { label: t.t('menu.window.1m'), action: () => set(60_000, t.t('window.1m')) },
      { label: t.t('menu.window.5m'), action: () => set(300_000, t.t('window.5m')) },
      { label: t.t('menu.window.30m'), action: () => set(1_800_000, t.t('window.30m')) },
    ] }];
  }

  /** Export submenu: the dialog, the common quick exports, the interactive page and the notes summary. */
  private exportMenu(): MenuItem {
    const sel = this.selection.size, t = this.i18n;
    return { label: t.t('menu.export.title'), submenu: [
      { label: t.t('menu.export.dialog'), action: () => this.showExportDialog('raw', sel > 1 ? 'selected' : 'visible') },
      ...(sel > 1 ? [
        { label: t.t('menu.export.selected', { count: sel }), action: () => this.export('raw', 'selected') },
        { label: t.t('menu.export.selectedShown', { count: sel }), action: () => this.export('shown', 'selected') },
        { label: t.t('menu.export.selectedJson', { count: sel }), action: () => this.export('json', 'selected') },
        { sep: true } as MenuItem,
      ] : []),
      { label: t.t('menu.export.all'), action: () => this.export('raw', 'all') },
      { label: t.t('menu.export.visible'), action: () => this.export('raw', 'visible') },
      { label: t.t('menu.export.shown'), action: () => this.export('shown', 'visible') },
      { label: t.t('menu.export.json'), action: () => this.export('json', 'visible') },
      ...(sel === 1 ? [{ label: t.t('menu.export.selected', { count: sel }), action: () => this.export('raw', 'selected') }] : []),
      { sep: true },
      ...this.when('share', [{ label: t.t('menu.export.page'), action: () => void this.exportPage() }]),
      ...this.when('share', [{ label: t.t('menu.export.notes'), action: () => this.exportNotes() }]),
    ] };
  }

  /** Time key of the line to align a source with: the selected line of another source, or the time a split pane synced to. */
  private alignReference(e: LogEntry): { key: number; what: string } | null {
    const o = e.fields.origin ?? '';
    const sel = this.alignFrom;
    if (sel && sel !== e && (sel.fields.origin ?? '') !== o) {
      const k = this.store.timeKey(sel);
      if (k != null) return { key: k, what: this.i18n.t('align.selectedOf', { origin: sel.fields.origin ?? this.i18n.t('align.theLog') }) };
    }
    if (this.syncKey != null) return { key: this.syncKey, what: this.i18n.t('align.otherPane') };
    return null;
  }

  /** Right-click on a line: align its source's clock with another source, or set the offset by hand. */
  private clockMenu(e: LogEntry): MenuItem[] {
    if (e.unparsed || this.store.timeKey(e) == null) return [];
    const o = e.fields.origin ?? '';
    const cur = this.store.timeOffset(o);
    if (this.store.origins.size < 2 && this.syncKey == null && !cur) return [];
    const t = this.i18n;
    const name = o || t.t('table.thisLog');
    const ref = this.alignReference(e);
    const items: MenuItem[] = [];
    if (ref) {
      const next = cur + (ref.key - this.store.timeKey(e)!);
      items.push({ label: t.t('menu.clock.alignOffset', { name: short(name, 24), offset: formatOffset(next) }), action: () => this.applyTimeOffset(o, next, t.t('align.with', { what: ref.what })) });
    } else items.push({ label: t.t('menu.clock.align', { name: short(name, 24) }), disabled: true, hint: t.t('menu.clock.alignHint') });
    items.push({ label: t.t('menu.clock.setOf', { name: short(name, 24) }), hint: cur ? formatOffset(cur) : undefined, action: () => { void this.askTimeOffset(o); } });
    if (o in this.store.runtimeTimeOffsets) items.push({ label: t.t('menu.clock.reset'), hint: (this.store.config.time?.offsets ?? {})[o] != null ? t.t('menu.clock.resetHint') : undefined, action: () => this.applyTimeOffset(o, null) });
    return [{ label: t.t('menu.clock.title'), hint: cur ? formatOffset(cur) : undefined, submenu: items }];
  }

  private async askTimeOffset(origin: string) {
    const cur = this.store.timeOffset(origin);
    const v = await this.dialogs.ask(this.i18n.t('offset.title', { origin: origin || this.i18n.t('table.thisLog') }), this.i18n.t('offset.text', { icon: this.i18n.glyph('clockShift') }), cur ? formatOffset(cur).replace('−', '-').replace(/ /g, '') : '');
    if (v == null) return;
    const ms = v.trim() === '' ? 0 : parseDuration(v.replace('−', '-'));
    if (ms == null) { this.toast(this.i18n.html('offset.invalid', { text: v })); return; }
    this.applyTimeOffset(origin, ms);
  }

  private applyTimeOffset(origin: string, ms: number | null, why = '') {
    const before = this.store.runtimeTimeOffsets[origin];
    const sel = this.selected != null ? this.store.entries.find((x) => x.id === this.selected) : undefined;
    this.store.setTimeOffset(origin, ms);
    this.refresh();
    if (sel) this.selectEntry(sel);
    const now = this.store.timeOffset(origin);
    this.toast(this.i18n.html('toast.clockOffset', { origin: origin || this.i18n.t('table.thisLog'), offset: now ? formatOffset(now) : '', why }), {
      undo: () => { this.store.setTimeOffset(origin, before ?? null); this.refresh(); },
    });
  }

  private facetMenu(field: string, value: string): MenuItem[] {
    const fr = this.result?.facets.find((f) => f.field === field);
    const label = fr?.values.find((v) => v.value === value)?.label ?? value;
    const t = this.i18n;
    return [
      { heading: `${this.fieldLabel(field)}: ${short(label, 28)}` },
      { label: t.t('menu.facetValue.only'), hint: t.t('menu.hint.altClick'), action: () => this.onlyValue(field, value) },
      { label: t.t('menu.facetValue.exclude'), action: () => this.excludeValue(field, value) },
      { label: t.t('menu.value.search'), hint: t.t('menu.hint.addsToSearch'), action: () => this.searchFor(value) },
      ...(this.search.query ? [{ label: t.t('menu.value.searchOnly'), hint: t.t('menu.hint.replacesSearch'), action: () => this.searchFor(value, { replace: true }) }] : []),
      { label: t.t('menu.value.copy'), action: () => this.copy(value, t.t('copied.value')) },
      { label: t.t('menu.facetValue.copyName'), disabled: label === value, action: () => this.copy(label, t.t('copied.name')) },
      this.displayMenu(field),
      ...(field === 'span' && this.store.spanNames.includes(value) ? [{ label: t.t('menu.facetValue.spans', { name: short(value, 20) }), action: () => this.showSpans(value) }] : []),
      ...this.when('watches', [{ label: t.t('menu.value.watch'), action: () => this.editWatch(undefined, { name: `${this.fieldLabel(field)}=${short(label, 18)}`, field, regex: `^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$` }) }]),
      ...(this.has('charts') && /^-?\d+(?:[.,]\d+)?\s*\S{0,3}$/.test(value) ? [{ label: t.t('menu.value.chart', { field: this.fieldLabel(field) }), action: () => this.editMetric(undefined, { name: field, field, regex: '(-?\\d+(?:[.,]\\d+)?)', by: this.defaultSplit() }) }] : []),
      { sep: true },
      { heading: this.fieldLabel(field) },
      { label: t.t('menu.facet.all'), action: () => this.setFacetAll(field, 'all') },
      { label: t.t('menu.facet.none'), action: () => this.setFacetAll(field, 'none') },
      { label: t.t('facet.invert'), action: () => this.setFacetAll(field, 'inv') },
      { label: t.t('menu.section.collapse'), action: () => this.toggleSection(`facet:${field}`) },
      { label: t.t('empty.clearAll'), disabled: !this.hasFilters(), action: () => this.clearFiltersUI() },
    ];
  }

  private formatMenu(id: string): MenuItem[] {
    const slot = this.store.compiled.slots.find((s) => s.def.id === id)!, t = this.i18n;
    return [
      { heading: slot.def.name },
      ...(['off', 'plain', 'emoji'] as const).map((v) => ({ label: v === 'off' ? t.t('formats.off') : v === 'plain' ? t.t('menu.format.plain') : t.t('menu.format.emoji'), checked: slot.variant === v, action: () => this.setFormatVariant(id, v) })),
      { sep: true },
      { label: t.t('menu.format.only'), action: () => this.onlyValue('fmt', id) },
      { label: t.t('menu.format.exclude'), action: () => this.excludeValue('fmt', id) },
      ...(slot.custom && this.has('formatStudio') ? [
        { sep: true },
        { label: t.t('menu.format.edit'), disabled: (slot.def.kind ?? 'regex') !== 'regex', action: () => this.formatStudio([...this.sampleLines(id), ...(slot.def.samples ?? [])], this.userConfig.formats?.find((f) => f.id === id) ?? slot.def) },
        { label: t.t('menu.format.delete'), action: () => this.deleteFormat(id) },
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
    this.toast(this.i18n.html('toast.formatDeleted', { name: def.name }), { undo: () => { const l = [...(this.userConfig.formats ?? [])]; l.splice(Math.min(i, l.length), 0, def); apply(l); } });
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
    const t = this.i18n;
    const opts: [BadgeStyle | undefined, string][] = [[undefined, t.t('menu.badge.configured', { style: col.badgeStyle ?? this.store.config.badgeStyle ?? 'auto' })], ['auto', t.t('menu.badge.auto')], ['plain', t.t('menu.badge.plain')], ['outline', t.t('menu.badge.outline')], ['filled', t.t('menu.badge.filled')]];
    return { label: t.t('menu.badge.title'), submenu: opts.map(([s, label]) => ({ label, checked: cur === s, action: () => set(s) })) };
  }

  private columnMenu(col?: ColumnDefinition): MenuItem[] {
    const items: MenuItem[] = [], t = this.i18n;
    if (col) {
      items.push({ label: t.t('menu.column.hide', { name: String(col.label ?? col.field) }), action: () => { this.hideColumn(this.colKey(col)); } });
      items.push({ label: t.t('menu.column.arrange'), submenu: this.columnArrangeItems(col) });
      if (col.render === 'badge' || col.render === 'tag') items.push(this.badgeMenu(col));
      if (col.field && !['time', 'level'].includes(col.render ?? '') && col.render !== 'badge' && col.render !== 'time') items.push(this.displayMenu(col.field));
      if ((col.field === 'duration' || col.field === 'span') && this.store.spanNames.length) items.push({ label: t.t('menu.facet.spans'), action: () => this.showSpans() });
      if (col.render === 'time') {
        items.push({ label: t.t('menu.column.timeFormat'), submenu: this.timeFormatMenu() });
        if (this.anchors.length) items.push({ label: t.t('menu.column.removeAnchors', { count: this.anchors.length }), action: () => { this.anchors = []; this.renderRows(); this.renderStatus(); this.stateChanged(); } });
      }
      items.push({ sep: true });
    }
    items.push({ heading: this.compactColumns() ? t.t('menu.columns.compact') : t.t('menu.columns.heading') });
    for (const c of this.columnsAll()) {
      const k = this.colKey(c);
      const shown = this.columns().includes(c);
      items.push({ label: `${c.label ?? c.field ?? k}${!shown && this.autoHidden(c) ? t.t('menu.columns.noValues') : ''}`, checked: shown, action: () => {
        this.takeColumns();
        if (!shown) { this.hiddenColumns.delete(k); if (this.autoHidden(c)) this.shownColumns.add(k); this.renderHeader(); this.renderRows(); this.stateChanged(); } else this.hideColumn(k);
      } });
    }
    items.push({ sep: true },
      { label: t.t('menu.column.arrange'), hint: t.t('menu.hint.keyboard'), submenu: this.columns().map((c) => ({ label: c.label ?? c.field ?? this.colKey(c), submenu: this.columnArrangeItems(c) })) },
      { label: t.t('menu.columns.showAll'), action: () => { this.userColumns = true; this.hiddenColumns.clear(); for (const c of this.columnsAll()) this.shownColumns.add(this.colKey(c)); this.renderHeader(); this.renderRows(); this.stateChanged(); } },
      { label: t.t('menu.columns.reset'), disabled: !Object.keys(this.colWidths).length && !this.colOrder.length, action: () => { this.colWidths = {}; this.colOrder = []; this.renderHeader(); this.renderRows(); this.stateChanged(); } },
      { label: this.i18n.t('menu.longLines.title'), hint: this.i18n.text(`menu.longLines.${this.wrap ? 'wrap' : this.hscroll ? 'scroll' : 'cut'}Hint`), submenu: this.longLinesItems() });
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
      this.announce(this.i18n.t(d < 0 ? 'announce.movedLeft' : 'announce.movedRight', { name: String(col.label ?? key) }));
    };
    const cur = (): number => { const w = this.colWidths[key] ?? this.width(col); return typeof w === 'number' ? w : this.shownWidthPx(key); };
    const size = (px: number | null) => {
      if (px == null) delete this.colWidths[key]; else this.colWidths[key] = Math.max(40, Math.round(px));
      this.renderHeader(); this.renderRows(); this.stateChanged();
    };
    const t = this.i18n;
    return [
      { label: t.t('menu.column.left'), disabled: i <= 0, action: () => move(-1) },
      { label: t.t('menu.column.right'), disabled: i < 0 || i >= shown.length - 1, action: () => move(1) },
      { sep: true },
      { label: t.t('menu.column.wider'), hint: '+40 px', action: () => size(cur() + 40) },
      { label: t.t('menu.column.narrower'), hint: '−40 px', action: () => size(cur() - 40) },
      { label: t.t('menu.column.width'), action: async () => { const v = await this.dialogs.ask(t.t('column.widthTitle'), t.t('column.widthText', { name: String(col.label ?? key) }), String(Math.round(cur()))); if (v == null) return; size(v.trim() ? +v || null : null); } },
      { label: t.t('menu.sidebar.defaultWidth'), disabled: this.colWidths[key] == null, action: () => size(null) },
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
    const items: MenuItem[] = [], t = this.i18n;
    if (cfgViews.length) items.push({ heading: t.t('menu.views.fromConfig') }, ...cfgViews.map((v) => ({ label: v.name, action: () => this.applyView(v) })));
    if (this.savedViews.length) items.push({ sep: true }, { heading: t.t('menu.views.saved') }, ...this.savedViews.map((v) => ({ label: v.name, action: () => this.applyView(v) })));
    if (!items.length) items.push({ label: t.t('menu.views.none'), disabled: true });
    items.push({ sep: true },
      { label: t.t('menu.views.save'), action: async () => { const n = await this.dialogs.ask(t.t('views.saveTitle'), t.t('views.saveText')); if (n) this.saveView(n); } },
      { label: t.t('menu.views.delete'), disabled: !this.savedViews.length, action: () => this.openMenu(this.savedViews.map((v) => ({ label: t.t('menu.views.deleteOne', { name: v.name }), action: () => { this.savedViews = this.savedViews.filter((x) => x !== v); this.stateChanged(); } })), this.menuAnchor(this.els.viewBtn)) },
      { label: t.t('menu.views.copyJson'), disabled: !this.savedViews.length, action: () => this.copy(JSON.stringify(this.savedViews, null, 2), t.t('copied.views')) },
      { label: t.t('menu.views.reset'), action: () => { this.clearFiltersUI(true); this.hiddenColumns = new Set(this.columnsAll().filter((c) => c.visible === false).map((c) => this.colKey(c))); this.context = 0; this.refresh(); } });
    return items;
  }

  /** Compare the current log with another one by message pattern. */
  async compareWith(other: string | string[], name = this.i18n.t('compare.otherLog')): Promise<PatternDiff[]> {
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
      if (!logs.length) { this.toast(this.i18n.html('toast.couldNotRead', { name: f.name, errors: errors.join(' · ') })); return; }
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
    const t = this.i18n;
    const body = this.dialogs.show(t.t('compare.title', { name }), '');
    const draw = () => {
      const filter = last.filter;
      const rows = diff.filter((d) => filter === 'all' || d.status === filter).slice(0, 500);
      body.innerHTML = `<div class="tabs">${(['new', 'gone', 'more', 'fewer', 'same', 'all'] as const).map((st) => `<button class="btn ${filter === st ? 'on' : ''}" data-st="${st}" title="${esc(t.text(`compare.tip.${st}`))}">${esc(t.text(`compare.status.${st}`))} (${esc(t.n(counts(st)))})</button>`).join('')}</div>
        <p class="hint">${t.html('compare.hint')}</p>
        <table class="diff">${rows.map((d, i) => `<tr data-i="${i}"><td><span class="st ${d.status}">${esc(t.text(`compare.status.${d.status}`))}</span></td><td class="nw">${esc(t.n(d.a))} → ${esc(t.n(d.b))}</td><td class="p">${esc(d.pattern)}</td></tr>`).join('')}</table>`;
      body.querySelectorAll<HTMLButtonElement>('[data-st]').forEach((b) => b.addEventListener('click', () => { last.filter = b.dataset.st as typeof last.filter; draw(); }));
      body.querySelectorAll<HTMLElement>('tr[data-i]').forEach((tr) => tr.addEventListener('click', () => {
        const d = rows[+tr.dataset.i!];
        if (!d.b) { this.toast(t.html('toast.patternOnlyOther')); return; }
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
    const t = this.i18n;
    if (!names.length) { this.toast(t.html('toast.noSpans')); return; }
    let cur = name && names.includes(name) ? name : this.lastSpanTab && names.includes(this.lastSpanTab) ? this.lastSpanTab : names[0];
    const body = this.dialogs.show(t.t('spans.title'), '');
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
        return `<tr data-end="${i}"><td class="num">${esc(fmtMs(+e.fields.duration, t))}</td><td class="nw">${start ? time(start) : '–'}</td><td class="nw">${esc(keyOf(e))}</td><td class="p">${what(e)}</td><td class="nw">${start ? `<button class="lnk" data-start="${i}" title="${esc(t.t('spans.startTitle'))}">${esc(t.t('spans.start'))}</button> · ` : ''}<button class="lnk" data-end="${i}" title="${esc(t.t('spans.endTitle'))}">${esc(t.t('spans.end'))}</button></td></tr>`;
      }).join('');
      const open = st.open.slice(0, 200).map((e, i) => {
        const k = this.store.timeKey(e);
        const age = k != null && lastKey != null ? t.t('spans.age', { duration: fmtMs(Math.max(0, lastKey - k), t) }) : '';
        return `<tr data-open="${i}"><td class="nw">${time(e)}</td><td class="nw">${esc(keyOf(e))}</td><td class="p">${what(e)}</td><td class="nw muted">${esc(age)}</td></tr>`;
      }).join('');
      const stat = (label: string, v: number | null, tip: string) => `<div class="sp-stat" title="${esc(tip)}"><span>${esc(label)}</span><b>${v == null ? '–' : esc(fmtMs(v, t))}</b></div>`;
      body.innerHTML = (names.length > 1 ? `<div class="tabs">${names.map((n) => `<button class="btn ${n === cur ? 'on' : ''}" data-span="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : '')
        + `<div class="sp-stats"><div class="sp-stat"><span>${esc(t.t('spans.count'))}</span><b>${esc(t.n(st.count))}</b></div>${stat(t.t('spans.p50'), st.p50, t.t('spans.p50Title'))}${stat(t.t('spans.p95'), st.p95, t.t('spans.p95Title'))}${stat(t.t('spans.max'), st.max, t.t('spans.maxTitle'))}${stat(t.t('spans.mean'), st.mean == null ? null : Math.round(st.mean), t.t('spans.meanTitle'))}<div class="sp-stat${st.open.length ? ' warn' : ''}" title="${esc(t.t('spans.openTitle'))}"><span>${esc(t.t('spans.open'))}</span><b>${esc(t.n(st.open.length))}</b></div></div>`
        + `<div class="seg sp-scope" role="group" aria-label="${esc(t.t('spans.scopeLabel'))}"><button class="btn${this.spansAll ? '' : ' on'}" data-scope="visible" aria-pressed="${!this.spansAll}" title="${esc(t.t('spans.visibleTitle'))}">${esc(t.t('spans.visible'))}</button><button class="btn${this.spansAll ? ' on' : ''}" data-scope="all" aria-pressed="${this.spansAll}" title="${esc(t.t('spans.allTitle'))}">${esc(t.t('spans.all'))}</button></div>`
        + `<p class="hint">${this.spansAll ? t.html('spans.overAll', { total: this.store.entries.length }) : filtered ? t.html('spans.overVisible', { count: within!.length, total: this.store.entries.length }) : t.html('spans.overAllVisible', { total: this.store.entries.length })} ${t.html('spans.clickHint')} <button class="lnk" data-only>${esc(t.t('spans.onlyEnd', { name: cur }))}</button></p>`
        + `<div class="hd">${esc(t.t('spans.slowest', { shown: st.slowest.length, count: st.count }))}</div>`
        + (slow ? `<table class="diff spans"><tr class="th"><td>${esc(t.t('spans.col.duration'))}</td><td>${esc(t.t('spans.col.started'))}</td><td>${esc(t.t('spans.col.key'))}</td><td>${esc(t.t('spans.col.endLine'))}</td><td></td></tr>${slow}</table>` : `<p class="muted">${esc(within ? t.t('spans.noneVisible') : t.t('spans.none'))}</p>`)
        + `<div class="hd">${esc(t.t('spans.openHeading', { more: st.open.length > 200 }))}</div>`
        + (open ? `<table class="diff spans"><tr class="th"><td>${esc(t.t('spans.col.started'))}</td><td>${esc(t.t('spans.col.key'))}</td><td>${esc(t.t('spans.col.startLine'))}</td><td></td></tr>${open}</table>` : `<p class="muted">${esc(t.t('spans.allEnded'))}</p>`);
      body.querySelectorAll<HTMLButtonElement>('[data-span]').forEach((b) => b.addEventListener('click', () => { cur = b.dataset.span!; draw(); }));
      body.querySelectorAll<HTMLButtonElement>('[data-scope]').forEach((b) => b.addEventListener('click', () => { this.spansAll = b.dataset.scope === 'all'; draw(); body.querySelector<HTMLButtonElement>(`[data-scope="${b.dataset.scope}"]`)?.focus(); }));
      body.querySelector('[data-only]')?.addEventListener('click', () => { this.dialogs.dismiss(); this.included.span = new Set([cur]); this.refresh(); });
      body.querySelectorAll<HTMLElement>('tr[data-end], tr[data-open]').forEach((tr) => tr.addEventListener('click', (ev) => {
        const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-start],[data-end],[data-open]')!;
        if (el.dataset.start !== undefined) { const s0 = this.store.spanStartOf(st.slowest[+el.dataset.start]); if (s0) this.revealEntry(s0); return; }
        if (el.dataset.end !== undefined) { this.revealEntry(st.slowest[+el.dataset.end]); return; }
        this.revealEntry(st.open[+el.dataset.open!]);
      }));
    };
    draw();
  }

  /** Toolbar controls hidden in narrow layouts (see the container queries in the styles) move into the ⋯ menu. */
  /** The toolbar button a menu belongs to, or ⋯ when that button is hidden in a narrow layout. */
  private menuAnchor(btn: HTMLElement): HTMLElement { return btn.getClientRects().length ? btn : this.els.actBtn; }

  /**
   * The ⋯ menu: a few groups instead of one long list. Live controls and Export sit at the top (reachable
   * without pausing), everything else in submenus; items for features that are not in use are left out.
   */
  private actionsMenu(): MenuItem[] {
    const sel = this.selection.size;
    const selEntry = this.selected !== null ? this.store.entries.find((x) => x.id === this.selected) : undefined;
    const visible = this.result?.view.length ?? 0;
    const live = this.liveItems(), t = this.i18n;
    return [
      ...(live.length > 1 ? [...live, { sep: true }] : []),
      { label: t.t('menu.actions.export'), hint: t.t('menu.actions.exportHint'), action: () => this.showExportDialog() },
      { label: t.t('menu.actions.copyExport'), submenu: [
        { heading: t.t('menu.actions.copy') },
        { label: t.t('menu.actions.copySelected', { count: sel }), hint: 'Ctrl+C', disabled: !sel, action: () => this.copy(this.entriesFor('selected').map((e) => e.raw).join('\n'), t.t('copied.nLines', { count: sel })) },
        { label: t.t('menu.actions.copyVisible', { count: visible }), action: () => this.copy(this.entriesFor('visible').map((e) => e.raw).join('\n'), t.t('copied.nLines', { count: visible })) },
        { label: t.t('menu.actions.copyVisibleShown'), action: () => this.copy(this.asShown(this.entriesFor('visible'), true), t.t('copied.visibleShown')) },
        { sep: true },
        { heading: t.t('menu.actions.saveFile') },
        { label: t.t('menu.actions.exportVisible'), action: () => this.export('raw', 'visible') },
        { label: t.t('menu.actions.exportShown'), action: () => this.export('shown', 'visible') },
        { label: t.t('menu.actions.exportJson'), action: () => this.export('json', 'visible') },
        ...(sel ? [{ label: t.t('menu.actions.exportSelected', { count: sel }), action: () => this.export('raw', 'selected') }] : []),
        { label: t.t('menu.actions.exportAll'), action: () => this.export('raw', 'all') },
        { sep: true },
        ...this.when('share', [{ label: t.t('menu.export.page'), action: () => void this.exportPage() }]),
        ...this.when('share', [{ label: t.t('menu.export.notes'), action: () => this.exportNotes() }]),
      ] },
      { sep: true },
      { label: t.t('menu.actions.goTo'), submenu: this.goToItems() },
      { label: t.t('menu.actions.searchFilters'), submenu: [
        { label: t.t('chip.clear'), disabled: !this.hasFilters(), action: () => this.clearFiltersUI() },
        { label: t.t('menu.chip.reset'), action: () => this.clearFiltersUI(true) },
        { label: t.t('menu.actions.context'), hint: this.context ? `±${this.context}` : t.t('menu.actions.contextHint'), submenu: this.contextMenu() },
        ...this.when('views', [{ label: t.t('menu.view.savedViews'), submenu: this.viewsMenu() }]),
        { label: t.t('menu.view.collapseRepeats'), hint: t.t('menu.actions.samePattern'), checked: this.collapseRepeats, action: () => this.setCollapseRepeats(!this.collapseRepeats) },
        { sep: true },
        ...this.searchMenu().slice(2),
      ] },
      { label: t.t('menu.actions.analyse'), submenu: this.analyseItems() },
      { label: t.t('toolbar.view'), submenu: this.viewMenu() },
      ...(this.has('bookmarks') && this.bookmarks.size ? [{ label: t.t('menu.bookmarks.clear', { count: this.bookmarks.size }), action: () => this.clearBookmarks() }] : []),
      ...(this.anchors.length ? [{ label: t.t('menu.status.clearAnchors'), action: () => { this.anchors = []; this.renderRows(); this.renderStatus(); this.renderChips(); this.stateChanged(); } }] : []),
      ...(this.marks.length ? [{ label: t.t('menu.actions.clearMarks', { count: this.marks.length }), action: () => { this.marks = []; this.renderRows(); this.stateChanged(); } }] : []),
      this.removeMenu(selEntry),
      { sep: true },
      { label: t.t('help.title'), hint: '?', action: () => this.showHelp() },
    ];
  }

  /** Pause/resume and the connection state (only while the log is live). */
  private liveItems(): MenuItem[] {
    if (!this.live && !this.isPaused) return [];
    const held = this.pausedBuffer.length, t = this.i18n;
    return [
      { heading: t.t('menu.live.heading', { state: this.liveLabel() }) },
      { label: this.isPaused ? t.t('menu.live.resumeHeld', { count: held }) : t.t('menu.live.pause'), hint: 'P', disabled: !this.canPause(), action: () => this.togglePause() },
      ...(this.follow ? [] : [{ label: t.t('menu.live.followAgain'), hint: 'End', action: () => this.setFollow(true) }]),
    ];
  }

  /** P, the Live pill and the menus: pause or resume, with a toast that says what happens. */
  private togglePause() {
    if (!this.live && !this.isPaused) { this.toast(this.i18n.html('toast.nothingToPause')); return; }
    if (!this.canPause()) { this.toast(this.i18n.html('toast.sourceStopped', { state: this.liveLabel() })); return; }
    this.setPaused(!this.isPaused);
    this.toast(this.isPaused ? this.i18n.html('toast.paused') : this.i18n.html('toast.resumed'));
  }

  /** Human words for the connection state. */
  private liveLabel(): string {
    const st = this.liveState(), t = this.i18n;
    if (st === 'paused') return t.t('live.paused', { count: this.pausedBuffer.length });
    return t.text(`live.${st}`);
  }

  /**
   * Pausing only makes sense while lines can still come: not for a source that is stopped or failed and that the viewer
   * does not reconnect (resuming held-back lines always works).
   */
  private canPause(): boolean {
    if (this.isPaused) return true;
    const st = this.liveState();
    return st !== 'stopped' && st !== 'error';
  }

  /** The connection state behind `liveLabel`. */
  private liveState(): 'paused' | 'reconnecting' | 'connecting' | 'error' | 'stopped' | 'live' {
    const s = this.sourceStatus;
    if (this.isPaused) return 'paused';
    if (s === 'connecting') return this.lostAt != null ? 'reconnecting' : 'connecting';
    if ((s === 'closed' || s === 'error') && this.stopSource) return s === 'error' ? 'error' : 'reconnecting';
    if (s === 'error' && this.hostStatus) return 'error';
    if (s === 'closed' || s === 'error') return 'stopped';
    return 'live';
  }

  /** The Live pill in the toolbar (only while lines arrive): state, held lines, a click pauses or resumes. */
  private renderLive() {
    if (!this.els) return;
    const b = this.els.liveBtn, live = this.live || this.isPaused;
    if (b.hidden === live) b.hidden = !live;
    this.syncFollow();
    if (live) {
      const label = this.liveLabel(), state = this.liveState(), t = this.i18n, canPause = this.canPause();
      const st = this.isPaused ? 'paused' : state === 'live' ? 'on' : state === 'stopped' ? 'off' : 'wait';
      const html = `<i class="dot ${st}" aria-hidden="true"></i>${esc(label)}${this.isPaused || !canPause ? '' : ` <span class="lv-act" aria-hidden="true">${t.icon('pause')}</span>`}`;
      if (b.innerHTML !== html) b.innerHTML = html;
      b.className = `btn livebtn s-${st}${canPause ? '' : ' idle'}`;
      b.setAttribute('aria-pressed', String(this.isPaused));
      if (canPause) b.removeAttribute('aria-disabled'); else b.setAttribute('aria-disabled', 'true');
      b.title = this.isPaused ? t.t('live.pausedTitle', { count: this.pausedBuffer.length, dropped: this.pausedDropped })
        : canPause ? t.t('live.liveTitle', { state: label, detail: this.sourceDetail }) : t.t('live.stateTitle', { state: label, detail: this.sourceDetail });
    }
    // “↓ n new lines”: Follow is off and lines arrived since
    const nb = this.els.newBtn, n = this.follow ? 0 : this.newSinceUnfollow;
    nb.classList.toggle('on', n > 0);
    if (n > 0) { const html = `${this.i18n.icon('newLines')} ${esc(this.i18n.t('live.newLines', { count: n }))}`; if (nb.innerHTML !== html) nb.innerHTML = html; }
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
    const t = this.i18n;
    const html = `${err ? `<span class="lv-e">${t.icon('error')} ${esc(t.n(err))}</span>` : ''}${warn ? `<span class="lv-w">${t.icon('warning')} ${esc(t.n(warn))}</span>` : ''}<span class="lv-more" aria-hidden="true">${t.icon('expanded')}</span>`;
    if (b.innerHTML !== html) b.innerHTML = html;
    b.setAttribute('aria-label', t.t('levels.label', { errors: err, warnings: warn }));
  }

  /** The errors button's menu: jumps and a quick filter. */
  private levelMenu(): MenuItem[] {
    const { err, warn } = this.levelCounts();
    const only = /(^|\s)level:>=warn(\s|$)/.test(this.search.query), t = this.i18n;
    return [
      { heading: t.t('levels.heading', { errors: err, warnings: warn }) },
      { label: t.t('menu.levels.nextError'), hint: 'E', disabled: !err, action: () => this.jumpLevel('error', 1) },
      { label: t.t('menu.levels.prevError'), hint: 'Shift+E', disabled: !err, action: () => this.jumpLevel('error', -1) },
      { label: t.t('menu.levels.nextWarning'), hint: 'W', disabled: !warn, action: () => this.jumpLevel('warn', 1) },
      { label: t.t('menu.levels.prevWarning'), hint: 'Shift+W', disabled: !warn, action: () => this.jumpLevel('warn', -1) },
      { sep: true },
      { label: t.t('menu.levels.only'), hint: 'level:>=warn', checked: only, action: () => this.setSearch(only ? this.search.query.replace(/(^|\s)level:>=warn(?=\s|$)/, '').trim() : `level:>=warn ${this.search.query}`.trim()) },
    ];
  }

  /** Context lines (±N) as menu items. */
  private contextMenu(): MenuItem[] {
    return [0, 2, 5, 10, 25].map((n) => ({ label: n ? this.i18n.t('menu.context.n', { count: n }) : this.i18n.t('menu.context.none'), checked: this.context === n, action: () => this.setContext(n) }));
  }

  /** Neighbour lines around every visible line (like grep -C); 0 = none. Shown as a filter chip. */
  setContext(n: number): void { this.context = Math.max(0, Math.round(n) || 0); this.refresh(); }

  private timeZoneMenu(): MenuItem[] {
    const zones = [...TIME_ZONES];
    if (!zones.includes(this.timeZone)) zones.push(this.timeZone);
    const t = this.i18n;
    const label = (z: string) => (z === 'source' ? t.t('zone.source') : z === 'utc' ? t.t('zone.utc') : z === 'local' ? t.t('zone.local') : z);
    return [...zones.map((z) => ({ label: label(z), checked: z === this.timeZone, action: () => { this.setTimeZone(z); this.stateChanged(); } })), { sep: true },
      { label: t.t('menu.zone.other'), hint: t.t('menu.zone.otherHint'), action: async () => {
        const z = await this.dialogs.ask(t.t('zone.title'), t.t('zone.text'), this.timeZone.includes('/') ? this.timeZone : '');
        if (!z) return;
        try { new Intl.DateTimeFormat('en', { timeZone: z }); this.setTimeZone(z); this.stateChanged(); } catch { this.toast(t.html('toast.unknownZone', { zone: z })); }
      } }];
  }

  /** View ▾: how the log is shown – time, columns, context, views, panels, theme. Nothing here filters by itself. */
  private viewMenu(): MenuItem[] {
    const t = this.i18n;
    const tz = this.timeZone === 'source' ? t.t('menu.view.zoneSource') : this.timeZone === 'utc' ? t.t('zone.utc') : this.timeZone === 'local' ? t.t('menu.view.zoneLocal') : this.timeZone;
    const tf = TIME_FORMATS.some((f) => f.id === this.timeFormat) ? t.text(`timeFormat.${this.timeFormat}`) : this.timeFormat;
    const charts = this.metrics().length, machines = this.machines().length;
    return [
      { heading: t.t('menu.view.time') },
      { label: t.t('zone.title'), hint: tz, submenu: this.timeZoneMenu() },
      { label: t.t('menu.column.timeFormat'), hint: tf.toLowerCase(), submenu: this.timeFormatMenu() },
      { label: t.t('menu.view.goTo'), hint: 'Ctrl+G', action: () => { void this.goToPrompt(); } },
      ...(this.has('anchors') && this.anchors.length ? [{ label: t.t('menu.view.clearAnchors', { count: this.anchors.length }), action: () => { this.anchors = []; this.renderRows(); this.renderStatus(); this.renderChips(); this.stateChanged(); } }] : []),
      { sep: true },
      { heading: t.t('menu.table.heading') },
      { label: t.t('menu.columns.heading'), submenu: this.columnMenu() },
      { label: t.t('menu.context.title'), hint: this.context ? `±${this.context}` : t.t('menu.view.contextNone'), submenu: this.contextMenu() },
      ...this.when('views', [{ label: t.t('menu.view.savedViews'), hint: this.savedViews.length + (this.store.config.views?.length ?? 0) ? String(this.savedViews.length + (this.store.config.views?.length ?? 0)) : undefined, submenu: this.viewsMenu() }]),
      { label: this.i18n.t('menu.longLines.title'), hint: this.i18n.text(`menu.longLines.${this.wrap ? 'wrap' : this.hscroll ? 'scroll' : 'cut'}Hint`), submenu: this.longLinesItems() },
      { label: t.t('menu.view.collapseRepeats'), checked: this.collapseRepeats, action: () => this.setCollapseRepeats(!this.collapseRepeats) },
      this.rowColorsMenu(),
      { label: t.t('menu.view.gaps'), checked: this.showGaps, disabled: (this.store.config.time?.gapMs ?? 2000) <= 0, action: () => { this.showGaps = !this.showGaps; this.renderRows(); this.stateChanged(); } },
      this.displayMenu(null),
      { sep: true },
      { heading: t.t('menu.view.panels') },
      ...this.when('timeline', [{ label: t.t('menu.timeline.heading'), checked: this.showTimeline, action: () => { this.showTimeline = !this.showTimeline; this.renderTimeline(); this.stateChanged(); } }]),
      ...(charts || machines ? [{ label: t.t('menu.view.chartsLanes'), hint: t.t('menu.view.chartsLanesHint', { charts, machines }), submenu: [
        { label: t.t('menu.view.folded'), checked: this.panelsAreFolded(), action: () => { this.panelsFolded = !this.panelsAreFolded(); this.renderCharts(); this.stateChanged(); } },
        ...(charts ? this.panelItems('metrics').slice(1) : []),
        ...(machines ? this.panelItems('stateMachines').slice(1) : []),
      ] }] : []),
      { label: t.t('dock.title'), checked: this.detailMode === 'panel', action: () => { this.dockClosedByUser = this.detailMode === 'panel'; this.detail = this.detailMode === 'panel' ? 'none' : 'panel'; if (this.lastDetail) this.renderDetail(this.lastDetail); this.stateChanged(); } },
      { label: t.t('menu.sidebar.heading'), checked: !this.sideHidden, action: () => { this.sideHidden = !this.sideHidden; this.applyLayout(); this.renderTimeline(); this.stateChanged(); } },
      { label: this.sideRight ? t.t('menu.view.sidebarLeft') : t.t('menu.view.sidebarRight'), action: () => { this.sideRight = !this.sideRight; this.applyLayout(); this.stateChanged(); } },
      ...(!this.has('themeToggle') ? [] : [{ sep: true } as MenuItem, { label: t.t('menu.theme.title'), hint: t.text(`menu.theme.hint.${this.themeMode}`), submenu: this.themeItems() }]),
    ];
  }

  /** “level matches /^ERROR$/”, with the rule's name in front when it has one. */
  private ruleText(r: HighlightRule | HighlightDefinition): string {
    const what = this.i18n.t('menu.rowColors.rule', { field: r.field ? r.field : this.i18n.t('menu.rowColors.line'), regex: r.regex + (r.flags?.includes('i') ? 'i' : '') });
    return r.name ? `“${r.name}” – ${what}` : what;
  }

  /**
   * View ▾ › Row colours ▸: the master switch, your own rules (tried first) and the configuration's `highlights` –
   * each with its colour, what it matches and how many lines it colours now, switchable one by one –, then New rule…
   * and Edit your rules ▸.
   */
  private rowColorsMenu(): MenuItem {
    const t = this.i18n, rules = this.store.highlightRules();
    const on = rules.filter((r) => !this.hiddenHighlights.has(r.key)).length;
    const counts = this.highlightCounts();
    const redraw = () => { this.renderRows(); this.stateChanged(); };
    const item = (r: HighlightRule): MenuItem => ({
      label: r.name ?? this.ruleText(r),
      swatch: opaque(safeColor(r.background, 'transparent')),
      hint: t.t('menu.rowColors.lines', { count: counts.get(r.key) ?? 0 }),
      checked: !this.hiddenHighlights.has(r.key),
      disabled: !this.showRowColors,
      action: () => { if (!this.hiddenHighlights.delete(r.key)) this.hiddenHighlights.add(r.key); redraw(); },
    });
    const own = rules.filter((r) => r.own), cfg = rules.filter((r) => !r.own);
    return {
      label: t.t('menu.view.rowColors'),
      hint: !rules.length ? t.t('menu.rowColors.none') : !this.showRowColors ? t.t('menu.rowColors.off') : on === rules.length ? t.t('menu.rowColors.all', { count: rules.length }) : t.t('menu.rowColors.some', { on, count: rules.length }),
      submenu: [
        { label: t.t('menu.rowColors.toggle'), checked: this.showRowColors && rules.length > 0, disabled: !rules.length, action: () => { this.showRowColors = !this.showRowColors; redraw(); } },
        { sep: true },
        ...(own.length ? [{ heading: t.t('menu.rowColors.own') }, ...own.map(item)] : []),
        ...(cfg.length ? [{ heading: t.t('menu.rowColors.config') }, ...cfg.map(item)] : []),
        ...(rules.length ? [] : [{ heading: t.t('menu.rowColors.noRules') }]),
        { sep: true },
        { label: t.t('menu.rowColors.new'), action: () => this.editHighlight() },
        ...(own.length ? [{ label: t.t('menu.rowColors.edit'), submenu: own.map((r) => ({ label: r.name ?? this.ruleText(r), swatch: opaque(safeColor(r.background, 'transparent')), action: () => this.editHighlight(this.store.runtimeHighlights.find((d) => d.name === r.name)) })) }] : []),
      ],
    };
  }

  /**
   * Dialog for a row colour rule of your own: name, where to look (a field or the whole line), pattern, case and
   * colour, with a count of the lines it matches. Saved rules are tried before the configuration's (first match wins),
   * kept in the state and can be copied as JSON or saved to the team configuration (`highlights`).
   */
  editHighlight(existing?: HighlightDefinition, preset: Partial<HighlightDefinition> = {}): void {
    const t = this.i18n;
    const h: HighlightDefinition = { name: '', regex: '', background: '', ...preset, ...existing };
    // facets and columns first, then every other field the log has, and the rule's own field
    const fields = [...new Set([...(this.store.config.facets ?? []).map((f) => f.field), ...this.columnsAll().map((c) => c.field).filter(Boolean) as string[], ...[...this.store.fieldsPresent].sort(), ...(h.field ? [h.field] : [])])].filter((f) => f !== 'pattern');
    const pal = COLORS.filter(([n]) => n !== 'gray');
    const own = this.store.runtimeHighlights;
    let color = pal.find(([, hex]) => h.background.toLowerCase().startsWith(hex))?.[1] ?? pal[(own.length + 3) % pal.length][1];
    const body = this.dialogs.show(existing ? t.t('highlight.dialog.edit', { name: existing.name ?? '' }) : t.t('highlight.dialog.new'), `
      <div class="form">
        <p class="fhint">${t.html('highlight.intro')}</p>
        <label>${esc(t.t('watch.name'))}<input type="text" data-f="name" value="${esc(h.name ?? '')}" placeholder="${esc(t.t('highlight.namePlaceholder'))}"></label>
        <label>${esc(t.t('watch.lookIn'))}<select data-f="field"><option value="">${esc(t.t('watch.wholeLine'))}</option>${fields.map((f) => `<option value="${esc(f)}" ${h.field === f ? 'selected' : ''}>${esc(this.fieldLabel(f))} (${esc(f)})</option>`).join('')}</select></label>
        <label>${esc(t.t('highlight.pattern'))}<input type="text" data-f="regex" value="${esc(h.regex)}" placeholder="${esc(t.t('highlight.patternPlaceholder'))}" spellcheck="false"><span class="fhint">${t.html('highlight.patternHint')}</span></label>
        <label class="chk xchk"><input type="checkbox" data-f="icase" ${h.flags?.includes('i') || !existing ? 'checked' : ''}> ${esc(t.t('highlight.ignoreCase'))}</label>
        <div class="lbl">${esc(t.t('common.colour'))}</div><div class="swatches">${pal.map(([n, hex]) => `<button class="swb ${color === hex ? 'on' : ''}" data-color="${hex}" data-css="background:${hex}" aria-label="${esc(t.t('common.colourNamed', { name: t.text(`colour.${n}`) }))}" aria-pressed="${color === hex}"></button>`).join('')}</div>
        <div class="hint" data-f="test"></div>
      </div>`, (existing ? `<button class="btn" data-hl-remove>${esc(t.t('common.remove'))}</button>` : '') + this.itemFoot());
    const get = <T extends HTMLElement = HTMLInputElement>(k: string) => body.querySelector<T>(`[data-f="${k}"]`)!;
    get<HTMLSelectElement>('field').value = h.field ?? '';
    const test = () => {
      const src = get('regex').value, field = get<HTMLSelectElement>('field').value;
      if (!src) { get('test').textContent = ''; return; }
      try {
        const re = new RegExp(src, get('icase').checked ? 'i' : '');
        const n = this.store.entries.reduce((c, e) => c + (this.store.ruleMatches(e, field || undefined, re) ? 1 : 0), 0);
        get('test').textContent = t.t('highlight.test', { count: n, total: this.store.entries.length });
      } catch (err) { get('test').textContent = plainError((err as Error).message, t); }
    };
    get('regex').addEventListener('input', test); get('field').addEventListener('change', test); get('icase').addEventListener('change', test); test();
    body.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((b) => b.addEventListener('click', () => {
      color = b.dataset.color!; body.querySelectorAll('.swb').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); this.dialogs.markDirty();
    }));
    const keyOf = (name: string) => `own:${name}`;
    const store = (list: HighlightDefinition[]) => { this.store.setRuntimeHighlights(list); this.renderRows(); this.stateChanged(); };
    this.dialogs.el.querySelector('[data-hl-remove]')?.addEventListener('click', () => {
      this.dialogs.dismiss();
      this.hiddenHighlights.delete(keyOf(existing!.name ?? ''));
      store(own.filter((x) => x.name !== existing!.name));
      this.toast(t.html('toast.highlightRemoved', { name: existing!.name ?? '' }));
    });
    this.bindItemFoot();
    this.dialogs.el.querySelector('[data-save]')!.addEventListener('click', () => {
      const then = this.saveThen;
      const name = get('name').value.trim(), regex = get('regex').value.trim(), field = get<HTMLSelectElement>('field').value;
      if (!name) { get('test').textContent = t.t('highlight.needName'); return; }
      if (own.some((x) => x.name === name && x !== existing && x.name !== existing?.name)) { get('test').textContent = t.t('highlight.nameTaken', { name }); return; }
      if (!regex) { get('test').textContent = t.t('watch.needPattern'); return; }
      const flags = get('icase').checked ? 'i' : '';
      try { new RegExp(regex, flags); } catch (err) { get('test').textContent = plainError((err as Error).message, t); return; }
      const def: HighlightDefinition = { name, ...(field ? { field } : {}), regex, ...(flags ? { flags } : {}), background: `${color}33` };
      const list = existing ? own.map((x) => (x.name === existing.name ? def : x)) : [...own, def];
      if (existing && existing.name !== name && this.hiddenHighlights.delete(keyOf(existing.name ?? ''))) this.hiddenHighlights.add(keyOf(name));
      this.dialogs.dismiss();
      if (!this.showRowColors) this.showRowColors = true;
      store(list);
      this.toast(t.html('toast.highlightSaved', { name, count: this.highlightCounts().get(keyOf(name)) ?? 0 }));
      this.afterItemSaved('highlights', def, then);
    });
  }

  /** Lines each `highlights` rule colours now (first enabled match wins, like the table), by rule key. */
  private highlightCounts(): Map<string, number> {
    const out = new Map<string, number>();
    if (!this.store.highlightRules().length) return out;
    for (const e of this.store.entries) {
      if (e.unparsed) continue;
      const h = this.store.rowHighlight(e, this.hiddenHighlights);
      if (h) out.set(h.key, (out.get(h.key) ?? 0) + 1);
    }
    return out;
  }

  /** Go to ▸ in the ⋯ menu. */
  private goToItems(): MenuItem[] {
    const t = this.i18n;
    return [
      { label: t.t('menu.goTo.top'), hint: 'Home', action: () => this.goTop() },
      { label: t.t('menu.goTo.end'), hint: 'End', action: () => this.setFollow(true) },
      { label: t.t('menu.goTo.lineOrTime'), hint: 'Ctrl+G', action: () => { void this.goToPrompt(); } },
      { sep: true },
      { label: t.t('menu.levels.nextError'), hint: 'E', action: () => this.jumpLevel('error', 1) },
      { label: t.t('menu.levels.nextWarning'), hint: 'W', action: () => this.jumpLevel('warn', 1) },
      ...(this.search.query ? [{ label: t.t('menu.goTo.nextMatch'), hint: 'Enter / n', action: () => this.nextMatch(1) }] : []),
      ...(this.has('watches') && this.store.watchStatus().length ? [{ label: t.t('menu.goTo.nextHit', { name: short(this.currentWatch ?? this.store.watchStatus()[0].name, 20) }), hint: 'H', action: () => this.jumpCurrentWatch(1) }] : []),
      ...(this.has('bookmarks') && this.bookmarks.size ? [
        { label: t.t('menu.bookmarks.next'), hint: 'F2', action: () => this.jumpBookmark(1) },
        { label: t.t('menu.bookmarks.prev'), hint: 'Shift+F2', action: () => this.jumpBookmark(-1) },
      ] : []),
    ];
  }

  /** Analyse ▸: features that build on the log; span analysis only when the log has spans. */
  private analyseItems(): MenuItem[] {
    const t = this.i18n;
    return [
      ...this.when('watches', [{ label: t.t('menu.section.addWatch'), action: () => this.editWatch() }]),
      ...this.when('charts', [{ label: t.t('menu.panels.addChart'), action: () => this.editMetric(undefined, { by: this.defaultSplit() }) }]),
      ...this.when('stateMachines', [{ label: t.t('menu.panels.addMachine'), action: () => this.editMachine(undefined, { key: this.defaultSplit() }) }]),
      ...(this.store.spanNames.length ? [{ label: t.t('menu.facet.spans'), hint: t.t('menu.analyse.spansHint'), action: () => this.showSpans() }] : []),
      { sep: true },
      ...this.when('compare', [{ label: t.t('menu.analyse.compare'), action: () => this.pickFileAndCompare() }]),
      ...(this.has('compare') && this.lastCompare ? [{ label: t.t('menu.analyse.compareResults', { name: short(this.lastCompare.name, 24) }), action: () => this.showCompare() }] : []),
      ...this.when('formatStudio', [{ label: t.t('menu.analyse.studio'), hint: t.t('menu.analyse.studioHint'), action: () => this.formatStudio(this.result && this.result.unparsed > 0 ? this.unparsedLines() : undefined) }]),
      ...(this.store.runtimeWatches.length ? [{ sep: true } as MenuItem, ...this.store.runtimeWatches.map((w) => ({ label: t.t('menu.analyse.removeWatch', { name: w.name }), action: () => this.removeItemUI('watches', w.name) }))] : []),
    ];
  }

  /** “＋ Watch, chart or state machine…” in the sidebar. */
  private addMenu(): MenuItem[] {
    const t = this.i18n;
    return [
      { heading: t.t('menu.add.heading') },
      ...this.when('watches', [{ label: t.t('menu.add.watch'), action: () => this.editWatch() }]),
      ...this.when('charts', [{ label: t.t('menu.add.chart'), action: () => this.editMetric(undefined, { by: this.defaultSplit() }) }]),
      ...this.when('stateMachines', [{ label: t.t('menu.add.machine'), action: () => this.editMachine(undefined, { key: this.defaultSplit() }) }]),
      { sep: true },
      { label: t.t('menu.add.tip'), disabled: true, hint: t.t('menu.add.tipHint') },
    ];
  }

  /** The “＋ Add” link shows where the empty sections were; “Show unparsed lines” only when there are some. */
  private renderAddLink() {
    const r = this.result!;
    const row = this.els.unparsedRow as HTMLElement;
    const show = r.unparsed > 0 || !this.showUnparsed;
    if (row.hidden === show) row.hidden = !show;
    const add = this.has('watches') || this.has('charts') || this.has('stateMachines');
    if (this.els.addLink.hidden === add) this.els.addLink.hidden = !add;
    const studio = this.has('formatStudio');
    if (this.els.studioBtn.hidden === studio) this.els.studioBtn.hidden = !studio;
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

  /** Rows of the shortcut help: the shortcuts that are on (see `shortcuts`, `features`) and a few general hints. */
  shortcutRows(): { keys: string; text: string }[] {
    const t = this.i18n;
    const rows: { keys: string; text: string }[] = SHORTCUTS.filter((x) => this.key(x.id)).map((x) => ({ keys: x.keys, text: t.text(`shortcut.${x.id}`) }));
    rows.splice(1, 0, { keys: t.t('help.queryKeys'), text: t.t('help.query') });
    if (this.has('timeline')) rows.splice(2, 0, { keys: t.t('help.timelineKeys'), text: t.t('help.timeline') });
    rows.push({ keys: t.t('help.rightClickKeys'), text: t.t('help.rightClick') });
    return rows;
  }

  private showHelp() {
    this.dialogs.show(this.i18n.t('help.title'), `<div class="help">${this.shortcutRows().map((r) => `<kbd>${esc(r.keys)}</kbd><span>${esc(r.text)}</span>`).join('')}</div>`);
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
    if ((ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) && this.key('contextMenu')) { ev.preventDefault(); ev.stopPropagation(); this.keyboardMenu(); return; }
    if (mod && !ev.shiftKey && ev.key.toLowerCase() === 'z' && !inInput && this.toastUndo && this.key('undo')) { ev.preventDefault(); this.runUndo(); return; }
    if (mod && ev.key.toLowerCase() === 'f' && this.key('find')) { ev.preventDefault(); (this.els.q as HTMLInputElement).focus(); (this.els.q as HTMLInputElement).select(); return; }
    if (mod && !ev.altKey && ev.key.toLowerCase() === 'g' && !this.dialogs.open && this.key('goTo')) { ev.preventDefault(); ev.stopPropagation(); void this.goToPrompt(); return; }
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
      if (mod && ev.key.toLowerCase() === 'c' && this.key('copy')) {
        if (this.selectedText()) return false; // let the browser copy selected text
        if (!this.selection.size) return false;
        this.copy(this.entriesFor('selected').map((e) => e.raw).join('\n'), this.i18n.t('copied.nLines', { count: this.selection.size }));
        return true;
      }
      if (mod && ev.key.toLowerCase() === 'a' && this.key('selectAll')) { this.selection = new Set(view.map((e) => e.id)); this.renderRows(); this.renderStatus(); return true; }
      switch (ev.key) {
        case 'ArrowDown': if (!this.key('move')) return false; this.moveSelection(1, ev.shiftKey); return true;
        case 'ArrowUp': if (!this.key('move')) return false; this.moveSelection(-1, ev.shiftKey); return true;
        case 'ArrowRight': return !mod && this.moveCell(1);
        case 'ArrowLeft': return !mod && this.moveCell(-1);
        case 'PageDown': if (!this.key('move')) return false; this.moveSelection(page, ev.shiftKey); return true;
        case 'PageUp': if (!this.key('move')) return false; this.moveSelection(-page, ev.shiftKey); return true;
        case 'Home': if (!this.key('home')) return false; this.goTop(); return true;
        case 'End': if (!this.key('home')) return false; this.follow = true; this.syncFollow(); this.toEnd(); return true;
        case 'F2': if (!this.key('nextBookmark')) return false; this.jumpBookmark(ev.shiftKey ? -1 : 1); return true;
        case 'Enter': { const e = view.find((x) => x.id === this.selected); if (e) this.renderDetail(e); return !!e; }
      }
      if (mod || ev.altKey) return false;
      switch (ev.key.toLowerCase()) {
        case 'm': {
          if (!this.key(ev.shiftKey ? 'note' : 'bookmark')) return false;
          const e = this.store.entries.find((x) => x.id === this.selected); if (!e) return false;
          if (ev.shiftKey) void this.editNote(e); else this.toggleBookmark(this.targetEntries(e));
          return true;
        }
        case 'n': {
          // with a search: next / previous match (less, vim, lnav); without one: a note on the selected line
          if (this.search.query && this.result?.matches.length) { if (!this.key('nextMatchN')) return false; this.nextMatch(ev.shiftKey ? -1 : 1); return true; }
          if (!this.key('note')) return false;
          const e = this.store.entries.find((x) => x.id === this.selected); if (!e) return false; void this.editNote(e); return true;
        }
        case 'a': { if (!this.key('anchor')) return false; const e = this.store.entries.find((x) => x.id === this.selected); if (!e || e.unparsed) return false; this.toggleAnchor(e); return true; }
        case 'g': if (!this.key('topEnd')) return false; if (ev.shiftKey) this.setFollow(true); else this.goTop(); return true;
        case '/': if (!this.key('slash')) return false; ev.preventDefault(); this.focusSearch(); return true;
        case 'p': if (!this.key('pause')) return false; this.togglePause(); return true;
        case 'e': if (!this.key('nextError')) return false; this.jumpLevel('error', ev.shiftKey ? -1 : 1); return true;
        case 'w': if (!this.key('nextWarning')) return false; this.jumpLevel('warn', ev.shiftKey ? -1 : 1); return true;
        case 'h': if (!this.key('nextWatch')) return false; this.jumpCurrentWatch(ev.shiftKey ? -1 : 1); return true;
        case '?': if (!this.key('help')) return false; this.showHelp(); return true;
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
      if (j) out.push({ label: j.prefix ? this.i18n.t('detail.jsonAfter', { field: k, prefix: short(j.prefix, 24) }) : k, value: j.value });
    }
    return out;
  }

  private structuresHtml(e: LogEntry): string {
    return this.structures(e).map((s, i) => `<div class="jt-box" data-st="${i}"><div class="jt-title">${esc(s.label)} <span class="muted">${esc(this.i18n.t('detail.structureHint', { icon: this.i18n.glyph('expand') }))}</span></div>${jsonTreeHtml(s.value)}</div>`).join('');
  }

  private noteHtml(e: LogEntry): string {
    const note = this.notes.get(e.id);
    return note && this.has('bookmarks') ? `<div class="notebox" data-note-edit title="${esc(this.i18n.t('detail.noteTitle'))}">${this.i18n.icon('note')} ${esc(note)}</div>` : '';
  }

  private renderDetail(e: LogEntry, quiet = false) {
    this.charts?.setMarker(this.store.timeKey(e));
    this.lanes?.setMarker(this.store.timeKey(e));
    if (!quiet) this.dispatchEvent(new CustomEvent('logbuch:detail', { detail: this.describe(e), bubbles: true, composed: true }));
    const wasFolded = this.dockFolded();
    this.lastDetail = e;
    if (this.detailMode === 'none') return;
    if (wasFolded !== this.dockFolded()) this.applyLayout();
    const d = this.els.detail, title = this.els.dockTitle, t = this.i18n;
    if (e.unparsed) {
      title.innerHTML = `${t.html('detail.line', { line: e.line + 1 })} · <span class="unp-t">${esc(t.t('detail.unparsed'))}</span>`;
      d.innerHTML = `${this.noteHtml(e)}${this.structuresHtml(e)}<div class="raw">${esc(e.raw)}</div>`;
      return;
    }
    const rows = Object.entries(e.fields).map(([k, v]) => {
      const dv = this.store.display(e, k, v);
      return `<tr data-df="${esc(k)}"><td>${esc(k)}</td><td>${esc(v)}${dv !== v ? ` <span class="acc-t">→ ${esc(dv)}</span>` : ''}</td></tr>`;
    }).join('');
    const off = this.store.timeOffset(e.fields.origin);
    const ts = (e.ts != null ? `<tr><td>${esc(t.t('detail.resolved'))}</td><td>${esc(this.store.timeText(e, 'utc'))}</td></tr>` : '')
      + (off ? `<tr><td>${esc(t.t('detail.clock'))}</td><td>${t.icon('clockShift')} ${esc(t.t('detail.shifted', { offset: formatOffset(off), origin: e.fields.origin ?? t.t('table.thisLog') }))}</td></tr>` : '');
    title.innerHTML = t.html('detail.title', { line: e.line + 1, format: e.format!.name, variant: t.text(`formats.variant.${e.format!.variant}`), continuation: e.extra?.length ?? 0 });
    d.innerHTML = `${this.noteHtml(e)}<table>${rows}${ts}</table>${this.structuresHtml(e)}<div class="raw">${esc(e.raw)}</div>`;
  }

  private renderStatus() {
    const r = this.result;
    if (!r) return;
    this.announceStatus();
    const s = this.store, t = this.i18n;
    const conn = this.sourceStatus ? `<span class="conn" title="${esc(t.t('status.connTitle', { state: t.text(`status.source.${this.sourceStatus}`), detail: this.sourceDetail }))}"><i class="dot ${this.sourceStatus}"></i>${esc(this.isPaused ? (this.stopSource ? t.t('live.live') : t.t('live.stopped')) : this.liveLabel())}</span>` : '';
    const watches = this.store.watchStatus().map((w) => { const r = this.watchRate(w.name); return `<span class="wchip" data-wname="${esc(w.name)}" title="${esc(t.t('status.watchTitle', { name: w.name }))}"><i class="wdot" data-css="background:${esc(watchColor(w.color))}"></i><span class="wl-k">${esc(t.t('status.watch'))}</span> ${esc(w.name)} <b>${esc(t.n(w.count))}</b>${r ? ` <span class="rate up">${esc(t.t('watches.rate', { count: r }))}</span>` : ''}</span>`; }).join('');
    this.els.status.innerHTML = `${conn}`
      + (this.loading != null ? `<span class="paused">${esc(t.t('status.loading', { percent: Math.round(this.loading * 100) }))}</span>` : '')
      + watches
      + (this.isPaused ? `<span class="paused" title="${esc(t.t('status.pausedTitle', { dropped: this.pausedDropped, limit: this.store.maxLines }))}">${t.icon('pause')} ${esc(t.t('status.paused', { count: this.pausedBuffer.length, dropped: this.pausedDropped }))}</span>` : '')
      + `<span title="${esc(t.t('status.linesTitle', { ms: s.lastLoadMs ? s.lastLoadMs.toFixed(0) : '' }))}">${r.view.length === r.total ? t.html('status.lines', { count: r.total }) : t.html('status.linesOf', { count: r.view.length, total: r.total })}</span>`
      + (r.unparsed ? `<span title="${esc(t.t('status.unparsedTitle'))}">${t.html('status.unparsed', { count: r.unparsed })}</span>` : '')
      + (this.inRange.first >= 0 ? `<span title="${esc(t.t('status.inRangeTitle'))}">${t.html('status.inRange', { count: this.inRange.last - this.inRange.first + 1 })}</span>` : this.timeRange.from !== undefined && this.timeMode === 'dim' ? `<span>${t.html('status.inRange', { count: 0 })}</span>` : '')
      + (this.selection.size > 1 ? `<span>${t.html('status.selected', { count: this.selection.size })}</span>` : '')
      + (this.bookmarks.size ? `<span>${t.html('status.bookmarks', { count: this.bookmarks.size })}</span>` : '')
      + (this.anchors.length ? `<span>${t.html('status.anchors', { count: this.anchors.length })}</span>` : '')
      + Object.entries(s.timeOffsets()).filter(([o]) => (o ? s.origins.has(o) : !s.origins.size)).map(([o, ms]) => `<span class="toffs" data-toff="${esc(o)}" title="${esc(t.t('status.clockTitle', { origin: o || t.t('table.thisLog'), offset: formatOffset(ms) }))}">${t.icon('clockShift')} ${esc(o || t.t('status.clock'))} <b>${esc(formatOffset(ms))}</b></span>`).join('')
      + (s.dropped ? `<span class="dropped" title="${esc(t.t('status.droppedTitle', { limit: s.maxLines, loading: s.loadDropped }))}">${t.icon('warning')} ${t.html('status.dropped', { count: s.dropped, limit: s.maxLines })}</span>` : '')
      + (this.dockClosedByUser && this.detailMode === 'none' ? `<span class="push-r"><button class="dock-open" data-open-dock>${t.icon('unfold')} ${esc(t.t('dock.title'))}</button></span>` : '');
  }

  private syncToggles() {
    this.shadow.querySelectorAll<HTMLButtonElement>('[data-t]').forEach((b) => {
      const k = b.dataset.t!;
      const on = k === 'onlyMatches' ? this.onlyMatches : !!(this.search as Record<string, unknown>)[k];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }
  /** Last wheel, touch, key or scrollbar press in the table (a scroll the user made). */
  private userScrollAt = -Infinity;
  /** At the end of a live log (scrolled or wheeled there): turn Follow on again. */
  private refollowAtEnd() {
    if (!this.live || this.follow) return;
    this.follow = true; this.syncFollow();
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

/** Text of a small HTML snippet (toasts handed to the host); parsed inertly – nothing loads or runs. */
function htmlText(html: string): string {
  if (!/[<&]/.test(html)) return html;
  try { return new DOMParser().parseFromString(html, 'text/html').body.textContent ?? ''; } catch { return html.replace(/<[^>]*>/g, ''); }
}

export function defineLogbuchViewer(tag = 'logbuch-viewer') {
  if (!customElements.get(tag)) customElements.define(tag, tag === 'logbuch-viewer' ? LogbuchViewer : class extends LogbuchViewer {});
}

declare global {
  interface HTMLElementTagNameMap { 'logbuch-viewer': LogbuchViewer }
}
