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
