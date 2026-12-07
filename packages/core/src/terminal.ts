/**
 * Terminal text as a terminal shows it (`input.terminal`): serial consoles and CI logs carry ANSI escape sequences,
 * carriage-return overwrites (progress bars), backspaces and stray control characters.
 *
 * - CSI (`ESC [ … final`), OSC (`ESC ] … BEL` or `ESC ] … ESC \`, e.g. OSC 8 hyperlinks – their text stays) and
 *   other `ESC` sequences are removed. `ESC [ K` (erase to the end of the line) and `ESC [ 2 K` are applied.
 * - `\r` moves to the start of the line, `\b` one character back; later characters overwrite earlier ones.
 * - Other C0 controls and DEL are written in caret notation (`^G`, `^@`, `^?`); tabs stay.
 *
 * Works on one line (the text between line feeds). Lone surrogates and non-control characters are kept.
 */
export function cleanTerminal(line: string): string {
  // fast path: nothing a terminal would interpret
  if (!/[\x00-\x08\x0b-\x1f\x7f\x9b]/.test(line)) return line;
  const out: string[] = [];
  let col = 0;
  const put = (s: string) => {
    for (const ch of s) { if (col < out.length) out[col] = ch; else out.push(ch); col++; }
  };
  const n = line.length;
  for (let i = 0; i < n; i++) {
    const c = line.charCodeAt(i);
    if (c === 0x1b || c === 0x9b) {
      // CSI: ESC [ (or the 8-bit CSI) parameters, intermediates, one final byte
      if (c === 0x9b || line[i + 1] === '[') {
        let j = c === 0x9b ? i + 1 : i + 2;
        const start = j;
        while (j < n && line.charCodeAt(j) >= 0x30 && line.charCodeAt(j) <= 0x3f) j++;
        const params = line.slice(start, j);
        while (j < n && line.charCodeAt(j) >= 0x20 && line.charCodeAt(j) <= 0x2f) j++;
        const final = line[j];
        if (final === 'K') {
          // erase in line: 0 / empty = cursor to end, 1 = start to cursor, 2 = whole line
          if (params === '' || params === '0') out.length = Math.min(out.length, col);
          else if (params === '1') for (let k = 0; k < Math.min(col + 1, out.length); k++) out[k] = ' ';
          else if (params === '2') { out.length = 0; for (let k = 0; k < col; k++) out.push(' '); }
        } else if (final === 'G' || final === '`') {
          // cursor to a column (1-based)
          col = Math.max(0, (parseInt(params, 10) || 1) - 1);
          while (out.length < col) out.push(' ');
        }
        i = j < n ? j : n - 1;
        continue;
      }
      // OSC: ESC ] … terminated by BEL or ESC \ (OSC 8 hyperlinks: the link text between them is kept)
      if (line[i + 1] === ']') {
        let j = i + 2;
        while (j < n && line.charCodeAt(j) !== 0x07 && !(line.charCodeAt(j) === 0x1b && line[j + 1] === '\\')) j++;
        i = j < n && line.charCodeAt(j) === 0x1b ? j + 1 : j;
        continue;
      }
      // DCS / SOS / PM / APC: ESC P|X|^|_ … ESC \
      if ('PX^_'.includes(line[i + 1] ?? '\0')) {
        let j = i + 2;
        while (j < n && !(line.charCodeAt(j) === 0x1b && line[j + 1] === '\\')) j++;
        i = j < n ? j + 1 : n - 1;
        continue;
      }
      // other escapes: ESC, intermediates (0x20–0x2f), one final byte – e.g. ESC ( B, ESC 7, ESC =
      let j = i + 1;
      while (j < n && line.charCodeAt(j) >= 0x20 && line.charCodeAt(j) <= 0x2f) j++;
      i = j < n ? j : n - 1;
      continue;
    }
    if (c === 0x0d) { col = 0; continue; }
    if (c === 0x08) { if (col > 0) col--; continue; }
    if (c === 0x09) { put('\t'); continue; }
    if (c < 0x20) { put(`^${String.fromCharCode(c + 64)}`); continue; }
    if (c === 0x7f) { put('^?'); continue; }
    // a surrogate pair is one character
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < n) {
      const d = line.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { put(line.slice(i, i + 2)); i++; continue; }
    }
    put(line[i]);
  }
  return out.join('');
}

/**
 * Split text into lines. Terminal text ends lines only with `\n` (a lone `\r` returns to the start of the line, see
 * `cleanTerminal`); otherwise CR LF, LF and old Mac CR all end a line. A UTF-8 byte order mark and a final empty line
 * are dropped.
 */
export function splitText(text: string, terminal = false): string[] {
  const t = text.replace(/^﻿/, '');
  const lines = terminal ? t.split(/\r?\n/) : t.split(/\r\n|\r|\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** What an input filter knows about a line: the origin it came from (a file name, a source), if any. */
export interface InputFilterContext { origin?: string }
/**
 * A host's line filter: gets each line as it enters the store (load, append, files, drop, paste) and returns the
 * text to keep, or null/undefined to drop the line. Runs before `input.terminal`.
 */
export type InputFilter = (line: string, context: InputFilterContext) => string | null | undefined;

/** Named input filters for `input.filter` in a configuration (see `registerInputFilter`). */
export const INPUT_FILTERS: Record<string, InputFilter> = {};

/** Add a named input filter for `input: { filter: "name" }`. */
export function registerInputFilter(name: string, fn: InputFilter): void {
  if (!name || typeof fn !== 'function') throw new Error('registerInputFilter needs a name and a function');
  INPUT_FILTERS[name] = fn;
}

/** Remove an input filter added with `registerInputFilter`. */
export function unregisterInputFilter(name: string): void { delete INPUT_FILTERS[name]; }
