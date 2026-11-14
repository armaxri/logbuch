/**
 * Timestamp handling.
 *
 * Logs use many timestamp styles. `resolveTimestamp` turns the fields of an entry into
 * epoch milliseconds when possible; `formatTimestamp` renders them in a chosen zone.
 */

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

const ISO_RE = /^(\d{4})[-/](\d{2})[-/](\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:[.,](\d+))?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const CLF_RE = /^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?:\s*([+-]\d{4}))?$/;
const SYSLOG_RE = /^([A-Za-z]{3})\s+(\d{1,2}) (\d{2}):(\d{2}):(\d{2})(?:[.,](\d+))?$/;
const TIME_RE = /^(\d{2}):(\d{2}):(\d{2})(?:[.,](\d+))?$/;
const TOD_RE = /(?<!\d)(\d{2}):(\d{2}):(\d{2})(?:[.,](\d+))?/;

const ms3 = (frac?: string) => (frac ? +((frac + '00').slice(0, 3)) : 0);

function parseOffset(off?: string): number | null {
  if (!off) return null;
  if (off.toUpperCase() === 'Z') return 0;
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(off);
  if (!m) return null;
  const minutes = +m[2] * 60 + +m[3];
  return (m[1] === '-' ? -1 : 1) * minutes * 60000;
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();
/** Offset of an IANA zone at a given instant, in ms (positive east of UTC). */
export function zoneOffset(zone: string, epoch: number): number {
  let fmt = offsetFormatters.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    offsetFormatters.set(zone, fmt);
  }
  const p: Record<string, number> = {};
  for (const part of fmt.formatToParts(new Date(epoch))) if (part.type !== 'literal') p[part.type] = +part.value;
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  return asUtc - Math.floor(epoch / 1000) * 1000;
}

/** Convert wall-clock components in `zone` to epoch ms. */
export function wallToEpoch(y: number, mo: number, d: number, h: number, mi: number, s: number, ms: number, zone: string): number {
  if (zone === 'local') return new Date(y, mo, d, h, mi, s, ms).getTime();
  const guess = Date.UTC(y, mo, d, h, mi, s, ms);
  if (!zone || zone.toUpperCase() === 'UTC') return guess;
  try {
    const off = zoneOffset(zone, guess);
    const corrected = guess - off;
    const off2 = zoneOffset(zone, corrected); // handle DST edges
    return guess - off2;
  } catch {
    return guess;
  }
}

/** Milliseconds since midnight as written in the string, or null. */
export function timeOfDay(value: string | undefined): number | null {
  if (!value) return null;
  const m = TOD_RE.exec(value);
  if (!m) return null;
  return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + ms3(m[4]);
}

export interface ResolveOptions {
  zone: string;
  year: number;
}

/**
 * Resolve an entry's timestamp to epoch ms.
 * Uses `time`, and `date` when `time` only holds a clock time (logcat `MM-DD`, klog `MMDD`).
 */
export function resolveTimestamp(f: Record<string, string>, opts: ResolveOptions): number | null {
  const t = f.time;
  if (!t) return null;
  if (/^\d{13}$/.test(t)) return +t;
  if (/^\d{10}(\.\d+)?$/.test(t)) return Math.round(+t * 1000);

  let m = ISO_RE.exec(t);
  if (m) {
    const off = parseOffset(m[8]);
    const parts = [+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms3(m[7])] as const;
    return off !== null ? Date.UTC(...parts) - off : wallToEpoch(...parts, opts.zone);
  }
  m = CLF_RE.exec(t);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
    const parts = [+m[3], MONTHS[m[2].toLowerCase()], +m[1], +m[4], +m[5], +m[6], 0] as const;
    const off = m[7] ? parseOffset(m[7]) : null;
    return off !== null ? Date.UTC(...parts) - off : wallToEpoch(...parts, opts.zone);
  }
  m = SYSLOG_RE.exec(t);
  if (m && MONTHS[m[1].toLowerCase()] !== undefined) {
    return wallToEpoch(opts.year, MONTHS[m[1].toLowerCase()], +m[2], +m[3], +m[4], +m[5], ms3(m[6]), opts.zone);
  }
  m = TIME_RE.exec(t);
  if (m && f.date) {
    let mo: number | undefined, d: number | undefined, y = opts.year;
    const dm = /^(?:(\d{4})-)?(\d{2})-?(\d{2})$/.exec(f.date);
    if (dm) { if (dm[1]) y = +dm[1]; mo = +dm[2] - 1; d = +dm[3]; }
    if (mo !== undefined && d !== undefined) return wallToEpoch(y, mo, d, +m[1], +m[2], +m[3], ms3(m[4]), opts.zone);
  }
  return null;
}

const displayFormatters = new Map<string, Intl.DateTimeFormat>();
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/**
 * Format epoch ms as `YYYY-MM-DD HH:mm:ss.SSS` in `utc`, `local` or an IANA zone.
 */
export function formatTimestamp(epoch: number, zone: string): string {
  const d = new Date(epoch);
  if (zone === 'local') {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  }
  if (zone.toUpperCase() === 'UTC') {
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}Z`;
  }
  let fmt = displayFormatters.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    displayFormatters.set(zone, fmt);
  }
  const p: Record<string, string> = {};
  for (const part of fmt.formatToParts(d)) p[part.type] = part.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}.${pad(d.getUTCMilliseconds(), 3)}`;
}

/** The calendar day (`YYYY-MM-DD`) of an instant in `utc`, `local` or an IANA zone. */
export function dayOf(epoch: number, zone: string): string {
  return formatTimestamp(epoch, zone).slice(0, 10);
}

export function isValidZone(zone: string): boolean {
  if (['source', 'utc', 'local'].includes(zone.toLowerCase())) return true;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; }
}

/**
 * A duration such as `30s`, `+1.8s`, `-250ms`, `2m`, `1h`, `1.5 s` or a plain number of milliseconds (`-250`).
 * Returns milliseconds or null.
 */
export function parseDuration(value: string | number | undefined | null): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const m = /^\s*([+-]?)\s*(\d+(?:\.\d+)?|\.\d+)\s*(ms|s|sec|m|min|h)?\s*$/i.exec(value);
  if (!m) return null;
  const unit = (m[3] ?? 'ms').toLowerCase();
  const f = unit === 'ms' ? 1 : unit === 's' || unit === 'sec' ? 1000 : unit === 'h' ? 3600000 : 60000;
  return Math.round((m[1] === '-' ? -1 : 1) * +m[2] * f);
}

/** `+1.8 s`, `-250 ms`, `+2 min 5 s` – a signed offset for display. */
export function formatOffset(ms: number): string {
  const sign = ms < 0 ? '−' : '+';
  const a = Math.abs(ms);
  if (a < 1000) return `${sign}${a} ms`;
  if (a < 60000) return `${sign}${+(a / 1000).toFixed(3)} s`;
  return `${sign}${Math.floor(a / 60000)} min ${+((a % 60000) / 1000).toFixed(3)} s`;
}

/** `HH:MM:SS.mmm` for milliseconds of the day (wraps around midnight). */
export function formatTimeOfDay(ms: number): string {
  const d = ((Math.round(ms) % 86400000) + 86400000) % 86400000;
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${p2(Math.floor(d / 3600000))}:${p2(Math.floor(d / 60000) % 60)}:${p2(Math.floor(d / 1000) % 60)}.${String(d % 1000).padStart(3, '0')}`;
}
