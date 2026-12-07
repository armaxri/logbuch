// @vitest-environment happy-dom
// Context menus of the sidebar (facets, sections, formats), the filter chips, the status bar and the toolbar.
import { describe, expect, it } from 'vitest';
import { CONFIG, LOG, actions, cellOf, el, labels, menu, msgs, pick, q, rightClick, sr, tick, toast, type, viewer, type V } from './cov-viewer-helpers';

const facetLi = (v: V, field: string, value: string) => q(v, `li[data-f="${field}"][data-v="${value}"]`);
const secHead = (v: V, sec: string) => q(v, `.hd[data-sec="${sec}"]`);
const levels = (v: V) => [...new Set(v.result.view.map((e: any) => e.fields.level))].sort();

describe('facet value menu', () => {
  it('Show only this / Exclude this filter the table', async () => {
    const v = await viewer();
    menu(v, facetLi(v, 'host', 'gw-02'), 'Show only this');
    expect(new Set(v.result.view.map((e: any) => e.fields.host))).toEqual(new Set(['gw-02']));
    menu(v, facetLi(v, 'level', 'ERROR'), 'Exclude this');
    expect(levels(v)).not.toContain('ERROR');
  });

  it('Include none / Include all / Invert act on the whole facet', async () => {
    const v = await viewer();
    menu(v, facetLi(v, 'level', 'ERROR'), 'Include none');
    expect(v.result.view.length).toBe(0);
    menu(v, facetLi(v, 'level', 'ERROR'), 'Include all');
    expect(v.result.view.length).toBe(LOG.length);
    menu(v, facetLi(v, 'level', 'ERROR'), 'Exclude this');
    menu(v, facetLi(v, 'level', 'INFO'), 'Invert');
    expect(levels(v)).toEqual(['ERROR']);
  });

  it('Copy name is only enabled when the value has a mapped name; Search for this value searches', async () => {
    const v = await viewer();
    rightClick(facetLi(v, 'app', '0x21'));
    const b = [...el(v, 'ctx').querySelectorAll<HTMLButtonElement>('.mi')].find((x) => x.textContent!.includes('Copy name'))!;
    expect(b.disabled).toBe(false);
    pick(v, 'Search for this value');
    expect((el(v, 'q') as HTMLInputElement).value).toBe('0x21');
    menu(v, facetLi(v, 'host', 'gw-01'), 'Search only for this value');
    expect((el(v, 'q') as HTMLInputElement).value).toBe('gw-01');
  });

  it('Collapse section hides the values; the section header menu expands it again', async () => {
    const v = await viewer();
    const closed = () => secHead(v, 'facet:host').closest('.facet')!.classList.contains('closed');
    menu(v, facetLi(v, 'host', 'gw-01'), 'Collapse section');
    expect(closed()).toBe(true);
    menu(v, secHead(v, 'facet:host'), 'Expand section');
    expect(closed()).toBe(false);
  });

  it('Watch this value opens the watch editor filled in', async () => {
    const v = await viewer();
    menu(v, facetLi(v, 'host', 'gw-02'), /^Watch this value/);
    const regex = q<HTMLInputElement>(v, '.dialog [data-f="regex"]');
    expect(regex.value).toBe('^gw-02$');
    expect(q<HTMLOptionElement>(v, '.dialog [data-f="field"] option[selected]').value).toBe('host');
  });
});

describe('section header menu', () => {
  it('facet header: include none, invert, collapse all / expand all', async () => {
    const v = await viewer();
    menu(v, secHead(v, 'facet:level'), 'Include none');
    expect(v.result.view.length).toBe(0);
    menu(v, secHead(v, 'facet:level'), 'Invert');
    expect(v.result.view.length).toBe(LOG.length);
    menu(v, secHead(v, 'facet:level'), 'Collapse all sections');
    expect(sr(v).querySelectorAll('.facet:not(.closed)').length).toBe(0);
    menu(v, secHead(v, 'facet:level'), 'Expand all sections');
    expect(sr(v).querySelectorAll('.facet.closed').length).toBe(0);
  });

  it('the watches section offers Add watch and Notifications off', async () => {
    const v = await viewer(LOG, { ...CONFIG, watches: [{ name: 'timeouts', regex: 'timed out|timeout', notify: true }] });
    rightClick(el(v, 'watches'));
    expect(labels(v)).toEqual(expect.arrayContaining(['Add watch (count & notify)…', 'Notifications off for all watches']));
    pick(v, 'Notifications off for all watches');
    expect(v.notifyOf(v.store.watchStatus()[0])).toBe(false);
  });

  it('the bookmarks section: next / previous bookmark and Clear', async () => {
    const v = await viewer();
    v.setState({ bookmarks: [{ line: 1, color: 'red' }, { line: 5, color: 'blue' }] });
    await tick();
    rightClick(el(v, 'bmarks').querySelector('.hd') ?? el(v, 'bmarks'));
    pick(v, 'Next bookmark');
    expect(v.store.entries.find((e: any) => e.id === v.selected).line).toBe(1);
    rightClick(el(v, 'bmarks').querySelector('.hd') ?? el(v, 'bmarks'));
    pick(v, 'Previous bookmark');
    expect(v.store.entries.find((e: any) => e.id === v.selected).line).toBe(5);
    rightClick(el(v, 'bmarks').querySelector('.hd') ?? el(v, 'bmarks'));
    pick(v, /^Clear bookmarks and notes/);
    expect(v.getState().bookmarks ?? []).toEqual([]);
  });
});

describe('a bookmark in the sidebar', () => {
  it('Go to line, add a note, copy, remove', async () => {
    const v = await viewer();
    v.setState({ bookmarks: [{ line: 3, color: 'red' }] });
    await tick();
    const li = () => q(v, 'li[data-bid]');
    expect(li()).not.toBeNull();
    menu(v, li(), 'Go to line');
    expect(v.store.entries.find((e: any) => e.id === v.selected).line).toBe(3);
    menu(v, li(), 'Copy line');
    menu(v, li(), /^Colou?r/, /blue/i);
    expect(v.getState().bookmarks).toEqual([{ line: 3, color: 'blue' }]);
    menu(v, li(), 'Remove bookmark');
    expect(v.getState().bookmarks ?? []).toEqual([]);
  });

  it('a bookmark with a note offers Copy note / Remove note', async () => {
    const v = await viewer();
    v.setState({ bookmarks: [{ line: 2, color: 'green', note: 'check this' }] });
    await tick();
    rightClick(q(v, 'li[data-bid]'));
    expect(labels(v)).toEqual(expect.arrayContaining(['Edit note…', 'Copy note', 'Remove note']));
    pick(v, 'Remove note');
    expect(v.getState().bookmarks).toEqual([{ line: 2, color: 'green' }]);
  });
});

describe('sidebar menu', () => {
  it('moves the sidebar, toggles unparsed lines and hides the sidebar', async () => {
    const v = await viewer([...LOG, 'garbage line one']);
    const head = q(v, '.side-head');
    menu(v, head, 'Move sidebar to the right');
    expect(q(v, '.root').classList.contains('side-right')).toBe(true);
    menu(v, head, 'Move sidebar to the left');
    expect(q(v, '.root').classList.contains('side-right')).toBe(false);
    rightClick(head);
    const def = [...el(v, 'ctx').querySelectorAll<HTMLButtonElement>('.mi')].find((b) => b.textContent!.includes('Default width'))!;
    expect(def.disabled).toBe(true);
    pick(v, 'Show unparsed lines');
    expect(msgs(v)).not.toContain('garbage line one');
    menu(v, head, 'Show unparsed lines');
    expect(msgs(v)).toContain('garbage line one');
    menu(v, head, 'Show filters sidebar');
    expect(q(v, '.root').classList.contains('side-hidden')).toBe(true);
  });

  it('the sidebar resizer: keyboard steps and double-click back to the default width', async () => {
    const v = await viewer();
    const rz = el(v, 'sideRz');
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(rz.getAttribute('aria-valuenow')).toBe('310');
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    expect(rz.getAttribute('aria-valuenow')).toBe('230');
    rz.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(v.getState().sidebar?.width ?? 290).toBe(290);
    // drag with the mouse
    rz.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 100, clientY: 0, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 160, clientY: 0 }));
    window.dispatchEvent(new MouseEvent('mouseup', {}));
    expect(q(v, '.root').style.getPropertyValue('--side-w')).toBe('350px');
  });

  it('the side buttons: hide, show via the tab, swap sides', async () => {
    const v = await viewer();
    el(v, 'sideHide').click();
    expect(q(v, '.root').classList.contains('side-hidden')).toBe(true);
    el(v, 'sideTab').click();
    expect(q(v, '.root').classList.contains('side-hidden')).toBe(false);
    el(v, 'sideSwap').click();
    expect(q(v, '.root').classList.contains('side-right')).toBe(true);
  });
});

describe('formats in the sidebar', () => {
  const custom = { id: 'kv', name: 'Key value', patterns: ['^(?<time>\\S+) (?<level>\\w+) (?<msg>.*)$'] };
  const KV = ['2026-01-01T00:00:00Z INFO a', '2026-01-01T00:00:01Z WARN b', 'not a match'];

  it('format menu: variants, only / exclude this format', async () => {
    const v = await viewer();
    const fmt = () => q(v, '.fmt[data-fid="gateway"]');
    expect(fmt()).not.toBeNull();
    const changes: any[] = [];
    v.addEventListener('logbuch:config-change', (e: CustomEvent) => changes.push(e.detail.config));
    menu(v, fmt(), 'Plain');
    expect(changes.at(-1).formats[0].variant).toBe('plain');
    menu(v, fmt(), 'Exclude this format');
    expect(v.result.view.length).toBe(0);
    v.clearFilters(true);
    menu(v, fmt(), 'Show only this format');
    expect(v.result.view.length).toBe(LOG.length);
  });

  it('deleting a custom format dispatches save-format and can be undone', async () => {
    const v = await viewer(KV, { formats: [custom] });
    const saved: any[] = [];
    v.addEventListener('logbuch:save-format', (e: CustomEvent) => saved.push(e.detail));
    rightClick(q(v, '.fmt[data-fid="kv"]'));
    expect(labels(v)).toEqual(expect.arrayContaining(['Edit in studio…', 'Delete format']));
    pick(v, 'Delete format');
    expect(saved[0]).toMatchObject({ deleted: 'kv', formats: [] });
    expect(v.config.formats).toEqual([]);
    expect(toast(v)).toContain('Key value');
    q(v, '[data-k="toast"] [data-undo]').click();
    expect(v.config.formats.map((f: any) => f.id)).toEqual(['kv']);
  });

  it('the formats box menu collapses / expands the list', async () => {
    const v = await viewer();
    const box = el(v, 'fmtBox') as HTMLDetailsElement;
    const open = box.open;
    menu(v, el(v, 'fmtSum'), open ? 'Collapse format list' : 'Expand format list');
    expect(box.open).toBe(!open);
  });
});

describe('filter chips', () => {
  it('a facet chip: edit in the sidebar, invert, remove', async () => {
    const v = await viewer();
    menu(v, facetLi(v, 'level', 'ERROR'), 'Exclude this');
    const chip = () => q(v, '.chip[data-chipid="exc:level"]');
    expect(chip()).not.toBeNull();
    menu(v, chip(), 'Invert');
    expect(levels(v)).toEqual(['ERROR']);
    menu(v, chip(), 'Edit in the sidebar');
    menu(v, chip(), 'Remove this filter');
    expect(v.result.view.length).toBe(LOG.length);
  });

  it('a text chip can become the search; Reset filters to defaults', async () => {
    const v = await viewer();
    v.selectionItems('mqtt').find((i: any) => i.label === 'Hide lines containing selection').action();
    const chip = q(v, '.chip[data-chipid^="txt:"]');
    menu(v, chip, 'Search for this text instead');
    expect((el(v, 'q') as HTMLInputElement).value).toBe('mqtt');
    expect(q(v, '.chip[data-chipid^="txt:"]')).toBeNull();
    menu(v, facetLi(v, 'host', 'gw-01'), 'Exclude this');
    menu(v, el(v, 'chips'), 'Reset filters to defaults');
    expect(v.result.view.length).toBe(LOG.length);
  });

  it('the context chip offers the context lines submenu; the only-matches chip edits the search', async () => {
    const v = await viewer();
    v.setSearch('timed out', { onlyMatches: true });
    v.setContext(2);
    await tick();
    menu(v, q(v, '.chip[data-chipid="context"]'), 'Context lines', 'No context lines');
    expect(q(v, '.chip[data-chipid="context"]')).toBeNull();
    menu(v, q(v, '.chip[data-chipid="only"]'), 'Edit search');
    expect(sr(v).activeElement).toBe(el(v, 'q'));
  });
});

describe('status bar menu', () => {
  it('follow, details panel, copy status', async () => {
    const v = await viewer();
    const status = el(v, 'status');
    menu(v, status, 'Show line details panel');
    expect(v.detail).toBe('none');
    menu(v, status, 'Show line details panel');
    expect(v.detail).toBe('panel');
    menu(v, status, 'Follow the end of the log');
    menu(v, status, 'Copy status text');
    await tick();
    expect(toast(v)).toMatch(/copied/i);
  });

  it('time anchors can be cleared from the status bar', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 2, 'msg'), 'More for this line', 'Set time anchor');
    expect(v.getState().anchors).toEqual([2]);
    menu(v, el(v, 'status'), 'Clear time anchors');
    expect(v.getState().anchors ?? []).toEqual([]);
  });
});

describe('toolbar menus', () => {
  it('errors button: next / previous error and warning, only errors and warnings', async () => {
    const v = await viewer();
    const lvl = el(v, 'lvlBtn');
    expect(lvl.hidden).toBe(false);
    menu(v, lvl, 'Next error');
    expect(v.store.entries.find((e: any) => e.id === v.selected).fields.level).toBe('ERROR');
    menu(v, lvl, 'Next warning');
    expect(v.store.entries.find((e: any) => e.id === v.selected).fields.level).toBe('WARN');
    menu(v, lvl, 'Previous warning');
    menu(v, lvl, 'Previous error');
    menu(v, lvl, 'Only errors and warnings');
    expect(levels(v)).toEqual(['ERROR', 'WARN']);
    menu(v, lvl, 'Only errors and warnings');
    expect(v.result.view.length).toBe(LOG.length);
  });

  it('the search box menu: toggles, recent searches, syntax help', async () => {
    const v = await viewer();
    type(v, 'mqtt');
    el(v, 'q').dispatchEvent(new Event('blur'));
    type(v, '');
    v.setSearch('');
    menu(v, el(v, 'searchBox'), 'Match case');
    expect(v.search.caseSensitive).toBe(true);
    menu(v, el(v, 'searchBox'), 'Only matches (hide other lines)');
    expect(v.onlyMatches).toBe(true);
    menu(v, el(v, 'searchBox'), 'Recent searches', 'mqtt');
    expect(v.search.query).toBe('mqtt');
    menu(v, el(v, 'searchBox'), 'Clear search');
    expect(v.search.query).toBe('');
    menu(v, el(v, 'searchBox'), 'Recent searches', 'Forget recent searches');
    expect(v.recentQueries).toEqual([]);
    menu(v, el(v, 'searchBox'), /^Query syntax \(/);
    expect(v.querySyntax).toBe(false);
    menu(v, el(v, 'searchBox'), 'Query syntax help…');
    expect(q(v, '.dialog .help')).not.toBeNull();
  });

  it('the search field: text menu with Clear search; a facet filter field offers Clear filter field', async () => {
    const v = await viewer();
    type(v, 'gw-02');
    rightClick(el(v, 'q'));
    expect(labels(v)).toEqual(expect.arrayContaining(['Clear search']));
    pick(v, 'Clear search');
    expect(v.search.query).toBe('');
  });

  it('a toast menu offers Undo and Dismiss', async () => {
    const v = await viewer();
    menu(v, facetLi(v, 'host', 'gw-01'), 'Exclude this');
    v.clearFiltersUI();
    expect(v.result.view.length).toBe(LOG.length);
    rightClick(el(v, 'toast'));
    expect(labels(v)).toEqual(['Undo', 'Dismiss']);
    pick(v, 'Undo');
    expect(v.result.view.length).toBeLessThan(LOG.length);
    rightClick(el(v, 'toast'));
    pick(v, 'Dismiss');
    expect(el(v, 'toast').classList.contains('on')).toBe(false);
  });

  it('the theme can be chosen in View ▸ Theme', async () => {
    const v = await viewer();
    actions(v, 'View', 'Theme', 'Theme: light');
    expect(v.dataset.mode).toBe('light');
    actions(v, 'View', 'Theme', 'Theme: dark');
    expect(v.dataset.mode).toBe('dark');
    actions(v, 'View', 'Theme', 'Theme: automatic');
    expect(v.theme).toBe('auto');
  });
});
