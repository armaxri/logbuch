import type { QueryTerm } from './types';

export interface ParsedQuery {
  /** Field and negated-text terms that act as filters. */
  terms: QueryTerm[];
  /** Remaining free text, used as highlighting search (joined with spaces). */
  free: string;
  /** `/regex/` given without field: used as search regex. */
  freeRegex: RegExp | null;
  errors: string[];
}

const TOKEN = /\s*(-)?(?:([\w.@-]+):)?("(?:[^"\\]|\\.)*"|\/(?:[^/\\]|\\.)+\/[a-z]*|[^\s"]+)/gy;

function unquote(s: string) { return s.startsWith('"') ? s.slice(1, -1).replace(/\\"/g, '"') : s; }

/**
 * Parse the search box query language.
 *
 *   level:error              field equals (case-insensitive, also matches the mapped text)
 *   app:mqtt,net             any of several values
 *   thread:worker-*          wildcard
 *   -level:debug             exclude
 *   file:/client\.c$/        regex on a field
 *   -"queue full"            hide lines containing the text
 *   timeout  "two words"     free text → highlighted search
 *
 * `fields` maps lowercase aliases (labels) to field names.
 */
export function parseQuery(input: string, fields: Record<string, string> = {}): ParsedQuery {
  const terms: QueryTerm[] = [];
  const free: string[] = [];
  let freeRegex: RegExp | null = null;
  const errors: string[] = [];
  TOKEN.lastIndex = 0;
  let m: RegExpExecArray | null;
  let pos = 0;
  while (pos < input.length && (m = TOKEN.exec(input))) {
    pos = TOKEN.lastIndex;
    const [, neg, rawField, rawValue] = m;
    const negate = !!neg;
    const isRegex = /^\/.*\/[a-z]*$/.test(rawValue) && rawValue.length > 2;
    let regex: RegExp | undefined;
    if (isRegex) {
      const last = rawValue.lastIndexOf('/');
      try { regex = new RegExp(rawValue.slice(1, last), rawValue.slice(last + 1).replace('g', '') || 'i'); }
      catch (e) { errors.push(`${rawValue}: ${(e as Error).message}`); continue; }
    }
    if (rawField) {
      const field = fields[rawField.toLowerCase()] ?? rawField;
      if (regex) terms.push({ field, regex, negate });
      else terms.push({ field, values: unquote(rawValue).split(',').filter(Boolean), negate });
    } else if (negate) {
      if (regex) terms.push({ regex, negate });
      else terms.push({ text: unquote(rawValue), negate });
    } else if (regex) {
      freeRegex = regex;
    } else {
      free.push(unquote(rawValue));
    }
  }
  if (pos < input.trimEnd().length) errors.push(`Could not parse "${input.slice(pos)}"`);
  return { terms, free: free.join(' '), freeRegex, errors };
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
