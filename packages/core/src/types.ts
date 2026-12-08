/** How a format is shown: switched off, textual mappings only, or with emoji. */
export type Variant = 'off' | 'plain' | 'emoji';

/** How a mapped value is combined with the original value. */
export type MapMode = 'append' | 'replace' | 'prefix';

/** Display override chosen in the UI: a `MapMode`, or `raw` for the original value only. */
export type DisplayMode = MapMode | 'raw';

export interface MappingValue {
  text: string;
  mode?: MapMode;
  /** Short text shown in a badge (used for levels). */
  badge?: string;
  /** CSS colour used for badges. */
  color?: string;
}

export interface PatternMapping {
  regex: string;
  flags?: string;
  /** Replacement string, supports `$1`, `$<name>` and `$&`. */
  replace: string;
}

/** Built-in value decoders, applied before `values` and `patterns`. */
export type DecoderName = 'hex2dec' | 'dec2hex' | 'hexAscii' | 'bytes' | 'durationMs' | 'epoch';

/** A numeric id range with one name, e.g. `0x300`–`0x3ff` → "Storage subsystem" (see `FieldMapping.ranges`). */
export interface MappingRange {
  /** First value of the range (inclusive): decimal (`768`) or hex with `0x` (`0x300`). */
  from: string | number;
  /** Last value of the range (inclusive). */
  to: string | number;
  text: string;
  mode?: MapMode;
  badge?: string;
  color?: string;
}

export interface FieldMapping {
  mode?: MapMode;
  values?: Record<string, string | MappingValue>;
  /**
   * Names for numeric ranges of values, used when `values` has no exact entry: `{ "from": "0x300", "to": "0x3ff",
   * "text": "Storage subsystem" }`. Values are read as hex when they start with `0x`, else as decimal.
   */
  ranges?: MappingRange[];
  /** Load more `values` from a CSV (`key,value`) or JSON object file; resolved by `resolveExternalMappings`. */
  valuesFrom?: string;
  patterns?: PatternMapping[];
  /** Decode the raw value, e.g. `0x1F` → `31`. Combined with the value like a mapping (`mode`). */
  decode?: DecoderName;
}

/** field name → mapping */
export type MappingSet = Record<string, FieldMapping>;

/** Mappings per variant. `*` applies to both `plain` and `emoji`. */
export interface VariantMappings {
  '*'?: MappingSet;
  plain?: MappingSet;
  emoji?: MappingSet;
}

export type TransformName = 'upper' | 'lower' | 'trim' | 'levelAlias';

/**
 * Rewrite a number as hex: `{ "hex": { "from": "dec", "pad": 3, "case": "lower", "prefix": "0x" } }` turns `673`
 * into `0x2a1`. `from`: `dec` (default) reads decimal, `hex` reads hex (with or without `0x`), `auto` reads hex
 * when the value starts with `0x` and decimal otherwise. Values that are no number stay as they are.
 */
export interface HexTransform {
  from?: 'dec' | 'hex' | 'auto';
  /** Minimum number of hex digits (zero padded). */
  pad?: number;
  /** Letter case of the digits; default `lower`. */
  case?: 'lower' | 'upper';
  /** Written in front of the digits; default `0x`. */
  prefix?: string;
}

/** Pad a value to a minimum length: `{ "length": 2, "with": "0" }` turns `1` into `01`. */
export interface PadTransform {
  length: number;
  /** Fill character(s); default `"0"`. */
  with?: string;
  /** Pad at the `start` (default) or the `end`. */
  side?: 'start' | 'end';
}

/**
 * How a parsed field value is rewritten: a built-in or registered name (`upper`, `lower`, `trim`, `levelAlias`,
 * or one added with `registerTransform`), a value table (`{ map }`), a hex rewrite (`{ hex }`), padding (`{ pad }`),
 * or a template (`{ template: "P{value}" }` – `{value}` is the field's value, `{name}` any other field, already
 * transformed when it comes earlier in `transform`). A list applies several in order: `[{ "pad": { "length": 2 } },
 * { "template": "PR{value}" }]`. A template also fills a field the line does not have (`"{proc} · {pr}"`).
 */
export type Transform = TransformName | (string & {}) | { map: Record<string, string> } | { hex: HexTransform } | { pad: PadTransform } | { template: string } | Transform[];

export interface BlockDefinition {
  /** A line matching `start` (and not `end`) opens a multi-line entry. */
  start: string;
  /** The entry is complete when a line matches `end`. */
  end: string;
  /** Safety limit; the block is closed after this many lines. Default 200. */
  maxLines?: number;
  /** Separator used to join the lines before matching. Default "\n". */
  join?: string;
}

export interface FormatDefinition {
  id: string;
  name: string;
  description?: string;
  /** `regex` (default): named groups become fields. `json`: JSON Lines. `logfmt`: key=value pairs. */
  kind?: 'regex' | 'json' | 'logfmt';
  /** Regex sources for `kind: "regex"`; the first pattern that matches is used. */
  patterns?: string[];
  flags?: string;
  /** For json/logfmt: canonical field → candidate keys, first present key wins. */
  fields?: Record<string, string[]>;
  /**
   * Fill fields from templates such as `"{method} {path}"`; only sets fields that are still empty. Runs before
   * `transform`. Named groups whose name starts with `_` are helpers: usable here and in `transform`, never stored.
   */
  compose?: Record<string, string>;
  /** Rewrite field values (see `Transform`), in this order, after `compose`. */
  transform?: Record<string, Transform>;
  /** Like `compose`, but after `transform`: templates see the transformed values (`"{proc} · {pr}"`). */
  composeAfter?: Record<string, string>;
  /** Named derive rules, e.g. `syslogPri`, `httpStatusLevel`. */
  derive?: string[];
  /** Lines matching this regex are attached to the previous entry of this format (stack traces). */
  continuation?: string;
  /** Multi-line entries delimited by start/end markers. */
  block?: BlockDefinition;
  /** Time zone for timestamps without offset: `UTC`, `local` or an IANA name. */
  timeZone?: string;
  /** Only used for custom formats; built-ins are switched via `builtins`. */
  variant?: Variant;
  mappings?: VariantMappings;
  /** Example lines, used by docs and tests. */
  samples?: string[];
  /** Columns for logs of this format; replace the global `columns` while it is the only format in the log. */
  columns?: ColumnDefinition[];
}

export interface LevelDefinition {
  id: string;
  label: string;
  color: string;
  plain: string;
  emoji: string;
  /** Insert after this level id (for `extraLevels`). */
  after?: string;
}

export type ColumnRender = 'text' | 'badge' | 'tag' | 'time' | 'location';

/**
 * Look of badge and tag cells: `filled` coloured box, `outline` coloured border, `plain` only the text or emoji
 * (text in the colour), `auto` = plain for emoji, filled for text.
 */
export type BadgeStyle = 'auto' | 'filled' | 'outline' | 'plain';

export interface ColumnDefinition {
  field?: string;
  label?: string;
  /** Pixels or any CSS grid track size, e.g. `"1fr"`. */
  width?: number | string;
  render?: ColumnRender;
  /** Build the cell from several fields, e.g. `"{file}:{line}"`. */
  template?: string;
  color?: string;
  align?: 'left' | 'right' | 'center';
  /** Show the raw value instead of the mapped one. Default true. */
  mapped?: boolean;
  /** Hidden columns are parsed and shown in the detail panel only. Default true. */
  visible?: boolean;
  /** Badge/tag look of this column (overrides the global `badgeStyle`). */
  badgeStyle?: BadgeStyle;
}

export interface FacetDefinition {
  field: string;
  label?: string;
  /** Show a text filter above the value list. */
  search?: boolean;
  /**
   * Leave this facet out. Mainly for the generic extras (`origin`, `span`, `pattern`) that are added to a custom
   * `facets` list: `{ "field": "pattern", "hidden": true }` switches the *Message patterns* list off.
   */
  hidden?: boolean;
}

/** A row colour rule (`highlights`): rows whose field – or whole line – matches get a background. First match wins. */
export interface HighlightDefinition {
  /** Shown in View ▾ › Colour rows; rules added in the viewer always have one. */
  name?: string;
  /** Field to test; without one the whole line (`raw`). */
  field?: string;
  regex: string;
  flags?: string;
  background: string;
}

export interface MatchRule {
  /** Field to test; default `msg`. */
  field?: string;
  regex: string;
  flags?: string;
}

/** Measure the time between a start and an end line, e.g. boot phases or request/response. */
export interface SpanDefinition {
  name: string;
  start: MatchRule;
  end: MatchRule;
  /** Pair start and end only when this field has the same value (e.g. a request id). */
  key?: string;
}

/** Lines to watch: highlighted, counted, and reported via `logbuch:watch`. */
export interface WatchDefinition {
  name: string;
  field?: string;
  regex: string;
  flags?: string;
  color?: string;
  /**
   * Notify when new (live) lines match: `true` = in-app notification (VS Code: message),
   * `"system"` = additionally an operating-system notification (browser permission needed).
   */
  notify?: boolean | 'system';
  /** Only notify when at least this many lines matched within the last minute. */
  threshold?: number;
  /**
   * Heartbeat: notify when no matching line arrived for this long during live input (`"30s"`, `"2m"` or ms),
   * and mark the gap before the next matching line.
   */
  absentFor?: string | number;
}

/**
 * A value to chart over time, taken from every line that matches `regex`.
 * The number is the named group `value` or the first capture group; without a group, matching lines are counted.
 */
export interface MetricDefinition {
  name: string;
  regex: string;
  flags?: string;
  /** Field to search (default `msg`); `raw` searches the whole line. */
  field?: string;
  unit?: string;
  /** One series per value of this field, e.g. `host` or `origin` – several values in parallel. */
  by?: string;
  color?: string;
  /** Metrics with the same `chart` share one chart (same unit recommended). Default: one chart per metric. */
  chart?: string;
}

/**
 * A state machine read from the log. Several machines can be defined, and each runs once per value of
 * `key` (e.g. per host), so separate machines and instances never mix.
 * The new state comes either from `regex` (group `state` or the first group) or from `events`.
 */
export interface StateMachineDefinition {
  name: string;
  /** Field to search (default `msg`); `raw` searches the whole line. */
  field?: string;
  /** Regex whose group `state` (or first group) is the new state, e.g. `state=(\w+)`. */
  regex?: string;
  /** Lines matching `match` (regex) switch to `state`. Tried in order; the first match wins. */
  events?: { match: string; state: string }[];
  /** One instance per value of this field, e.g. `host`; or a regex group named `key`. */
  key?: string;
  /** Known states in display order; others are added as they appear. */
  states?: string[];
  /** Allowed transitions such as `"RUNNING->DEGRADED"`; when set, all others are reported. `*` matches any state. */
  transitions?: string[];
  /** Colour per state. */
  colors?: Record<string, string>;
}

/** A saved view: filters and layout that can be applied with one click. */
export interface ViewDefinition {
  name: string;
  query?: string;
  exclude?: Record<string, string[]>;
  include?: Record<string, string[]>;
  excludeText?: string[];
  hiddenColumns?: string[];
  timeZone?: string;
  context?: number;
}

export interface TimeOptions {
  /**
   * How timestamps are displayed: `source` (as written in the log),
   * `utc`, `local` or an IANA zone such as `Europe/Berlin`.
   */
  display?: string;
  /**
   * Style of the time column: `logged` (default, as written), `iso`, `datetime`, `time`, `time-s`, `eu`, `uk`, `us`,
   * `syslog`, `clf`, `epoch`, `epoch-ms`, or relative: `start` (since the first line), `previous` (since the line before).
   */
  format?: import('./time').TimeFormat;
  /** Zone assumed for timestamps without offset (default `UTC`). Formats can override. */
  sourceTimeZone?: string;
  /** Year for formats without a year (syslog, logcat). Default: current year. */
  year?: number;
  /** Mark pauses longer than this between consecutive lines (ms). Default 2000, 0 disables. */
  gapMs?: number;
  /**
   * Clock correction per source (`origin`): added to its timestamps, e.g. `{ "worker.log": "-1.8s", "gw-02.log": 250 }`
   * (a number is milliseconds). Merged and side-by-side logs with unsynchronised clocks line up.
   */
  offsets?: Record<string, string | number>;
}

/** Options for the text that comes in, applied once when lines arrive (before parsing). */
export interface InputOptions {
  /**
   * Terminal output (serial consoles, `script`, CI logs): strip ANSI escape sequences (colours, cursor moves, OSC
   * hyperlinks), resolve carriage returns and backspaces the way a terminal shows them, and write other control
   * characters in caret notation (`^G`). Search, export and copy see the cleaned text.
   */
  terminal?: boolean;
  /**
   * Name of a line filter registered with `registerInputFilter`: every line passes through it once, wherever it
   * enters (load, live append, opened, dropped or pasted files), before `terminal`. A filter set on the store or viewer
   * (`inputFilter`) takes precedence.
   */
  filter?: string;
}

export interface LogbuchConfig {
  name?: string;
  /** How incoming text is prepared before it is parsed (see `InputOptions`). */
  input?: InputOptions;
  /**
   * `"seq"`: ignore appended line records (`{ text, seq }`) whose `seq` is not greater than the last one appended –
   * the overlap a reconnecting stream sends again. Off by default.
   */
  dedupe?: 'seq';
  /**
   * When most lines of a log match no format, build one from the lines and use it (default true). The viewer
   * offers to edit, keep (save) or drop it.
   */
  detectFormat?: boolean;
  /**
   * Redaction for exports: matches are replaced (in addition to the built-in patterns for IPs,
   * e-mail addresses and tokens). When set, redaction is on by default in the Export dialog.
   */
  redact?: import('./redact').RedactRule[];
  /** Variant for built-ins (and custom formats) without an explicit setting. Default `emoji`. */
  defaultVariant?: Variant;
  /**
   * How long lines start out: cut off with … (`cut`, default), wrapped (`wrap`) or scrolled horizontally (`scroll`).
   * The user's choice in View ▾ › Long lines is kept in the state and wins.
   */
  longLines?: 'cut' | 'wrap' | 'scroll';
  /** Free-text search. */
  search?: SearchConfig;
  /** Ring buffer size. Oldest entries are dropped beyond this. Default 200000. */
  maxLines?: number;
  extraLevels?: LevelDefinition[];
  /** Custom formats, tried before the built-ins in this order. */
  formats?: FormatDefinition[];
  /** Built-in format id → variant. */
  builtins?: Record<string, Variant>;
  /**
   * Only these format ids (custom or built-in) exist; all others are hidden completely,
   * including from the format selector. Matching order still follows custom → built-in.
   */
  availableFormats?: string[];
  /** Show the format selector in the sidebar (default true). */
  showFormatSelector?: boolean;
  mappings?: VariantMappings;
  facets?: FacetDefinition[];
  columns?: ColumnDefinition[];
  highlights?: HighlightDefinition[];
  /** Values that are parsed but hidden initially, e.g. `{ "level": { "exclude": ["DEBUG"] } }`. */
  defaultFilters?: Record<string, { exclude?: string[] }>;
  time?: TimeOptions;
  spans?: SpanDefinition[];
  watches?: WatchDefinition[];
  views?: ViewDefinition[];
  /** Values to chart over time (see `MetricDefinition`). */
  metrics?: MetricDefinition[];
  /** Default look of badge and tag cells (level etc.): auto (default), filled, outline or plain. */
  badgeStyle?: BadgeStyle;
  /** State machines shown as lanes over time (see `StateMachineDefinition`). */
  stateMachines?: StateMachineDefinition[];
  /**
   * VS Code: paths (relative to the workspace folder) of ES modules whose default export is an `InputDecoder`,
   * for your own storage formats. Loaded only in trusted workspaces. In the browser call `registerDecoder()`.
   */
  decoders?: string[];
}

export interface SearchConfig {
  /**
   * Free text also finds the names shown for mapped values (mapping tables, ranges, decoders, `resolveValue`):
   * `Storage` finds the line whose cell reads `0x310 · Storage`. Default true; false searches the raw line only.
   */
  mappedText?: boolean;
}

export interface CompiledMapping {
  mode: MapMode;
  values: Record<string, string | MappingValue>;
  ranges: { from: bigint; to: bigint; value: MappingValue }[];
  patterns: { re: RegExp; rep: string }[];
  decode?: (value: string) => string | null;
}

export interface CompiledFormat {
  id: string;
  name: string;
  custom: boolean;
  variant: Exclude<Variant, 'off'>;
  kind: 'regex' | 'json' | 'logfmt';
  res: RegExp[];
  fields: Record<string, string[]>;
  compose: [string, string][];
  /** Field → compiled transform (see `Transform`); `fills`: runs for a field the line does not have (templates). */
  transform: [string, ((value: string, fields: Record<string, string>) => string) & { fills?: boolean }][];
  composeAfter: [string, string][];
  derive: ((f: Record<string, string>) => void)[];
  continuation: RegExp | null;
  block: { start: RegExp; end: RegExp; maxLines: number; join: string } | null;
  timeZone: string;
  maps: Record<string, CompiledMapping>;
  cache: Map<string, string>;
}

/**
 * A line with data from the host, for `append` / `appendLines`: the text is parsed, shown, searched and exported;
 * `fields` are merged under the parsed fields (parsed values win) and work in columns, facets and queries; `seq` is an
 * ordering/identity key kept on the entry (and, when `fields.seq` is not set, also offered as the field `seq`).
 */
export interface LineRecord {
  text: string;
  fields?: Record<string, string>;
  seq?: number;
}

export interface LogEntry {
  /** Monotonic id, stable across ring-buffer trimming. */
  id: number;
  raw: string;
  /** `seq` of the line record the entry was made from (its first line), if any. */
  seq?: number;
  /** Fields passed with the line record (kept so the entry can be parsed again). */
  hostFields?: Record<string, string>;
  /** Matched format; undefined for unparsed lines. */
  format?: CompiledFormat;
  fields: Record<string, string>;
  /** Epoch milliseconds if the timestamp could be resolved. */
  ts: number | null;
  /** Milliseconds since midnight as written; fallback for relative times. */
  tod: number | null;
  /** Continuation lines attached to this entry. */
  extra?: string[];
  /** Global number of the entry's first raw line (stable across trimming). */
  line: number;
  /** Normalised message pattern (numbers, ids … replaced); computed lazily. */
  pattern?: string;
  /** Index of the first matching watch, if any. */
  watch?: number;
  /** End line of a span: id of its start line. */
  spanStart?: number;
  /**
   * First matching line after a watch was absent (`absentFor`): watch name and how long it was missing (ms).
   * `live`: measured by the clock during live input; otherwise from the times of the lines.
   */
  absence?: { watch: string; ms: number; live?: boolean };
  unparsed?: boolean;
}

export interface SearchOptions {
  query: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  /**
   * Several words of the query language (`mqtt timeout`, see `ParsedQuery.words`): a line matches when it contains
   * every one of them, in any order; each is highlighted. Used instead of `query` when it has two or more entries.
   */
  words?: string[];
}

export interface QueryState {
  /** field → values that are filtered out */
  excluded?: Record<string, Set<string>>;
  /** field → the only values that are kept (works for any field, not just facets) */
  included?: Record<string, Set<string>>;
  /** Hide entries whose raw text contains any of these strings. */
  excludeText?: string[];
  /** Keep only entries from `fromId` to `toId` (inclusive, in display order). */
  fromId?: number;
  toId?: number;
  /** Keep only entries whose time key (see `timeKey`) is in this range. */
  fromTime?: number;
  toTime?: number;
  /** Parsed query-language terms (see `parseQuery`). */
  terms?: QueryTerm[];
  /** Also show this many lines before and after every kept entry (like grep -C). */
  context?: number;
  /** Display overrides per field for facet labels (see `DisplayMode`). */
  displayModes?: Record<string, DisplayMode>;
  search?: SearchOptions;
  /** Only keep entries matching the search. */
  onlyMatches?: boolean;
  /**
   * Collapse runs of consecutive lines with the same message pattern (and level) into their first line;
   * see `QueryResult.repeats`.
   */
  collapseRepeats?: boolean;
  /** Ids of first lines of runs that stay expanded while `collapseRepeats` is on. */
  expanded?: Set<number>;
  /** Display zone for time-of-day comparisons (`time:>09:12`): `source`, `utc`, `local` or an IANA zone. */
  timeZone?: string;
  showUnparsed?: boolean;
}

/** Comparison of the query language: `status:>=500`. */
export type CompareOp = '>' | '>=' | '<' | '<=';

export interface QueryTerm {
  /** Field filter (`level:error`); absent for text terms. */
  field?: string;
  /** Ordered comparison; the threshold is in `num`, `level`, `time` or `tod`. */
  op?: CompareOp;
  /** Numeric threshold (`durationMs:>200`). */
  num?: number;
  /** Level id threshold (`level:>=warn`), compared by the level order. */
  level?: string;
  /** Epoch ms threshold (`time:<2026-11-13T09:13`). */
  time?: number;
  /** Time-of-day threshold in ms since midnight in the display zone (`time:>09:12:30`). */
  tod?: number;
  /** OR group: the term holds when all terms of at least one branch hold. */
  any?: QueryTerm[][];
  values?: string[];
  /** Plain text that must (not) be contained in the line. */
  text?: string;
  regex?: RegExp;
  negate: boolean;
}

export interface FacetValue {
  value: string;
  label: string;
  /** Count with all other filters applied. */
  count: number;
  excluded: boolean;
  badge?: string;
  color?: string;
}

export interface FacetResult {
  field: string;
  label: string;
  search: boolean;
  values: FacetValue[];
}

export interface QueryResult {
  view: LogEntry[];
  /**
   * Indices into `view` that match the search. With `collapseRepeats`, the first line of a folded run that hides
   * matching lines is included as well (see `repeats[…].hits`).
   */
  matches: number[];
  /** Matching lines hidden inside folded runs (`collapseRepeats`). */
  hiddenMatches: number;
  facets: FacetResult[];
  /** format id → number of entries */
  formatCounts: Map<string, number>;
  searchRegex: RegExp | null;
  searchError?: string;
  /** Ids of entries that are only shown as context lines. */
  contextIds: Set<number>;
  /**
   * With `collapseRepeats`: first line id → length of its run of repeated lines, whether it is expanded and – when
   * folded – how many of its hidden lines match the search (`hits`). With `onlyMatches` and a search nothing is folded.
   */
  repeats: Map<number, { count: number; expanded: boolean; hits?: number }>;
  total: number;
  unparsed: number;
}
