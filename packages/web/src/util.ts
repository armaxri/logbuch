import { defaultI18n, type I18n } from './i18n';
import type { StringKey } from './strings';

/** Text for HTML content and attribute values (double or single quoted). */
export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

/** A number with thousands separators (in the locale of `i18n`, English by default). */
export const fmtN = (n: number, i18n: I18n = defaultI18n()) => i18n.n(n);

/** `1 line`, `2 lines` (with thousands separators). The words are the caller's (prefer a string table entry). */
export const plural = (n: number, one: string, many = `${one}s`, i18n?: I18n) => `${fmtN(n, i18n)} ${n === 1 ? one : many}`;

/** `850 ms`, `1.25 s`, `2 min 5 s`, `1 h 2 min` (units from the string table: `unit.ms` …). */
export function fmtMs(ms: number, i18n: I18n = defaultI18n()): string {
  // compare the rounded values, so 999.6 ms reads “1 s” and 59.999 s “1 min 0 s”
  if (Math.round(ms) < 1000) return i18n.t('unit.ms', { n: Math.round(ms) });
  const s = +(ms / 1000).toFixed(2);
  if (s < 60) return i18n.t('unit.s', { n: s });
  // round first, so 119.6 s reads “2 min 0 s”, not “1 min 60 s”
  const sec = Math.round(ms / 1000);
  if (sec < 3600) return i18n.t('unit.minS', { min: Math.floor(sec / 60), s: sec % 60 });
  const min = Math.round(ms / 60000);
  return i18n.t('unit.hMin', { hours: Math.floor(min / 60), min: min % 60 });
}

/**
 * Index of the next (dir 1) or previous (-1) item after `from` that satisfies `pred`, wrapping around;
 * `from` -1 starts at the beginning (or the end for -1). Returns -1 when none matches.
 */
export function nextIndex<T>(items: T[], from: number, dir: 1 | -1, pred: (x: T) => boolean): number {
  const n = items.length;
  if (!n) return -1;
  const cur = from < 0 || from >= n ? (dir > 0 ? -1 : n) : from;
  for (let k = 1; k <= n; k++) {
    const i = (cur + dir * k + n * 2) % n;
    if (pred(items[i])) return i;
  }
  return -1;
}

/** “Go to …” input: a line number (`1200`, `#1200`, `line 1200`) or a time (left to the caller to parse). */
export function parseGoTo(text: string): { line: number } | { time: string } | { rel: number } | null {
  const t = text.trim();
  // relative to the selected line: +30s, -5m, +1.5h, -250ms (lnav-like)
  const r = /^([+-])\s*(\d+(?:\.\d+)?)\s*(ms|s|sec|secs|seconds?|m|min|mins|minutes?|h|hours?)$/i.exec(t);
  if (r) {
    const u = r[3].toLowerCase(), n = +r[2];
    const ms = u === 'ms' ? n : u.startsWith('h') ? n * 3_600_000 : u.startsWith('m') ? n * 60_000 : n * 1000;
    return { rel: r[1] === '-' ? -ms : ms };
  }
  const m = /^(?:#|line\s*)?(\d+)$/i.exec(t);
  if (m) return +m[1] > 0 ? { line: +m[1] } : null;
  if (/\d{1,2}:\d{2}/.test(t)) return { time: t.replace(/^(?:time|at)\s+/i, '') };
  return null;
}

export const short = (s: string, n = 32) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Copy text; falls back to a hidden textarea where the async API is unavailable. */
export async function copyText(text: string, host: Node): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    (host as ParentNode & Node).appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

/** Trigger a browser download. */
export function download(filename: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface MenuItem {
  label?: string;
  hint?: string;
  action?: () => void;
  disabled?: boolean;
  checked?: boolean;
  /** Render a separator instead of an item. */
  sep?: boolean;
  /** Small heading above a group. */
  heading?: string;
  /** Opens a flyout submenu instead of running an action. */
  submenu?: MenuItem[];
  /** Colour preview shown in front of the label. */
  swatch?: string;
}

/** Inputs that hold editable text (not checkboxes, buttons, colours …) and textareas. */
export function isTextField(el: Element | null | undefined): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && ['text', 'search', 'url', 'email', 'tel', 'password', 'number', ''].includes(el.type);
}

/**
 * Cut, Copy, Paste and Select all for a text field – the own replacement for the browser's context menu.
 * `copy` writes to the clipboard, `notice` tells the user something (e.g. that reading the clipboard is blocked).
 * Changes fire an `input` event, as typing does.
 */
export function textFieldMenu(el: HTMLInputElement | HTMLTextAreaElement, copy: (text: string) => void, notice: (text: string) => void, i18n: I18n = defaultI18n()): MenuItem[] {
  const t = i18n;
  let s: number, e: number;
  try { s = el.selectionStart ?? 0; e = el.selectionEnd ?? el.value.length; } catch { s = 0; e = el.value.length; }
  const sel = el.value.slice(s, e);
  const ro = el.readOnly || el.disabled;
  const canRead = typeof navigator.clipboard?.readText === 'function' && window.isSecureContext !== false;
  const restore = () => { el.focus({ preventScroll: true }); try { el.setSelectionRange(s, e); } catch { /* number inputs */ } };
  const put = (text: string) => {
    el.focus({ preventScroll: true });
    try { el.setRangeText(text, s, e, 'end'); } catch { el.value = el.value.slice(0, s) + text + el.value.slice(e); }
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  };
  return [
    { label: t.t('menu.cut'), hint: t.t('key.cut'), disabled: ro || !sel, action: () => { copy(sel); put(''); } },
    { label: t.t('menu.copy'), hint: t.t('key.copy'), disabled: !sel, action: () => { copy(sel); restore(); } },
    {
      label: t.t('menu.paste'), hint: canRead ? t.t('key.paste') : t.t('menu.pasteBlocked'), disabled: ro || !canRead, action: () => {
        navigator.clipboard.readText().then(put, () => { restore(); notice(t.t('menu.clipboardBlocked')); });
      },
    },
    { label: t.t('menu.selectAll'), hint: t.t('key.selectAll'), disabled: !el.value, action: () => { el.focus({ preventScroll: true }); el.select(); } },
  ];
}

/** Render items that were already passed through `cleanMenu` (indices must match). */
/** Menu hint: key shortcuts (no spaces: “Ctrl+C”, “E”) look like keys, descriptions (“adds to the search”) like text. */
function hintHtml(it: MenuItem, i18n: I18n): string {
  if (it.submenu) return `<span class="mh">${i18n.icon('submenu')}</span>`;
  const h = it.hint ?? '';
  return /\s/.test(h) ? `<span class="mn">${esc(h)}</span>` : `<span class="mh">${esc(h)}</span>`;
}

export function menuHtml(items: MenuItem[], i18n: I18n = defaultI18n()): string {
  return items.map((it, i) => {
    if (it.sep) return '<div class="msep" role="separator"></div>';
    if (it.heading) return `<div class="mhead" role="presentation">${esc(it.heading)}</div>`;
    const role = it.checked !== undefined ? `role="menuitemcheckbox" aria-checked="${it.checked ? 'true' : 'false'}"` : 'role="menuitem"';
    return `<button class="mi${it.submenu ? ' has-sub' : ''}" ${role}${it.submenu ? ' aria-haspopup="menu"' : ''} data-mi="${i}" ${it.disabled ? 'disabled aria-disabled="true"' : ''}><span class="mc">${it.checked ? i18n.icon('check') : ''}</span>${it.swatch ? `<span class="sw" data-css="background:${esc(it.swatch)}"></span>` : ''}<span class="ml">${esc(it.label)}</span>${hintHtml(it, i18n)}</button>`;
  }).join('');
}

export function cleanMenu(items: MenuItem[]): MenuItem[] {
  const cleaned: MenuItem[] = [];
  for (const it of items) {
    if (it.sep && (!cleaned.length || cleaned[cleaned.length - 1].sep)) continue;
    cleaned.push(it);
  }
  while (cleaned.length && cleaned[cleaned.length - 1].sep) cleaned.pop();
  return cleaned;
}

/**
 * Act on mouse-down instead of click for buttons inside `el`. Containers that are re-rendered while live data
 * arrives would lose clicks whose mouse-down and mouse-up land on different (replaced) elements.
 */
export function onPress(el: HTMLElement, fn: (ev: MouseEvent, button: HTMLElement) => void, selector = 'button'): void {
  el.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    const b = (ev.target as HTMLElement).closest<HTMLElement>(selector);
    if (!b || !el.contains(b) || (b as HTMLButtonElement).disabled) return;
    ev.preventDefault();
    fn(ev, b);
  });
  // keyboard activation (Enter/Space on a focused button) still arrives as click with detail 0
  el.addEventListener('click', (ev) => {
    if (ev.detail !== 0) return;
    const b = (ev.target as HTMLElement).closest<HTMLElement>(selector);
    if (b && el.contains(b)) fn(ev, b);
  });
}

/**
 * Like `onPress` for containers with their own hit testing: `fn` runs on left mouse-down and on keyboard
 * activation (Enter/Space on a focused button or checkbox: a click with detail 0) and returns true when it
 * handled the event (the default action is then prevented).
 */
export function onActivate(el: HTMLElement, fn: (ev: MouseEvent, target: HTMLElement) => boolean | void): void {
  el.addEventListener('mousedown', (ev) => { if (ev.button === 0 && fn(ev, ev.target as HTMLElement)) ev.preventDefault(); });
  el.addEventListener('click', (ev) => { if (ev.detail === 0 && fn(ev, ev.target as HTMLElement)) ev.preventDefault(); });
}

/**
 * Chip text for the excluded values of one field, phrased positively when that is shorter: excluding all values
 * but one reads `Level = Error`, not `Level ≠ 4 values`. `all` are the known values, `name` turns a value into its
 * shown name.
 */
export function valueFilterLabel(label: string, all: string[], excluded: Set<string>, name: (v: string) => string = (v) => v, i18n: I18n = defaultI18n()): { text: string; title: string } {
  const kept = all.filter((v) => !excluded.has(v));
  const list = (vs: string[], n: number) => short(vs.map(name).join(', '), n);
  if (all.length > 1 && kept.length === 0 && [...excluded].every((v) => all.includes(v))) return { text: i18n.t('filter.none', { label }), title: i18n.t('filter.noneTitle', { label }) };
  // positive when that is shorter – and always when a single value is left (“only this value”), even if only one is hidden
  if (all.length > 1 && kept.length > 0 && (kept.length < excluded.size || kept.length === 1) && [...excluded].every((v) => all.includes(v))) {
    return { text: i18n.t('filter.only', { label, values: list(kept, 28) }), title: i18n.t('filter.onlyTitle', { label, values: kept.map(name).join(', ') }) };
  }
  const ex = [...excluded];
  return {
    text: i18n.t('filter.not', { label, values: ex.length === 1 ? short(name(ex[0]), 24) : i18n.t('filter.nValues', { count: ex.length }) }),
    title: i18n.t('filter.not', { label, values: ex.map(name).join(', ') }),
  };
}

/**
 * Plain-language text for a regular expression error from the browser (`Invalid regular expression: /(/:
 * Unterminated group`) or from a Logbuch compiler that wraps it.
 */
export function friendlyRegexError(message: string, i18n: I18n = defaultI18n()): string {
  const m = /Invalid regular expression: \/.*\/[a-z]*: (.*)$/s.exec(message);
  const why = (m?.[1] ?? message).trim();
  const known: [RegExp, StringKey][] = [
    [/Unterminated group|Unmatched '\('|missing \)/i, 'regex.unterminatedGroup'],
    [/Unmatched '\)'|Lone quantifier brackets/i, 'regex.unmatchedClose'],
    [/Unterminated character class|missing \]/i, 'regex.unterminatedClass'],
    [/Nothing to repeat/i, 'regex.nothingToRepeat'],
    [/\\ at end of pattern|escape at end/i, 'regex.trailingBackslash'],
    [/Invalid group|Invalid capture group name|Duplicate capture group name/i, 'regex.invalidGroup'],
    [/numbers out of order|out of order/i, 'regex.outOfOrder'],
    [/Invalid escape/i, 'regex.invalidEscape'],
  ];
  for (const [re, key] of known) if (re.test(why)) return i18n.text(key);
  return why;
}

/** Plain-language text for errors of the chart and state machine editors (developer messages from the compilers). */
export function plainError(message: string, i18n: I18n = defaultI18n()): string {
  if (/needs "regex" or "events"/.test(message)) return i18n.t('error.needsRule');
  if (/Invalid regular expression/.test(message)) {
    const rule = /event (\d+)/.exec(message);
    const why = friendlyRegexError(message, i18n);
    return rule ? i18n.t('error.ruleRegex', { rule: rule[1], why }) : i18n.t('error.patternRegex', { why });
  }
  return message;
}

/** A selector that finds an equivalent element after re-rendering (its data attributes and those of its list item). */
export function focusKey(el: HTMLElement, root: HTMLElement): string {
  const part = (e: Element) => e.tagName.toLowerCase() + [...e.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
  const li = el.closest('li');
  return (li && li !== el && root.contains(li) ? `${part(li)} ` : '') + part(el);
}

/** Replace the content of a re-rendered container, keeping the keyboard focus on the equivalent element. */
export function rewrite(host: HTMLElement, html: string): void {
  const root = host.getRootNode() as ShadowRoot | Document;
  const a = root.activeElement as HTMLElement | null;
  const key = a && host.contains(a) ? focusKey(a, host) : null;
  host.innerHTML = html;
  if (key) host.querySelector<HTMLElement>(key)?.focus({ preventScroll: true });
}

/**
 * Inline styles without style attributes: templates write `data-css="…"` (values already validated, see
 * `safeColor`) and this sets them through the CSSOM – allowed under a CSP without `'unsafe-inline'` styles.
 * Runs for `root` itself and every element below it that has `data-css`.
 */
export function hydrateStyles(root: ParentNode | Element): void {
  const apply = (el: Element) => { const css = (el as HTMLElement).dataset?.css; if (css != null && (el as HTMLElement).style.cssText !== css) (el as HTMLElement).style.cssText = css; };
  if ((root as Element).nodeType === 1 && (root as HTMLElement).dataset?.css != null) apply(root as Element);
  for (const el of root.querySelectorAll('[data-css]')) apply(el);
}

/** Text that is only symbols (✕, ▸, 🔔 …) – buttons with such a text need an accessible name. */
export const isIconText = (t: string) => !/[\p{L}\p{N}]/u.test(t);

/**
 * Give icon-only buttons an accessible name: `aria-label` from their `title` (the tooltip already says what they
 * do). Buttons with words keep their text as the name.
 */
export function labelIconButtons(root: ParentNode): void {
  for (const b of root.querySelectorAll<HTMLElement>('button[title], [role="button"][title]')) {
    if (b.hasAttribute('aria-label') && !b.hasAttribute('data-auto-label')) continue; // labelled on purpose
    if (!isIconText(b.textContent ?? '')) { if (b.hasAttribute('data-auto-label')) { b.removeAttribute('aria-label'); b.removeAttribute('data-auto-label'); } continue; }
    const label = b.getAttribute('title')!.split(' – ')[0].split(' · ')[0].trim();
    if (b.getAttribute('aria-label') !== label) { b.setAttribute('aria-label', label); b.setAttribute('data-auto-label', ''); }
  }
}

/** `added` in front of `list` (newest first), without duplicates or blank entries, at most `max`. */
export function addRecent(list: string[], added: unknown[], max: number): string[] {
  const fresh = added.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim());
  return [...new Set([...fresh, ...list])].slice(0, max);
}

/** Recent searches that start with the typed text (case-insensitive; all when nothing is typed), without the text itself. */
export function recentMatches(list: string[], typed: string): string[] {
  const t = typed.trim().toLowerCase();
  return list.filter((x) => x.toLowerCase() !== t && (!t || x.toLowerCase().startsWith(t)));
}

/**
 * True when scrollbars inside `parent` are drawn over the content instead of taking room (macOS by default, also
 * mobile). Such a scrollbar covers the right edge of a list while it is shown, so lists keep that edge free.
 * Measured with a hidden probe inside `parent`, so it sees the same scrollbar styles as the lists there (a
 * document-level `::-webkit-scrollbar` rule, as in VS Code webviews, does not reach into a shadow root).
 */
export function overlayScrollbars(parent: Element): boolean {
  const probe = parent.ownerDocument.createElement('div');
  probe.style.cssText = 'position:absolute;top:-9999px;left:-9999px;width:100px;height:100px;overflow:scroll;visibility:hidden';
  parent.appendChild(probe);
  const overlay = probe.offsetWidth > 0 && probe.offsetWidth === probe.clientWidth;
  probe.remove();
  return overlay;
}
