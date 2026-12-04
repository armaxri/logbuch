import type { LogEntry } from './types';

const RULES: [RegExp, string][] = [
  // an apostrophe inside a word (`Couldn't`) opens no quote
  [/"(?:[^"\\]|\\.)*"|(?<!\w)'(?:[^'\\]|\\.)*'/g, '"…"'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>'],
  [/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<ip>'],
  [/\b\d{4}-\d{2}-\d{2}[T ][\d:.,]+(?:Z|[+-]\d{2}:?\d{2})?/g, '<time>'],
  [/\b\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g, '<time>'],
  [/\b0x[0-9a-f]+\b/gi, '<hex>'],
  [/\b[0-9a-f]{12,}\b/gi, '<hex>'],
  [/(?<![\w.])-?\d+(?:\.\d+)?(?:[a-zµ%]{1,3})?\b/gi, '<n>'],
];

/** Normalise a message so that similar lines share one pattern ("retry <n>/<n> after <n>ms"). */
export function normalizePattern(text: string): string {
  let s = text;
  for (const [re, rep] of RULES) s = s.replace(re, rep);
  return s.replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Pattern of an entry (message, or the raw line for unparsed entries), cached on the entry. */
export function patternOf(e: LogEntry): string {
  if (e.pattern === undefined) e.pattern = normalizePattern(e.fields.msg ?? e.raw);
  return e.pattern;
}

export interface PatternCount { pattern: string; count: number; example: LogEntry }

export function countPatterns(entries: Iterable<LogEntry>): PatternCount[] {
  const map = new Map<string, PatternCount>();
  for (const e of entries) {
    const p = patternOf(e);
    const hit = map.get(p);
    if (hit) hit.count++; else map.set(p, { pattern: p, count: 1, example: e });
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

export interface PatternDiff {
  pattern: string;
  /** Count in the baseline (A) and in the compared log (B). */
  a: number;
  b: number;
  status: 'new' | 'gone' | 'more' | 'fewer' | 'same';
  example: LogEntry;
}

/**
 * Compare two logs by message pattern – ignores timestamps, ids and numbers.
 * `ratio` decides when a count change is reported as more/fewer (default ×2).
 */
export function comparePatterns(a: Iterable<LogEntry>, b: Iterable<LogEntry>, ratio = 2): PatternDiff[] {
  const ca = new Map(countPatterns(a).map((p) => [p.pattern, p]));
  const cb = new Map(countPatterns(b).map((p) => [p.pattern, p]));
  const out: PatternDiff[] = [];
  for (const key of new Set([...ca.keys(), ...cb.keys()])) {
    const x = ca.get(key), y = cb.get(key);
    const na = x?.count ?? 0, nb = y?.count ?? 0;
    const status = !na ? 'new' : !nb ? 'gone' : nb >= na * ratio ? 'more' : na >= nb * ratio ? 'fewer' : 'same';
    out.push({ pattern: key, a: na, b: nb, status, example: (y ?? x)!.example });
  }
  const order = { new: 0, gone: 1, more: 2, fewer: 3, same: 4 };
  return out.sort((p, q) => order[p.status] - order[q.status] || Math.abs(q.b - q.a) - Math.abs(p.b - p.a));
}
