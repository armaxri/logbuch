// Visual design audit of the web app shell (bar, start page, menus, dialogs) – see reports/visual.md, VIS-n ids.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(__dirname, '../app.css'), 'utf8');
const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
const block = (sel: string) => { const i = css.indexOf(sel + ' {'); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };
const tokens = (b: string) => new Set([...b.matchAll(/(--[\w-]+):/g)].map((m) => m[1]));

describe('app shell theming', () => {
  it('the light theme redefines every token of the dark default', () => {
    const dark = tokens(block(':root')), light = tokens(block(':root[data-mode="light"]'));
    expect(dark.size).toBeGreaterThanOrEqual(9);
    for (const t of dark) expect(light.has(t), t).toBe(true);
  });
  it('both themes set color-scheme so native controls/scrollbars match', () => {
    expect(block(':root')).toMatch(/color-scheme: dark/);
    expect(block(':root[data-mode="light"]')).toMatch(/color-scheme: light/);
    expect(html).toMatch(/<meta name="color-scheme" content="dark light">/);
  });
  it('the app shell uses the same background as the viewer (no seam between bar and viewer)', () => {
    expect(block(':root')).toMatch(/--bg: #0e1116/);
    expect(block(':root[data-mode="light"]')).toMatch(/--bg: #ffffff/);
  });
  it('a visible focus ring is defined', () => { expect(css).toMatch(/:focus-visible \{ outline: 2px solid var\(--accent\)/); });
  it('rules use tokens: no raw hex colours outside the two token blocks (except #fff on the accent)', () => {
    const rest = css.replace(block(':root'), '').replace(block(':root[data-mode="light"]'), '');
    expect((rest.match(/#[0-9a-fA-F]{3,6}\b/g) ?? []).filter((h) => h.toLowerCase() !== '#fff')).toEqual([]);
  });
});

describe('start page', () => {
  // changed on purpose (calm start page): one primary card (open / drop files) and three quieter ways in
  it('offers one primary entry card and three secondary ways, each with an icon, a title and a description', () => {
    const primary = [...html.matchAll(/<button id="start\w+" class="card primary">(.*?)<\/button>/g)].map((m) => m[1]);
    const ways = [...html.matchAll(/<button id="start\w+" class="way">(.*?)<\/button>/g)].map((m) => m[1]);
    expect(primary).toHaveLength(1);
    expect(ways).toHaveLength(3);
    for (const c of [...primary, ...ways]) { expect(c).toMatch(/class="ic" aria-hidden="true"/); expect(c).toMatch(/<b>[^<]+<\/b>/); expect(c).toMatch(/<span>[^<]+<\/span>$/); }
  });
  it('the secondary ways wrap on narrow screens', () => { expect(block('.ways')).toMatch(/flex-wrap: wrap/); });
  it('cards show hover and keyboard focus the same way', () => { expect(css).toMatch(/\.card:hover, \.card:focus-visible \{ border-color: var\(--accent\)/); });
  it('example links are offered for people without a log at hand', () => { expect(html).toMatch(/id="exGateway"/); expect(html).toMatch(/id="exMixed"/); });
  it('UX-BUG VIS-17: log-dependent actions (Share link, Save session) start disabled/hidden on the start page', () => {
    expect(html).toMatch(/<button id="shareBtn"[^>]*(disabled|hidden)/);
    // Save session is an item of Share ▾ now (no button of its own)
    expect(html).not.toMatch(/id="sessionBtn"/);
  });
});

describe('app bar at narrow widths', () => {
  // changed on purpose: nothing is hidden any more – Save session moved into Share ▾, Help into a menu, the status stays
  it('below 760px the live bar keeps to icons; below 520px Share, Settings and Help do', () => {
    expect(css).toMatch(/@media \(max-width: 760px\) \{[^@]*\.live \.lbl/);
    expect(css).toMatch(/@media \(max-width: 520px\) \{[^@]*#shareBtn \.lbl, #configBtn \.lbl, #helpBtn \.lbl \{ display: none; \}/);
  });
  it('UX-BUG VIS-18: the bar does not overflow at 400px (Share/Configuration collapse into a menu or the bar wraps)', () => {
    expect(css).toMatch(/@media \(max-width: (4\d\d|5\d\d)px\)[^@]*(#shareBtn|#configBtn)|\.bar \{[^}]*flex-wrap: wrap/);
  });
});

describe('menus and dialogs', () => {
  it('menus are width-limited and cast a shadow', () => { const b = block('.menu'); expect(b).toMatch(/max-width: min\(320px/); expect(b).toMatch(/box-shadow/); });
  it('the primary dialog button uses the strong accent', () => { expect(css).toMatch(/#dlgFoot button\.primary \{ background: var\(--accent-strong\)/); });
  it('UX-BUG VIS-19: app menus keep inside the viewport (a right margin / max-width relative to the viewport)', () => {
    expect(block('.menu')).toMatch(/max-width: min\(|calc\(100vw/);
  });
  it('UX-BUG VIS-19: destructive menu items (Reset configuration, Forget all) have a danger style', () => {
    expect(css).toMatch(/\.menu button\.(danger|destructive)/);
  });
  it('UX-BUG VIS-20: app dialogs share the viewer dialog anatomy (title bar with ✕ and a divided footer)', () => {
    expect(html).toMatch(/<dialog[^>]*>[\s\S]*(class="x"|aria-label="Close")/);
    expect(css).toMatch(/#dlgFoot \{[^}]*border-top/);
  });
});
