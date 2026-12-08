import { levelAlias, mergeLevels } from './levels';
import { isValidZone } from './time';
import type {
  CompiledFormat, CompiledMapping, FormatDefinition, HexTransform, LevelDefinition, LogbuchConfig,
  MappingSet, MappingValue, Transform, Variant,
} from './types';

export const SYSLOG_SEVERITY = ['FATAL', 'FATAL', 'FATAL', 'ERROR', 'WARN', 'NOTICE', 'INFO', 'DEBUG'];
export const SYSLOG_FACILITY = ['kern', 'user', 'mail', 'daemon', 'auth', 'syslog', 'lpr', 'news', 'uucp', 'cron', 'authpriv', 'ftp', 'ntp', 'audit', 'alert', 'clock', 'local0', 'local1', 'local2', 'local3', 'local4', 'local5', 'local6', 'local7'];

type DeriveRule = (f: Record<string, string>) => void;

/** Derive rules usable from format definitions via `derive: ["name"]`. Extend with `registerDerive`. */
export const DERIVE_RULES: Record<string, DeriveRule> = {
  syslogPri(f) {
    if (f.pri == null) return;
    const n = +f.pri;
    f.level = SYSLOG_SEVERITY[n % 8];
    f.facility = SYSLOG_FACILITY[n >> 3] ?? String(n >> 3);
  },
  httpStatusLevel(f) {
    const s = +f.status;
    if (!s) return;
    f.level = s >= 500 ? 'ERROR' : s >= 400 ? 'WARN' : 'INFO';
  },
};

export function registerDerive(name: string, rule: DeriveRule): void {
  DERIVE_RULES[name] = rule;
}

/** A field transform: the new value of the field (`fields` are all fields of the line, already transformed in order). */
export type TransformFn = (value: string, fields: Record<string, string>) => string;

/**
 * Named transforms usable from format definitions via `transform: { field: "name" }`. Extend with `registerTransform`
 * (mutating this object directly is not part of the API).
 */
export const TRANSFORMS: Record<string, TransformFn> = {
  upper: (v) => v.toUpperCase(),
  lower: (v) => v.toLowerCase(),
  trim: (v) => v.trim(),
  levelAlias: (v) => levelAlias(v),
};

/**
 * Add a named transform for `transform: { field: "name" }`, e.g. `registerTransform('stripZeros', (v) =>
 * v.replace(/^0+(?=.)/, ''))`. Register before the configuration is applied; a name that exists is replaced.
 */
export function registerTransform(name: string, fn: TransformFn): void {
  if (!name || typeof fn !== 'function') throw new Error('registerTransform needs a name and a function');
  TRANSFORMS[name] = fn;
}

/** Remove a transform added with `registerTransform` (built-ins stay). */
export function unregisterTransform(name: string): void {
  if (!['upper', 'lower', 'trim', 'levelAlias'].includes(name)) delete TRANSFORMS[name];
}

/** Read a decimal or hex number as a bigint (null when the text is no such number). */
export function parseIntValue(v: string, from: 'dec' | 'hex' | 'auto' = 'auto'): bigint | null {
  const t = v.trim();
  const hex = /^0x[0-9a-f]+$/i.test(t);
  try {
    if (from === 'hex' || (from === 'auto' && hex)) return /^(0x)?[0-9a-f]+$/i.test(t) ? BigInt(hex ? t : `0x${t}`) : null;
    return /^\d+$/.test(t) ? BigInt(t) : null;
  } catch { return null; }
}

/** The `{ hex }` transform: a decimal or hex number written as padded hex in one letter case. */
export function hexTransform(o: HexTransform): TransformFn {
  const from = o.from ?? 'dec', pad = Math.max(0, Math.min(64, o.pad ?? 0)), prefix = o.prefix ?? '0x';
  return (v) => {
    const n = parseIntValue(v, from);
    if (n == null) return v;
    const d = n.toString(16).padStart(pad, '0');
    return prefix + (o.case === 'upper' ? d.toUpperCase() : d);
  };
}

function compileTransform(t: Transform, where: string): TransformFn & { fills?: boolean } {
  if (Array.isArray(t)) {
    const list = t.map((x, i) => compileTransform(x, `${where} [${i}]`));
    const fn: TransformFn & { fills?: boolean } = (v, f) => list.reduce((acc, g) => { const r = g(acc, f); return r == null ? acc : String(r); }, v);
    // a list fills a missing field when its first step does (a template)
    fn.fills = !!list[0]?.fills;
    return fn;
  }
  if (typeof t === 'string') {
    // looked up per value: a transform registered after the configuration was applied still works; an unknown
    // name leaves the value as it is
    return (v, f) => { const fn = TRANSFORMS[t]; return fn ? fn(v, f) : v; };
  }
  if (t && typeof t === 'object' && 'map' in t && t.map && typeof t.map === 'object') { const m = t.map; return (v) => (Object.prototype.hasOwnProperty.call(m, v) ? m[v] : v); }
  if (t && typeof t === 'object' && 'hex' in t && t.hex && typeof t.hex === 'object') {
    const h = t.hex;
    if (h.from !== undefined && !['dec', 'hex', 'auto'].includes(h.from)) throw new Error(`${where}: hex.from must be dec, hex or auto`);
    if (h.case !== undefined && !['lower', 'upper'].includes(h.case)) throw new Error(`${where}: hex.case must be lower or upper`);
    return hexTransform(h);
  }
  if (t && typeof t === 'object' && 'pad' in t && t.pad && typeof t.pad === 'object') {
    const p = t.pad;
    const len = Number(p.length);
    if (!Number.isInteger(len) || len < 0 || len > 256) throw new Error(`${where}: pad.length must be a whole number from 0 to 256`);
    const fill = p.with == null ? '0' : String(p.with);
    if (!fill) throw new Error(`${where}: pad.with must not be empty`);
    if (p.side !== undefined && !['start', 'end'].includes(p.side)) throw new Error(`${where}: pad.side must be start or end`);
    return p.side === 'end' ? (v) => v.padEnd(len, fill) : (v) => v.padStart(len, fill);
  }
  if (t && typeof t === 'object' && 'template' in t && typeof t.template === 'string') {
    const tpl = t.template;
    // like `compose`: a template whose placeholders are all empty gives '' (a missing field stays missing)
    const fn: TransformFn & { fills?: boolean } = (v, f) => {
      let any = false;
      const out = tpl.replace(/\{(\w+)\}/g, (_, k: string) => { const x = k === 'value' ? v : f[k] ?? ''; if (x !== '') any = true; return x; });
      return any || !/\{\w+\}/.test(tpl) ? out : '';
    };
    fn.fills = true;
    return fn;
  }
  throw new Error(`${where}: a transform is a name, { "map": { … } }, { "hex": { … } }, { "pad": { … } }, { "template": "…" } or a list of them`);
}

/**
 * The regexes of one pattern. A pattern whose top-level alternatives reuse a group name (`(?<thread>…)|…(?<thread>…)`
 * – allowed in ES2025, not in every engine yet) is split into one regex per alternative, tried in order.
 */
export function patternRegexes(src: string, flags: string): RegExp[] {
  try { return [new RegExp(src, flags)]; } catch (e) {
    const alts = topLevelAlternatives(src);
    if (alts.length < 2 || !/duplicate|name/i.test((e as Error).message)) throw e;
    return alts.map((a) => new RegExp(a, flags));
  }
}

/** Split a regex source at its top-level `|` (outside groups, classes and escapes). */
export function topLevelAlternatives(src: string): string[] {
  const out: string[] = [];
  let depth = 0, inClass = false, start = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') { i++; continue; }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') inClass = true;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === '|' && depth === 0) { out.push(src.slice(start, i)); start = i + 1; }
  }
  out.push(src.slice(start));
  return out;
}

const fmtBytes = (n: number) => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; } return `${n.toFixed(i ? 1 : 0)} ${u[i]}`; };
const fmtDuration = (ms: number) => ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`;

/** Value decoders for `mappings.<field>.decode`. Return null when the value cannot be decoded. */
export const DECODERS: Record<string, (v: string) => string | null> = {
  hex2dec: (v) => (/^(0x)?[0-9a-f]+$/i.test(v) ? String(parseInt(v.replace(/^0x/i, ''), 16)) : null),
  dec2hex: (v) => (/^\d+$/.test(v) ? `0x${Number(v).toString(16).toUpperCase()}` : null),
  hexAscii: (v) => {
    const h = v.replace(/^0x/i, '').replace(/[\s:]/g, '');
    if (!/^([0-9a-f]{2})+$/i.test(h)) return null;
    let out = '';
    for (let i = 0; i < h.length; i += 2) { const c = parseInt(h.slice(i, i + 2), 16); out += c >= 32 && c < 127 ? String.fromCharCode(c) : '.'; }
    return `"${out}"`;
  },
  bytes: (v) => (/^\d+$/.test(v) ? fmtBytes(+v) : null),
  durationMs: (v) => (/^\d+(\.\d+)?$/.test(v) ? fmtDuration(Math.round(+v)) : null),
  epoch: (v) => (/^\d{10}(\d{3})?$/.test(v) ? new Date(v.length === 10 ? +v * 1000 : +v).toISOString() : null),
};

function compileMappings(layers: (MappingSet | undefined)[]): Record<string, CompiledMapping> {
  const out: Record<string, CompiledMapping & { modeSet?: boolean }> = {};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [field, m] of Object.entries(layer)) {
      const o = (out[field] ??= { mode: 'append', values: {}, ranges: [], patterns: [] });
      if (!o.modeSet && m.mode) { o.mode = m.mode; o.modeSet = true; }
      if (!o.decode && m.decode) {
        const d = DECODERS[m.decode];
        if (!d) throw new Error(`Unknown decoder "${m.decode}" for field "${field}".`);
        o.decode = d;
      }
      for (const [k, v] of Object.entries(m.values ?? {})) if (!(k in o.values)) o.values[k] = v;
      for (const r of m.ranges ?? []) {
        const from = parseIntValue(String(r.from)), to = parseIntValue(String(r.to));
        if (from == null || to == null) throw new Error(`Mapping of "${field}": range ${r.from}–${r.to} needs decimal or 0x-hex numbers`);
        const value: MappingValue = { text: r.text, ...(r.mode ? { mode: r.mode } : {}), ...(r.badge ? { badge: r.badge } : {}), ...(r.color ? { color: r.color } : {}) };
        o.ranges.push({ from: from <= to ? from : to, to: from <= to ? to : from, value });
      }
      for (const p of m.patterns ?? []) {
        o.patterns.push({ re: new RegExp(p.regex, (p.flags ?? '').replace(/g/g, '') + 'g'), rep: p.replace });
      }
    }
  }
  for (const o of Object.values(out)) delete o.modeSet;
  return out;
}

function levelLayer(levels: LevelDefinition[], variant: 'plain' | 'emoji'): MappingSet {
  return {
    level: {
      mode: 'replace',
      values: Object.fromEntries(levels.map((l) => [l.id, {
        text: l.label, badge: variant === 'emoji' ? l.emoji : l.plain, color: l.color,
      }])),
    },
  };
}

export interface FormatSlot {
  def: FormatDefinition;
  custom: boolean;
  /** Index in `config.formats` for custom formats. */
  index: number;
  variant: Variant;
}

export interface CompiledConfig {
  config: LogbuchConfig;
  /** All formats in matching order, including those switched off. */
  slots: FormatSlot[];
  /** Enabled formats in matching order. */
  formats: CompiledFormat[];
  levels: LevelDefinition[];
  levelOrder: string[];
  highlights: { name?: string; field?: string; re: RegExp; flags: string; background: string }[];
  maxLines: number;
  sourceTimeZone: string;
  year: number;
}

function validateFormat(def: FormatDefinition, custom: boolean) {
  if (!def.id) throw new Error('Every format needs an "id".');
  const kind = def.kind ?? 'regex';
  if (!['regex', 'json', 'logfmt'].includes(kind)) throw new Error(`Format "${def.id}": unknown kind "${kind}".`);
  if (kind === 'regex' && !def.patterns?.length) throw new Error(`Format "${def.id}": "patterns" is required for kind "regex".`);
  if (custom && def.variant && !['off', 'plain', 'emoji'].includes(def.variant)) {
    throw new Error(`Format "${def.id}": variant must be off, plain or emoji.`);
  }
}

function compileFormat(def: FormatDefinition, slot: FormatSlot, config: LogbuchConfig, levels: LevelDefinition[], names: Record<string, string>): CompiledFormat {
  const variant = slot.variant as 'plain' | 'emoji';
  const re = (src: string, flags = (def.flags ?? '').replace(/[gy]/g, '')) => {
    try { return new RegExp(src, flags); } catch (e) { throw new Error(`Format "${def.id}": invalid regex ${src} – ${(e as Error).message}`); }
  };
  const res = (src: string, flags = (def.flags ?? '').replace(/[gy]/g, '')) => {
    try { return patternRegexes(src, flags); } catch (e) { throw new Error(`Format "${def.id}": invalid regex ${src} – ${(e as Error).message}`); }
  };
  const gm = config.mappings ?? {};
  const fm = def.mappings ?? {};
  return {
    id: def.id,
    name: def.name ?? def.id,
    custom: slot.custom,
    variant,
    kind: def.kind ?? 'regex',
    res: (def.patterns ?? []).flatMap((p) => res(p)),
    fields: def.fields ?? {},
    compose: Object.entries(def.compose ?? {}),
    composeAfter: Object.entries(def.composeAfter ?? {}),
    transform: Object.entries(def.transform ?? {}).map(([k, t]) => [k, compileTransform(t, `Format "${def.id}" transform of "${k}"`)]),
    derive: (def.derive ?? []).map((n) => {
      const rule = DERIVE_RULES[n];
      if (!rule) throw new Error(`Format "${def.id}": unknown derive rule "${n}".`);
      return rule;
    }),
    continuation: def.continuation ? re(def.continuation, '') : null,
    block: def.block ? {
      start: re(def.block.start, ''), end: re(def.block.end, ''),
      maxLines: def.block.maxLines ?? 200, join: def.block.join ?? '\n',
    } : null,
    timeZone: def.timeZone ?? config.time?.sourceTimeZone ?? 'UTC',
    maps: compileMappings([
      fm[variant], fm['*'], gm[variant], gm['*'],
      levelLayer(levels, variant),
      { fmt: { mode: 'replace', values: names } },
    ]),
    cache: new Map(),
  };
}

/**
 * Compile a configuration together with a catalogue of built-in formats.
 * Custom formats come first (config order), then built-ins (catalogue order).
 */
export function compileConfig(config: LogbuchConfig, builtins: FormatDefinition[] = []): CompiledConfig {
  const levels = mergeLevels(config.extraLevels);
  const def = config.defaultVariant ?? 'emoji';
  // a typo in a zone would otherwise read every time silently as UTC
  const zone = (what: string, z: string | undefined, extra: string[] = []) => {
    if (z != null && !extra.includes(z.toLowerCase()) && !isValidZone(z)) throw new Error(`${what}: unknown time zone "${z}" (use UTC, local or an IANA zone like Europe/Berlin)`);
  };
  zone('time.sourceTimeZone', config.time?.sourceTimeZone);
  zone('time.display', config.time?.display, ['source']);
  for (const f of config.formats ?? []) zone(`Format "${f.id}" timeZone`, f.timeZone);
  const slots: FormatSlot[] = [
    ...(config.formats ?? []).map((f, i) => ({ def: f, custom: true, index: i, variant: f.variant ?? def })),
    ...builtins.map((f, i) => ({ def: f, custom: false, index: i, variant: config.builtins?.[f.id] ?? def })),
  ];
  if (config.availableFormats) {
    const allowed = new Set(config.availableFormats);
    const unknown = config.availableFormats.filter((id) => !slots.some((s) => s.def.id === id));
    if (unknown.length) throw new Error(`availableFormats: unknown format id(s) ${unknown.join(', ')}`);
    for (let i = slots.length - 1; i >= 0; i--) if (!allowed.has(slots[i].def.id)) slots.splice(i, 1);
  }
  const seen = new Set<string>();
  for (const s of slots) {
    validateFormat(s.def, s.custom);
    if (seen.has(s.def.id) && s.custom) throw new Error(`Duplicate format id "${s.def.id}".`);
    seen.add(s.def.id);
  }
  const names = Object.fromEntries(slots.map((s) => [s.def.id, s.def.name ?? s.def.id]));
  const formats = slots.filter((s) => s.variant !== 'off').map((s) => compileFormat(s.def, s, config, levels, names));
  return {
    config,
    slots,
    formats,
    levels,
    levelOrder: levels.map((l) => l.id),
    highlights: (config.highlights ?? []).map((h) => { const flags = (h.flags ?? '').replace(/[gy]/g, ''); return { ...(h.name ? { name: h.name } : {}), ...(h.field ? { field: h.field } : {}), re: new RegExp(h.regex, flags), flags, background: h.background }; }),
    maxLines: config.maxLines ?? 200_000,
    sourceTimeZone: config.time?.sourceTimeZone ?? 'UTC',
    year: config.time?.year ?? new Date().getFullYear(),
  };
}
