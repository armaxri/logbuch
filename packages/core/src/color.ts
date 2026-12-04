/**
 * CSS colours from configurations and the UI, checked before they reach the page: `#rgb`, `#rgba`, `#rrggbb`,
 * `#rrggbbaa`, a named colour (`red`, `transparent`), `var(--name)` (optionally with such a fallback colour), and
 * `rgb()`/`hsl()` with numbers only. Anything else – e.g. `red;background-image:url(…)` – is no colour.
 */
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const NAMED = /^[a-z]{3,24}$/i;
const FUNC = /^(?:rgba?|hsla?)\(\s*[-+0-9.%\s,/a-z]*\)$/i;
const VAR = /^var\(\s*--[\w-]+\s*(?:,\s*(#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]{3,24})\s*)?\)$/i;

export function isSafeColor(c: unknown): c is string {
  if (typeof c !== 'string') return false;
  const t = c.trim();
  if (!t || t.length > 120) return false;
  if (HEX.test(t) || VAR.test(t)) return true;
  // the function form allows the unit letters deg/turn/rad … but never a call or url
  if (FUNC.test(t)) return !/url|expression|var|\(.*\(/i.test(t.slice(t.indexOf('(') + 1));
  return NAMED.test(t);
}

/** `c` when it is a safe colour (see `isSafeColor`), else `fallback`. */
export function safeColor(c: unknown, fallback: string): string {
  return isSafeColor(c) ? (c as string).trim() : fallback;
}
