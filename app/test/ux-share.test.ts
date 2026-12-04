// @vitest-environment happy-dom
// UX audit (app shell): Share link – what goes into the link, what does not, and that it opens the same view.
import { beforeEach, describe, expect, it } from 'vitest';
import type { ViewerState } from '@logbuch/web';
import { shareLink, viewFromLocation, viewOf } from '../src/share';

const go = (href: string) => history.replaceState(null, '', href);
/** Open the link in "the other browser": same page, read the view from the fragment. */
function follow(link: string) {
  const u = new URL(link);
  go(u.pathname + u.search + u.hash);
  return { view: viewFromLocation(), params: Object.fromEntries(u.searchParams) };
}

const full = {
  query: 'timeout level:error',
  excluded: { level: ['DEBUG', 'TRACE'] },
  included: { host: ['gw-01'] },
  excludeText: ['heartbeat'],
  onlyMatches: true,
  showUnparsed: false,
  context: 3,
  timeZone: 'UTC',
  timeFormat: 'iso',
  hiddenColumns: ['thread'],
  timeRange: [1700000000000, 1700000600000],
  collapseRepeats: true,
  wrap: true,
  // not part of a view
  bookmarks: [{ line: 3 }],
  notes: { 3: 'secret note' },
  colWidths: { time: 120 },
  sidebarWidth: 300,
} as unknown as ViewerState;

describe('Share link', () => {
  beforeEach(() => go('/?src=old&x=1#view=old'));

  it('round-trips search, filters, time range and time format', () => {
    const { view } = follow(shareLink(full));
    expect(view).toMatchObject({ query: 'timeout level:error', excluded: { level: ['DEBUG', 'TRACE'] }, included: { host: ['gw-01'] }, timeRange: [1700000000000, 1700000600000], timeFormat: 'iso', timeZone: 'UTC', context: 3, onlyMatches: true, showUnparsed: false });
  });
  it('never carries bookmarks, notes or layout sizes (they may be private)', () => {
    const link = shareLink(full);
    const { view } = follow(link);
    for (const k of ['bookmarks', 'notes', 'colWidths', 'sidebarWidth']) expect(view).not.toHaveProperty(k);
    expect(decodeURIComponent(link)).not.toContain('secret note');
  });
  it('keeps the view in the fragment, so it is not sent to the server', () => {
    const u = new URL(shareLink(full));
    expect(u.hash.startsWith('#view=')).toBe(true);
    expect(u.search).toBe('');
  });
  it('drops the query string of the current page (an old ?src= does not leak into a link for a local file)', () => {
    const u = new URL(shareLink(full));
    expect(u.searchParams.has('src')).toBe(false);
    expect(u.searchParams.has('x')).toBe(false);
  });
  it('adds what opens the log again – a URL log (?src=) or an example (?example=)', () => {
    expect(follow(shareLink(full, { src: 'https://logs.example.org/a b.log?x=1&y=2' })).params).toEqual({ src: 'https://logs.example.org/a b.log?x=1&y=2' });
    expect(follow(shareLink(full, { example: 'gateway' })).params).toEqual({ example: 'gateway' });
  });
  it('round-trips non-ASCII searches (umlauts, CJK, emoji)', () => {
    const { view } = follow(shareLink({ query: 'Größe 日志 🚀' } as ViewerState));
    expect(view).toEqual({ query: 'Größe 日志 🚀' });
  });
  it('uses URL-safe characters only (no + / = that chat apps break)', () => {
    const link = shareLink({ query: '???>>>~~~' } as ViewerState);
    expect(new URL(link).hash).toMatch(/^#view=[A-Za-z0-9_-]+$/);
  });
  it('an empty view still gives a valid link that opens without changes', () => {
    const { view } = follow(shareLink({} as ViewerState));
    expect(view).toEqual({});
  });
  it('a typical link stays short enough for chat tools and tickets (< 2000 characters)', () => {
    expect(shareLink(full, { src: 'https://logs.example.org/app.log' }).length).toBeLessThan(2000);
  });
  it('UX-BUG: a very large view (thousands of excluded values) throws instead of giving a link or a clear message', () => {
    const many = Array.from({ length: 20_000 }, (_, i) => `pattern-number-${i}`);
    expect(() => shareLink({ excluded: { msgPattern: many } } as unknown as ViewerState)).not.toThrow();
  });
});

describe('viewOf: what counts as the view', () => {
  it('leaves out empty objects and empty lists', () => {
    expect(viewOf({ excluded: {}, included: {}, hiddenColumns: [], query: '' } as unknown as ViewerState)).toEqual({ query: '' });
  });
  it('keeps false and 0 (they are deliberate choices, e.g. "Show unparsed lines" off, context 0)', () => {
    expect(viewOf({ showUnparsed: false, context: 0, wrap: false } as unknown as ViewerState)).toEqual({ showUnparsed: false, context: 0, wrap: false });
  });
  it('keeps shown columns', () => {
    expect(viewOf({ shownColumns: ['thread'] } as unknown as ViewerState)).toEqual({ shownColumns: ['thread'] });
  });
});

describe('viewFromLocation: opening a link', () => {
  it('returns null without a view', () => {
    go('/#something-else');
    expect(viewFromLocation()).toBeNull();
  });
  it('finds the view also after other fragment parameters', () => {
    go(`/#a=1&view=${btoa(JSON.stringify({ query: 'x' })).replace(/=+$/, '')}`);
    expect(viewFromLocation()).toEqual({ query: 'x' });
  });
  it('ignores a damaged link instead of failing (truncated by a chat tool)', () => {
    go('/#view=eyJxdWVyeSI6');
    expect(viewFromLocation()).toBeNull();
  });
  it('ignores a view that is not base64 at all', () => {
    go('/#view=***');
    expect(viewFromLocation()).toBeNull();
  });
});

describe('the log a shared view belongs to', () => {
  it('a link for a local file names the file in the fragment (never in the query, so no server sees it)', async () => {
    const { sharedFileFromLocation } = await import('../src/share');
    const link = shareLink({ query: 'x' } as ViewerState, {}, 'app 1.log');
    const u = new URL(link);
    expect(u.search).toBe('');
    follow(link);
    expect(sharedFileFromLocation()).toBe('app 1.log');
    expect(viewFromLocation()).toEqual({ query: 'x' });
  });
  it('describes a view for people', async () => {
    const { describeView } = await import('../src/share');
    expect(describeView({ query: 'timeout', excluded: { level: ['DEBUG'] } } as Partial<ViewerState>)).toBe('search “timeout” · level ≠ DEBUG');
    expect(describeView({})).toBe('its columns and display settings');
  });
  it('a very large view gives a link longer than MAX_LINK – the app offers a session file instead', async () => {
    const { MAX_LINK } = await import('../src/share');
    const many = Array.from({ length: 5000 }, (_, i) => `pattern-number-${i}`);
    expect(shareLink({ excluded: { msgPattern: many } } as unknown as ViewerState).length).toBeGreaterThan(MAX_LINK);
  });
});
