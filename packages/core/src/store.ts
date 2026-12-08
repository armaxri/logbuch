import { compileConfig, type CompiledConfig } from './compile';
import { levelAlias } from './levels';
import { displayValue, tryFormat, valueMeta, type ValueResolver } from './match';
import { cleanTerminal, splitText, INPUT_FILTERS, type InputFilter } from './terminal';
import { patternOf } from './patterns';
import { compare, termMatches } from './query';
import { formatElapsed, formatTimeAs, formatTimeOfDay, formatTimestamp, isYearless, parseDuration, resolveTimestamp, timeOfDay, zoneOffset, type TimeFormat } from './time';
import type {
  CompiledFormat, FacetResult, FacetValue, FormatDefinition, LineRecord, LogbuchConfig, LogEntry,
  DisplayMode, HighlightDefinition, QueryResult, QueryState, QueryTerm, Variant, WatchDefinition,
} from './types';

export interface LogStoreOptions {
  /** Built-in format catalogue (e.g. `BUILTIN_FORMATS` from `@logbuch/formats`). */
  builtins?: FormatDefinition[];
  /** Clock for live-input bookkeeping such as `absentFor` (default `Date.now`); for tests. */
  now?: () => number;
}

/** A watch with `absentFor` that has been silent for too long (see `checkAbsence`). */
export interface WatchAbsence {
  watch: WatchDefinition;
  /** Milliseconds without a matching live line. */
  silentMs: number;
  /** The last matching line before the silence, if any. */
  last: LogEntry | null;
}

export interface LogSourceText {
  /** Shown in the `origin` field/column, e.g. a file name or processor id. */
  name: string;
  text: string | (string | LineRecord)[];
}

/** Lines as text, or line records with host fields and a sequence number (see `LineRecord`). */
export type LogInput = string | (string | LineRecord)[];

/** Host data of one raw line (from a `LineRecord`). */
interface LineMeta { seq?: number; fields?: Record<string, string> }
/** Prepared input: lines (cleaned) and their host data (null when no line has any). */
interface Batch { lines: string[]; meta: (LineMeta | undefined)[] | null; filtered?: number }

/** What the last load brought (see `LogStore.loadSummary`, the viewer's `logbuch:loaded` event). */
export interface LoadSummary {
  /** Log lines (entries; a multi-line entry counts once) now in the store. */
  lines: number;
  /** Lines no format matched. */
  unparsed: number;
  /** Lines per format id. */
  formats: Record<string, number>;
  /** Older lines dropped by the line limit (`maxLines`). */
  dropped: number;
  /** Lines the input filter dropped (see `inputFilter`). */
  filtered: number;
  /** Duration of the load in ms. */
  ms: number;
}

export interface WatchStatus extends WatchDefinition {
  count: number;
  /** With `absentFor` during live input: ms since the last matching line once that is too long, else undefined. */
  silentMs?: number;
}

/** Result of `spanStats` for one span definition. Durations in ms. */
export interface SpanStats {
  name: string;
  count: number;
  p50: number | null;
  p95: number | null;
  max: number | null;
  mean: number | null;
  /** End lines of the slowest instances, slowest first. */
  slowest: LogEntry[];
  /** Start lines without an end line (yet), oldest first. */
  open: LogEntry[];
}

type Listener = () => void;
type WatchListener = (watch: WatchDefinition, entry: LogEntry) => void;

interface CompiledSpan { name: string; start: { field: string; re: RegExp }; end: { field: string; re: RegExp }; key?: string }
interface CompiledWatch {
  def: WatchDefinition; field?: string; re: RegExp; count: number;
  /** `absentFor` in ms. */
  absentMs?: number;
  /** Wall-clock time of the last matching live line, the line itself, and whether the watch is silent too long. */
  lastLive?: number; lastEntry?: LogEntry | null; absentSince?: number;
}
interface OriginState {
  last: LogEntry | null;
  block: { fc: CompiledFormat; lines: string[]; start: number; meta?: LineMeta } | null;
  /** Years added to `time.year` for stamps without a year, after the log crossed New Year (Dec → Jan). */
  yearShift?: number;
  /** Last time resolved from a stamp without a year. */
  lastYearless?: number;
}

const VIRTUAL_FIELDS: Record<string, (e: LogEntry) => string | undefined> = {
  pattern: (e) => patternOf(e),
};
/** Virtual fields that depend on the display time zone and format (see `LogStore.setTimeDisplay`). */
const TIME_PARTS = new Set(['time.date', 'time.clock']);

/**
 * Holds parsed entries. Feed it lines with `append`, read it with `query`.
 * Framework-free; usable in browsers, workers and Node.
 */
/**
 * A row colour rule as the viewer lists it: your own rules (added at runtime, `own: true`, tried first), then the
 * configuration's `highlights`. `key` identifies it for switching it off: `own:<name>`, or `<field>=<regex>`.
 */
export interface HighlightRule { key: string; name?: string; field?: string; regex: string; flags?: string; background: string; own: boolean }

export class LogStore {
  compiled!: CompiledConfig;
  entries: LogEntry[] = [];
  /** Number of entries dropped by the ring buffer. */
  dropped = 0;
  /** Entries dropped while loading (not by live input); the log had `entries.length + loadDropped` entries. */
  loadDropped = 0;
  /** Lines the input filter dropped during the last load. */
  private loadFiltered = 0;
  /** Raises (or lowers) the ring buffer size instead of `maxLines` from the config, e.g. "load all lines" once. */
  maxLinesOverride: number | null = null;
  /** Duration of the last `load`/`reparse` in ms. */
  lastLoadMs = 0;
  /** Names of all origins seen (see `loadSources` / `append(lines, origin)`). */
  origins = new Set<string>();
  /** Fields that have a value in at least one entry since the last load, and the ids of the formats that matched. */
  readonly fieldsPresent = new Set<string>();
  readonly formatsPresent = new Set<string>();

  private builtins: FormatDefinition[];
  private now: () => number;
  /** Wall-clock time of the first live line (absence is measured from here when nothing matched yet). */
  private liveSince: number | null = null;
  private lines: string[] = [];
  private lineOrigins: (string | undefined)[] = [];
  /** Host data per raw line (parallel to `lines`; undefined for plain text lines). */
  private lineMeta: (LineMeta | undefined)[] = [];
  /** Highest `seq` appended so far (`dedupe: "seq"`). */
  private lastSeq: number | null = null;
  /**
   * The host's line filter (see `InputFilter`): every line passes through it once as it enters the store, before
   * `input.terminal`. Overrides `input.filter` of the configuration. Lines already in the store are not filtered again.
   */
  inputFilter: InputFilter | null = null;
  /** Names for field values from the host, asked when the mappings have none (see `refreshMappings`). */
  get resolveValue(): ValueResolver | null { return this.resolver; }
  set resolveValue(fn: ValueResolver | null) { this.resolver = fn; this.searchTexts = new WeakMap(); this.queryCache = []; }
  private resolver: ValueResolver | null = null;
  /** Free-text haystack per entry (raw line and mapped names, see `searchText`). */
  private searchTexts = new WeakMap<LogEntry, string>();
  /** Mapped fields per compiled format (the fields whose names a free-text search also looks at). */
  private mappedFieldsOf = new WeakMap<CompiledFormat, string[]>();
  private lineNo = 0;
  private nextId = 0;
  private originState = new Map<string, OriginState>();
  private blockFormats: CompiledFormat[] = [];
  private spans: CompiledSpan[] = [];
  private openSpans = new Map<string, LogEntry>();
  private watches: CompiledWatch[] = [];
  private extraWatches: WatchDefinition[] = [];
  /** Names of configured watches the user hid. */
  private hiddenWatches = new Set<string>();
  private notifyWatches = false;
  /** Clock corrections per origin (ms): from `time.offsets`, overridden at runtime with `setTimeOffset`. */
  private configOffsets = new Map<string, number>();
  private runtimeOffsets = new Map<string, number>();
  private listeners = new Set<Listener>();
  private watchListeners = new Set<WatchListener>();
  /** Bumped by every change other than appending entries at the end; cached query passes are only extended while it stays. */
  private structVersion = 0;
  /** Entry ids below this were seen by a cached query pass; changing such an entry bumps `structVersion`. */
  private queryFrontier = 0;
  /** Filter/facet passes of recent queries (perf: highlight-only searches and live appends reuse them). */
  private queryCache: QueryPass[] = [];
  private facetIdx: FacetIndex | null = null;
  /** Outcome of field terms per term, format and value while a query pass runs (see `termHolds`). */
  private termMemo: WeakMap<QueryTerm, Map<CompiledFormat | null, Map<string, boolean>>> | null = null;

  constructor(config: LogbuchConfig = {}, options: LogStoreOptions = {}) {
    this.builtins = options.builtins ?? [];
    this.now = options.now ?? Date.now;
    this.setConfig(config, false);
  }

  get config(): LogbuchConfig { return this.compiled.config; }
  get builtinFormats(): FormatDefinition[] { return this.builtins; }

  /* ---------------- configuration ---------------- */

  /** Replace the configuration and re-parse everything. Throws on invalid config. */
  setConfig(config: LogbuchConfig, reparse = true): void {
    const compiled = compileConfig(config, this.builtins);
    const rule = (r: { field?: string; regex: string; flags?: string }, what: string) => {
      try { return { field: r.field ?? 'msg', re: new RegExp(r.regex, (r.flags ?? '').replace(/[gy]/g, '')) }; } catch (e) { throw new Error(`${what}: ${(e as Error).message}`); }
    };
    const spans = (config.spans ?? []).map((s) => ({ name: s.name, key: s.key, start: rule(s.start, `span "${s.name}" start`), end: rule(s.end, `span "${s.name}" end`) }));
    const offsets = new Map<string, number>();
    if (config.input?.filter && !INPUT_FILTERS[config.input.filter]) throw new Error(`input.filter: unknown input filter "${config.input.filter}" (add it with registerInputFilter)`);
    for (const [origin, v] of Object.entries(config.time?.offsets ?? {})) {
      const ms = parseDuration(v);
      if (ms == null) throw new Error(`time.offsets["${origin}"]: "${v}" is no duration (e.g. "+1.8s", "-250ms" or -250)`);
      offsets.set(origin, ms);
    }
    this.configOffsets = offsets;
    this.compiled = compiled;
    this.searchTexts = new WeakMap(); this.mappedFieldsOf = new WeakMap();
    this.structVersion++;
    this.spans = spans;
    this.compileWatches();
    this.blockFormats = this.compiled.formats.filter((f) => f.block);
    if (reparse) this.reparse();
  }

  /** Replace the built-in catalogue. */
  setBuiltins(builtins: FormatDefinition[], reparse = true): void {
    this.builtins = builtins;
    this.setConfig(this.config, reparse);
  }

  /** Switch a format (custom or built-in) to off/plain/emoji and re-parse. */
  setVariant(formatId: string, variant: Variant): void {
    const cfg: LogbuchConfig = structuredClone(this.config);
    const custom = cfg.formats?.find((f) => f.id === formatId);
    if (custom) custom.variant = variant;
    else cfg.builtins = { ...(cfg.builtins ?? {}), [formatId]: variant };
    this.setConfig(cfg);
  }

  onChange(fn: Listener): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  /** Called for every appended (live) entry that matches a watch. */
  onWatch(fn: WatchListener): () => void { this.watchListeners.add(fn); return () => this.watchListeners.delete(fn); }
  private emit() { for (const fn of this.listeners) fn(); }

  /* ---------------- input ---------------- */

  /** Replace all content. Accepts text, lines, or line records (`{ text, seq, fields }`). */
  load(text: LogInput, origin?: string): void {
    const t0 = now();
    this.reset();
    this.lastSeq = null;
    const batch = this.prepare(text, true, origin);
    this.loadFiltered = batch.filtered ?? 0;
    this.ingestTail(batch, origin);
    // a multi-line block still open at the end of the text is complete (as in loadSources / loadAsync)
    this.closeBlocks();
    this.finishLoad(t0);
  }

  /** Replace all content with several logs, merged by timestamp. */
  loadSources(sources: LogSourceText[]): void {
    const t0 = now();
    this.reset();
    this.lastSeq = null;
    this.loadFiltered = 0;
    for (const s of sources) { const b = this.prepare(s.text, false, s.name); this.loadFiltered += b.filtered ?? 0; this.ingestAll(b, s.name, false); }
    this.closeBlocks();
    this.finishLoad(t0);
  }

  /**
   * Like `load`, but parses in time slices so the UI stays responsive for very large logs.
   * Calls `onProgress(done, total)` between slices.
   */
  async loadAsync(text: LogInput, options: { origin?: string; sliceMs?: number; onProgress?: (done: number, total: number) => void } = {}): Promise<void> {
    this.lastSeq = null;
    const batch = this.prepare(text, true, options.origin);
    this.loadFiltered = batch.filtered ?? 0;
    const { lines, meta } = batch;
    const t0 = now();
    const slice = options.sliceMs ?? 25;
    // only the tail can survive the ring buffer: parse just that (see `ingestTail`)
    for (let tail = this.tailLength(); ; tail = this.longerTail(tail)) {
      this.reset();
      const skip = this.loadSkip(lines.length, tail);
      this.lineNo = skip;
      let i = skip;
      while (i < lines.length) {
        const start = now();
        const prev = this.notifyWatches; this.notifyWatches = false;
        while (i < lines.length && now() - start < slice) {
          const end = Math.min(lines.length, i + 2000);
          for (; i < end; i++) this.take(lines[i], meta?.[i], options.origin);
        }
        this.notifyWatches = prev;
        options.onProgress?.(i - skip, lines.length - skip);
        if (i < lines.length) await new Promise((r) => setTimeout(r, 0));
      }
      this.closeBlocks();
      if (this.cutTail(skip)) break;
    }
    await this.warmPatterns(slice);
    this.finishLoad(t0);
  }

  /** Lines parsed by a load that holds more lines than the ring buffer keeps: `maxLines` plus a margin. */
  private tailLength(): number { return this.maxLines + Math.min(1000, this.maxLines); }

  /** The tail of `tail` lines held too few entries (multi-line entries): a longer one, by the lines per entry seen. */
  private longerTail(tail: number): number {
    const perEntry = tail / Math.max(1, this.entries.length);
    return Math.max(Math.ceil(tail * 1.2), Math.ceil(this.tailLength() * perEntry * 1.05));
  }

  /** Lines to skip at the start of a load of `n` lines when only the last `tail` lines need parsing (0: parse all). */
  private loadSkip(n: number, tail: number): number {
    return n > this.maxLines * 1.1 ? Math.max(0, n - tail) : 0;
  }

  /**
   * Perf: a load with far more lines than the ring buffer keeps parses only the tail (plus a margin so multi-line
   * entries start cleanly) instead of parsing everything and dropping most of it. Too few entries in the tail
   * (many multi-line entries): parse a longer one.
   */
  private ingestTail(batch: Batch, origin?: string) {
    const { lines, meta } = batch;
    for (let tail = this.tailLength(); ; tail = this.longerTail(tail)) {
      const skip = this.loadSkip(lines.length, tail);
      this.reset();
      if (!skip) { this.ingestAll(batch, origin); return; }
      this.lineNo = skip;
      for (let i = skip; i < lines.length; i++) this.take(lines[i], meta?.[i], origin);
      if (this.cutTail(skip)) return;
    }
  }

  /** After parsing a tail (`skip` lines not parsed): keep the last `maxLines` entries; false when the tail was too short. */
  private cutTail(skip: number): boolean {
    if (!skip) return true;
    const max = this.maxLines;
    if (this.entries.length < max + 20) return false;
    const cut = this.entries.length - max;
    this.entries.splice(0, cut);
    // the skipped lines count as dropped (lines, not entries: they were never parsed)
    this.dropped += cut + skip; this.loadDropped += cut + skip;
    this.structVersion++;
    this.rebuildLines();
    this.recountWatches();
    return true;
  }

  /** Normalise message patterns in slices after a large load, so the first query does not do it in one long task. */
  private async warmPatterns(sliceMs: number) {
    if (!(this.config.facets ?? []).some((f) => f.field === 'pattern')) return;
    const list = this.entries;
    let start = now();
    for (let i = Math.max(0, list.length - this.maxLines); i < list.length; i++) {
      patternOf(list[i]);
      if ((i & 1023) === 1023 && now() - start > sliceMs) { await new Promise((r) => setTimeout(r, 0)); start = now(); if (list !== this.entries) return; }
    }
  }

  /**
   * Append complete lines (a live stream). With `origin`, entries are tagged and merged by time. Line records
   * (`{ text, seq, fields }`) keep their `seq` on the entry; with `dedupe: "seq"` records whose `seq` is not greater
   * than the last appended one are ignored. Returns the number of lines taken.
   */
  append(lines: (string | LineRecord)[], origin?: string): number {
    if (!lines.length) return 0;
    const batch = this.prepare(lines, true, origin);
    if (!batch.lines.length) return 0;
    this.liveSince ??= this.now();
    this.notifyWatches = true;
    this.ingestAll(batch, origin, true);
    this.notifyWatches = false;
    this.trim(true);
    this.emit();
    return batch.lines.length;
  }

  /** Text as the store reads it: split into lines (terminal text only at `\n`), without cleaning. */
  splitText(text: string): string[] { return splitText(text, !!this.config.input?.terminal); }

  /**
   * Lines as they are parsed: text split into lines, terminal text cleaned (`input.terminal`), line records taken
   * apart; with `dedupe: "seq"` (and `dedupe` true) records at or below the last `seq` are dropped.
   */
  private prepare(input: LogInput, dedupe: boolean, origin?: string): Batch {
    const term = !!this.config.input?.terminal;
    const filter = this.inputFilter ?? (this.config.input?.filter ? INPUT_FILTERS[this.config.input.filter] ?? null : null);
    const ctx = { origin };
    /** The text to keep for a line, or null to drop it. */
    const clean = (line: string): string | null => {
      let t: string | null = line;
      if (filter) { const r = filter(line, ctx); t = r == null ? null : String(r); }
      return t != null && term ? cleanTerminal(t) : t;
    };
    let filtered = 0;
    if (typeof input === 'string') {
      const lines = splitText(input, term);
      if (!term && !filter) return { lines, meta: null };
      const out: string[] = [];
      for (const l of lines) { const t = clean(l); if (t != null) out.push(t); else filtered++; }
      return { lines: out, meta: null, filtered };
    }
    const bySeq = dedupe && this.config.dedupe === 'seq';
    const lines: string[] = [];
    let meta: (LineMeta | undefined)[] | null = null;
    for (const x of input) {
      if (typeof x === 'string') { const t = clean(x); if (t != null) { lines.push(t); meta?.push(undefined); } else filtered++; continue; }
      if (x == null || typeof x !== 'object') continue;
      const seq = typeof x.seq === 'number' && Number.isFinite(x.seq) ? x.seq : undefined;
      if (bySeq && seq !== undefined) {
        if (this.lastSeq !== null && seq <= this.lastSeq) continue;
        this.lastSeq = seq;
      }
      const text = clean(String(x.text ?? ''));
      if (text == null) { filtered++; continue; }
      const fields = x.fields && typeof x.fields === 'object' ? Object.fromEntries(Object.entries(x.fields).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])) : undefined;
      if (!meta) meta = lines.map(() => undefined);
      lines.push(text);
      meta.push(seq === undefined && !fields ? undefined : { ...(seq !== undefined ? { seq } : {}), ...(fields ? { fields } : {}) });
    }
    return { lines, meta, filtered };
  }

  /** The highest `seq` appended so far (null before the first record with one). */
  get lastSequence(): number | null { return this.lastSeq; }

  /**
   * Show field values again after the host's names changed (`resolveValue`, or mapping tables edited in place):
   * cached display texts and facet labels are dropped and listeners notified – without parsing the lines again.
   */
  refreshMappings(): void {
    for (const fc of this.compiled.formats) fc.cache.clear();
    this.searchTexts = new WeakMap();
    // field terms and free text also look at the names (see `termMatches`, `searchText`): filter passes are stale
    this.queryCache = [];
    this.emit();
  }

  /**
   * The text a free-text search looks at: the raw line and, unless `search.mappedText` is false, the names shown for
   * its mapped values (mapping tables, ranges, decoders and `resolveValue`) – a search finds what the cell shows.
   */
  searchText(e: LogEntry): string {
    if (e.unparsed || !e.format || this.config.search?.mappedText === false) return e.raw;
    let s = this.searchTexts.get(e);
    if (s !== undefined) return s;
    let fields = this.mappedFieldsOf.get(e.format);
    if (!fields) {
      const set = new Set(Object.keys(e.format.maps));
      // a host resolver may name any field: the ones the user sees (columns with values, facets)
      if (this.resolver) {
        for (const c of this.config.columns ?? []) if (c.field && c.mapped !== false) set.add(c.field);
        for (const f of this.config.facets ?? []) set.add(f.field);
      }
      for (const f of ['msg', 'time', 'raw']) set.delete(f);
      this.mappedFieldsOf.set(e.format, fields = [...set]);
    }
    s = e.raw;
    for (const f of fields) {
      const v = e.fields[f];
      if (v == null || v === '') continue;
      const d = displayValue(e, f, v, undefined, this.resolver);
      if (d !== v) s += `\n${d}`;
    }
    this.searchTexts.set(e, s);
    return s;
  }

  clear(): void { this.reset(); this.lastSeq = null; this.emit(); }

  /** Re-parse the retained raw lines with the current configuration. */
  reparse(): void {
    const lines = this.lines, origins = this.lineOrigins, metas = this.lineMeta;
    const { dropped, loadDropped, liveSince } = this;
    // silences measured during live input cannot be measured again: keep them by line (raw text and occurrence)
    const liveGaps = new Map<string, NonNullable<LogEntry['absence']>>();
    const seen = new Map<string, number>();
    const keyOf = (e: LogEntry) => { const n = (seen.get(e.raw) ?? 0) + 1; seen.set(e.raw, n); return `${n}\u0000${e.raw}`; };
    for (const e of this.entries) { const k = keyOf(e); if (e.absence?.live) liveGaps.set(k, e.absence); }
    const t0 = now();
    this.reset();
    this.liveSince = liveSince;
    for (let i = 0; i < lines.length; i++) this.take(lines[i], metas[i], origins[i]);
    this.closeBlocks();
    this.dropped += dropped; this.loadDropped += loadDropped;
    if (liveGaps.size) { seen.clear(); for (const e of this.entries) { const g = liveGaps.get(keyOf(e)); if (g) e.absence = g; } }
    this.finishLoad(t0);
  }

  /** Close open multi-line blocks (e.g. at end of stream). */
  flush(): void { this.closeBlocks(); this.emit(); }

  /**
   * Permanently remove all entries before `entry`, e.g. "remove older logs".
   * Survives `reparse`. Returns the number of removed entries.
   */
  removeBefore(entry: LogEntry): number {
    const idx = this.posOf(entry);
    if (idx <= 0) return 0;
    this.entries.splice(0, idx);
    this.structVersion++;
    this.rebuildLines();
    this.recountWatches();
    this.emit();
    return idx;
  }

  /**
   * Put back entries removed by `removeBefore` or `clear` (undo). They go before the current entries; entries that
   * arrived since keep their order after them and get new ids and line numbers when those would collide.
   */
  restore(removed: LogEntry[]): void {
    if (!removed.length) return;
    const last = removed[removed.length - 1];
    let nextId = Math.max(...removed.map((e) => e.id)) + 1;
    let nextLine = last.line + last.raw.split('\n').length;
    const cur = this.entries;
    if (cur.length && (cur[0].id < nextId || cur[0].line < nextLine)) {
      const shift = Math.max(0, nextLine - cur[0].line);
      for (const e of cur) { e.id = nextId++; e.line += shift; }
      this.lineNo += shift;
    }
    this.nextId = Math.max(this.nextId, nextId, cur.length ? cur[cur.length - 1].id + 1 : 0);
    this.lineNo = Math.max(this.lineNo, nextLine);
    for (const e of removed) {
      if (e.fields.origin) this.origins.add(e.fields.origin);
      if (e.format) this.formatsPresent.add(e.format.id);
      for (const k in e.fields) if (e.fields[k] != null && e.fields[k] !== '') this.fieldsPresent.add(k);
    }
    this.entries = removed.concat(cur);
    this.structVersion++;
    this.rebuildLines();
    this.recountWatches();
    this.emit();
  }

  /** What the last load brought: lines, unparsed lines, lines per format, lines dropped by the limit or the filter. */
  loadSummary(): LoadSummary {
    const formats: Record<string, number> = {};
    let unparsed = 0;
    for (const e of this.entries) {
      if (e.unparsed || !e.format) unparsed++;
      else formats[e.format.id] = (formats[e.format.id] ?? 0) + 1;
    }
    return { lines: this.entries.length, unparsed, formats, dropped: this.loadDropped, filtered: this.loadFiltered, ms: Math.round(this.lastLoadMs) };
  }

  private finishLoad(t0: number) {
    if (this.origins.size > 1) this.sortByTime();
    this.trim();
    this.markGaps();
    this.lastLoadMs = now() - t0;
    this.emit();
  }

  private reset() {
    this.structVersion++; this.queryCache = []; this.facetIdx = null;
    this.lines = []; this.lineOrigins = []; this.lineMeta = []; this.entries = []; this.nextId = 0; this.lineNo = 0; this.dropped = 0; this.loadDropped = 0;
    this.originState.clear(); this.openSpans.clear(); this.origins.clear(); this.epochKnown = null; this.liveSince = null;
    this.fieldsPresent.clear(); this.formatsPresent.clear();
    for (const w of this.watches) w.count = 0;
  }

  private rebuildLines() {
    this.lines = []; this.lineOrigins = []; this.lineMeta = [];
    for (const e of this.entries) {
      const parts = e.raw.split('\n');
      const meta = e.seq !== undefined || e.hostFields ? { ...(e.seq !== undefined ? { seq: e.seq } : {}), ...(e.hostFields ? { fields: e.hostFields } : {}) } : undefined;
      for (let i = 0; i < parts.length; i++) { this.lines.push(parts[i]); this.lineOrigins.push(e.fields.origin); this.lineMeta.push(i ? undefined : meta); }
    }
  }

  private ingestAll(batch: Batch, origin?: string, live = false) {
    const { lines, meta } = batch;
    for (let i = 0; i < lines.length; i++) this.take(lines[i], meta?.[i], origin, live);
    if (!live) this.trim();
  }

  /** Keep one raw line (for parsing again) and parse it. */
  private take(line: string, meta: LineMeta | undefined, origin?: string, live = false) {
    this.lines.push(line); this.lineOrigins.push(origin); this.lineMeta.push(meta);
    this.ingest(line, this.lineNo++, origin, live, meta);
  }

  private state(origin = ''): OriginState {
    let s = this.originState.get(origin);
    if (!s) { s = { last: null, block: null }; this.originState.set(origin, s); }
    return s;
  }

  private ingest(line: string, lineNo: number, origin?: string, live = false, meta?: LineMeta) {
    if (origin) this.origins.add(origin);
    const st = this.state(origin);
    if (st.block) {
      st.block.lines.push(line);
      if (st.block.fc.block!.end.test(line) || st.block.lines.length >= st.block.fc.block!.maxLines) this.closeBlock(st, origin, live);
      return;
    }
    const last = st.last;
    if (last?.format?.continuation && last.format.continuation.test(line)) {
      (last.extra ??= []).push(line);
      last.raw += '\n' + line;
      last.pattern = undefined;
      if (last.id < this.queryFrontier) this.structVersion++;
      return;
    }
    for (const fc of this.blockFormats) {
      const b = fc.block!;
      if (b.start.test(line) && !b.end.test(line)) { st.block = { fc, lines: [line], start: lineNo, meta }; return; }
    }
    this.push(st, line, this.match(line), lineNo, origin, live, meta);
  }

  private closeBlocks() { for (const [origin, st] of this.originState) if (st.block) this.closeBlock(st, origin || undefined, false); }

  private closeBlock(st: OriginState, origin: string | undefined, live: boolean) {
    const { fc, lines, start, meta } = st.block!;
    st.block = null;
    const text = lines.join(fc.block!.join);
    const f = tryFormat(fc, text);
    this.push(st, lines.join('\n'), f ? { fc, f } : this.match(text), start, origin, live, meta);
  }

  private match(line: string): { fc: CompiledFormat; f: Record<string, string> } | null {
    for (const fc of this.compiled.formats) {
      const f = tryFormat(fc, line);
      if (f) return { fc, f };
    }
    return null;
  }

  /** Epoch ms of the fields; stamps without a year (syslog, klog, logcat) move to the next year after New Year. */
  private resolveTs(st: OriginState, f: Record<string, string>, fc: CompiledFormat): number | null {
    const year = this.compiled.year + (st.yearShift ?? 0);
    let ts = resolveTimestamp(f, { zone: fc.timeZone, year });
    if (ts == null || !isYearless(f)) return ts;
    // a jump back by more than half a year: Dec 31 → Jan 1
    if (st.lastYearless != null && ts < st.lastYearless - 183 * 86400000) {
      st.yearShift = (st.yearShift ?? 0) + 1;
      ts = resolveTimestamp(f, { zone: fc.timeZone, year: year + 1 });
    }
    if (ts != null) st.lastYearless = ts;
    return ts;
  }

  private push(st: OriginState, raw: string, r: { fc: CompiledFormat; f: Record<string, string> } | null, line: number, origin: string | undefined, live: boolean, meta?: LineMeta) {
    let e: LogEntry;
    // host fields lie under the parsed ones; `seq` is offered as a field too unless the host set one
    const host = meta ? { ...(meta.seq !== undefined ? { seq: String(meta.seq) } : {}), ...meta.fields } : null;
    if (r) {
      if (host) r.f = { ...host, ...r.f };
      if (origin) r.f.origin = origin;
      e = {
        id: this.nextId++, line, raw, format: r.fc, fields: r.f,
        ts: this.resolveTs(st, r.f, r.fc),
        tod: timeOfDay(r.f.time),
      };
      const off = this.timeOffset(origin);
      if (off) { if (e.ts != null) e.ts += off; if (e.tod != null) e.tod += off; }
      st.last = e;
    } else {
      e = { id: this.nextId++, line, raw, fields: { ...host, ...(origin ? { origin } : {}) }, ts: null, tod: null, unparsed: true };
      st.last = null;
    }
    if (meta) {
      if (meta.seq !== undefined) e.seq = meta.seq;
      if (meta.fields) e.hostFields = meta.fields;
    }
    if (this.spans.length) this.applySpans(e);
    if (this.watches.length) this.applyWatches(e);
    if (r) {
      this.formatsPresent.add(r.fc.id);
      for (const k in e.fields) if (e.fields[k] != null && e.fields[k] !== '') this.fieldsPresent.add(k);
    }
    if (live && origin && this.origins.size > 1) this.insertByTime(e);
    else this.entries.push(e);
  }

  private applySpans(e: LogEntry) {
    const key = (e.ts ?? e.tod);
    for (const s of this.spans) {
      const k = `${s.name}\u0000${s.key ? e.fields[s.key] ?? '' : ''}\u0000${e.fields.origin ?? ''}`;
      const endVal = e.unparsed && s.end.field === 'msg' ? e.raw : e.fields[s.end.field];
      if (endVal != null && s.end.re.test(endVal)) {
        const start = this.openSpans.get(k);
        if (start) {
          const sk = start.ts ?? start.tod;
          if (sk != null && key != null) {
            let d = key - sk;
            // clock times only: an end before the start crossed midnight
            if (d < 0 && e.ts == null && start.ts == null) d += 86_400_000;
            e.fields.span = s.name; e.fields.duration = String(Math.max(0, d)); e.spanStart = start.id;
          }
          this.openSpans.delete(k);
        }
      }
      const startVal = e.unparsed && s.start.field === 'msg' ? e.raw : e.fields[s.start.field];
      if (startVal != null && s.start.re.test(startVal)) this.openSpans.set(k, e);
    }
  }

  /* ---------------- span analysis ---------------- */

  /** Names of the configured spans. */
  get spanNames(): string[] { return this.spans.map((s) => s.name); }

  /**
   * Statistics per span definition over all loaded lines: count, p50/p95/max duration, the slowest instances
   * (their end lines, slowest first) and spans that started but have no end line yet (oldest first).
   * With `within` (e.g. the visible lines of a query), only end lines – and for open spans start lines – in that
   * list count.
   */
  spanStats(options: { name?: string; slowest?: number; within?: Iterable<LogEntry> } = {}): SpanStats[] {
    const names = this.spans.map((s) => s.name).filter((n) => !options.name || n === options.name);
    const durations = new Map<string, LogEntry[]>(names.map((n) => [n, []]));
    const scope = options.within ? new Set<LogEntry>(options.within) : null;
    for (const e of scope ?? this.entries) {
      const n = e.fields.span;
      if (n === undefined || e.fields.duration === undefined) continue;
      durations.get(n)?.push(e);
    }
    const present = new Set<number>();
    for (const e of scope ?? this.entries) present.add(e.id);
    const open = new Map<string, LogEntry[]>(names.map((n) => [n, []]));
    for (const [k, e] of this.openSpans) {
      const n = k.slice(0, k.indexOf('\u0000'));
      if (present.has(e.id)) open.get(n)?.push(e);
    }
    return names.map((name) => {
      const ends = durations.get(name)!;
      const sorted = ends.map((e) => +e.fields.duration).sort((a, b) => a - b);
      const pct = (p: number) => (sorted.length ? sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] : null);
      const slowest = [...ends].sort((a, b) => +b.fields.duration - +a.fields.duration).slice(0, options.slowest ?? 20);
      const o = open.get(name)!.sort((a, b) => (this.timeKey(a) ?? 0) - (this.timeKey(b) ?? 0));
      return {
        name, count: sorted.length, p50: pct(0.5), p95: pct(0.95), max: sorted.length ? sorted[sorted.length - 1] : null,
        mean: sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : null, slowest, open: o,
      };
    });
  }

  /** The start line of a span whose end line is `end` (if still loaded). */
  spanStartOf(end: LogEntry): LogEntry | undefined {
    if (end.spanStart === undefined) return undefined;
    const e = this.entries[this.idIndex(end.spanStart)];
    return e?.id === end.spanStart ? e : this.entries.find((x) => x.id === end.spanStart);
  }

  /* ---------------- watches ---------------- */

  private compileWatches() {
    const defs = [...(this.compiled.config.watches ?? []).filter((w) => !this.hiddenWatches.has(w.name)), ...this.extraWatches];
    const prev = new Map(this.watches.map((w) => [w.def.name, w]));
    this.watches = defs.map((d) => {
      let re: RegExp;
      // no `g`/`y`: they make `test` stateful, so every other matching line would be missed
      try { re = new RegExp(d.regex, (d.flags ?? 'i').replace(/[gy]/g, '')); }
      catch (e) { throw new Error(`watch "${d.name}": ${(e as Error).message}`); }
      const absentMs = d.absentFor == null || d.absentFor === '' ? undefined : parseDuration(d.absentFor);
      if (absentMs === null || (absentMs !== undefined && absentMs <= 0)) throw new Error(`watch "${d.name}": absentFor "${d.absentFor}" is no duration (e.g. "30s", "2m")`);
      const p = prev.get(d.name);
      return { def: d, field: d.field, re, count: 0, absentMs, lastLive: p?.lastLive, lastEntry: p?.lastEntry, absentSince: p?.absentSince };
    });
  }

  private applyWatches(e: LogEntry) {
    e.watch = undefined;
    for (let i = 0; i < this.watches.length; i++) {
      const w = this.watches[i];
      const v = w.field ? e.fields[w.field] : e.raw;
      if (v == null || !w.re.test(v)) continue;
      w.count++;
      if (e.watch === undefined) e.watch = i;
      if (this.notifyWatches) {
        if (w.absentMs !== undefined) {
          const t = this.now();
          // the line that ends a silence carries how long it was (the table marks the gap before it)
          if (w.absentSince !== undefined) e.absence = { watch: w.def.name, ms: t - (w.lastLive ?? this.liveSince ?? t), live: true };
          w.lastLive = t; w.lastEntry = e; w.absentSince = undefined;
        }
        for (const fn of this.watchListeners) fn(w.def, e);
      }
    }
  }

  private recountWatches() {
    for (const w of this.watches) w.count = 0;
    for (const e of this.entries) this.applyWatches(e);
    this.markGaps();
  }

  /**
   * Heartbeat watches (`absentFor`) in loaded lines: a matching line whose time is more than `absentFor` after the
   * previous matching line gets `absence` (no notification). Silences measured during live input stay.
   */
  private markGaps() {
    const names = new Set(this.watches.map((w) => w.def.name));
    for (const e of this.entries) if (e.absence && (!e.absence.live || !names.has(e.absence.watch))) e.absence = undefined;
    for (const w of this.watches) {
      if (w.absentMs === undefined) continue;
      let prev: number | null = null;
      for (const e of this.entries) {
        const v = w.field ? e.fields[w.field] : e.raw;
        if (v == null) continue;
        w.re.lastIndex = 0;
        if (!w.re.test(v)) continue;
        const k = this.timeKey(e);
        if (k == null) continue;
        if (prev !== null && k - prev > w.absentMs && !e.absence) e.absence = { watch: w.def.name, ms: k - prev };
        prev = k;
      }
    }
  }

  /** Add a watch at runtime (not part of the config). */
  addWatch(def: WatchDefinition): void {
    this.extraWatches.push(def);
    this.compileWatches();
    this.recountWatches();
    this.emit();
  }

  /** Change a watch added at runtime (name, regex, colour, notify, threshold). */
  updateWatch(name: string, patch: Partial<WatchDefinition>): void {
    this.extraWatches = this.extraWatches.map((w) => (w.name === name ? { ...w, ...patch } : w));
    this.compileWatches();
    this.recountWatches();
    this.emit();
  }

  /** True if the watch comes from the configuration (cannot be removed at runtime). */
  isConfigWatch(name: string): boolean { return (this.compiled.config.watches ?? []).some((w) => w.name === name); }

  /** Hide or show a configured watch (it stops counting and marking while hidden). */
  setWatchHidden(name: string, hidden: boolean): void {
    if (hidden) this.hiddenWatches.add(name); else this.hiddenWatches.delete(name);
    this.compileWatches();
    this.recountWatches();
    this.emit();
  }

  /** Configured watches that are hidden. */
  get hiddenConfigWatches(): WatchDefinition[] {
    return (this.compiled.config.watches ?? []).filter((w) => this.hiddenWatches.has(w.name) && !this.extraWatches.some((x) => x.name === w.name));
  }

  removeWatch(name: string): void {
    this.extraWatches = this.extraWatches.filter((w) => w.name !== name);
    this.compileWatches();
    this.recountWatches();
    this.emit();
  }

  watchStatus(): WatchStatus[] {
    const t = this.now();
    return this.watches.map((w) => ({ ...w.def, count: w.count, ...(w.absentSince !== undefined ? { silentMs: t - (w.lastLive ?? this.liveSince ?? t) } : {}) }));
  }

  /**
   * Heartbeats: call regularly during live input (e.g. every second). Returns the watches with `absentFor` that just
   * became silent – no matching live line for at least that long; each silence is reported once.
   */
  checkAbsence(): WatchAbsence[] {
    if (this.liveSince === null) return [];
    const t = this.now(), out: WatchAbsence[] = [];
    for (const w of this.watches) {
      if (w.absentMs === undefined || w.absentSince !== undefined) continue;
      const from = w.lastLive ?? this.liveSince;
      if (t - from < w.absentMs) continue;
      w.absentSince = t;
      out.push({ watch: w.def, silentMs: t - from, last: w.lastEntry ?? null });
    }
    return out;
  }
  watchOf(e: LogEntry): WatchDefinition | undefined { return e.watch !== undefined ? this.watches[e.watch]?.def : undefined; }
  get runtimeWatches(): WatchDefinition[] { return [...this.extraWatches]; }

  /* ---------------- clock offsets ---------------- */

  /** Clock correction of an origin in ms (0 when none); added to its time keys and shown times. */
  timeOffset(origin: string | undefined): number {
    if (origin === undefined) origin = '';
    return this.runtimeOffsets.get(origin) ?? this.configOffsets.get(origin) ?? 0;
  }

  /** All origins with a clock correction (configured or set at runtime), in ms. */
  timeOffsets(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [o, v] of this.configOffsets) out[o] = v;
    for (const [o, v] of this.runtimeOffsets) out[o] = v;
    for (const o of Object.keys(out)) if (!out[o]) delete out[o];
    return out;
  }

  /** Offsets set with `setTimeOffset` (they win over `time.offsets` of the config), e.g. to save them. */
  get runtimeTimeOffsets(): Record<string, number> { return Object.fromEntries(this.runtimeOffsets); }

  /**
   * Shift the clock of one origin (`''` for lines without origin) by `ms`; `null` goes back to the configured offset.
   * Entries are shifted in place and merged logs re-sorted, without parsing again.
   */
  setTimeOffset(origin: string, ms: number | null): void {
    const before = this.timeOffset(origin);
    if (ms == null) this.runtimeOffsets.delete(origin); else this.runtimeOffsets.set(origin, ms);
    const delta = this.timeOffset(origin) - before;
    if (!delta) { this.emit(); return; }
    this.structVersion++;
    for (const e of this.entries) {
      if ((e.fields.origin ?? '') !== origin || e.unparsed) continue;
      if (e.ts != null) e.ts += delta;
      if (e.tod != null) e.tod += delta;
    }
    if (this.origins.size > 1) this.sortByTime();
    this.markGaps();
    this.emit();
  }

  /* ---------------- ordering & trimming ---------------- */

  /** Time key used for ordering, ranges and the timeline: epoch ms, or ms-of-day if no dates are known. */
  timeKey(e: LogEntry): number | null { return e.ts ?? (this.hasEpoch() ? null : e.tod); }

  /** True when lines carry dates (epoch timestamps), not only clock times. */
  get hasDates(): boolean { return this.hasEpoch(); }

  /** Earliest and latest timestamp (epoch ms) of the loaded lines, or null without dates. */
  dateRange(): { min: number; max: number } | null {
    let min = Infinity, max = -Infinity;
    for (const e of this.entries) if (e.ts != null) { if (e.ts < min) min = e.ts; if (e.ts > max) max = e.ts; }
    return min <= max ? { min, max } : null;
  }

  private epochKnown: boolean | null = null;
  private hasEpoch(): boolean {
    if (this.epochKnown === null || this.entries.length < 50) {
      let found = false;
      for (let i = 0; i < Math.min(this.entries.length, 2000); i++) if (this.entries[i].ts != null) { found = true; break; }
      this.epochKnown = found;
    }
    return this.epochKnown;
  }

  /** Stable merge by time; entries without a time keep the time of their predecessor (same origin). */
  private sortByTime() {
    this.structVersion++;
    const carry = new Map<string, number>();
    const keyed = this.entries.map((e, i) => {
      const o = e.fields.origin ?? '';
      let k = this.timeKey(e);
      if (k == null) k = carry.get(o) ?? -Infinity; else carry.set(o, k);
      return { e, k, i };
    });
    keyed.sort((a, b) => a.k - b.k || a.i - b.i);
    this.entries = keyed.map((x) => x.e);
  }

  private insertByTime(e: LogEntry) {
    const k = this.timeKey(e);
    const n = this.entries.length;
    if (k == null || !n) { this.entries.push(e); return; }
    let i = n;
    for (let steps = 0; i > 0 && steps < 20000; steps++) {
      const pk = this.timeKey(this.entries[i - 1]);
      if (pk == null || pk <= k) break;
      i--;
    }
    if (i === n) this.entries.push(e); else { this.entries.splice(i, 0, e); this.structVersion++; }
  }

  /**
   * Increases with every change to the entries other than appending new ones at the end (load, trim, removal, clock
   * offsets, re-sorting …). Equal values mean `entries` only grew at the end – for incremental work in views.
   */
  get changeVersion(): number { return this.structVersion; }

  /** Ring buffer size in effect (`maxLinesOverride` or `maxLines` from the config). */
  get maxLines(): number { return this.maxLinesOverride ?? this.compiled.maxLines; }

  private trim(live = false) {
    const max = this.maxLines;
    if (this.entries.length > max * 1.1) {
      const cut = this.entries.length - max;
      this.shiftFacetIndex(cut);
      this.entries.splice(0, cut);
      this.structVersion++;
      if (this.facetIdx) this.facetIdx.version = this.structVersion;
      this.dropped += cut;
      if (!live) this.loadDropped += cut;
      this.rebuildLines();
      this.recountWatches();
    } else if (this.lines.length > max * 1.5) {
      this.rebuildLines();
    }
  }

  /* ---------------- presentation helpers ---------------- */

  /** Value of a field, including virtual fields such as `pattern`. */
  value(e: LogEntry, field: string): string | undefined {
    const v = VIRTUAL_FIELDS[field];
    if (v) return v(e);
    if (TIME_PARTS.has(field) && e.fields[field] === undefined) return this.timePart(e, field === 'time.date');
    return e.fields[field];
  }

  /** Getter of a virtual field (`pattern`, `time.date`, `time.clock`), undefined for ordinary fields. */
  private virtualGetter(field: string): ((e: LogEntry) => string | undefined) | undefined {
    return VIRTUAL_FIELDS[field] ?? (TIME_PARTS.has(field) ? (e) => this.value(e, field) : undefined);
  }

  private timeDisplay: { zone?: string; format?: TimeFormat } = {};
  /**
   * The time zone and format the virtual fields `time.date` and `time.clock` follow (the viewer passes its own);
   * default `time.display` / `time.format` of the configuration.
   */
  setTimeDisplay(zone?: string, format?: TimeFormat): void {
    if (this.timeDisplay.zone === zone && this.timeDisplay.format === format) return;
    this.timeDisplay = { zone, format };
    // facets and filters on the date or the clock time change with the zone
    if ((this.config.facets ?? []).some((f) => TIME_PARTS.has(f.field))) this.facetIdx = null;
    this.queryCache = [];
  }

  /**
   * The date (`time.date`: `2026-11-13`, or `13.11.2026` with the European format …) or the time of day
   * (`time.clock`: `09:14:02.072`) of an entry in the display zone – so a date and a time column can share one
   * timestamp, and the date column can be hidden for a log of one day.
   */
  private timePart(e: LogEntry, date: boolean): string | undefined {
    const zone = this.timeDisplay.zone ?? this.config.time?.display ?? 'source';
    const format = this.timeDisplay.format ?? this.config.time?.format ?? 'logged';
    if (e.ts == null) {
      if (date || e.tod == null) return undefined;
      const t = formatTimeOfDay(e.tod);
      return format === 'time-s' ? t.slice(0, 8) : t;
    }
    const z = zone === 'source' ? e.format?.timeZone ?? this.config.time?.sourceTimeZone ?? 'UTC' : zone;
    try {
      if (date) {
        if (format === 'eu' || format === 'uk' || format === 'us') return formatTimeAs(e.ts, z, format).split(' ')[0];
        if (format === 'syslog') return formatTimeAs(e.ts, z, 'syslog').split(' ').slice(0, 2).join(' ');
        return formatTimeAs(e.ts, z, 'datetime').split(' ')[0];
      }
      if (format === 'us') return formatTimeAs(e.ts, z, 'us').split(' ').slice(1).join(' ');
      return formatTimeAs(e.ts, z, format === 'time-s' ? 'time-s' : 'time');
    } catch { return undefined; }
  }

  /** Mapped display text of a field. */
  display(entry: LogEntry, field: string, value = this.value(entry, field), mode?: DisplayMode): string {
    return displayValue(entry, field, value, mode, this.resolver);
  }

  meta(entry: LogEntry, field: string, value = entry.fields[field]) {
    return valueMeta(entry, field, value);
  }

  /** Timestamp text according to `time.display` (or an override). */
  timeText(entry: LogEntry, zone = this.config.time?.display ?? 'source', format: TimeFormat = this.config.time?.format ?? 'logged'): string {
    // an unknown zone (a typo in a setting) shows the time as logged instead of throwing
    try { return this.timeTextIn(entry, zone, format); } catch { return entry.fields.time ?? ''; }
  }

  private timeTextIn(entry: LogEntry, zone: string, format: TimeFormat): string {
    if (format !== 'logged') {
      const t = this.formattedTime(entry, zone, format);
      if (t != null) return t;
    }
    if (zone === 'source' && entry.fields.time != null && this.timeOffset(entry.fields.origin)) {
      // shifted clock: the written time is no longer right – show the corrected one in the source zone
      if (entry.ts != null) {
        const z = entry.format?.timeZone ?? this.config.time?.sourceTimeZone ?? 'UTC';
        const t = formatTimestamp(entry.ts, z === 'local' ? 'local' : z);
        return entry.fields.time[10] === 'T' ? t.replace(' ', 'T') : t;
      }
      if (entry.tod != null) return formatTimeOfDay(entry.tod);
    }
    if (zone === 'source' || entry.ts == null) return entry.fields.time ?? '';
    return formatTimestamp(entry.ts, zone);
  }
  /** Time of an entry in a `TimeFormat`; null when the entry has no usable time (the logged text is shown then). */
  private formattedTime(entry: LogEntry, zone: string, format: TimeFormat): string | null {
    if (format === 'start' || format === 'previous') {
      const base = format === 'start' ? this.entries.find((e) => e.ts != null || e.tod != null) : this.timedBefore(entry);
      if (!base) return entry.ts != null || entry.tod != null ? formatElapsed(0) : null;
      const d = entry.ts != null && base.ts != null ? entry.ts - base.ts : entry.tod != null && base.tod != null ? entry.tod - base.tod : null;
      return d == null ? null : formatElapsed(d);
    }
    if (entry.ts == null) {
      if (entry.tod == null) return null;
      if (format === 'time') return formatTimeOfDay(entry.tod);
      if (format === 'time-s') return formatTimeOfDay(entry.tod).slice(0, 8);
      return null;
    }
    const z = zone === 'source' ? entry.format?.timeZone ?? this.config.time?.sourceTimeZone ?? 'UTC' : zone;
    return formatTimeAs(entry.ts, z, format);
  }

  /** The closest entry before `entry` (by position in the log) that has a time. */
  private timedBefore(entry: LogEntry): LogEntry | undefined {
    const list = this.entries;
    let i = list.indexOf(entry, Math.max(0, this.idIndex(entry.id) - 2));
    if (i < 0) i = list.indexOf(entry);
    for (i--; i >= 0; i--) if (list[i].ts != null || list[i].tod != null) return list[i];
    return undefined;
  }

  /** Position of an entry (or -1): binary search by id first, a scan only when that misses. */
  private posOf(entry: LogEntry): number {
    const i = this.idIndex(entry.id);
    return this.entries[i] === entry ? i : this.entries.indexOf(entry);
  }

  /** Position of the entry with this id (or -1). */
  private posOfId(id: number): number {
    const i = this.idIndex(id);
    return this.entries[i]?.id === id ? i : this.entries.findIndex((e) => e.id === id);
  }

  /** Approximate index of an entry id (entries are mostly ordered by id): binary search. */
  private idIndex(id: number): number {
    let lo = 0, hi = this.entries.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; const v = this.entries[m].id; if (v === id) return m; if (v < id) lo = m + 1; else hi = m - 1; }
    return lo;
  }


  rowBackground(entry: LogEntry): string {
    return this.rowHighlight(entry)?.background ?? '';
  }

  /** Row colour rules added at runtime (tried before the configuration's `highlights`). */
  get runtimeHighlights(): HighlightDefinition[] { return this.ownHighlights.map((h) => ({ ...h.def })); }

  /** Replace the row colour rules added at runtime; invalid regular expressions are left out. */
  setRuntimeHighlights(defs: HighlightDefinition[]): void {
    this.ownHighlights = [];
    for (const def of defs) {
      const flags = (def.flags ?? '').replace(/[gy]/g, '');
      try { this.ownHighlights.push({ def: { ...def }, re: new RegExp(def.regex, flags), flags }); } catch { /* skipped */ }
    }
  }

  /** All row colour rules in the order they are tried (first match wins): runtime rules, then `highlights`. */
  highlightRules(): HighlightRule[] {
    return this.highlightList().map(({ rule }) => rule);
  }

  /** The first row colour rule that colours this row, if any – rules whose key is in `off` are skipped. */
  rowHighlight(entry: LogEntry, off?: ReadonlySet<string>): HighlightRule | undefined {
    for (const { rule, re } of this.highlightList()) {
      if (off?.has(rule.key) || !this.ruleMatches(entry, rule.field, re)) continue;
      return rule;
    }
    return undefined;
  }

  /**
   * Does a row colour pattern match this entry? With a field: its value as logged or as shown (`0x21` and
   * `0x21 · mqtt` both match `mqtt`); without one: the whole line.
   */
  ruleMatches(entry: LogEntry, field: string | undefined, re: RegExp): boolean {
    if (!field) return re.test(entry.raw);
    const v = entry.fields[field];
    if (v == null) return false;
    if (re.test(v)) return true;
    const shown = this.display(entry, field, v);
    return shown !== v && re.test(shown);
  }

  private highlightList(): { rule: HighlightRule; re: RegExp }[] {
    if (this.hlCache && this.hlCache.compiled === this.compiled && this.hlCache.own === this.ownHighlights) return this.hlCache.list;
    const list = [
      ...this.ownHighlights.map(({ def, re, flags }) => ({ re, rule: { key: `own:${def.name ?? def.regex}`, ...(def.name ? { name: def.name } : {}), ...(def.field ? { field: def.field } : {}), regex: def.regex, ...(flags ? { flags } : {}), background: def.background, own: true } })),
      ...this.compiled.highlights.map((h) => ({ re: h.re, rule: { key: `${h.field ?? ''}=${h.re.source}`, ...(h.name ? { name: h.name } : {}), ...(h.field ? { field: h.field } : {}), regex: h.re.source, ...(h.flags ? { flags: h.flags } : {}), background: h.background, own: false } })),
    ];
    this.hlCache = { compiled: this.compiled, own: this.ownHighlights, list };
    return list;
  }
  private ownHighlights: { def: HighlightDefinition; re: RegExp; flags: string }[] = [];
  private hlCache: { compiled: unknown; own: unknown; list: { rule: HighlightRule; re: RegExp }[] } | null = null;

  /** Initial exclusions from `defaultFilters`. */
  defaultExcluded(): Record<string, Set<string>> {
    const out: Record<string, Set<string>> = {};
    for (const [field, f] of Object.entries(this.config.defaultFilters ?? {})) out[field] = new Set(f.exclude ?? []);
    return out;
  }

  /** Lowercase aliases for the query language: field names and their labels. */
  fieldAliases(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of this.config.facets ?? []) { out[f.field.toLowerCase()] = f.field; if (f.label) out[f.label.toLowerCase().replace(/\s+/g, '')] = f.field; }
    for (const c of this.config.columns ?? []) if (c.field && c.label) out[c.label.toLowerCase().replace(/\s+/g, '')] ??= c.field;
    Object.assign(out, { lvl: 'level', severity: 'level', message: 'msg', format: 'fmt', source: 'app', module: 'app' });
    for (const f of this.config.facets ?? []) out[f.field.toLowerCase()] = f.field;
    // every field the log has, so the query can tell `host:x` (a field) from `client.c:46` (text)
    for (const f of this.fieldsPresent) out[f.toLowerCase()] ??= f;
    if (this.fieldsPresent.has('time')) for (const f of TIME_PARTS) out[f] ??= f;
    return out;
  }

  /* ---------------- query ---------------- */

  /**
   * Filter, search and count facets in one pass.
   *
   * Perf: facet values are indexed per entry once (`facetIndex`, kept while lines are appended), so counting is a
   * typed-array increment. The filter/facet pass is cached per filter state: a search that only highlights (no
   * “only matches”) reuses it and just finds the matches; lines appended since the last query are filtered and counted
   * incrementally.
   */
  query(state: QueryState = {}): QueryResult {
    const facetsDef = this.config.facets ?? [];
    const excluded = facetsDef.map((f) => state.excluded?.[f.field]);
    const { re, error, all } = buildSearch(state);
    // several words (`search.words`): a line matches when it contains all of them
    const test = all
      ? (e: LogEntry) => { const x = this.searchText(e); for (const r of all) { r.lastIndex = 0; if (!r.test(x)) return false; } return true; }
      : (e: LogEntry) => { re!.lastIndex = 0; return re!.test(this.searchText(e)); };
    const searchFilter = !!(state.onlyMatches && re);
    const context = Math.max(0, state.context ?? 0);
    const entries = this.entries;
    const ix = this.facetIndex();
    const key = passKey(state, searchFilter);
    let pass = this.queryCache.find((c) => c.key === key);
    if (pass && (pass.version !== this.structVersion || pass.index !== ix || entries.length < pass.len
      || (pass.len > 0 && entries[pass.len - 1] !== pass.last)
      // context lines and the first few lines (time keys may still change kind) are not extended incrementally
      || (entries.length !== pass.len && (context > 0 || pass.len < 50)))) {
      this.queryCache = this.queryCache.filter((c) => c !== pass);
      pass = undefined;
    }
    if (!pass) {
      pass = { key, version: this.structVersion, index: ix, len: 0, last: undefined, view: [], snapshot: null, contextIds: new Set(), counts: facetsDef.map(() => new Int32Array(0)), facets: null };
      this.queryCache.unshift(pass);
      if (this.queryCache.length > 3) this.queryCache.length = 3;
    } else if (this.queryCache[0] !== pass) {
      this.queryCache = [pass, ...this.queryCache.filter((c) => c !== pass)];
    }
    if (entries.length > pass.len) this.scan(pass, ix, state, excluded, searchFilter ? test : null, context);
    this.queryFrontier = this.nextId;

    // the same array while the pass is unchanged (views can tell that the lines did not change)
    const view = state.collapseRepeats && !searchFilter ? pass.view.slice() : (pass.snapshot ??= pass.view.slice());
    const repeats = new Map<number, { count: number; expanded: boolean; hits?: number }>();
    let hiddenMatches = 0;
    // with “only matches” every line is a hit: folding would hide hits, so runs stay unfolded
    if (state.collapseRepeats && !searchFilter && view.length > 1) {
      const out: LogEntry[] = [];
      for (let i = 0; i < view.length;) {
        const h = view[i];
        const lv = h.fields.level, msg = h.fields.msg ?? h.raw;
        let p: string | undefined;
        let j = i + 1;
        for (; j < view.length; j++) {
          const x = view[j];
          if (x.fields.level !== lv || x.unparsed !== h.unparsed) break;
          if ((x.fields.msg ?? x.raw) === msg) continue;
          if (patternOf(x) !== (p ??= patternOf(h))) break;
        }
        out.push(h);
        if (j - i > 1) {
          const expanded = !!state.expanded?.has(h.id);
          let hits = 0;
          if (!expanded && re) for (let k = i + 1; k < j; k++) if (test(view[k])) hits++;
          repeats.set(h.id, hits ? { count: j - i, expanded, hits } : { count: j - i, expanded });
          hiddenMatches += hits;
          if (expanded) for (let k = i + 1; k < j; k++) out.push(view[k]);
        }
        i = j;
      }
      view.length = 0;
      for (const e of out) view.push(e);
    }

    const matches: number[] = [];
    // a folded run with hits counts as a match at its first line (stepping to it unfolds it)
    if (re) for (let i = 0; i < view.length; i++) if (test(view[i]) || (hiddenMatches && repeats.get(view[i].id)?.hits)) matches.push(i);

    if (!pass.facets) {
      pass.facets = facetsDef.map((fd, i) => {
        const f = ix.facets[i], counts = pass!.counts[i];
        const present: string[] = [];
        for (let id = 0; id < f.values.length; id++) if (f.totals[id] > 0) present.push(f.values[id]);
        const totals = fd.field === 'pattern' ? (v: string) => f.totals[f.dict.get(v)!] + (ix.unparsedPatterns.get(v) ?? 0) : undefined;
        const values = this.sortValues(fd.field, present, totals).map((v): FacetValue => {
          const id = f.dict.get(v)!;
          const e = this.facetFirst(ix, i, id);
          const meta = fd.field === 'level' ? valueMeta(e, 'level', v) : null;
          return {
            value: v, label: displayValue(e, fd.field, v, state.displayModes?.[fd.field], this.resolver), count: counts[id] ?? 0,
            excluded: !!excluded[i]?.has(v), badge: meta?.badge, color: meta?.color,
          };
        });
        return { field: fd.field, label: fd.label ?? fd.field, search: !!fd.search, values };
      });
    }

    return {
      view, matches, hiddenMatches, facets: pass.facets, formatCounts: new Map(ix.formatCounts), searchRegex: re, searchError: error,
      total: entries.length, unparsed: ix.unparsed, contextIds: pass.contextIds, repeats,
    };
  }

  /** The filter/facet pass over the entries not scanned yet (`pass.len` to the end); see `query`. */
  private scan(pass: QueryPass, ix: FacetIndex, state: QueryState, excluded: (Set<string> | undefined)[], searchTest: ((e: LogEntry) => boolean) | null, context: number) {
    const facetsDef = this.config.facets ?? [];
    const nF = facetsDef.length;
    const ids = ix.facets.map((f) => f.ids);
    // excluded values as flags by value id
    const exFlags = ix.facets.map((f, i) => {
      const set = excluded[i];
      if (!set?.size) return null;
      const flags = new Uint8Array(f.values.length);
      for (const v of set) { const id = f.dict.get(v); if (id !== undefined) flags[id] = 1; }
      return flags;
    });
    const counts = pass.counts.map((c, i) => {
      const need = ix.facets[i].values.length;
      if (c.length >= need) return c;
      const g = new Int32Array(Math.max(need, c.length * 2, 16)); g.set(c); return g;
    });
    pass.counts = counts;
    const showUnparsed = state.showUnparsed ?? true;
    const facetFields = new Set(facetsDef.map((f) => f.field));
    const extraExcluded = Object.entries(state.excluded ?? {}).filter(([f, set]) => !facetFields.has(f) && set.size);
    const included = Object.entries(state.included ?? {}).filter(([, set]) => set.size);
    const excludeText = (state.excludeText ?? []).filter(Boolean);
    // level:w matches WARN (alias) as well as a raw level value "w"
    const normTerm = (t: QueryTerm): QueryTerm => (t.any ? { ...t, any: t.any.map((b) => b.map(normTerm)) }
      : t.field === 'level' && t.values ? { ...t, values: [...new Set(t.values.flatMap((v) => (v.includes('*') ? [v] : [v, levelAlias(v)])))] } : t);
    const terms = (state.terms ?? []).map(normTerm);
    const todOf = this.timeOfDayIn(state.timeZone ?? this.config.time?.display ?? 'source');
    const entries = this.entries;
    const fromPos = state.fromId !== undefined ? this.posOfId(state.fromId) : 0;
    const toPos = state.toId !== undefined ? this.posOfId(state.toId) : entries.length - 1;
    const fromTime = state.fromTime ?? -Infinity, toTime = state.toTime ?? Infinity;
    const timeFilter = state.fromTime !== undefined || state.toTime !== undefined;
    const simple = !timeFilter && !excludeText.length && !terms.length && !extraExcluded.length && !included.length && state.fromId === undefined && state.toId === undefined;

    const otherFilters = (e: LogEntry, pos: number) => {
      if (simple) return true;
      if (pos < fromPos || (state.toId !== undefined && toPos >= 0 && pos > toPos)) return false;
      if (timeFilter) { const k = this.timeKey(e); if (k != null && (k < fromTime || k > toTime)) return false; }
      for (const t of excludeText) if (e.raw.includes(t)) return false;
      for (const t of terms) if (!this.termHolds(e, t, todOf)) return false;
      if (e.unparsed) return !included.length && !extraExcluded.length;
      for (const [f, set] of extraExcluded) { const v = this.value(e, f); if (v !== undefined && set.has(v)) return false; }
      for (const [f, set] of included) { const v = this.value(e, f); if (v === undefined || !set.has(v)) return false; }
      return true;
    };

    const start = pass.len, n = entries.length;
    const keep = context ? new Uint8Array(n) : null;
    this.termMemo = terms.length ? new WeakMap() : null;
    const view = pass.view;
    let kept = 0;
    for (let pos = start; pos < n; pos++) {
      const e = entries[pos];
      if (e.unparsed) {
        if (showUnparsed && otherFilters(e, pos) && (!searchTest || searchTest(e))) { if (keep) keep[pos] = 1; else view.push(e); kept++; }
        continue;
      }
      let fails = 0, failIdx = -1;
      for (let i = 0; i < nF; i++) {
        const ex = exFlags[i];
        if (ex === null) continue;
        const id = ids[i][pos];
        if (id >= 0 && ex[id]) { fails++; failIdx = i; }
      }
      if (!otherFilters(e, pos) || (searchTest && !searchTest(e))) continue;
      if (fails === 0) {
        for (let i = 0; i < nF; i++) { const id = ids[i][pos]; if (id >= 0) counts[i][id]++; }
        if (keep) keep[pos] = 1; else view.push(e);
        kept++;
      } else if (fails === 1) {
        counts[failIdx][ids[failIdx][pos]]++;
      }
    }

    this.termMemo = null;
    if (keep) {
      // context lines need the whole log: only reached for a full pass (see `query`)
      const contextIds = pass.contextIds;
      if (kept < n) {
        let until = -1;
        for (let pos = 0; pos < n; pos++) {
          if (keep[pos]) {
            for (let b = Math.max(0, pos - context, until + 1); b < pos; b++) { view.push(entries[b]); contextIds.add(entries[b].id); }
            view.push(entries[pos]);
            until = Math.max(until, pos);
            let a = pos + 1;
            for (; a <= Math.min(n - 1, pos + context) && !keep[a]; a++) { view.push(entries[a]); contextIds.add(entries[a].id); }
            until = Math.max(until, a - 1);
            pos = Math.max(pos, a - 1);
          }
        }
      } else {
        for (let pos = 0; pos < n; pos++) view.push(entries[pos]);
      }
    }
    pass.len = n;
    pass.last = entries[n - 1];
    pass.facets = null;
    pass.snapshot = null;
  }

  /** Is the facet index still valid for the entries (only appends since it was built)? */
  private indexValid(ix: FacetIndex | null): ix is FacetIndex {
    return !!ix && ix.version === this.structVersion && ix.compiled === this.compiled && ix.len <= this.entries.length
      && (ix.len === 0 || this.entries[ix.len - 1] === ix.last);
  }

  /** The facet value index, extended to all entries (rebuilt after changes other than appends). */
  private facetIndex(): FacetIndex {
    const facetsDef = this.config.facets ?? [];
    let ix = this.facetIdx;
    if (!this.indexValid(ix)) {
      ix = this.facetIdx = {
        version: this.structVersion, compiled: this.compiled, len: 0, last: undefined, unparsed: 0,
        formatCounts: new Map(), unparsedPatterns: new Map(),
        facets: facetsDef.map((f) => ({ field: f.field, get: this.virtualGetter(f.field), dict: new Map(), values: [], totals: [], firstPos: [], ids: new Int32Array(0) })),
      };
    }
    const entries = this.entries, n = entries.length;
    if (ix.len >= n) return ix;
    for (const f of ix.facets) if (f.ids.length < n) { const g = new Int32Array(Math.max(n, Math.ceil(f.ids.length * 1.5))); g.set(f.ids.subarray(0, ix.len)); f.ids = g; }
    // facets whose field no line has cannot have values: skip their lookups
    const active = ix.facets.map((f) => !!f.get || this.fieldsPresent.has(f.field));
    const facets = ix.facets, nF = facets.length;
    const pat = facets.findIndex((f) => f.field === 'pattern');
    const fc = ix.formatCounts;
    for (let pos = ix.len; pos < n; pos++) {
      const e = entries[pos];
      if (e.unparsed) {
        ix.unparsed++;
        for (let i = 0; i < nF; i++) facets[i].ids[pos] = -1;
        if (pat >= 0) { const p = patternOf(e); ix.unparsedPatterns.set(p, (ix.unparsedPatterns.get(p) ?? 0) + 1); }
        continue;
      }
      const fid = e.format!.id;
      fc.set(fid, (fc.get(fid) ?? 0) + 1);
      for (let i = 0; i < nF; i++) {
        const f = facets[i];
        if (!active[i]) { f.ids[pos] = -1; continue; }
        const v = f.get ? f.get(e) : e.fields[f.field];
        if (v === undefined) { f.ids[pos] = -1; continue; }
        let id = f.dict.get(v);
        if (id === undefined) { id = f.values.length; f.dict.set(v, id); f.values.push(v); f.totals.push(0); f.firstPos.push(pos); }
        else if (f.firstPos[id] < 0) f.firstPos[id] = pos;
        f.totals[id]++;
        f.ids[pos] = id;
      }
    }
    ix.len = n;
    ix.last = entries[n - 1];
    return ix;
  }

  /** First entry with a facet value. */
  private facetFirst(ix: FacetIndex, i: number, id: number): LogEntry { return this.entries[ix.facets[i].firstPos[id]]; }

  /** The ring buffer drops the first `cut` entries: shift the facet index instead of rebuilding it. */
  private shiftFacetIndex(cut: number) {
    const ix = this.facetIdx;
    if (!this.indexValid(ix) || ix.len < cut) { this.facetIdx = null; return; }
    const entries = this.entries, pat = ix.facets.findIndex((f) => f.field === 'pattern');
    for (let pos = 0; pos < cut; pos++) {
      const e = entries[pos];
      if (e.unparsed) {
        ix.unparsed--;
        if (pat >= 0) { const p = patternOf(e); const c = (ix.unparsedPatterns.get(p) ?? 0) - 1; if (c > 0) ix.unparsedPatterns.set(p, c); else ix.unparsedPatterns.delete(p); }
        continue;
      }
      const fid = e.format!.id, c = (ix.formatCounts.get(fid) ?? 0) - 1;
      if (c > 0) ix.formatCounts.set(fid, c); else ix.formatCounts.delete(fid);
      for (const f of ix.facets) { const id = f.ids[pos]; if (id >= 0) f.totals[id]--; }
    }
    const len = ix.len - cut;
    for (const f of ix.facets) {
      f.ids.copyWithin(0, cut, ix.len);
      // values whose first line was dropped: find their new first line (one scan for all of them)
      let missing = 0;
      for (let id = 0; id < f.firstPos.length; id++) {
        if (f.firstPos[id] >= cut) f.firstPos[id] -= cut;
        else { f.firstPos[id] = -1; if (f.totals[id] > 0) missing++; }
      }
      for (let pos = 0; missing > 0 && pos < len; pos++) { const id = f.ids[pos]; if (id >= 0 && f.firstPos[id] < 0) { f.firstPos[id] = pos; missing--; } }
    }
    ix.len = len;
  }

  /** Does an entry satisfy a query term (including OR groups and comparisons)? */
  private termHolds(e: LogEntry, t: QueryTerm, todOf: (e: LogEntry) => number | null): boolean {
    let hit: boolean;
    if (t.any) hit = t.any.some((b) => b.every((x) => this.termHolds(e, x, todOf)));
    else if (t.op) hit = this.compareHolds(e, t, todOf);
    else if (t.field) {
      const raw = this.value(e, t.field);
      // during a query pass the outcome per format and value is remembered (it depends on nothing else)
      let memo = raw === undefined ? undefined : this.termMemo?.get(t)?.get(e.format ?? null);
      if (raw !== undefined && this.termMemo && !memo) {
        let byFormat = this.termMemo.get(t);
        if (!byFormat) this.termMemo.set(t, byFormat = new Map());
        byFormat.set(e.format ?? null, memo = new Map());
      }
      const known = memo?.get(raw!);
      if (known !== undefined) hit = known;
      else {
        hit = termMatches(t, raw, raw === undefined ? undefined : displayValue(e, t.field, raw, undefined, this.resolver));
        if (memo && memo.size < 10_000) memo.set(raw!, hit);
      }
    }
    else if (t.regex) { t.regex.lastIndex = 0; hit = t.regex.test(this.searchText(e)); }
    else hit = this.searchText(e).toLowerCase().includes((t.text ?? '').toLowerCase());
    return hit !== t.negate;
  }

  private compareHolds(e: LogEntry, t: QueryTerm, todOf: (e: LogEntry) => number | null): boolean {
    const op = t.op!;
    if (t.level != null) {
      const v = e.fields.level;
      if (v == null) return false;
      const order = this.compiled.levelOrder;
      const a = order.indexOf(levelAlias(v)), b = order.indexOf(t.level);
      return a >= 0 && b >= 0 && compare(op, a, b);
    }
    if (t.time != null) { const k = this.timeKey(e); return k != null && compare(op, k, t.time); }
    if (t.tod != null) { const k = todOf(e); return k != null && compare(op, k, t.tod); }
    const v = this.value(e, t.field!);
    if (v == null) return false;
    const n = parseFloat(v);
    return Number.isFinite(n) && compare(op, n, t.num!);
  }

  /** Time of day (ms since midnight) of an entry as shown in `zone` (`source`: as written). Offsets are cached per hour. */
  timeOfDayIn(zone: string): (e: LogEntry) => number | null {
    const DAY = 86400000;
    if (zone === 'source') return (e) => e.tod;
    if (zone.toLowerCase() === 'utc') return (e) => (e.ts == null ? e.tod : ((e.ts % DAY) + DAY) % DAY);
    const cache = new Map<number, number>();
    return (e) => {
      if (e.ts == null) return e.tod;
      const h = Math.floor(e.ts / 3600000);
      let off = cache.get(h);
      if (off === undefined) {
        off = zone === 'local' ? -new Date(e.ts).getTimezoneOffset() * 60000 : (() => { try { return zoneOffset(zone, e.ts!); } catch { return 0; } })();
        cache.set(h, off);
      }
      return (((e.ts + off) % DAY) + DAY) % DAY;
    };
  }

  private sortValues(field: string, values: string[], totals?: (v: string) => number): string[] {
    if (field === 'level') {
      const o = this.compiled.levelOrder;
      return values.sort((a, b) => rank(o, a) - rank(o, b));
    }
    if (field === 'fmt') {
      const o = this.compiled.slots.map((s) => s.def.id);
      return values.sort((a, b) => rank(o, a) - rank(o, b));
    }
    if (field === 'pattern') {
      if (totals) return values.sort((a, b) => totals(b) - totals(a));
      const c = new Map<string, number>();
      for (const e of this.entries) { const p = patternOf(e); c.set(p, (c.get(p) ?? 0) + 1); }
      return values.sort((a, b) => (c.get(b) ?? 0) - (c.get(a) ?? 0));
    }
    return values.sort(NUMERIC_ORDER.compare);
  }
}

/** Facet values per entry (`ids[pos]`: value id or -1), built once and extended while lines are appended. */
interface FacetIndex {
  version: number; compiled: CompiledConfig;
  /** Entries indexed so far, and the last of them (to tell that only appends happened since). */
  len: number; last: LogEntry | undefined;
  facets: {
    field: string; get?: (e: LogEntry) => string | undefined;
    dict: Map<string, number>; values: string[]; totals: number[]; firstPos: number[]; ids: Int32Array;
  }[];
  /** Over all entries: unparsed lines, lines per format, and patterns of unparsed lines (they order the pattern facet). */
  unparsed: number; formatCounts: Map<string, number>; unparsedPatterns: Map<string, number>;
}

/** The filter/facet pass of a query (everything but the highlight-only search), extended in place by live appends. */
interface QueryPass {
  key: string; version: number; index: FacetIndex;
  /** Entries scanned so far, and the last of them. */
  len: number; last: LogEntry | undefined;
  view: LogEntry[]; contextIds: Set<number>;
  /** Copy of `view` handed out (shared by queries until the pass changes). */
  snapshot: LogEntry[] | null;
  /** Lines counted per facet value id (with all other filters applied). */
  counts: Int32Array[];
  facets: FacetResult[] | null;
}

/** Cache key of everything that decides the filter/facet pass of a query. */
function passKey(state: QueryState, searchFilter: boolean): string {
  return JSON.stringify([
    state.excluded, state.included, state.excludeText, state.terms, state.fromId, state.toId, state.fromTime, state.toTime,
    state.context ?? 0, searchFilter ? state.search : null, state.showUnparsed ?? true, state.timeZone, state.displayModes,
  ], (_k, v) => (v instanceof Set ? [...v].sort() : v instanceof RegExp ? `/${v.source}/${v.flags}` : v === undefined ? null : v));
}

/** Same order as `a.localeCompare(b, undefined, { numeric: true })`, without creating a collator per comparison. */
const NUMERIC_ORDER = new Intl.Collator(undefined, { numeric: true });
const rank = (order: string[], v: string) => { const i = order.indexOf(v); return i < 0 ? 1e6 : i; };
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());


/**
 * The search regex (global, for highlighting) and, for several words (`search.words`), one regex per word that must
 * all match for a line to count as a match.
 */
export function buildSearch(state: QueryState): { re: RegExp | null; error?: string; all?: RegExp[] } {
  const s = state.search;
  if (!s) return { re: null };
  const words = s.words?.filter(Boolean);
  if (!s.query && !(words && words.length > 1)) return { re: null };
  const srcOf = (q: string) => { const src = s.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return s.wholeWord ? `\\b(?:${src})\\b` : src; };
  const flags = 'g' + (s.caseSensitive ? '' : 'i');
  try {
    if (words && words.length > 1) {
      const all = words.map((w) => new RegExp(srcOf(w), flags));
      // longest first, so “timeout” is highlighted whole next to “time”
      return { re: new RegExp([...words].sort((a, b) => b.length - a.length).map((w) => `(?:${srcOf(w)})`).join('|'), flags), all };
    }
    return { re: new RegExp(srcOf(s.query), flags) };
  } catch (e) {
    return { re: null, error: (e as Error).message };
  }
}
