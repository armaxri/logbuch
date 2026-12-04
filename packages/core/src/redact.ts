/**
 * Redaction of exports and reports: regular expressions whose matches are replaced, e.g. IP addresses,
 * e-mail addresses and tokens. Rules come from the built-ins, the `redact` list of the configuration and the
 * export dialog.
 */

export interface RedactRule {
  /** Regular expression (JavaScript syntax). */
  regex: string;
  /** Replacement; `$1`, `$<name>` and `$&` work. Default `[redacted]`. */
  replace?: string;
  /** Regex flags; `g` is always added. Default `g`. */
  flags?: string;
  /** Label shown in the export dialog. */
  name?: string;
}

const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const H = '[0-9a-fA-F]{1,4}';

/** Built-in patterns: secrets in key=value pairs, bearer tokens, JWTs, well-known API keys, e-mail and IP addresses. */
export const BUILTIN_REDACTIONS: RedactRule[] = [
  // the key may carry a prefix (`DB_PASSWORD`, `refresh_token`, `AWS_SECRET_ACCESS_KEY`); a quoted value is redacted
  // up to its closing quote; `Authorization: Token …` loses the scheme and the secret
  { name: 'secrets in key=value', regex: '(?<![A-Za-z0-9])((?:[A-Za-z0-9]+[_-])*(?:pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|auth(?:orization)?)["\']?\\s*[=:]\\s*["\']?)(?!Bearer\\b|Basic\\b)(?:(?:Token|Digest|Negotiate|NTLM|ApiKey|Key|SSWS|AWS4-HMAC-SHA256)\\s+[^\\s"\',;&]+|(?<=")[^"]+|(?<=\')[^\']+|[^\\s"\',;&]+)', flags: 'gi', replace: '$1[redacted]' },
  { name: 'bearer / basic tokens', regex: '\\b(Bearer|Basic)\\s+[\\w.~+/=-]{8,}', flags: 'gi', replace: '$1 [token]' },
  { name: 'credentials in URLs', regex: '(\\b[a-z][\\w+.-]*://[^/\\s:@]+:)[^@\\s/]+@', flags: 'gi', replace: '$1[redacted]@' },
  { name: 'JSON web tokens', regex: '\\beyJ[\\w-]{5,}\\.[\\w-]{5,}\\.[\\w-]+', replace: '[jwt]' },
  { name: 'API keys', regex: '\\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\\w{20,}|glpat-[\\w-]{20,}|xox[abpr]-[\\w-]{10,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16})\\b', replace: '[key]' },
  { name: 'e-mail addresses', regex: '[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)*\\.[A-Za-z]{2,}', replace: '[email]' },
  { name: 'IPv4 addresses', regex: `(?<![\\d.])${OCTET}(?:\\.${OCTET}){3}(?![\\d.]*\\d)`, replace: '[ip]' },
  { name: 'IPv6 addresses', regex: `(?<![\\w:])(?:(?:${H}:){7}${H}|(?:${H}:){1,6}:(?:${H}(?::${H}){0,5})?|::(?:ffff:)?${H}(?::${H}){0,6})(?![\\w:])`, replace: '[ip]' },
];

export interface CompiledRedaction {
  /** Apply all rules to a text. */
  apply(text: string): string;
  /** Rules that could not be compiled (with the reason). */
  errors: string[];
  /** Number of usable rules. */
  size: number;
}

/** Compile rules once; invalid ones are reported in `errors` and skipped. */
export function compileRedactions(rules: RedactRule[]): CompiledRedaction {
  const list: { re: RegExp; replace: string }[] = [];
  const errors: string[] = [];
  for (const r of rules) {
    if (!r?.regex) continue;
    try {
      const flags = [...new Set(`g${r.flags ?? ''}`.replace(/[^dgimsuy]/g, ''))].join('');
      list.push({ re: new RegExp(r.regex, flags), replace: r.replace ?? '[redacted]' });
    } catch (e) {
      errors.push(`${r.name ?? r.regex}: ${(e as Error).message}`);
    }
  }
  return {
    errors,
    size: list.length,
    apply: (text) => list.reduce((t, { re, replace }) => t.replace(re, replace), text),
  };
}

/** Redact a text with the given rules. */
export function redactText(text: string, rules: RedactRule[]): string {
  return compileRedactions(rules).apply(text);
}

/** Redact every string inside a JSON value (keys stay), so the result is still valid JSON. */
export function redactJson<T>(value: T, redaction: CompiledRedaction): T {
  return JSON.parse(JSON.stringify(value), (_k, v) => (typeof v === 'string' ? redaction.apply(v) : v)) as T;
}

/** Rules as editable text, one per line: `regex  ⇒  replacement`. */
export function redactRulesToText(rules: RedactRule[]): string {
  return rules.map((r) => `${r.flags && r.flags !== 'g' ? `(?${r.flags.replace('g', '')})` : ''}${r.regex}  ⇒  ${r.replace ?? '[redacted]'}`).join('\n');
}

/** Parse the text form of `redactRulesToText` (a leading `(?i)` sets flags; empty lines and `#` comments are ignored). */
export function redactRulesFromText(text: string): RedactRule[] {
  const out: RedactRule[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const i = line.lastIndexOf('⇒');
    let regex = (i >= 0 ? line.slice(0, i) : line).trim();
    const replace = i >= 0 ? line.slice(i + 1).trim() : '[redacted]';
    let flags: string | undefined;
    const m = /^\(\?([a-z]+)\)/.exec(regex);
    if (m) { flags = m[1]; regex = regex.slice(m[0].length); }
    out.push({ regex, replace, ...(flags ? { flags } : {}) });
  }
  return out;
}
