import { compileConfig, type CompiledConfig } from './compile';
import { levelAlias } from './levels';
import { displayValue, tryFormat, valueMeta } from './match';
import { patternOf } from './patterns';
import { compare, termMatches } from './query';
import { formatElapsed, formatTimeAs, formatTimeOfDay, formatTimestamp, parseDuration, resolveTimestamp, timeOfDay, zoneOffset, type TimeFormat } from './time';
import type {
  CompiledFormat, FacetResult, FacetValue, FormatDefinition, LogbuchConfig, LogEntry,
  DisplayMode, QueryResult, QueryState, QueryTerm, Variant, WatchDefinition,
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
  text: string | string[];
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
interface OriginState { last: LogEntry | null; block: { fc: CompiledFormat; lines: string[]; start: number } | null }

const VIRTUAL_FIELDS: Record<string, (e: LogEntry) => string | undefined> = {
  pattern: (e) => patternOf(e),
};

/**
 * Holds parsed entries. Feed it lines with `append`, read it with `query`.
 * Framework-free; usable in browsers, workers and Node.
 */
export class LogStore {
  compiled!: CompiledConfig;
  entries: LogEntry[] = [];
  /** Number of entries dropped by the ring buffer. */
  dropped = 0;
  /** Entries dropped while loading (not by live input); the log had `entries.length + loadDropped` entries. */
  loadDropped = 0;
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
      try { return { field: r.field ?? 'msg', re: new RegExp(r.regex, r.flags ?? '') }; } catch (e) { throw new Error(`${what}: ${(e as Error).message}`); }
    };
    const spans = (config.spans ?? []).map((s) => ({ name: s.name, key: s.key, start: rule(s.start, `span "${s.name}" start`), end: rule(s.end, `span "${s.name}" end`) }));
    const offsets = new Map<string, number>();
    for (const [origin, v] of Object.entries(config.time?.offsets ?? {})) {
      const ms = parseDuration(v);
      if (ms == null) throw new Error(`time.offsets["${origin}"]: "${v}" is no duration (e.g. "+1.8s", "-250ms" or -250)`);
      offsets.set(origin, ms);
    }
    this.configOffsets = offsets;
    this.compiled = compiled;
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

  /** Replace all content. */
  load(text: string | string[], origin?: string): void {
    const t0 = now();
    this.reset();
    this.ingestAll(splitLines(text), origin);
    this.finishLoad(t0);
  }

  /** Replace all content with several logs, merged by timestamp. */
  loadSources(sources: LogSourceText[]): void {
    const t0 = now();
    this.reset();
    for (const s of sources) this.ingestAll(splitLines(s.text), s.name, false);
    this.closeBlocks();
    this.finishLoad(t0);
  }

  /**
   * Like `load`, but parses in time slices so the UI stays responsive for very large logs.
   * Calls `onProgress(done, total)` between slices.
   */
  async loadAsync(text: string | string[], options: { origin?: string; sliceMs?: number; onProgress?: (done: number, total: number) => void } = {}): Promise<void> {
    const lines = splitLines(text);
    const t0 = now();
    this.reset();
    const slice = options.sliceMs ?? 25;
    let i = 0;
    while (i < lines.length) {
      const start = now();
      const prev = this.notifyWatches; this.notifyWatches = false;
      while (i < lines.length && now() - start < slice) {
        const end = Math.min(lines.length, i + 2000);
        for (; i < end; i++) { this.lines.push(lines[i]); this.lineOrigins.push(options.origin); this.ingest(lines[i], this.lineNo++, options.origin); }
      }
      this.notifyWatches = prev;
      options.onProgress?.(i, lines.length);
      if (i < lines.length) await new Promise((r) => setTimeout(r, 0));
    }
    this.closeBlocks();
    this.finishLoad(t0);
  }

  /** Append complete lines (a live stream). With `origin`, entries are tagged and merged by time. */
  append(lines: string[], origin?: string): void {
    if (!lines.length) return;
    this.liveSince ??= this.now();
    this.notifyWatches = true;
    this.ingestAll(lines, origin, true);
    this.notifyWatches = false;
    this.trim(true);
    this.emit();
  }

  clear(): void { this.reset(); this.emit(); }

  /** Re-parse the retained raw lines with the current configuration. */
  reparse(): void {
    const lines = this.lines, origins = this.lineOrigins;
    const { dropped, loadDropped, liveSince } = this;
    // silences measured during live input cannot be measured again: keep them by line (raw text and occurrence)
    const liveGaps = new Map<string, NonNullable<LogEntry['absence']>>();
    const seen = new Map<string, number>();
    const keyOf = (e: LogEntry) => { const n = (seen.get(e.raw) ?? 0) + 1; seen.set(e.raw, n); return `${n}\u0000${e.raw}`; };
    for (const e of this.entries) { const k = keyOf(e); if (e.absence?.live) liveGaps.set(k, e.absence); }
    const t0 = now();
    this.reset();
    this.liveSince = liveSince;
    for (let i = 0; i < lines.length; i++) { this.lines.push(lines[i]); this.lineOrigins.push(origins[i]); this.ingest(lines[i], this.lineNo++, origins[i]); }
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
    const idx = this.entries.indexOf(entry);
    if (idx <= 0) return 0;
    this.entries.splice(0, idx);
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
    for (const e of removed) if (e.fields.origin) this.origins.add(e.fields.origin);
    this.entries = [...removed, ...cur];
    this.rebuildLines();
    this.recountWatches();
    this.emit();
  }

  private finishLoad(t0: number) {
    if (this.origins.size > 1) this.sortByTime();
    this.trim();
    this.markGaps();
    this.lastLoadMs = now() - t0;
    this.emit();
  }

  private reset() {
    this.lines = []; this.lineOrigins = []; this.entries = []; this.nextId = 0; this.lineNo = 0; this.dropped = 0; this.loadDropped = 0;
    this.originState.clear(); this.openSpans.clear(); this.origins.clear(); this.epochKnown = null; this.liveSince = null;
    this.fieldsPresent.clear(); this.formatsPresent.clear();
    for (const w of this.watches) w.count = 0;
  }

  private rebuildLines() {
    this.lines = []; this.lineOrigins = [];
    for (const e of this.entries) for (const l of e.raw.split('\n')) { this.lines.push(l); this.lineOrigins.push(e.fields.origin); }
  }

  private ingestAll(lines: string[], origin?: string, live = false) {
    for (const l of lines) { this.lines.push(l); this.lineOrigins.push(origin); this.ingest(l, this.lineNo++, origin, live); }
    if (!live) this.trim();
  }

  private state(origin = ''): OriginState {
    let s = this.originState.get(origin);
    if (!s) { s = { last: null, block: null }; this.originState.set(origin, s); }
    return s;
  }

  private ingest(line: string, lineNo: number, origin?: string, live = false) {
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
      return;
    }
    for (const fc of this.blockFormats) {
      const b = fc.block!;
      if (b.start.test(line) && !b.end.test(line)) { st.block = { fc, lines: [line], start: lineNo }; return; }
    }
    this.push(st, line, this.match(line), lineNo, origin, live);
  }

  private closeBlocks() { for (const [origin, st] of this.originState) if (st.block) this.closeBlock(st, origin || undefined, false); }

  private closeBlock(st: OriginState, origin: string | undefined, live: boolean) {
    const { fc, lines, start } = st.block!;
    st.block = null;
    const text = lines.join(fc.block!.join);
    const f = tryFormat(fc, text);
    this.push(st, lines.join('\n'), f ? { fc, f } : this.match(text), start, origin, live);
  }

  private match(line: string): { fc: CompiledFormat; f: Record<string, string> } | null {
    for (const fc of this.compiled.formats) {
      const f = tryFormat(fc, line);
      if (f) return { fc, f };
    }
    return null;
  }

  private push(st: OriginState, raw: string, r: { fc: CompiledFormat; f: Record<string, string> } | null, line: number, origin: string | undefined, live: boolean) {
    let e: LogEntry;
    if (r) {
      if (origin) r.f.origin = origin;
      e = {
        id: this.nextId++, line, raw, format: r.fc, fields: r.f,
        ts: resolveTimestamp(r.f, { zone: r.fc.timeZone, year: this.compiled.year }),
        tod: timeOfDay(r.f.time),
      };
      const off = this.timeOffset(origin);
      if (off) { if (e.ts != null) e.ts += off; if (e.tod != null) e.tod += off; }
      st.last = e;
    } else {
      e = { id: this.nextId++, line, raw, fields: origin ? { origin } : {}, ts: null, tod: null, unparsed: true };
      st.last = null;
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
          if (sk != null && key != null) { e.fields.span = s.name; e.fields.duration = String(Math.max(0, key - sk)); e.spanStart = start.id; }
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
    return end.spanStart === undefined ? undefined : this.entries.find((e) => e.id === end.spanStart);
  }

  /* ---------------- watches ---------------- */

  private compileWatches() {
    const defs = [...(this.compiled.config.watches ?? []).filter((w) => !this.hiddenWatches.has(w.name)), ...this.extraWatches];
    const prev = new Map(this.watches.map((w) => [w.def.name, w]));
    this.watches = defs.map((d) => {
      let re: RegExp;
      try { re = new RegExp(d.regex, d.flags ?? 'i'); }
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
    if (i === n) this.entries.push(e); else this.entries.splice(i, 0, e);
  }

  /** Ring buffer size in effect (`maxLinesOverride` or `maxLines` from the config). */
  get maxLines(): number { return this.maxLinesOverride ?? this.compiled.maxLines; }

  private trim(live = false) {
    const max = this.maxLines;
    if (this.entries.length > max * 1.1) {
      const cut = this.entries.length - max;
      this.entries.splice(0, cut);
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
    return v ? v(e) : e.fields[field];
  }

  /** Mapped display text of a field. */
  display(entry: LogEntry, field: string, value = this.value(entry, field), mode?: DisplayMode): string {
    return displayValue(entry, field, value, mode);
  }

  meta(entry: LogEntry, field: string, value = entry.fields[field]) {
    return valueMeta(entry, field, value);
  }

  /** Timestamp text according to `time.display` (or an override). */
  timeText(entry: LogEntry, zone = this.config.time?.display ?? 'source', format: TimeFormat = this.config.time?.format ?? 'logged'): string {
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

  /** Approximate index of an entry id (entries are mostly ordered by id): binary search. */
  private idIndex(id: number): number {
    let lo = 0, hi = this.entries.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; const v = this.entries[m].id; if (v === id) return m; if (v < id) lo = m + 1; else hi = m - 1; }
    return lo;
  }


  rowBackground(entry: LogEntry): string {
    for (const h of this.compiled.highlights) {
      const v = entry.fields[h.field];
      if (v != null && h.re.test(v)) return h.background;
    }
    return '';
  }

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
    return out;
  }

  /* ---------------- query ---------------- */

  /** Filter, search and count facets in one pass. */
  query(state: QueryState = {}): QueryResult {
    const facetsDef = this.config.facets ?? [];
    const nF = facetsDef.length;
    const facetFieldsArr = facetsDef.map((f) => f.field);
    const excluded = facetsDef.map((f) => state.excluded?.[f.field]);
    const counts = facetsDef.map(() => new Map<string, number>());
    const firsts = facetsDef.map(() => new Map<string, LogEntry>());
    const formatCounts = new Map<string, number>();
    const { re, error } = buildSearch(state);
    const test = (e: LogEntry) => { re!.lastIndex = 0; return re!.test(e.raw); };
    const searchFilter = !!(state.onlyMatches && re);
    const showUnparsed = state.showUnparsed ?? true;
    const facetFields = new Set(facetFieldsArr);
    const extraExcluded = Object.entries(state.excluded ?? {}).filter(([f, set]) => !facetFields.has(f) && set.size);
    const included = Object.entries(state.included ?? {}).filter(([, set]) => set.size);
    const excludeText = (state.excludeText ?? []).filter(Boolean);
    // level:w matches WARN (alias) as well as a raw level value "w"
    const normTerm = (t: QueryTerm): QueryTerm => (t.any ? { ...t, any: t.any.map((b) => b.map(normTerm)) }
      : t.field === 'level' && t.values ? { ...t, values: [...new Set(t.values.flatMap((v) => (v.includes('*') ? [v] : [v, levelAlias(v)])))] } : t);
    const terms = (state.terms ?? []).map(normTerm);
    const todOf = this.timeOfDayIn(state.timeZone ?? this.config.time?.display ?? 'source');
    const entries = this.entries;
    const fromPos = state.fromId !== undefined ? entries.findIndex((e) => e.id === state.fromId) : 0;
    const toPos = state.toId !== undefined ? entries.findIndex((e) => e.id === state.toId) : entries.length - 1;
    const fromTime = state.fromTime ?? -Infinity, toTime = state.toTime ?? Infinity;
    const timeFilter = state.fromTime !== undefined || state.toTime !== undefined;
    const context = Math.max(0, state.context ?? 0);

    const otherFilters = (e: LogEntry, pos: number) => {
      if (pos < fromPos || (toPos >= 0 && pos > toPos)) return false;
      if (timeFilter) { const k = this.timeKey(e); if (k != null && (k < fromTime || k > toTime)) return false; }
      for (const t of excludeText) if (e.raw.includes(t)) return false;
      for (const t of terms) if (!this.termHolds(e, t, todOf)) return false;
      if (e.unparsed) return !included.length && !extraExcluded.length;
      for (const [f, set] of extraExcluded) { const v = this.value(e, f); if (v !== undefined && set.has(v)) return false; }
      for (const [f, set] of included) { const v = this.value(e, f); if (v === undefined || !set.has(v)) return false; }
      return true;
    };

    const keep = new Uint8Array(entries.length);
    let unparsed = 0, kept = 0;
    for (let pos = 0; pos < entries.length; pos++) {
      const e = entries[pos];
      if (e.unparsed) {
        unparsed++;
        if (showUnparsed && otherFilters(e, pos) && (!searchFilter || test(e))) { keep[pos] = 1; kept++; }
        continue;
      }
      formatCounts.set(e.format!.id, (formatCounts.get(e.format!.id) ?? 0) + 1);
      let fails = 0, failIdx = -1;
      const vals: (string | undefined)[] = new Array(nF);
      for (let i = 0; i < nF; i++) {
        const v = this.value(e, facetFieldsArr[i]);
        vals[i] = v;
        if (v === undefined) continue;
        if (!firsts[i].has(v)) firsts[i].set(v, e);
        if (excluded[i]?.has(v)) { fails++; failIdx = i; }
      }
      if (!otherFilters(e, pos) || (searchFilter && !test(e))) continue;
      if (fails === 0) {
        for (let i = 0; i < nF; i++) { const v = vals[i]; if (v !== undefined) counts[i].set(v, (counts[i].get(v) ?? 0) + 1); }
        keep[pos] = 1; kept++;
      } else if (fails === 1) {
        const v = vals[failIdx]!;
        counts[failIdx].set(v, (counts[failIdx].get(v) ?? 0) + 1);
      }
    }

    const view: LogEntry[] = [];
    const contextIds = new Set<number>();
    if (context && kept < entries.length) {
      let until = -1;
      for (let pos = 0; pos < entries.length; pos++) {
        if (keep[pos]) {
          for (let b = Math.max(0, pos - context, until + 1); b < pos; b++) { view.push(entries[b]); contextIds.add(entries[b].id); }
          view.push(entries[pos]);
          until = Math.max(until, pos);
          let a = pos + 1;
          for (; a <= Math.min(entries.length - 1, pos + context) && !keep[a]; a++) { view.push(entries[a]); contextIds.add(entries[a].id); }
          until = Math.max(until, a - 1);
          pos = Math.max(pos, a - 1);
        }
      }
    } else {
      for (let pos = 0; pos < entries.length; pos++) if (keep[pos]) view.push(entries[pos]);
    }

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

    const facets: FacetResult[] = facetsDef.map((fd, i) => {
      const values = this.sortValues(fd.field, [...firsts[i].keys()]).map((v): FacetValue => {
        const e = firsts[i].get(v)!;
        const meta = fd.field === 'level' ? valueMeta(e, 'level', v) : null;
        return {
          value: v, label: displayValue(e, fd.field, v, state.displayModes?.[fd.field]), count: counts[i].get(v) ?? 0,
          excluded: !!excluded[i]?.has(v), badge: meta?.badge, color: meta?.color,
        };
      });
      return { field: fd.field, label: fd.label ?? fd.field, search: !!fd.search, values };
    });

    return { view, matches, hiddenMatches, facets, formatCounts, searchRegex: re, searchError: error, total: entries.length, unparsed, contextIds, repeats };
  }

  /** Does an entry satisfy a query term (including OR groups and comparisons)? */
  private termHolds(e: LogEntry, t: QueryTerm, todOf: (e: LogEntry) => number | null): boolean {
    let hit: boolean;
    if (t.any) hit = t.any.some((b) => b.every((x) => this.termHolds(e, x, todOf)));
    else if (t.op) hit = this.compareHolds(e, t, todOf);
    else if (t.field) { const raw = this.value(e, t.field); hit = termMatches(t, raw, raw === undefined ? undefined : displayValue(e, t.field, raw)); }
    else if (t.regex) { t.regex.lastIndex = 0; hit = t.regex.test(e.raw); }
    else hit = e.raw.toLowerCase().includes((t.text ?? '').toLowerCase());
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

  private sortValues(field: string, values: string[]): string[] {
    if (field === 'level') {
      const o = this.compiled.levelOrder;
      return values.sort((a, b) => rank(o, a) - rank(o, b));
    }
    if (field === 'fmt') {
      const o = this.compiled.slots.map((s) => s.def.id);
      return values.sort((a, b) => rank(o, a) - rank(o, b));
    }
    if (field === 'pattern') {
      const c = new Map<string, number>();
      for (const e of this.entries) { const p = patternOf(e); c.set(p, (c.get(p) ?? 0) + 1); }
      return values.sort((a, b) => (c.get(b) ?? 0) - (c.get(a) ?? 0));
    }
    return values.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }
}

const rank = (order: string[], v: string) => { const i = order.indexOf(v); return i < 0 ? 1e6 : i; };
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function splitLines(text: string | string[]): string[] {
  const lines = typeof text === 'string' ? text.replace(/\r/g, '').split('\n') : [...text];
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function buildSearch(state: QueryState): { re: RegExp | null; error?: string } {
  const s = state.search;
  if (!s?.query) return { re: null };
  let src = s.regex ? s.query : s.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (s.wholeWord) src = `\\b(?:${src})\\b`;
  try {
    return { re: new RegExp(src, 'g' + (s.caseSensitive ? '' : 'i')) };
  } catch (e) {
    return { re: null, error: (e as Error).message };
  }
}
