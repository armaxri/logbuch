import { levelAlias } from './levels';
import type { ColumnDefinition, FormatDefinition } from './types';

/**
 * Building blocks for the format studio: split a sample line into tokens, guess which token is which
 * field, and build a regular expression with named groups from the user's choices.
 */

export type TokenKind = 'time' | 'bracketed' | 'number' | 'word' | 'punct';

export interface LineToken {
  text: string;
  start: number;
  end: number;
  kind: TokenKind;
  /** Whitespace between the previous token and this one. */
  spaceBefore: boolean;
  /** Brackets of a `bracketed` token, e.g. `[` and `]`. */
  open?: string;
  close?: string;
}

/** Timestamp shapes, most specific first. The sources are reused in generated patterns. */
export const TIME_PATTERNS: RegExp[] = [
  /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?/,
  /\d{2}\/[A-Z][a-z]{2}\/\d{4}:\d{2}:\d{2}:\d{2}(?: [+-]\d{4})?/,
  /[A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2}(?:\.\d+)?/,
  /\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}(?:[.,]\d+)?/,
  /\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+/,
  /[IWEF]\d{4} \d{2}:\d{2}:\d{2}\.\d+/,
  /\d{2}:\d{2}:\d{2}(?:[.,]\d+)?/,
  /\d{10}(?:\.\d+)?|\d{13}/,
];

const BRACKETS: Record<string, string> = { '[': ']', '<': '>', '(': ')', '{': '}', '"': '"' };
const PUNCT = /^[|:=,;\-–>»#*~]+$/;
export const LEVEL_WORD = /^(TRACE|DEBUG|DBG|INFO|INF|NOTICE|WARN|WARNING|WRN|ERROR|ERR|FATAL|CRITICAL|CRIT|SEVERE|PANIC|[VDIWEF])$/i;

/** Split a line into tokens; timestamps (also with spaces), bracketed parts and `file:line` are kept apart. */
export function tokenizeLine(line: string): LineToken[] {
  const out: LineToken[] = [];
  let i = 0;
  while (i < line.length) {
    let space = false;
    while (i < line.length && /\s/.test(line[i])) { i++; space = true; }
    if (i >= line.length) break;
    const spaceBefore = space;
    const rest = line.slice(i);
    const time = TIME_PATTERNS.map((re) => new RegExp(`^(?:${re.source})(?![\\w:])`).exec(rest)).find(Boolean);
    if (time && (time[0].length > 8 || /:/.test(time[0]))) {
      out.push({ text: time[0], start: i, end: i + time[0].length, kind: 'time', spaceBefore });
      i += time[0].length;
      continue;
    }
    const close = BRACKETS[line[i]];
    if (close) {
      const j = line.indexOf(close, i + 1);
      if (j > i + 1 && (close !== '"' || j - i < 200)) {
        out.push({ text: line.slice(i, j + 1), start: i, end: j + 1, kind: 'bracketed', spaceBefore, open: line[i], close });
        i = j + 1;
        continue;
      }
    }
    let j = i;
    while (j < line.length && !/\s/.test(line[j])) j++;
    let word = line.slice(i, j);
    // split `file.c:46`, `INFO:`, `value,` into word + punctuation (+ number)
    const parts: [string, TokenKind][] = [];
    const fl = /^(.*[^\d:]):(\d+)(:?)$/.exec(word);
    if (fl && /[./\\]/.test(fl[1])) { parts.push([fl[1], 'word'], [':', 'punct'], [fl[2], 'number']); if (fl[3]) parts.push([':', 'punct']); }
    else {
      const tail = /[:,;|]+$/.exec(word);
      if (tail && tail.index > 0) { parts.push([word.slice(0, tail.index), 'word'], [tail[0], 'punct']); word = word.slice(0, tail.index); }
      else parts.push([word, PUNCT.test(word) ? 'punct' : 'word']);
    }
    let k = i;
    parts.forEach(([text, kind], n) => {
      const real: TokenKind = kind === 'word' && /^-?\d+(?:\.\d+)?$/.test(text) ? 'number' : kind;
      out.push({ text, start: k, end: k + text.length, kind: real, spaceBefore: n === 0 ? spaceBefore : false });
      k += text.length;
    });
    i = j;
  }
  return out;
}

/** Guess field names for tokens: time, level, file/line, thread (bracketed), msg (rest of line). */
export function suggestFields(tokens: LineToken[]): Record<number, string> {
  const a: Record<number, string> = {};
  const inner = (t: LineToken) => (t.kind === 'bracketed' ? t.text.slice(1, -1) : t.text);
  const used = new Set<string>();
  const set = (i: number, f: string) => { if (!used.has(f) && a[i] == null) { a[i] = f; used.add(f); } };
  tokens.forEach((t, i) => { if (t.kind === 'time') set(i, 'time'); });
  tokens.forEach((t, i) => { if ((t.kind === 'word' || t.kind === 'bracketed') && LEVEL_WORD.test(inner(t)) && (inner(t).length > 1 || i < 4)) set(i, 'level'); });
  tokens.forEach((t, i) => {
    if (t.kind === 'word' && /[./\\]\w+$/.test(t.text) && tokens[i + 1]?.text === ':' && tokens[i + 2]?.kind === 'number' && !tokens[i + 1].spaceBefore) { set(i, 'file'); set(i + 2, 'line'); }
  });
  tokens.forEach((t, i) => { if (t.kind === 'bracketed' && a[i] == null && i < tokens.length - 1) set(i, 'thread'); });
  // the message starts after a separator (| - : >) or after the last recognised field
  let last = -1;
  tokens.forEach((t, i) => { if (a[i] != null) last = i; });
  if (last < 0) return a;
  let msg = last + 1;
  for (let i = last + 1; i < Math.min(tokens.length, last + 4); i++) if (tokens[i].kind === 'punct' && /^[|:\-–>»]+$/.test(tokens[i].text)) { msg = i + 1; break; }
  if (msg < tokens.length) a[msg] = 'msg';
  return a;
}

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Build a pattern with named groups. `assign` maps token index → field name, `"msg"` takes the rest of
 * the line; `literal` keeps a token's exact text. Other tokens match any text of their kind.
 * Consecutive tokens with the same field become one group.
 */
export function buildPattern(tokens: LineToken[], assign: Record<number, string>, literal: Set<number> = new Set()): string {
  const piece = (t: LineToken, i: number, field?: string): string => {
    const next = tokens[i + 1];
    const stop = next && !next.spaceBefore ? reEsc(next.text[0]) : '';
    switch (t.kind) {
      case 'time': return TIME_PATTERNS.find((re) => new RegExp(`^(?:${re.source})$`).test(t.text))?.source ?? '\\S+';
      case 'number': return /\./.test(t.text) ? '-?\\d+(?:\\.\\d+)?' : '\\d+';
      case 'punct': return reEsc(t.text);
      case 'bracketed': return `[^${reEsc(t.close!)}]+`;
      default: return field === 'level' ? '\\w+' : stop ? `[^\\s${stop}]+` : '\\S+';
    }
  };
  let out = '^';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const sep = i === 0 ? '' : t.spaceBefore ? '\\s+' : '';
    const field = assign[i];
    if (field === 'msg') return `${out}${sep}(?<msg>.*)$`;
    if (literal.has(i)) { out += sep + reEsc(t.text); continue; }
    const wrap = (inner: string) => (t.kind === 'bracketed' ? `${reEsc(t.open!)}${inner}${reEsc(t.close!)}` : inner);
    if (!field) { out += sep + wrap(piece(t, i)); continue; }
    if (t.kind === 'bracketed') { out += `${sep}${reEsc(t.open!)}(?<${field}>${piece(t, i, field)})${reEsc(t.close!)}`; continue; }
    // merge following tokens of the same field (e.g. date and time written apart)
    let body = piece(t, i, field);
    while (i + 1 < tokens.length && assign[i + 1] === field && tokens[i + 1].kind !== 'bracketed') {
      i++;
      body += (tokens[i].spaceBefore ? '\\s+' : '') + piece(tokens[i], i, field);
    }
    out += `${sep}(?<${field}>${body})`;
  }
  return `${out}$`;
}

/** Valid group name for a user-entered field name. */
export function fieldName(s: string): string {
  const n = s.trim().replace(/[^\w]/g, '_').replace(/^(\d)/, '_$1');
  return n || 'field';
}

/** Words and numbers in front of the message that look like a host name, a module id or a process id. */
const HOST_LIKE = /^(?:[a-z][\w-]*\d|\d{1,3}(?:\.\d{1,3}){3}|[\w-]+(?:\.[\w-]+){2,})$/i;

/**
 * Name the tokens in front of the message that `suggestFields` left open, so they become fields (and columns):
 * single letters → `flag`, host-like values → `host`, the next one → `app` (Source), then `field2`, `field3` …
 */
function nameRest(tokens: LineToken[], a: Record<number, string>): Record<number, string> {
  const out = { ...a };
  const msg = Object.entries(out).find(([, f]) => f === 'msg');
  const end = msg ? +msg[0] : tokens.length;
  const used = new Set(Object.values(out));
  let n = 2;
  for (let i = 0; i < end; i++) {
    const t = tokens[i];
    if (out[i] != null || t.kind === 'punct') continue;
    const inner = t.kind === 'bracketed' ? t.text.slice(1, -1) : t.text;
    const name = /^[A-Za-z]$/.test(inner) ? (used.has('flag') ? `flag${n++}` : 'flag')
      : HOST_LIKE.test(inner) && !/^0x/i.test(inner) && !used.has('host') ? 'host'
      : !used.has('app') ? 'app' : `field${n++}`;
    out[i] = name;
    used.add(name);
  }
  return out;
}

/** Evenly spread sample of non-empty lines. */
function sampleLines(lines: string[], max: number): string[] {
  const all = lines.filter((l) => l.trim());
  if (all.length <= max) return all;
  const step = all.length / max;
  return Array.from({ length: max }, (_, i) => all[Math.floor(i * step)]);
}

/**
 * Guess a format from log lines that no format matches: patterns are built from sample lines (time, level,
 * host, app, thread, file:line, message) and kept when together they match at least half of the lines.
 * Returns null when nothing sensible fits – e.g. free text without a time or level.
 */
export function inferFormat(lines: string[], options: { id?: string; name?: string; minShare?: number } = {}): FormatDefinition | null {
  const sample = sampleLines(lines, 300);
  if (sample.length < 3) return null;
  const candidates = new Map<string, RegExp>();
  for (const line of sampleLines(sample, 40)) {
    const tokens = tokenizeLine(line);
    const a = suggestFields(tokens);
    const fields = new Set(Object.values(a));
    if (!fields.has('msg') || !(fields.has('time') || fields.has('level'))) continue;
    const src = buildPattern(tokens, nameRest(tokens, a));
    if (candidates.has(src)) continue;
    try { candidates.set(src, new RegExp(src)); } catch { /* skip */ }
  }
  // greedy: the pattern that matches most of the lines not matched yet, until 95 % are covered (at most 3)
  const left = new Set(sample.map((_, i) => i));
  const patterns: string[] = [];
  while (patterns.length < 3 && left.size > sample.length * 0.05) {
    let best: [string, number[]] | null = null;
    for (const [src, re] of candidates) {
      if (patterns.includes(src)) continue;
      const hits = [...left].filter((i) => re.test(sample[i]));
      if (!best || hits.length > best[1].length) best = [src, hits];
    }
    if (!best || best[1].length < Math.max(2, sample.length * 0.05)) break;
    patterns.push(best[0]);
    for (const i of best[1]) left.delete(i);
  }
  const share = 1 - left.size / sample.length;
  if (!patterns.length || share < (options.minShare ?? 0.5)) return null;
  // values of a field across the lines that the patterns match
  const valuesOf = (group: string) => {
    const res = patterns.map((p) => new RegExp(p));
    const out = new Set<string>();
    for (const l of sample) for (const re of res) { const v = re.exec(l)?.groups?.[group]; if (v != null) { out.add(v); break; } }
    return out;
  };
  // without a time the level is all there is: most matched lines must have a real level word there, else prose
  // (“Error loading config” among other sentences) would make every first word a level
  if (!patterns.some((p) => p.includes('(?<time>'))) {
    const res = patterns.map((p) => new RegExp(p));
    let matched = 0, real = 0;
    for (const l of sample) for (const re of res) {
      const m = re.exec(l);
      if (!m) continue;
      matched++;
      if (m.groups?.level != null && LEVEL_WORD.test(m.groups.level)) real++;
      break;
    }
    if (real < matched * 0.5) return null;
  }
  // several one-letter columns (verbosity and level …): the level is the one with the most level letters
  const levelScore = (g: string) => [...valuesOf(g)].filter((v) => LEVEL_WORD.test(v)).length;
  const groups = [...new Set(patterns.join(' ').match(/\(\?<(\w+)>/g)?.map((g) => g.slice(3, -1)) ?? [])];
  for (const g of groups.filter((x) => /^flag\d*$/.test(x))) {
    if (levelScore(g) > levelScore('level')) {
      for (let i = 0; i < patterns.length; i++) patterns[i] = patterns[i].replace(/\(\?<level>/g, '(?<__tmp>').replace(new RegExp(`\\(\\?<${g}>`, 'g'), '(?<level>').replace(/\(\?<__tmp>/g, `(?<${g}>`);
      break;
    }
  }
  // level letters and words → the known levels (I → INFO, W → WARN …)
  const KNOWN = new Set(['TRACE', 'DEBUG', 'INFO', 'NOTICE', 'WARN', 'ERROR', 'FATAL']);
  const map: Record<string, string> = {};
  for (const v of valuesOf('level')) { const l = levelAlias(v); if (l !== v && KNOWN.has(l)) map[v] = l; }
  return {
    ...(Object.keys(map).length ? { transform: { level: { map } } } : {}),
    columns: columnsFor(patterns[0]),
    id: options.id ?? 'detected',
    name: options.name ?? 'Detected format',
    description: `Detected automatically from ${sample.length} sample lines (${Math.round(share * 100)} % match).`,
    patterns,
    samples: sample.slice(0, 5),
  };
}

const KNOWN_COLUMNS: Record<string, ColumnDefinition> = {
  time: { field: 'time', label: 'Time', width: 190, render: 'time' },
  level: { field: 'level', label: 'Level', width: 56, render: 'badge' },
  app: { field: 'app', label: 'Source', width: 140, color: '#c39bff' },
  host: { field: 'host', label: 'Host', width: 110 },
  thread: { field: 'thread', label: 'Thread', width: 110, color: '#8fb3d9' },
  msg: { field: 'msg', label: 'Message', width: '1fr' },
};

/** Columns in the order of the fields of a detected pattern; file and line become one Location column. */
function columnsFor(pattern: string): ColumnDefinition[] {
  const names = [...pattern.matchAll(/\(\?<(\w+)>/g)].map((m) => m[1]);
  // time first, as in the built-in formats
  if (names.includes('time')) names.splice(0, names.length, 'time', ...names.filter((n) => n !== 'time'));
  const cols: ColumnDefinition[] = [];
  for (const n of names) {
    if (n === 'line') continue;
    if (n === 'file') { cols.push({ label: 'Location', template: '{file}:{line}', width: 170, render: 'location', color: '#7fc8c2' }); continue; }
    cols.push(KNOWN_COLUMNS[n] ?? { field: n, label: n[0].toUpperCase() + n.slice(1), width: /^flag/.test(n) ? 50 : 100 });
  }
  if (!names.includes('msg')) cols.push(KNOWN_COLUMNS.msg);
  return cols;
}
