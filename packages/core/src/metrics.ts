import type { LogEntry, MetricDefinition } from './types';

export interface CompiledMetric {
  def: MetricDefinition;
  re: RegExp;
  /** `count` when the regex has no capture group. */
  kind: 'value' | 'count';
}

/** One line of a chart: the values of one metric for one `by` key. */
export interface MetricSeries {
  metric: string;
  chart: string;
  /** Value of the `by` field, or '' without `by`. */
  key: string;
  kind: 'value' | 'count';
  unit?: string;
  color?: string;
  /** Time keys (see `LogStore.timeKey`), ascending. */
  t: number[];
  v: number[];
  /** Entry ids, to jump from a point to its line. */
  ids: number[];
}

export function compileMetric(def: MetricDefinition): CompiledMetric {
  let re: RegExp;
  // no `g`/`y`: they make `exec` stateful, so every other line would be skipped
  const flags = (def.flags ?? '').replace(/[gy]/g, '');
  try { re = new RegExp(def.regex, flags); } catch (e) { throw new Error(`metric "${def.name}": ${(e as Error).message}`); }
  const groups = new RegExp(`${def.regex}|`, flags).exec('')!.length - 1;
  return { def, re, kind: groups > 0 ? 'value' : 'count' };
}

const STOP = new Set(['of', 'at', 'in', 'to', 'for', 'with', 'by', 'on', 'is', 'was', 'after', 'about', 'than', 'from']);
const NUM = /(?<!\d)-?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\d,])|(?<!\d)-?\d{1,3}(?:\.\d{3})+(?:,\d+)?(?![\d.])|-?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?/i;

/** Parse a captured number; accepts `1,5`, thousands separators (`1,234,567`, `1.234.567,5`) and stray units (`21.4C`). */
export function parseMetricValue(s: string | undefined): number | null {
  if (s == null) return null;
  const m = NUM.exec(s);
  if (!m) return null;
  let t = m[0];
  const commas = t.split(',').length - 1, dots = t.split('.').length - 1;
  // one separator followed by three digits (`1,234`) stays a decimal separator (`1,5` too)
  if (commas && dots) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '') : t.replace(/,/g, '');
  else if (commas > 1) t = t.replace(/,/g, '');
  else if (dots > 1) t = t.replace(/\./g, '');
  const v = parseFloat(t.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

/**
 * Extract all series from entries (usually the filtered view). Entries without a time key are skipped.
 * Series come out in definition order, then by key.
 */
export function collectMetrics(entries: LogEntry[], metrics: CompiledMetric[], timeKey: (e: LogEntry) => number | null): MetricSeries[] {
  const out = new Map<string, MetricSeries>();
  for (const m of metrics) {
    const field = m.def.field ?? 'msg';
    for (const e of entries) {
      const text = field === 'raw' || e.unparsed ? e.raw : e.fields[field];
      if (text == null) continue;
      const hit = m.re.exec(text);
      if (!hit) continue;
      let v = 1;
      if (m.kind === 'value') {
        const n = parseMetricValue(hit.groups?.value ?? hit.slice(1).find((g) => g != null));
        if (n == null) continue;
        v = n;
      }
      const t = timeKey(e);
      if (t == null) continue;
      const key = m.def.by ? e.fields[m.def.by] ?? '' : '';
      const id = `${m.def.name}\u0000${key}`;
      let s = out.get(id);
      if (!s) out.set(id, (s = { metric: m.def.name, chart: m.def.chart ?? m.def.name, key, kind: m.kind, unit: m.def.unit, color: m.def.color, t: [], v: [], ids: [] }));
      s.t.push(t); s.v.push(v); s.ids.push(e.id);
    }
  }
  const series = [...out.values()];
  for (const s of series) {
    // views are time-ordered already; sort only if needed (merged sources, clock jumps)
    if (s.t.some((t, i) => i > 0 && t < s.t[i - 1])) {
      const order = s.t.map((_, i) => i).sort((a, b) => s.t[a] - s.t[b]);
      s.t = order.map((i) => s.t[i]); s.v = order.map((i) => s.v[i]); s.ids = order.map((i) => s.ids[i]);
    }
  }
  const rank = new Map(metrics.map((m, i) => [m.def.name, i]));
  return series.sort((a, b) => rank.get(a.metric)! - rank.get(b.metric)! || a.key.localeCompare(b.key, undefined, { numeric: true }));
}

/**
 * Suggest metrics for the numbers in a text, e.g. `read temperature=21.4C` → `temperature=(-?\d+(?:\.\d+)?)`.
 * The name and the anchor come from the word before the number, or else the word after it.
 */
export function suggestMetrics(text: string): { name: string; regex: string; value: number; unit?: string }[] {
  const out: { name: string; regex: string; value: number; unit?: string }[] = [];
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = /-?\d+(?:\.\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const before = text.slice(0, m.index), after = text.slice(m.index + m[0].length);
    if (/[\w.]$/.test(before) && !/[=:]$/.test(before)) continue; // part of an id like 0x77, v2.4 or gw-01
    if (/^[\w.]/.test(after) && !/^(ms|s|m|h|C|F|%|B|KB|MB|GB|kb|mb|gb|x)\b/.test(after)) continue;
    const unit = /^ ?(ms|s|m|h|C|F|B|KB|MB|GB|kb|mb|gb)\b/.exec(after)?.[1] ?? /^ ?%/.exec(after)?.[0].trim();
    let prev = /([A-Za-z_][\w.-]*)(\s*[=:]\s*|\s+)$/.exec(before);
    if (prev && !/[=:]/.test(prev[2]) && STOP.has(prev[1].toLowerCase()) && /^\s*[A-Za-z]/.test(after)) prev = null;
    const next = /^\s*(?:(?:ms|s|h|%)(?!\w)\s*)?([A-Za-z_][\w-]*)/.exec(after);
    const num = '(-?\\d+(?:\\.\\d+)?)';
    if (prev) out.push({ name: prev[1], regex: `${esc(prev[0])}${num}`, value: +m[0], unit });
    else if (next) out.push({ name: next[1], regex: `${num}${esc(after.slice(0, next[0].length))}`, value: +m[0], unit });
  }
  return out;
}
