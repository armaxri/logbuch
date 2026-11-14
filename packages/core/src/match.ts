import { TRANSFORMS } from './compile';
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
  for (const k of keys) flattenJson(out, `${prefix}.${k}`, (v as Record<string, unknown>)[k], budget, depth + 1);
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

/** Try one format against a line (or joined block). Returns the fields or null. */
export function tryFormat(fc: CompiledFormat, line: string): Record<string, string> | null {
  let raw: Record<string, unknown> | null = null;
  if (fc.kind === 'regex') {
    for (const re of fc.res) {
      const m = re.exec(line);
      if (m) {
        raw = {};
        for (const [k, v] of Object.entries(m.groups ?? {})) if (v !== undefined) raw[k] = v;
        break;
      }
    }
  } else if (fc.kind === 'json') {
    if (line.charCodeAt(0) !== 123 /* { */) return null;
    let o: unknown;
    try { o = JSON.parse(line); } catch { return null; }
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
    f[k] = k === 'time' && typeof v === 'number' ? new Date(v).toISOString() : String(v);
  }
  for (const [k, t] of fc.compose) if (f[k] == null) { const s = fillTemplate(t, f); if (s) f[k] = s; }
  for (const [k, t] of fc.transform) {
    const v = f[k];
    if (v == null) continue;
    f[k] = typeof t === 'string' ? (TRANSFORMS[t] ? TRANSFORMS[t](v) : v) : (t.map[v] ?? v);
  }
  for (const d of fc.derive) d(f);
  f.fmt = fc.id;
  return f;
}

/**
 * Apply mappings for a field value, cached per format.
 * `mode` overrides how alias and original are combined; `raw` returns the original value.
 */
export function displayValue(entry: LogEntry, field: string, value: string | undefined, mode?: DisplayMode): string {
  if (value == null) return '';
  if (mode === 'raw') return value;
  const fc = entry.format;
  if (!fc) return value;
  const key = field + '\u0000' + value + '\u0000' + (mode ?? '');
  const hit = fc.cache.get(key);
  if (hit !== undefined) return hit;
  const m: CompiledMapping | undefined = fc.maps[field];
  let out = value;
  if (m) {
    const v = m.values[value];
    const decoded = v == null && m.decode ? m.decode(value) : null;
    if (v != null || decoded != null) {
      const o: MappingValue = v == null ? { text: decoded! } : typeof v === 'string' ? { text: v } : v;
      const how = mode ?? o.mode ?? m.mode;
      out = how === 'replace' ? o.text : how === 'prefix' ? `${o.text} ${value}` : `${value} · ${o.text}`;
    }
    for (const p of m.patterns) { p.re.lastIndex = 0; out = out.replace(p.re, p.rep); }
  }
  if (fc.cache.size > 20000) fc.cache.clear();
  fc.cache.set(key, out);
  return out;
}

/** Mapping metadata (badge, colour) for a value, if any. */
export function valueMeta(entry: LogEntry, field: string, value: string | undefined): MappingValue | null {
  if (value == null || !entry.format) return null;
  const v = entry.format.maps[field]?.values[value];
  if (v == null) return null;
  return typeof v === 'string' ? { text: v } : v;
}
