import { levelAlias } from './levels';
import { wallToEpoch } from './time';
import type { CompareOp, QueryTerm } from './types';

export interface ParsedQuery {
  /** Terms that act as filters; all of them must hold (a term with `any` is an OR group). */
  terms: QueryTerm[];
  /** Remaining free text, used as highlighting search (joined with spaces). */
  free: string;
  /** `/regex/` given without field: used as search regex. */
  freeRegex: RegExp | null;
  /** Syntax errors. When there are any, callers should not filter with `terms` but show the first error. */
  errors: string[];
  /** Times without a date (`time:>09:12`) that were resolved to `options.day`: the term text and the epoch ms. */
  resolvedTimes: { text: string; time: number }[];
}

export interface ParseQueryOptions {
  /** Known level ids in their order (validates `level:>=warn`). */
  levels?: string[];
  /**
   * Zone in which times without offset are read for `time:>…` comparisons: `UTC`, `local` or an IANA zone.
   * Default `UTC`.
   */
  timeZone?: string;
  /**
   * Day (`YYYY-MM-DD`, in `timeZone`) for times without a date: `time:>09:12` then means 09:12 on that day instead
   * of every day's 09:12 – for logs over several days. Without it a clock time compares the time of day.
   */
  day?: string;
}

type Tok =
  | { t: '(' ; neg: boolean; pos: number }
  | { t: ')' | 'OR'; pos: number }
  | { t: 'term'; neg: boolean; field?: string; op?: CompareOp; value: string; quoted: boolean; pos: number };

const TERM = /(-)?(?:([\w.@-]+):)?(>=|<=|>|<)?("(?:[^"\\]|\\.)*"|\/(?:[^/\\]|\\.)+\/[a-z]*|[^\s"]+)/y;

function unquote(s: string) { return s.startsWith('"') ? s.slice(1, -1).replace(/\\"/g, '"') : s; }

function lex(input: string, errors: string[]): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < input.length) {
    const c = input[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || (c === '-' && input[i + 1] === '(')) { out.push({ t: '(', neg: c === '-', pos: i }); i += c === '-' ? 2 : 1; continue; }
    if (c === ')') { out.push({ t: ')', pos: i }); i++; continue; }
    TERM.lastIndex = i;
    const m = TERM.exec(input);
    if (!m) {
      errors.push(input[i] === '"' || input[i + 1] === '"' ? `Missing closing quote after ${input.slice(i, i + 20)}` : `Could not parse "${input.slice(i)}"`);
      break;
    }
    let [all, neg, field, opText, value] = m;
    let op = opText as CompareOp | undefined;
    const quoted = value.startsWith('"');
    const isRegex = value.length > 2 && /^\/.*\/[a-z]*$/.test(value);
    if (!quoted && !isRegex) {
      // a closing parenthesis glued to a word ends a group: `(a OR b)`; balanced ones stay part of the word: `connect()`
      let open = 0, close = 0;
      for (const ch of value) { if (ch === '(') open++; else if (ch === ')') close++; }
      let cut = 0;
      while (close > open && value.endsWith(')')) { value = value.slice(0, -1); close--; cut++; }
      if (!value && !op && !field) { i += all.length - cut; continue; }
      all = all.slice(0, all.length - cut);
    }
    if (op && !field) { value = op + value; op = undefined; }
    if (field && !op && !quoted && /^[<>]=?$/.test(value)) { op = value as CompareOp; value = ''; }
    if (!field && !neg && !quoted && !op && value === 'OR') out.push({ t: 'OR', pos: i });
    else if (!(!field && !neg && !quoted && value === 'AND')) out.push({ t: 'term', neg: !!neg, field, op: op as CompareOp | undefined, value, quoted, pos: i });
    i += all.length;
  }
  return out;
}

/** A parsed item: a filter term or free text / free regex (highlight at the top level, filter inside groups). */
type Item = { term: QueryTerm } | { free: string } | { freeRegex: RegExp };

const TOD_Q = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,3}))?)?$/;
const DATE_Q = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,3}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const ms3 = (f?: string) => (f ? +(f + '00').slice(0, 3) : 0);

/** `09:12:30` → ms of day; `2026-11-13T09:13` → epoch ms in `zone`. */
export function parseQueryTime(text: string, zone = 'UTC'): { tod: number } | { time: number } | null {
  let m = TOD_Q.exec(text);
  if (m) {
    if (+m[1] > 23 || +m[2] > 59 || +(m[3] ?? 0) > 59) return null;
    return { tod: ((+m[1] * 60 + +m[2]) * 60 + +(m[3] ?? 0)) * 1000 + ms3(m[4]) };
  }
  m = DATE_Q.exec(text);
  if (!m) return null;
  const parts = [+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), ms3(m[7])] as const;
  if (parts[1] > 11 || parts[2] < 1 || parts[2] > 31 || parts[3] > 23 || parts[4] > 59 || parts[5] > 59) return null;
  if (m[8]) {
    const off = m[8].toUpperCase() === 'Z' ? 0 : (() => { const o = /^([+-])(\d{2}):?(\d{2})$/.exec(m![8])!; return (o[1] === '-' ? -1 : 1) * (+o[2] * 60 + +o[3]) * 60000; })();
    return { time: Date.UTC(...parts) - off };
  }
  return { time: wallToEpoch(...parts, zone) };
}

/**
 * Parse the search box query language.
 *
 *   level:error              field equals (case-insensitive, also matches the mapped text)
 *   app:mqtt,net             any of several values
 *   thread:worker-*          wildcard
 *   -level:debug             exclude
 *   file:/client\.c$/        regex on a field
 *   status:>=500             numeric comparison (> >= < <=); `level:>=warn` follows the level order,
 *   time:>09:12:30           `time:` compares clock times or dates (`time:<2026-11-13T09:13`)
 *   a OR b, ( … ), -( … )    alternatives and groups (terms side by side must all hold)
 *   -"queue full"            hide lines containing the text
 *   timeout  "two words"     free text → highlighted search (inside groups: the line must contain it)
 *
 * `fields` maps lowercase aliases (labels) to field names.
 */
export function parseQuery(input: string, fields: Record<string, string> = {}, options: ParseQueryOptions = {}): ParsedQuery {
  const errors: string[] = [];
  const toks = lex(input, errors);
  const levels = options.levels?.map((l) => l.toUpperCase());
  const resolvedTimes: { text: string; time: number }[] = [];
  let p = 0;

  const termOf = (tk: Extract<Tok, { t: 'term' }>): Item | null => {
    const { neg, op, quoted } = tk;
    const isRegex = !quoted && tk.value.length > 2 && /^\/.*\/[a-z]*$/.test(tk.value);
    let regex: RegExp | undefined;
    if (isRegex) {
      const last = tk.value.lastIndexOf('/');
      try { regex = new RegExp(tk.value.slice(1, last), tk.value.slice(last + 1).replace('g', '') || 'i'); }
      catch (e) { errors.push(`${tk.value}: ${(e as Error).message}`); return null; }
    }
    const value = unquote(tk.value);
    if (tk.field) {
      const field = fields[tk.field.toLowerCase()] ?? tk.field;
      if (op) {
        if (!value) { errors.push(`${tk.field}:${op} – a value must follow the comparison`); return null; }
        if (regex) { errors.push(`${tk.field}:${op}${tk.value} – a comparison needs a value, not a regex`); return null; }
        if (field === 'level') {
          const id = levelAlias(value);
          if (levels && !levels.includes(id)) { errors.push(`${tk.field}:${op}${value} – unknown level (known: ${levels.join(', ').toLowerCase()})`); return null; }
          return { term: { field, op, level: id, negate: neg } };
        }
        if (field === 'time') {
          let t = parseQueryTime(value, options.timeZone);
          if (!t) { errors.push(`${tk.field}:${op}${value} – expected a time like 09:12:30 or 2026-11-13T09:13`); return null; }
          if ('tod' in t && options.day && /^\d{4}-\d{2}-\d{2}$/.test(options.day)) {
            const r = parseQueryTime(`${options.day}T${value}`, options.timeZone);
            if (r && 'time' in r) { t = r; resolvedTimes.push({ text: `${tk.field}:${op}${value}`, time: r.time }); }
          }
          return { term: { field, op, ...t, negate: neg } };
        }
        const num = Number(value);
        if (value.trim() === '' || !Number.isFinite(num)) { errors.push(`${tk.field}:${op}${value} – expected a number`); return null; }
        return { term: { field, op, num, negate: neg } };
      }
      if (regex) return { term: { field, regex, negate: neg } };
      const values = value.split(',').filter(Boolean);
      if (!values.length) { errors.push(`${tk.field}: needs a value`); return null; }
      return { term: { field, values, negate: neg } };
    }
    if (neg) return { term: regex ? { regex, negate: true } : { text: value, negate: true } };
    return regex ? { freeRegex: regex } : { free: value };
  };

  const asTerm = (it: Item): QueryTerm => ('term' in it ? it.term : 'free' in it ? { text: it.free, negate: false } : { regex: it.freeRegex, negate: false });

  /** Alternatives, each a list of items that must all hold. */
  const parseOr = (depth: number): Item[][] => {
    const branches: Item[][] = [[]];
    while (p < toks.length) {
      const tk = toks[p];
      if (tk.t === ')') {
        if (depth === 0) { errors.push('Unexpected ")" – no group is open'); p++; continue; }
        break;
      }
      p++;
      if (tk.t === 'OR') {
        if (!branches[branches.length - 1].length) errors.push('OR needs a term on both sides');
        branches.push([]);
        continue;
      }
      if (tk.t === '(') {
        const sub = parseOr(depth + 1);
        if (toks[p]?.t === ')') p++; else errors.push('Missing ")" – a group is not closed');
        const subTerms = sub.filter((b) => b.length).map((b) => b.map(asTerm));
        if (!subTerms.length) { errors.push('Empty group "()"'); continue; }
        const cur = branches[branches.length - 1];
        if (subTerms.length === 1 && !tk.neg) for (const t of subTerms[0]) cur.push({ term: t });
        else cur.push({ term: { any: subTerms, negate: tk.neg } });
        continue;
      }
      const it = tk.t === 'term' ? termOf(tk) : null;
      if (it) branches[branches.length - 1].push(it);
    }
    if (branches.length > 1 && !branches[branches.length - 1].length) errors.push('OR needs a term on both sides');
    return branches;
  };

  const branches = parseOr(0).filter((b) => b.length);
  const terms: QueryTerm[] = [];
  const free: string[] = [];
  let freeRegex: RegExp | null = null;
  if (branches.length === 1) {
    for (const it of branches[0]) {
      if ('term' in it) terms.push(it.term);
      else if ('free' in it) free.push(it.free);
      else freeRegex = it.freeRegex;
    }
  } else if (branches.length > 1) {
    terms.push({ any: branches.map((b) => b.map(asTerm)), negate: false });
  }
  return { terms, free: free.join(' '), freeRegex, errors, resolvedTimes };
}

/** What a parsed query does: filter lines, highlight free text, or both – for hints next to the search box. */
export interface QueryEffect {
  /** Some term hides lines. */
  filters: boolean;
  /** Free text (or `/regex/`) outside groups that is only highlighted. */
  highlight: string;
  /** Free text inside `( … )` or next to `OR`: it filters (the line must contain it) and is not highlighted. */
  textFilters: string[];
}

export function queryEffect(pq: ParsedQuery): QueryEffect {
  const textFilters: string[] = [];
  const walk = (ts: QueryTerm[], inGroup: boolean) => {
    for (const t of ts) {
      if (t.any) { for (const b of t.any) walk(b, true); continue; }
      if (inGroup && !t.field && !t.negate) textFilters.push(t.regex ? `/${t.regex.source}/` : t.text ?? '');
    }
  };
  walk(pq.terms, false);
  return { filters: pq.terms.length > 0, highlight: pq.freeRegex ? `/${pq.freeRegex.source}/` : pq.free, textFilters };
}

const wildcardCache = new Map<string, RegExp>();
function wildcard(v: string): RegExp {
  let re = wildcardCache.get(v);
  if (!re) {
    re = new RegExp(`^${v.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');
    wildcardCache.set(v, re);
  }
  return re;
}

/** Does a value match one of the term values? Compares raw and mapped text, case-insensitively. */
export function termMatches(term: QueryTerm, raw: string | undefined, shown: string | undefined): boolean {
  if (raw === undefined) return false;
  if (term.regex) { term.regex.lastIndex = 0; return term.regex.test(raw) || (!!shown && term.regex.test(shown)); }
  for (const v of term.values ?? []) {
    if (v.includes('*')) { const re = wildcard(v); if (re.test(raw) || (shown && re.test(shown))) return true; continue; }
    const lv = v.toLowerCase();
    if (raw.toLowerCase() === lv) return true;
    if (shown && (shown.toLowerCase() === lv || shown.toLowerCase().split(/\s*·\s*|\s+/).includes(lv))) return true;
  }
  return false;
}

/** `a op b` */
export function compare(op: CompareOp, a: number, b: number): boolean {
  return op === '>' ? a > b : op === '>=' ? a >= b : op === '<' ? a < b : a <= b;
}

/** All field terms of a query, also inside OR groups (for hints and suggestions). */
export function flattenTerms(terms: QueryTerm[]): QueryTerm[] {
  const out: QueryTerm[] = [];
  const walk = (ts: QueryTerm[]) => { for (const t of ts) { if (t.any) for (const b of t.any) walk(b); else out.push(t); } };
  walk(terms);
  return out;
}
