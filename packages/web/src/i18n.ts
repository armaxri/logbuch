import { esc } from './util';
import { DEFAULT_STRINGS, type StringArgs, type StringKey, type StringOverrides } from './strings';
import { DEFAULT_ICONS, type IconKey, type IconOverrides } from './icons';

/** Number formatting and pluralisation passed to string functions as their second argument. */
export interface TextHelpers {
  /** A number with the separators of `viewer.locale` (`12,345` / `12.345`); `digits`: exactly that many decimals. */
  n(value: number, digits?: number): string;
}

type Msg = string | ((args: never, h: TextHelpers) => string);

/**
 * The texts, number locale and icons of one viewer (shared with its dialogs, charts and lanes). `strings` are merged
 * over `DEFAULT_STRINGS`; a string override may use `{name}` placeholders for the message's values.
 */
export class I18n {
  private overrides: StringOverrides = {};
  private iconOverrides: IconOverrides = {};
  private fmt: Intl.NumberFormat;
  private loc = 'en';
  /** Called after strings, locale or icons changed (the viewer renders again). */
  onChange: (() => void) | null = null;
  readonly helpers: TextHelpers = { n: (v, d) => this.n(v, d) };
  private fixedFmt = new Map<string, Intl.NumberFormat>();

  constructor() { this.fmt = new Intl.NumberFormat('en'); }

  get strings(): StringOverrides { return this.overrides; }
  set strings(s: StringOverrides) { this.overrides = { ...(s ?? {}) }; this.onChange?.(); }

  get locale(): string { return this.loc; }
  set locale(l: string) {
    let fmt: Intl.NumberFormat;
    try { fmt = new Intl.NumberFormat(l || 'en'); } catch { fmt = new Intl.NumberFormat('en'); l = 'en'; }
    this.loc = l || 'en'; this.fmt = fmt; this.fixedFmt.clear();
    this.onChange?.();
  }

  get icons(): IconOverrides { return this.iconOverrides; }
  set icons(i: IconOverrides) { this.iconOverrides = { ...(i ?? {}) }; this.onChange?.(); }

  /** A number in the viewer's locale. */
  n(v: number, digits?: number): string {
    if (!Number.isFinite(v)) return String(v);
    return digits == null ? this.fmt.format(v) : this.format(v, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  /** A number in the viewer's locale with own options (e.g. `{ useGrouping: false }` for chart values). */
  format(v: number, opts: Intl.NumberFormatOptions): string {
    if (!Number.isFinite(v)) return String(v);
    const k = JSON.stringify(opts);
    let f = this.fixedFmt.get(k);
    if (!f) {
      try { f = new Intl.NumberFormat(this.loc, opts); } catch { f = new Intl.NumberFormat('en', opts); }
      this.fixedFmt.set(k, f);
    }
    return f.format(v);
  }

  /** Time of day in the viewer's locale (hours and minutes). */
  clock(ms: number): string {
    try { return new Date(ms).toLocaleTimeString(this.loc, { hour: '2-digit', minute: '2-digit' }); } catch { return new Date(ms).toISOString().slice(11, 16); }
  }

  /** A text as plain text (for `textContent`, attributes, menus, toasts that escape it). */
  t<K extends StringKey>(key: K, ...args: StringArgs<K> extends undefined ? [] : [StringArgs<K>]): string {
    const a = args[0] as Record<string, unknown> | undefined;
    const own = this.overrides[key] as Msg | undefined;
    const def = DEFAULT_STRINGS[key] as Msg;
    const pick = (m: Msg | undefined): string | null => {
      if (m == null) return null;
      try {
        if (typeof m === 'function') { const r = (m as (a: unknown, h: TextHelpers) => unknown)(a ?? {}, this.helpers); return r == null ? null : String(r); }
        return a ? m.replace(/\{(\w+)\}/g, (all, k: string) => (k in a ? this.arg(a[k]) : all)) : m;
      } catch { return null; }
    };
    return pick(own) ?? pick(def) ?? key;
  }

  /** A text by a key known only at run time (unknown keys return the key itself). */
  text(key: string, args?: object): string {
    return (this.t as (k: string, a?: object) => string)(key, args);
  }

  /**
   * A text as HTML: escaped, then `**bold**` and `` `code` `` become `<b>` and `<code>` (the only markup a text can
   * carry – values inside it are escaped like the rest).
   */
  html<K extends StringKey>(key: K, ...args: StringArgs<K> extends undefined ? [] : [StringArgs<K>]): string {
    return markup(this.t(key, ...args));
  }

  /** An icon as HTML: the host's SVG or element (`icons`), else the default glyph. */
  icon(key: IconKey): string {
    const o = this.iconOverrides[key];
    if (o != null) {
      const svg = typeof o === 'string' ? o : (o as Element).outerHTML;
      return `<span class="ic ic-svg" aria-hidden="true">${svg}</span>`;
    }
    return `<span class="ic" aria-hidden="true">${esc(DEFAULT_ICONS[key])}</span>`;
  }

  /** The glyph of an icon as text (for places that hold only text: menu hints, canvas, `textContent`). */
  glyph(key: IconKey): string { return this.iconOverrides[key] != null ? '' : DEFAULT_ICONS[key]; }

  private arg(v: unknown): string { return typeof v === 'number' ? this.n(v) : String(v ?? ''); }
}

let shared: I18n | null = null;
/** English texts, glyphs and numbers without overrides – for parts used without a viewer (and as their fallback). */
export function defaultI18n(): I18n { return (shared ??= new I18n()); }

/** Escape, then turn `**x**` into bold and `` `x` `` into code. */
export function markup(text: string): string {
  return esc(text).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
}
