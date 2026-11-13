import { compileConfig, type CompiledConfig } from './compile';
import { displayValue, tryFormat, valueMeta } from './match';
import { formatTimestamp, resolveTimestamp, timeOfDay } from './time';
import type {
  CompiledFormat, FacetResult, FacetValue, FormatDefinition, LogbuchConfig, LogEntry,
  QueryResult, QueryState, Variant,
} from './types';

export interface LogStoreOptions {
  /** Built-in format catalogue (e.g. `BUILTIN_FORMATS` from `@logbuch/formats`). */
  builtins?: FormatDefinition[];
}

type Listener = () => void;

/**
 * Holds parsed entries. Feed it lines with `append`, read it with `query`.
 * Framework-free; usable in browsers, workers and Node.
 */
export class LogStore {
  compiled!: CompiledConfig;
  entries: LogEntry[] = [];
  /** Number of entries dropped by the ring buffer. */
  dropped = 0;
  /** Duration of the last `load`/`reparse` in ms. */
  lastLoadMs = 0;

  private builtins: FormatDefinition[];
  private lines: string[] = [];
  /** Global line number of lines[0]. */
  private linesBase = 0;
  private lineNo = 0;
  private nextId = 0;
  private last: LogEntry | null = null;
  private block: { fc: CompiledFormat; lines: string[]; start: number } | null = null;
  private blockFormats: CompiledFormat[] = [];
  private listeners = new Set<Listener>();

  constructor(config: LogbuchConfig = {}, options: LogStoreOptions = {}) {
    this.builtins = options.builtins ?? [];
    this.setConfig(config, false);
  }

  get config(): LogbuchConfig { return this.compiled.config; }

  /** Replace the configuration and re-parse everything. Throws on invalid config. */
  setConfig(config: LogbuchConfig, reparse = true): void {
    this.compiled = compileConfig(config, this.builtins);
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

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() { for (const fn of this.listeners) fn(); }

  /** Replace all content. */
  load(text: string | string[]): void {
    const lines = typeof text === 'string' ? text.replace(/\r/g, '').split('\n') : text;
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const t0 = now();
    this.reset();
    this.ingestAll(lines);
    this.lastLoadMs = now() - t0;
    this.emit();
  }

  /** Append complete lines (a live stream). */
  append(lines: string[]): void {
    if (!lines.length) return;
    this.ingestAll(lines);
    this.emit();
  }

  clear(): void { this.reset(); this.emit(); }

  /** Re-parse the retained raw lines with the current configuration. */
  reparse(): void {
    const lines = this.lines, base = this.linesBase;
    this.load(lines);
    // keep global line numbers stable so removeBefore keeps working after a reparse
    if (base) { this.linesBase = base; this.lineNo += base; for (const e of this.entries) e.line += base; }
  }

  /** Close an open multi-line block (e.g. at end of stream). */
  flush(): void { if (this.block) { this.closeBlock(); this.emit(); } }

  private reset() {
    this.lines = []; this.entries = []; this.nextId = 0; this.last = null; this.block = null; this.dropped = 0;
    this.linesBase = 0; this.lineNo = 0;
  }

  /**
   * Permanently remove all entries before `entry` (and their raw lines), e.g. "remove older logs".
   * Survives `reparse`. Returns the number of removed entries.
   */
  removeBefore(entry: LogEntry): number {
    const idx = this.entries.indexOf(entry);
    if (idx <= 0) return 0;
    this.entries.splice(0, idx);
    const cut = Math.max(0, Math.min(this.lines.length, entry.line - this.linesBase));
    this.lines.splice(0, cut);
    this.linesBase += cut;
    this.emit();
    return idx;
  }

  private ingestAll(lines: string[]) {
    for (const l of lines) { this.lines.push(l); this.ingest(l, this.lineNo++); }
    this.trim();
  }

  private ingest(line: string, lineNo: number) {
    if (this.block) {
      this.block.lines.push(line);
      if (this.block.fc.block!.end.test(line) || this.block.lines.length >= this.block.fc.block!.maxLines) this.closeBlock();
      return;
    }
    const last = this.last;
    if (last?.format?.continuation && last.format.continuation.test(line)) {
      (last.extra ??= []).push(line);
      last.raw += '\n' + line;
      return;
    }
    for (const fc of this.blockFormats) {
      const b = fc.block!;
      if (b.start.test(line) && !b.end.test(line)) { this.block = { fc, lines: [line], start: lineNo }; return; }
    }
    this.push(line, this.match(line), lineNo);
  }

  private closeBlock() {
    const { fc, lines, start } = this.block!;
    this.block = null;
    const text = lines.join(fc.block!.join);
    const f = tryFormat(fc, text);
    this.push(lines.join('\n'), f ? { fc, f } : this.match(text), start);
  }

  private match(line: string): { fc: CompiledFormat; f: Record<string, string> } | null {
    for (const fc of this.compiled.formats) {
      const f = tryFormat(fc, line);
      if (f) return { fc, f };
    }
    return null;
  }

  private push(raw: string, r: { fc: CompiledFormat; f: Record<string, string> } | null, line: number) {
    let e: LogEntry;
    if (r) {
      e = {
        id: this.nextId++, line, raw, format: r.fc, fields: r.f,
        ts: resolveTimestamp(r.f, { zone: r.fc.timeZone, year: this.compiled.year }),
        tod: timeOfDay(r.f.time),
      };
      this.last = e;
    } else {
      e = { id: this.nextId++, line, raw, fields: {}, ts: null, tod: null, unparsed: true };
      this.last = null;
    }
    this.entries.push(e);
  }

  private trim() {
    const max = this.compiled.maxLines;
    if (this.entries.length > max * 1.1) {
      const cut = this.entries.length - max;
      this.entries.splice(0, cut);
      this.dropped += cut;
    }
    if (this.lines.length > max * 1.5) { const cut = this.lines.length - max; this.lines.splice(0, cut); this.linesBase += cut; }
  }

  /** Mapped display text of a field. */
  display(entry: LogEntry, field: string, value = entry.fields[field]): string {
    return displayValue(entry, field, value);
  }

  meta(entry: LogEntry, field: string, value = entry.fields[field]) {
    return valueMeta(entry, field, value);
  }

  /** Timestamp text according to `time.display` (or an override). */
  timeText(entry: LogEntry, zone = this.config.time?.display ?? 'source'): string {
    if (zone === 'source' || entry.ts == null) return entry.fields.time ?? '';
    return formatTimestamp(entry.ts, zone);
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

  /** Filter, search and count facets in one pass. */
  query(state: QueryState = {}): QueryResult {
    const facetsDef = this.config.facets ?? [];
    const nF = facetsDef.length;
    const excluded = facetsDef.map((f) => state.excluded?.[f.field]);
    const counts = facetsDef.map(() => new Map<string, number>());
    const firsts = facetsDef.map(() => new Map<string, LogEntry>());
    const formatCounts = new Map<string, number>();
    const view: LogEntry[] = [];
    const { re, error } = buildSearch(state);
    const test = (e: LogEntry) => { re!.lastIndex = 0; return re!.test(e.raw); };
    const searchFilter = !!(state.onlyMatches && re);
    const showUnparsed = state.showUnparsed ?? true;
    const facetFields = new Set(facetsDef.map((f) => f.field));
    const extraExcluded = Object.entries(state.excluded ?? {}).filter(([f, set]) => !facetFields.has(f) && set.size);
    const included = Object.entries(state.included ?? {}).filter(([, set]) => set.size);
    const excludeText = (state.excludeText ?? []).filter(Boolean);
    const fromId = state.fromId ?? -Infinity, toId = state.toId ?? Infinity;
    const otherFilters = (e: LogEntry) => {
      if (e.id < fromId || e.id > toId) return false;
      for (const t of excludeText) if (e.raw.includes(t)) return false;
      if (e.unparsed) return !included.length && !extraExcluded.length;
      for (const [f, set] of extraExcluded) { const v = e.fields[f]; if (v !== undefined && set.has(v)) return false; }
      for (const [f, set] of included) { const v = e.fields[f]; if (v === undefined || !set.has(v)) return false; }
      return true;
    };
    let unparsed = 0;

    for (const e of this.entries) {
      if (e.unparsed) {
        unparsed++;
        if (showUnparsed && otherFilters(e) && (!searchFilter || test(e))) view.push(e);
        continue;
      }
      formatCounts.set(e.format!.id, (formatCounts.get(e.format!.id) ?? 0) + 1);
      let fails = 0, failIdx = -1;
      for (let i = 0; i < nF; i++) {
        const v = e.fields[facetsDef[i].field];
        if (v === undefined) continue;
        if (!firsts[i].has(v)) firsts[i].set(v, e);
        if (excluded[i]?.has(v)) { fails++; failIdx = i; }
      }
      if (!otherFilters(e) || (searchFilter && !test(e))) continue;
      if (fails === 0) {
        for (let i = 0; i < nF; i++) {
          const v = e.fields[facetsDef[i].field];
          if (v !== undefined) counts[i].set(v, (counts[i].get(v) ?? 0) + 1);
        }
        view.push(e);
      } else if (fails === 1) {
        const v = e.fields[facetsDef[failIdx].field];
        counts[failIdx].set(v, (counts[failIdx].get(v) ?? 0) + 1);
      }
    }

    const matches: number[] = [];
    if (re) for (let i = 0; i < view.length; i++) if (test(view[i])) matches.push(i);

    const facets: FacetResult[] = facetsDef.map((fd, i) => {
      const values = this.sortValues(fd.field, [...firsts[i].keys()]).map((v): FacetValue => {
        const e = firsts[i].get(v)!;
        const meta = fd.field === 'level' ? valueMeta(e, 'level', v) : null;
        return {
          value: v, label: displayValue(e, fd.field, v), count: counts[i].get(v) ?? 0,
          excluded: !!excluded[i]?.has(v), badge: meta?.badge, color: meta?.color,
        };
      });
      return { field: fd.field, label: fd.label ?? fd.field, search: !!fd.search, values };
    });

    return { view, matches, facets, formatCounts, searchRegex: re, searchError: error, total: this.entries.length, unparsed };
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
    return values.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }
}

const rank = (order: string[], v: string) => { const i = order.indexOf(v); return i < 0 ? 1e6 : i; };
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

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
