import { parseIntValue } from './compile';
import type { CompiledFormat, CompiledMapping, DisplayMode, LogEntry, MappingValue } from './types';

const TEMPLATE_RE = /\{(\w+)\}/g;

/** Fill `{field}` placeholders. Returns '' if the template has placeholders and none is set. */
export function fillTemplate(template: string, fields: Record<string, string | undefined>): string {
  if (!template.includes('{')) return template;
  let any = false;
  const s = template.replace(TEMPLATE_RE, (_, k: string) => {
    const v = fields[k];
    if (v != null && v !== '') { any = true; return v; }
    return '';
  });
  return any ? s : '';
}

const MAX_FLAT_FIELDS = 300;
const MAX_FLAT_DEPTH = 8;

/**
 * Flatten nested JSON into dotted fields: `{"http":{"status":503}}` → `http.status`, arrays by index
 * (`tags.0`, `tags.1`). Empty objects/arrays become `{}`/`[]`; beyond a depth of 8 or 300 fields the rest stays JSON text.
 */
export function flattenJson(out: Record<string, unknown>, prefix: string, v: unknown, budget = { n: MAX_FLAT_FIELDS }, depth = 0): void {
  if (v === null || typeof v !== 'object') { out[prefix] = v; budget.n--; return; }
  const keys = Array.isArray(v) ? v.map((_, i) => String(i)) : Object.keys(v);
  if (!keys.length) { out[prefix] = Array.isArray(v) ? '[]' : '{}'; budget.n--; return; }
  if (depth >= MAX_FLAT_DEPTH || budget.n <= 0) { out[prefix] = JSON.stringify(v); budget.n--; return; }
  for (let i = 0; i < keys.length; i++) {
    if (budget.n <= 0) {
      // the budget ran out inside this container: the rest of it stays JSON text under its own name
      const rest = Array.isArray(v) ? v.slice(i) : Object.fromEntries(keys.slice(i).map((k) => [k, (v as Record<string, unknown>)[k]]));
      out[prefix] = JSON.stringify(rest); budget.n--;
      return;
    }
    flattenJson(out, `${prefix}.${keys[i]}`, (v as Record<string, unknown>)[keys[i]], budget, depth + 1);
  }
}

/** Value at a dotted path (`log.level`), or the literal key when the object has one with dots. */
function atPath(obj: Record<string, unknown>, key: string): unknown {
  if (obj[key] !== undefined || !key.includes('.')) return obj[key];
  let cur: unknown = obj;
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function pickFields(fc: CompiledFormat, obj: Record<string, unknown>, nested = false): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const used = new Set<string>();
  for (const [canon, keys] of Object.entries(fc.fields)) {
    for (const k of keys) {
      const v = nested ? atPath(obj, k) : obj[k];
      if (v == null) continue;
      // nested objects are no value for a canonical field – except a message, which keeps its JSON text
      if (typeof v === 'object' && canon !== 'msg') continue;
      out[canon] = typeof v === 'object' ? JSON.stringify(v) : v;
      if (!k.includes('.') || obj[k] !== undefined) used.add(k);
      if (typeof v === 'object' && nested) flattenJson(out, k, v);
      break;
    }
  }
  const budget = { n: MAX_FLAT_FIELDS };
  for (const [k, v] of Object.entries(obj)) {
    if (used.has(k) || k in out) continue;
    if (v === null || typeof v !== 'object') out[k] = v;
    else if (nested) flattenJson(out, k, v, budget);
  }
  return out;
}

const LOGFMT_RE = /([\w.@-]+)=("(?:[^"\\]|\\.)*"|\S*)/g;

export function parseLogfmt(line: string): Record<string, string> {
  const o: Record<string, string> = {};
  LOGFMT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LOGFMT_RE.exec(line))) {
    let v = m[2];
    if (v.startsWith('"')) v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    o[m[1]] = v;
  }
  return o;
}

/** Integers beyond 2^53 (trace ids) keep their digits: their JSON text instead of a rounded number. */
const BIG_INT = /\d{16,}/;
function parseJson(line: string): unknown {
  if (!BIG_INT.test(line)) return JSON.parse(line);
  return JSON.parse(line, function (this: unknown, _k: string, v: unknown, ctx?: { source?: string }) {
    return typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v) && ctx?.source && /^-?\d+$/.test(ctx.source) ? ctx.source : v;
  } as (this: unknown, k: string, v: unknown) => unknown);
}

/**
 * Epoch number of a JSON time field to ms: seconds (zap, zerolog: `1794561125.041`), ms, µs or ns – told apart by
 * the size (seconds until the year 5138, ms from 1973).
 */
export function epochNumberToMs(v: number): number {
  const a = Math.abs(v);
  return a < 1e11 ? v * 1000 : a < 1e14 ? v : a < 1e17 ? v / 1e3 : v / 1e6;
}

/** `.` does not match U+2028 / U+2029: such a line is matched with stand-ins that are put back into the fields. */
const LINE_SEP = /[\u2028\u2029]/;

/** Try one format against a line (or joined block). Returns the fields or null. */
export function tryFormat(fc: CompiledFormat, line: string): Record<string, string> | null {
  let raw: Record<string, unknown> | null = null;
  if (fc.kind === 'regex') {
    const sep = LINE_SEP.test(line);
    const text = sep ? line.replace(/\u2028/g, '\uE028').replace(/\u2029/g, '\uE029') : line;
    for (const re of fc.res) {
      const m = re.exec(text);
      if (m) {
        raw = {};
        for (const [k, v] of Object.entries(m.groups ?? {})) if (v !== undefined) raw[k] = sep ? v.replace(/\uE028/g, '\u2028').replace(/\uE029/g, '\u2029') : v;
        break;
      }
    }
  } else if (fc.kind === 'json') {
    if (line.charCodeAt(0) !== 123 /* { */) return null;
    let o: unknown;
    try { o = parseJson(line); } catch { return null; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    raw = pickFields(fc, o as Record<string, unknown>, true);
  } else {
    if (!/^[\w.@-]+=/.test(line)) return null;
    raw = pickFields(fc, parseLogfmt(line));
    if (raw.msg == null && raw.level == null) return null;
  }
  if (!raw) return null;

  const f: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v == null) continue;
    const num = k === 'time' ? (typeof v === 'number' ? v : typeof v === 'string' && fc.kind === 'json' && /^\d{16,}$/.test(v) ? Number(v) : null) : null;
    const ms = num == null ? NaN : epochNumberToMs(num);
    f[k] = Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : String(v);
  }
  // compose fills missing and empty fields
  for (const [k, t] of fc.compose) if (f[k] == null || f[k] === '') { const s = fillTemplate(t, f); if (s) f[k] = s; }
  for (const [k, t] of fc.transform) {
    const v = f[k];
    if (v == null && !t.fills) continue;
    const out = t(v ?? '', f);
    if (out == null) continue;
    const s = String(out);
    if (v != null || s !== '') f[k] = s;
  }
  for (const [k, t] of fc.composeAfter) if (f[k] == null || f[k] === '') { const s = fillTemplate(t, f); if (s) f[k] = s; }
  for (const d of fc.derive) d(f);
  // helper groups (`(?<_fn>…)`) feed compose and transform but are no fields of the line
  if (fc.kind === 'regex') for (const k in f) if (k.charCodeAt(0) === 95 /* _ */) delete f[k];
  f.fmt = fc.id;
  return f;
}

/**
 * A name for a field value from the host (e.g. a module registry): a string, or undefined when it has none. Asked
 * when the mapping tables have no entry; the result is combined with the value like a mapping (`mode`).
 */
export type ValueResolver = (field: string, value: string, entry: LogEntry) => string | MappingValue | undefined | null;

/** The mapping value for a raw value: exact entry, then a numeric range. */
function lookup(m: CompiledMapping, value: string): MappingValue | string | undefined {
  const v = m.values[value];
  if (v != null) return v;
  if (m.ranges.length) {
    const n = parseIntValue(value);
    if (n != null) for (const r of m.ranges) if (n >= r.from && n <= r.to) return r.value;
  }
  return undefined;
}

/**
 * Apply mappings for a field value, cached per format.
 * `mode` overrides how alias and original are combined; `raw` returns the original value. `resolve` is asked when
 * the tables (values, ranges, decoder) have no name for the value.
 */
export function displayValue(entry: LogEntry, field: string, value: string | undefined, mode?: DisplayMode, resolve?: ValueResolver | null): string {
  if (value == null) return '';
  if (mode === 'raw') return value;
  const fc = entry.format;
  if (!fc) {
    if (!resolve) return value;
    const r = resolve(field, value, entry);
    return r == null || r === '' ? value : combine(value, typeof r === 'string' ? { text: r } : r, mode, 'append');
  }
  const key = field + '\u0000' + value + '\u0000' + (mode ?? '');
  const hit = fc.cache.get(key);
  if (hit !== undefined) return hit;
  const m: CompiledMapping | undefined = fc.maps[field];
  let out = value;
  let o: MappingValue | null = null;
  const v = m ? lookup(m, value) : undefined;
  if (v != null) o = typeof v === 'string' ? { text: v } : v;
  else if (m?.decode) { const d = m.decode(value); if (d != null) o = { text: d }; }
  if (!o && resolve) { const r = resolve(field, value, entry); if (r != null && r !== '') o = typeof r === 'string' ? { text: r } : r; }
  if (o) out = combine(value, o, mode, m?.mode ?? 'append');
  if (m) for (const p of m.patterns) { p.re.lastIndex = 0; out = out.replace(p.re, p.rep); }
  if (fc.cache.size > 20000) fc.cache.clear();
  fc.cache.set(key, out);
  return out;
}

function combine(value: string, o: MappingValue, mode: DisplayMode | undefined, fallback: CompiledMapping['mode']): string {
  const how = mode ?? o.mode ?? fallback;
  return how === 'replace' ? o.text : how === 'prefix' ? `${o.text} ${value}` : `${value} · ${o.text}`;
}

/** Mapping metadata (badge, colour) for a value, if any. */
export function valueMeta(entry: LogEntry, field: string, value: string | undefined): MappingValue | null {
  if (value == null || !entry.format) return null;
  const m = entry.format.maps[field];
  const v = m ? lookup(m, value) : undefined;
  if (v == null) return null;
  return typeof v === 'string' ? { text: v } : v;
}
