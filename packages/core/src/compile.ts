import { levelAlias, mergeLevels } from './levels';
import { isValidZone } from './time';
import type {
  CompiledFormat, CompiledMapping, FormatDefinition, LevelDefinition, LogbuchConfig,
  MappingSet, Variant,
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

export const TRANSFORMS: Record<string, (v: string) => string> = {
  upper: (v) => v.toUpperCase(),
  lower: (v) => v.toLowerCase(),
  trim: (v) => v.trim(),
  levelAlias,
};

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
      const o = (out[field] ??= { mode: 'append', values: {}, patterns: [] });
      if (!o.modeSet && m.mode) { o.mode = m.mode; o.modeSet = true; }
      if (!o.decode && m.decode) {
        const d = DECODERS[m.decode];
        if (!d) throw new Error(`Unknown decoder "${m.decode}" for field "${field}".`);
        o.decode = d;
      }
      for (const [k, v] of Object.entries(m.values ?? {})) if (!(k in o.values)) o.values[k] = v;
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
  highlights: { field: string; re: RegExp; background: string }[];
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
  const gm = config.mappings ?? {};
  const fm = def.mappings ?? {};
  return {
    id: def.id,
    name: def.name ?? def.id,
    custom: slot.custom,
    variant,
    kind: def.kind ?? 'regex',
    res: (def.patterns ?? []).map((p) => re(p)),
    fields: def.fields ?? {},
    compose: Object.entries(def.compose ?? {}),
    transform: Object.entries(def.transform ?? {}),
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
    highlights: (config.highlights ?? []).map((h) => ({ field: h.field, re: new RegExp(h.regex, (h.flags ?? '').replace(/[gy]/g, '')), background: h.background })),
    maxLines: config.maxLines ?? 200_000,
    sourceTimeZone: config.time?.sourceTimeZone ?? 'UTC',
    year: config.time?.year ?? new Date().getFullYear(),
  };
}
