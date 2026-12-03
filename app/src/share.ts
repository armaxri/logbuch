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

const toBase64Url = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

/** A link to this page with the view in the fragment, and what opens the log (`src=<url>`, `example=<name>`). */
export function shareLink(state: ViewerState, params: Record<string, string> = {}): string {
  const url = new URL(location.href);
  url.search = '';
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.hash = `view=${toBase64Url(JSON.stringify(viewOf(state)))}`;
  return url.toString();
}

/** The view of the current URL fragment, if any. */
export function viewFromLocation(): Partial<ViewerState> | null {
  const m = /(?:^#|&)view=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (!m) return null;
  try { return JSON.parse(fromBase64Url(m[1])) as Partial<ViewerState>; } catch { return null; }
}
