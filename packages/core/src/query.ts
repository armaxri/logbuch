import { levelAlias } from './levels';
import { wallToEpoch } from './time';
import type { CompareOp, QueryTerm, SearchOptions } from './types';

export interface ParsedQuery {
  /** Terms that act as filters; all of them must hold (a term with `any` is an OR group). */
  terms: QueryTerm[];
  /** Remaining free text, used as highlighting search (the words joined with spaces). */
  free: string;
  /**
   * The free words and quoted phrases outside groups, each on its own: a line matches the search when it contains
   * every one of them (`mqtt timeout` finds “mqtt keepalive timeout”); each is highlighted. Pass them on as
   * `SearchOptions.words` (see `querySearch`).
   */
  words: string[];
  /** `/regex/` given without field: used as search regex. */
  freeRegex: RegExp | null;
  /** Syntax errors. When there are any, callers should not filter with `terms` but show the first error. */
  errors: string[];
  /**
   * Notes on how a part of the query was read, where it may not be what the user meant (the query is still applied):
   * e.g. `client.c:46` searched as text because there is no field `client.c`, lowercase `or` read as OR,
   * lowercase `not` searched as a word. Show them next to the search box.
   */
  hints: string[];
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
  | { t: ')' | 'NOT'; pos: number }
  | { t: 'OR' | 'AND'; pos: number; word: string }
  /** Loki-style line filter: `|= "text"`, `!= "text"`, `|~ "regex"`, `!~ "regex"` */
  | { t: 'pipe'; neg: boolean; regex: boolean; pos: number; word: string }
  | { t: 'term'; neg: boolean; field?: string; op?: CompareOp; value: string; quoted: boolean; pos: number; raw: string };
type TermTok = Extract<Tok, { t: 'term' }>;

const TERM = /(-)?(?:([\w.@-]+):)?(>=|<=|>|<)?("(?:[^"\\]|\\.)*"|\/(?:[^/\\]|\\.)+\/[a-z]*|[^\s"]+)/y;
const PIPE = /(\|=|!=|\|~|!~)/y;

/** Fields that exist without a format naming them. */
const BUILTIN_FIELDS = new Set(['time', 'level', 'msg', 'fmt', 'pattern']);

function unquote(s: string) { return s.startsWith('"') ? s.slice(1, -1).replace(/\\(["\\])/g, '$1') : s; }

function lex(input: string, errors: string[]): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < input.length) {
    const c = input[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || (c === '-' && input[i + 1] === '(')) { out.push({ t: '(', neg: c === '-', pos: i }); i += c === '-' ? 2 : 1; continue; }
    if (c === ')') { out.push({ t: ')', pos: i }); i++; continue; }
    PIPE.lastIndex = i;
    const pm = PIPE.exec(input);
    if (pm) { out.push({ t: 'pipe', neg: pm[1][0] === '!', regex: pm[1][1] === '~', pos: i, word: pm[1] }); i += 2; continue; }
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
    const bare = !field && !neg && !quoted && !op;
    if (bare && /^(?:OR|or|\|\|)$/.test(value)) out.push({ t: 'OR', pos: i, word: value });
    else if (bare && /^(?:AND|and|&&)$/.test(value)) out.push({ t: 'AND', pos: i, word: value });
    else if (bare && value === 'NOT') out.push({ t: 'NOT', pos: i });
    else out.push({ t: 'term', neg: !!neg, field, op: op as CompareOp | undefined, value, quoted, pos: i, raw: neg ? all.slice(1) : all });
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
  if (parts[1] < 0 || parts[1] > 11 || parts[2] < 1 || parts[3] > 23 || parts[4] > 59 || parts[5] > 59) return null;
  // no Feb 30 (Date.UTC would roll it over into March)
  if (parts[2] > new Date(Date.UTC(parts[0], parts[1] + 1, 0)).getUTCDate()) return null;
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
 *   app:mqtt,net             any of several values (`msg:"a,b"` in quotes: one value with a comma)
 *   thread:worker-*          wildcard
 *   -level:debug             exclude; also `NOT level:debug`
 *   file:/client\.c$/        regex on a field
 *   status:>=500             numeric comparison (> >= < <=); `level:>=warn` follows the level order,
 *   time:>09:12:30           `time:` compares clock times or dates (`time:<2026-11-13T09:13`)
 *   a OR b, ( … ), -( … )    alternatives and groups (terms side by side must all hold); `or`, `and`, `NOT ( … )`
 *   -"queue full"            hide lines containing the text
 *   |= "text"  != "text"     Loki-style line filters (`|~ "re"`, `!~ "re"`): keep / hide lines with the text
 *   timeout  "two words"     free text → highlighted search; several words: a line matches when it contains all of
 *                            them (inside groups: the line must contain it)
 *
 * `fields` maps lowercase aliases (labels and known field names, see `LogStore.fieldAliases`) to field names.
 * `09:12:30` and URLs are always free text; with `fields`, so is a dotted name no line has (`client.c:46`), and an
 * unknown plain name (`levle:error`) stays a field term with a hint in `hints`.
 */
export function parseQuery(input: string, fields: Record<string, string> = {}, options: ParseQueryOptions = {}): ParsedQuery {
  const errors: string[] = [];
  const hints: string[] = [];
  const hint = (h: string) => { if (!hints.includes(h)) hints.push(h); };
  const toks = lex(input, errors);
  const levels = options.levels?.map((l) => l.toUpperCase());
  const resolvedTimes: { text: string; time: number }[] = [];
  const fieldInfo = Object.keys(fields).length > 0;
  const targets = new Set(Object.values(fields).map((f) => f.toLowerCase()));
  const knownField = (name: string) => {
    const l = name.toLowerCase();
    return !fieldInfo || l in fields || targets.has(l) || BUILTIN_FIELDS.has(l);
  };
  let p = 0;

  /** Is `name:value` meant as a field term? Not for clock times, URLs and (with field info) unknown dotted names. */
  const isFieldTerm = (tk: TermTok): boolean => {
    const name = tk.field!;
    if (/^\d/.test(name)) return false;
    if (!tk.op && !tk.quoted && tk.value.startsWith('//')) return false;
    if (knownField(name)) return true;
    // `client.c:46`, `Foo.java:12`: a dotted name that no line has is a location, not a nested field
    if (name.includes('.')) { hint(`“${tk.raw}” is searched as text – no line has a field “${name}”`); return false; }
    hint(`No line has a field “${name}” – write "${tk.raw}" in quotes to search it as text`);
    return true;
  };

  const termOf = (tk: TermTok, neg: boolean): Item | null => {
    const { op, quoted } = tk;
    if (tk.field && !isFieldTerm(tk)) {
      const text = tk.raw;
      return neg ? { term: { text, negate: true } } : { free: text };
    }
    const isRegex = !quoted && tk.value.length > 2 && /^\/.*\/[a-z]*$/.test(tk.value);
    let regex: RegExp | undefined;
    if (isRegex) {
      const last = tk.value.lastIndexOf('/');
      try { regex = new RegExp(tk.value.slice(1, last), tk.value.slice(last + 1).replace(/[gy]/g, '') || 'i'); }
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
      // a quoted value is one value, also with commas: `msg:"a,b"`
      const values = quoted ? [value] : value.split(',').filter(Boolean);
      if (!values.length || (quoted && !value)) { errors.push(`${tk.field}: needs a value`); return null; }
      return { term: { field, values, negate: neg } };
    }
    if (neg) return { term: regex ? { regex, negate: true } : { text: value, negate: true } };
    return regex ? { freeRegex: regex } : { free: value };
  };

  /** `|= "text"` and friends: always a filter on the whole line. */
  const pipeOf = (pipe: Extract<Tok, { t: 'pipe' }>, tk: TermTok, neg: boolean): Item | null => {
    if (tk.field || tk.op || tk.neg) { errors.push(`${pipe.word} needs a text in quotes after it, e.g. ${pipe.word} "timeout"`); return null; }
    const negate = pipe.neg !== neg;
    if (!pipe.regex) return { term: { text: unquote(tk.value), negate } };
    const isRegex = !tk.quoted && /^\/.*\/[a-z]*$/.test(tk.value) && tk.value.length > 2;
    const src = isRegex ? tk.value.slice(1, tk.value.lastIndexOf('/')) : unquote(tk.value);
    try { return { term: { regex: new RegExp(src, 'i'), negate } }; }
    catch (e) { errors.push(`${pipe.word} ${tk.value}: ${(e as Error).message}`); return null; }
  };

  const asTerm = (it: Item): QueryTerm => ('term' in it ? it.term : 'free' in it ? { text: it.free, negate: false } : { regex: it.freeRegex, negate: false });

  /** A keyword in lowercase (`or`, `and`) at the edge of the query or a group is a plain word. */
  const wordTok = (tk: Extract<Tok, { t: 'OR' | 'AND' }>): TermTok => ({ t: 'term', neg: false, value: tk.word, quoted: false, pos: tk.pos, raw: tk.word });
  const operandAfter = (q: number) => { const n = toks[q]; return !!n && n.t !== ')' && n.t !== 'OR' && n.t !== 'AND'; };

  /** Alternatives, each a list of items that must all hold. */
  const parseOr = (depth: number): Item[][] => {
    const branches: Item[][] = [[]];
    /** A `NOT` waits for its term or group. */
    let not = false;
    let pipe: Extract<Tok, { t: 'pipe' }> | null = null;
    const dangling = () => {
      if (not) { errors.push('NOT needs a term or a group after it, e.g. NOT level:debug'); not = false; }
      if (pipe) { errors.push(`${pipe.word} needs a text in quotes after it, e.g. ${pipe.word} "timeout"`); pipe = null; }
    };
    while (p < toks.length) {
      let tk = toks[p];
      if (tk.t === ')') {
        if (depth === 0) { errors.push('Unexpected ")" – no group is open'); p++; continue; }
        break;
      }
      const cur = branches[branches.length - 1];
      if ((tk.t === 'OR' || tk.t === 'AND') && tk.word !== tk.word.toUpperCase() && (!cur.length || not || pipe || !operandAfter(p + 1))) tk = wordTok(tk);
      p++;
      if (tk.t === 'AND') { if (not || pipe) dangling(); continue; }
      if (tk.t === 'OR') {
        dangling();
        if (!cur.length) errors.push('OR needs a term on both sides');
        if (tk.word === 'or') hint('“or” is read as OR – write "or" in quotes to search the word');
        branches.push([]);
        continue;
      }
      if (tk.t === 'NOT') {
        if (pipe) dangling();
        not = !not;
        continue;
      }
      if (tk.t === 'pipe') {
        if (pipe) dangling();
        pipe = tk;
        continue;
      }
      const neg = not;
      not = false;
      if (tk.t === '(') {
        if (pipe) dangling();
        const sub = parseOr(depth + 1);
        if (toks[p]?.t === ')') p++; else errors.push('Missing ")" – a group is not closed');
        const subTerms = sub.filter((b) => b.length).map((b) => b.map(asTerm));
        if (!subTerms.length) { errors.push('Empty group "()"'); continue; }
        const groupNeg = tk.neg !== neg;
        if (subTerms.length === 1 && !groupNeg) for (const t of subTerms[0]) cur.push({ term: t });
        else cur.push({ term: { any: subTerms, negate: groupNeg } });
        continue;
      }
      if (tk.t !== 'term') continue;
      if (!tk.field && !tk.neg && !tk.quoted && tk.value === 'not' && !neg && !pipe && operandAfter(p)) {
        hint('“not” is searched as a word – write NOT (or -term) to exclude');
      }
      let it: Item | null;
      if (pipe) { it = pipeOf(pipe, tk, neg); pipe = null; }
      else it = termOf(tk, tk.neg !== neg);
      if (it) cur.push(it);
    }
    dangling();
    if (branches.length > 1 && !branches[branches.length - 1].length) errors.push('OR needs a term on both sides');
    return branches;
  };

  const branches = parseOr(0).filter((b) => b.length);
  const terms: QueryTerm[] = [];
  const words: string[] = [];
  let freeRegex: RegExp | null = null;
  if (branches.length === 1) {
    for (const it of branches[0]) {
      if ('term' in it) terms.push(it.term);
      else if ('free' in it) words.push(it.free);
      else freeRegex = it.freeRegex;
    }
  } else if (branches.length > 1) {
    terms.push({ any: branches.map((b) => b.map(asTerm)), negate: false });
  }
  return { terms, free: words.join(' '), words, freeRegex, errors, hints, resolvedTimes };
}

/**
 * The search options for the free text of a parsed query: its `/regex/`, else its words (a line matches when it
 * contains all of them). `base` carries the toggles (match case, whole word, regex).
 */
export function querySearch<T extends SearchOptions>(pq: ParsedQuery, base: T): T & SearchOptions {
  if (pq.errors.length) return { ...base, query: '', words: undefined };
  if (pq.freeRegex) return { ...base, query: pq.freeRegex.source, regex: true, caseSensitive: !pq.freeRegex.flags.includes('i'), words: undefined };
  return { ...base, query: pq.free, words: pq.words.length > 1 ? pq.words : undefined };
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

/**
 * The name part of a mapped display text: `0x310 · Storage` → `Storage` (append), `Storage 0x310` → `Storage`
 * (prefix); a leading badge (emoji, symbol) is dropped as well (`📡 mqtt` → `mqtt`). Empty when there is none.
 */
export function aliasOf(raw: string, shown: string | undefined): string[] {
  if (!shown || shown === raw) return [];
  let alias = shown;
  if (shown.startsWith(`${raw} · `)) alias = shown.slice(raw.length + 3);
  else if (shown.endsWith(` ${raw}`)) alias = shown.slice(0, -raw.length - 1);
  const out = alias !== shown ? [alias] : [];
  const bare = alias.replace(/^[^\p{L}\p{N}"'(\[]+/u, '');
  if (bare && bare !== alias) out.push(bare);
  return out;
}

/**
 * Does a value match one of the term values? A mapped or host-resolved value matches by its raw value, by the name
 * alone and by the combined text shown in the cell (`0x310 · Storage`), case-insensitively.
 */
export function termMatches(term: QueryTerm, raw: string | undefined, shown: string | undefined): boolean {
  if (raw === undefined) return false;
  const texts = shown && shown !== raw ? [raw, shown, ...aliasOf(raw, shown)] : [raw];
  if (term.regex) { for (const x of texts) { term.regex.lastIndex = 0; if (term.regex.test(x)) return true; } return false; }
  for (const v of term.values ?? []) {
    if (v.includes('*')) { const re = wildcard(v); if (texts.some((x) => re.test(x))) return true; continue; }
    const lv = v.toLowerCase();
    if (texts.some((x) => x.toLowerCase() === lv)) return true;
    if (shown && shown.toLowerCase().split(/\s*·\s*|\s+/).includes(lv)) return true;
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
