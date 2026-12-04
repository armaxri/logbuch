/**
 * Shareable links: the view – search, filters, time range, columns, time format – goes into the URL fragment
 * (`#view=…`), never the log itself. A log loaded from a URL is linked with `?src=…`, so such a link opens both.
 */
import type { ViewerState } from '@logbuch/web';

/** The parts of the viewer state that describe a view (not bookmarks, notes or layout sizes). */
const VIEW_KEYS = ['query', 'excluded', 'included', 'excludeText', 'onlyMatches', 'showUnparsed', 'context', 'timeZone', 'timeFormat', 'hiddenColumns', 'shownColumns', 'timeRange', 'collapseRepeats', 'wrap'] as const;

export function viewOf(state: ViewerState): Partial<ViewerState> {
  const out: Record<string, unknown> = {};
  for (const k of VIEW_KEYS) {
    const v = (state as Record<string, unknown>)[k];
    if (v === undefined || (typeof v === 'object' && v !== null && !Array.isArray(v) && !Object.keys(v).length) || (Array.isArray(v) && !v.length)) continue;
    out[k] = v;
  }
  return out as Partial<ViewerState>;
}

function toBase64Url(s: string): string {
  // in chunks: spreading a large byte array into String.fromCharCode() throws a RangeError
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const fromBase64Url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

/** Links longer than this do not survive chat tools and tickets: use a session file instead. */
export const MAX_LINK = 8000;

/**
 * A link to this page with the view in the fragment, and what opens the log (`src=<url>`, `example=<name>`).
 * `file` names the log for a local or pasted log (only its name – it goes into the fragment, never to a server), so
 * the person who opens the link knows which file to open.
 */
export function shareLink(state: ViewerState, params: Record<string, string> = {}, file?: string): string {
  const url = new URL(location.href);
  url.search = '';
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.hash = `view=${toBase64Url(JSON.stringify(viewOf(state)))}${file ? `&file=${encodeURIComponent(file)}` : ''}`;
  return url.toString();
}

/** The view of the current URL fragment, if any. */
export function viewFromLocation(): Partial<ViewerState> | null {
  const m = /(?:^#|&)view=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (!m) return null;
  try { return JSON.parse(fromBase64Url(m[1])) as Partial<ViewerState>; } catch { return null; }
}

/** The log a shared view belongs to (`&file=` in the fragment), if the link names one. */
export function sharedFileFromLocation(): string | null {
  const m = /(?:^#|&)file=([^&]+)/.exec(location.hash);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}

/** A short description of a view for people: “search “timeout” · Level ≠ DEBUG”. */
export function describeView(v: Partial<ViewerState>): string {
  const parts: string[] = [];
  if (v.query) parts.push(`search “${v.query}”`);
  for (const [f, vals] of Object.entries(v.excluded ?? {})) if ((vals as string[]).length) parts.push(`${f} ≠ ${(vals as string[]).slice(0, 3).join(', ')}${(vals as string[]).length > 3 ? ' …' : ''}`);
  for (const [f, vals] of Object.entries(v.included ?? {})) if ((vals as string[]).length) parts.push(`${f} = ${(vals as string[]).slice(0, 3).join(', ')}${(vals as string[]).length > 3 ? ' …' : ''}`);
  if (v.timeRange) parts.push('a time range');
  return parts.join(' · ') || 'its columns and display settings';
}
