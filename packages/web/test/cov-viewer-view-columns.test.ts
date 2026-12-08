// @vitest-environment happy-dom
// View: columns (hide, move, size, badges, display), saved views, the ⋯ and View menus, time zones, repeated lines.
import { describe, expect, it } from 'vitest';
import { CONFIG, LOG, actions, answer, cellOf, dlgTitle, el, flatLabels, labels, menu, msgs, pick, q, rightClick, row, selMsg, sr, tick, toast, viewer, type V } from './cov-viewer-helpers';

const head = (v: V, field: string) => q(v, `[data-k="hdr"] [data-h="${v.columns().findIndex((c: any) => c.field === field)}"]`);
const fields = (v: V) => v.columns().map((c: any) => c.field);

describe('column menu', () => {
  it('hide a column; show it again from the column list; show all', async () => {
    const v = await viewer();
    menu(v, head(v, 'host'), 'Hide "Node"');
    expect(fields(v)).not.toContain('host');
    menu(v, head(v, 'app'), 'Node');
    expect(fields(v)).toContain('host');
    menu(v, head(v, 'app'), 'Hide "Module"');
    menu(v, el(v, 'hdr'), 'Show all columns');
    expect(fields(v)).toEqual(expect.arrayContaining(['time', 'level', 'host', 'app', 'msg']));
  });

  it('move left / right and size a column; reset widths and order', async () => {
    const v = await viewer();
    menu(v, head(v, 'host'), 'Move and size', 'Move right');
    expect(fields(v).indexOf('host')).toBeGreaterThan(fields(v).indexOf('app'));
    menu(v, head(v, 'host'), 'Move and size', 'Move left');
    expect(fields(v).indexOf('host')).toBeLessThan(fields(v).indexOf('app'));
    menu(v, head(v, 'host'), 'Move and size', 'Wider');
    const w = v.getState().colWidths.host;
    expect(w).toBeGreaterThanOrEqual(40);
    menu(v, head(v, 'host'), 'Move and size', 'Narrower');
    expect(v.getState().colWidths.host).toBe(Math.max(40, w - 40));
    menu(v, head(v, 'host'), 'Move and size', 'Width…');
    await answer(v, '222');
    expect(v.getState().colWidths.host).toBe(222);
    menu(v, head(v, 'host'), 'Move and size', 'Default width');
    expect(v.getState().colWidths.host).toBeUndefined();
    menu(v, head(v, 'host'), 'Move and size', 'Move right');
    menu(v, el(v, 'hdr'), 'Reset widths and order');
    expect(v.getState().colOrder).toEqual([]);
  });

  it('the badge background of the level column; the display of a mapped column', async () => {
    const v = await viewer();
    menu(v, head(v, 'level'), 'Badge background', 'Coloured outline');
    expect(v.getState().badgeStyles ?? v.badgeStyles).toMatchObject({ level: 'outline' });
    menu(v, head(v, 'level'), 'Badge background', /^As configured/);
    expect(v.badgeStyles.level).toBeUndefined();
    menu(v, head(v, 'app'), 'Display', /^Alias only/);
    expect(cellOf(v, 0, 'app').textContent).toBe('mqtt');
    menu(v, head(v, 'app'), 'Display', /^Original only/);
    expect(cellOf(v, 0, 'app').textContent).toBe('0x21');
    menu(v, head(v, 'app'), 'Display', 'As configured');
    actions(v, 'View', 'Display of all values', /^Original only/);
    expect(cellOf(v, 0, 'app').textContent).toBe('0x21');
    actions(v, 'View', 'Display of all values', 'As configured (reset all columns)');
    expect(cellOf(v, 0, 'app').textContent).not.toBe('0x21');
  });

  it('the time column: time format and removing anchors', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 2, 'msg'), 'More for this line', 'Set time anchor');
    menu(v, head(v, 'time'), 'Time format', 'Time only');
    // lines before the anchor show the (negative) difference to it, the anchor its time
    expect(cellOf(v, 0, 'time').textContent).toBe('-2.000s');
    expect(cellOf(v, 2, 'time').textContent).toMatch(/09:12:02/);
    menu(v, head(v, 'time'), /^Remove time anchors/);
    expect(v.getState().anchors ?? []).toEqual([]);
  });

  it('long lines from the column list: wrap, scroll horizontally, cut off', async () => {
    const v = await viewer();
    menu(v, el(v, 'hdr'), 'Long lines', 'Wrap (up to 3 lines)');
    expect(q(v, '.root').classList.contains('wrap')).toBe(true);
    actions(v, 'View', 'Long lines', 'Scroll horizontally');
    expect(q(v, '.root').classList.contains('wrap')).toBe(false);
    expect(q(v, '.root').classList.contains('hscroll')).toBe(true);
    actions(v, 'View', 'Long lines', 'Cut off with …');
    expect(q(v, '.root').classList.contains('hscroll')).toBe(false);
  });

  it('double-click on the header opens the column menu; on a separator resets the width', async () => {
    const v = await viewer();
    v.setState({ colWidths: { host: 300 } });
    await tick();
    const rz = q(v, `[data-k="hdr"] .rz[data-rz="${v.columns().findIndex((c: any) => c.field === 'host')}"]`);
    rz.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(v.getState().colWidths.host).toBeUndefined();
    head(v, 'msg').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(labels(v)).toContain('Show all columns');
  });

  it('drag a separator to resize, a header to reorder', async () => {
    const v = await viewer();
    const i = v.columns().findIndex((c: any) => c.field === 'host');
    const rz = q(v, `[data-k="hdr"] .rz[data-rz="${i}"]`);
    rz.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100 }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 180 }));
    window.dispatchEvent(new MouseEvent('mouseup', {}));
    expect(v.getState().colWidths.host).toBeGreaterThanOrEqual(80);
    const dt = { setData() {}, getData() { return ''; } };
    const ev = (type: string, target: Element) => { const e = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(e, 'dataTransfer', { value: dt }); target.dispatchEvent(e); };
    ev('dragstart', head(v, 'msg'));
    ev('dragover', head(v, 'host'));
    expect(head(v, 'host').classList.contains('dragover')).toBe(true);
    ev('drop', head(v, 'host'));
    expect(fields(v).indexOf('msg')).toBe(fields(v).indexOf('host') - 1);
    ev('dragend', el(v, 'hdr'));
  });
});

describe('saved views', () => {
  it('save the current view, apply it, copy as JSON, delete it, reset to defaults', async () => {
    const v = await viewer(LOG, { ...CONFIG, views: [{ name: 'Errors', query: 'level:error' }] });
    actions(v, 'View', 'Saved views', 'Errors');
    expect(new Set(v.result.view.map((e: any) => e.fields.level))).toEqual(new Set(['ERROR']));
    v.setSearch('');
    menu(v, q(v, 'li[data-f="host"][data-v="gw-02"]'), 'Show only this');
    actions(v, 'View', 'Saved views', 'Save current view…');
    await answer(v, 'gw-02 only');
    expect(v.getState().views.map((x: any) => x.name)).toEqual(['gw-02 only']);
    actions(v, 'View', 'Saved views', 'Reset to defaults');
    expect(v.result.view.length).toBe(LOG.length);
    actions(v, 'View', 'Saved views', 'gw-02 only');
    expect(new Set(v.result.view.map((e: any) => e.fields.host))).toEqual(new Set(['gw-02']));
    actions(v, 'View', 'Saved views', 'Copy views as JSON');
    await tick();
    expect(toast(v)).toMatch(/cop/i);
    actions(v, 'View', 'Saved views', 'Delete a saved view…');
    pick(v, 'Delete “gw-02 only”');
    expect(v.getState().views).toBeUndefined();
  });

  it('the chips menu offers Save as view…', async () => {
    const v = await viewer();
    menu(v, q(v, 'li[data-f="host"][data-v="gw-02"]'), 'Exclude this');
    menu(v, el(v, 'chips'), 'Save as view…');
    expect(labels(v)).toContain('Save current view…');
  });
});

describe('⋯ menu', () => {
  it('Copy & quick export', async () => {
    const v = await viewer();
    const got: any[] = [];
    v.addEventListener('logbuch:export', (e: CustomEvent) => got.push(e.detail));
    row(v, 1).dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    actions(v, 'Copy & quick export', /^Copy selected lines/);
    actions(v, 'Copy & quick export', /^Copy visible lines \(/);
    actions(v, 'Copy & quick export', 'Copy visible lines as shown');
    for (const l of ['Export visible lines (.log)', 'Export visible as shown (.tsv)', 'Export visible as JSON', /^Export selected lines/, 'Export whole log (.log)', 'Notes & bookmarks summary (.md)']) actions(v, 'Copy & quick export', l);
    await tick();
    expect(got.length).toBe(6);
    actions(v, 'Export…');
    expect(q(v, '.dialog [data-save]')).not.toBeNull();
  });

  it('Go to: top, end, line or time, next error / warning / match / hit / bookmark', async () => {
    const v = await viewer(LOG, { ...CONFIG, watches: [{ name: 'timeouts', regex: 'timed out' }] });
    v.setState({ bookmarks: [6] });
    v.setSearch('broker');
    await tick();
    actions(v, 'Go to', 'Next error');
    expect(v.store.entries.find((e: any) => e.id === v.selected).fields.level).toBe('ERROR');
    actions(v, 'Go to', 'Next warning');
    actions(v, 'Go to', 'Next match');
    expect(selMsg(v)).toBe('[mqtt] connected to broker');
    actions(v, 'Go to', /^Next hit of/);
    expect(selMsg(v)).toBe('connect to upstream timed out');
    actions(v, 'Go to', 'Next bookmark');
    expect(v.store.entries.find((e: any) => e.id === v.selected).line).toBe(6);
    actions(v, 'Go to', 'Previous bookmark');
    actions(v, 'Go to', 'Top');
    expect(v.following).toBe(false);
    actions(v, 'Go to', 'End and follow');
    expect(v.following).toBe(true);
    actions(v, 'Go to', 'Line or time…');
    expect(dlgTitle(v)).toBe('Go to line or time');
    await answer(v, '4');
    expect(v.store.entries.find((e: any) => e.id === v.selected).line).toBe(3);
  });

  it('Search & filters: context lines, collapse repeats, clear / reset', async () => {
    const v = await viewer([...LOG, LOG[1], LOG[1], LOG[1]]);
    v.setSearch('timed out', { onlyMatches: true });
    actions(v, 'Search & filters', 'Context lines around hits', '±2 lines around every hit');
    expect(v.result.view.length).toBe(5);
    actions(v, 'Search & filters', 'Clear filters');
    actions(v, 'Search & filters', 'Reset filters to defaults');
    v.setSearch('');
    actions(v, 'Search & filters', 'Collapse repeated lines (× n)');
    expect(v.result.view.length).toBeLessThan(LOG.length + 3);
    // a run unfolds with a click on its × n
    const rep = q(v, '[data-rep]');
    expect(rep).not.toBeNull();
    rep.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(v.result.view.length).toBe(LOG.length + 3);
    actions(v, 'View', 'Collapse repeated lines (× n)');
    expect(v.getState().collapseRepeats).toBeUndefined();
  });

  it('clear bookmarks, time anchors and colour marks; the help', async () => {
    const v = await viewer();
    v.setState({ bookmarks: [1], marks: [{ field: 'host', value: 'gw-01', color: 'red' }] });
    await tick();
    menu(v, cellOf(v, 2, 'msg'), 'More for this line', 'Set time anchor');
    actions(v, /^Clear bookmarks and notes/);
    actions(v, 'Clear time anchors');
    actions(v, /^Clear color marks/);
    const st = v.getState();
    expect([st.bookmarks, st.anchors ?? [], st.marks]).toEqual([[], [], undefined]);
    actions(v, 'Keyboard shortcuts');
    expect(sr(v).querySelector('.dialog')).not.toBeNull();
  });

  it('Analyse ▸ Format studio opens the studio with the unparsed lines', async () => {
    const v = await viewer([...LOG, 'foo bar', 'baz qux']);
    actions(v, 'Analyse', 'Format studio…');
    expect(dlgTitle(v)).toMatch(/format/i);
    expect(q<HTMLTextAreaElement>(v, '.dialog textarea').value).toContain('foo bar');
  });
});

describe('View menu', () => {
  it('time zone: UTC, local, another zone (valid and unknown)', async () => {
    const v = await viewer();
    actions(v, 'View', 'Time zone', 'UTC');
    expect(v.getState().timeZone).toBe('utc');
    actions(v, 'View', 'Time zone', 'Other zone…');
    await answer(v, 'Europe/Berlin');
    expect(v.getState().timeZone).toBe('Europe/Berlin');
    expect(cellOf(v, 0, 'time').textContent).toContain('10:12:00');
    actions(v, 'View', 'Time zone', 'Other zone…');
    await answer(v, 'Mars/Olympus');
    expect(toast(v)).toContain('Mars/Olympus');
    expect(v.getState().timeZone).toBe('Europe/Berlin');
  });

  it('panels: details, sidebar side, timeline, charts folded', async () => {
    const v = await viewer(LOG, { ...CONFIG, metrics: [{ name: 'temp', regex: 'temperature=(\\d+)' }] });
    actions(v, 'View', 'Line details');
    expect(v.detail).toBe('none');
    actions(v, 'View', 'Filters sidebar');
    expect(q(v, '.root').classList.contains('side-hidden')).toBe(true);
    actions(v, 'View', 'Sidebar on the right');
    expect(q(v, '.root').classList.contains('side-right')).toBe(true);
    actions(v, 'View', 'Timeline');
    expect(v.getState().timeline).toBe(false);
    actions(v, 'View', 'Charts and state lanes', 'Folded into one line');
    actions(v, 'View', 'Charts and state lanes', 'Show charts');
    expect(v.showCharts).toBe(false);
    actions(v, 'View', 'Go to line or time…');
    expect(dlgTitle(v)).toBe('Go to line or time');
  });

  it('the follow button menu', async () => {
    const v = await viewer();
    const b = el(v, 'followBtn');
    rightClick(b);
    expect(labels(v)).toEqual(expect.arrayContaining(['Follow the end of the log', 'Go to top']));
    pick(v, 'Go to top');
    expect(v.following).toBe(false);
  });
});

describe('the time line and the charts area', () => {
  it('timeline menu: jump, focus a slice, zoom in / out / reset, show timeline', async () => {
    const v = await viewer();
    const tl = v.timeline.el as HTMLElement;
    const items = v.timelineMenu(10);
    expect(flatLabels(items)).toEqual(expect.arrayContaining(['Show timeline']));
    rightClick(tl);
    expect(labels(v)).toContain('Show timeline');
    // use a time inside the log
    const at = (v.fullRange.min + v.fullRange.max) / 2;
    v.zoomBy(0.5, at);
    await tick(40);
    expect(v.zoom).not.toBeNull();
    v.closeMenu();
    v.openMenu(v.panelsMenu(), { x: 10, y: 10 });
    pick(v, 'Show everything (reset zoom)');
    await tick(40);
    expect(v.zoom).toBeNull();
    v.openMenu(v.panelsMenu(), { x: 10, y: 10 });
    pick(v, 'Zoom in');
    await tick(40);
    expect(v.zoom).not.toBeNull();
    v.openMenu(v.zoomItems(at), { x: 10, y: 10 });
    pick(v, 'Zoom out');
    await tick(40);
    v.setTimeRange(v.fullRange.min, at);
    const mode = v.timeMode;
    v.openMenu(v.zoomItems(), { x: 10, y: 10 });
    pick(v, /lines outside/);
    expect(v.timeMode).not.toBe(mode);
  });

  it('chart and state lane panel menus: jump, edit, copy, save to config, hide / remove', async () => {
    const T = Array.from({ length: 4 }, (_, i) => `I I gw-01 0x20 2026-11-13T09:12:0${i}.000Z <p> a.c:1 | temperature=2${i} state=${i < 2 ? 'IDLE' : 'BUSY'}`);
    const v = await viewer(T, { ...CONFIG, metrics: [{ name: 'temp', regex: 'temperature=(\\d+)' }], stateMachines: [{ name: 'st', regex: 'state=(\\w+)', transitions: ['BUSY->IDLE'] }] }, { 'config-save': 'logbuch.config.json' });
    const saved: any[] = [];
    v.addEventListener('logbuch:save-config', (e: CustomEvent) => saved.push(e.detail));
    const t = v.fullRange.min + 1000;
    const nearest = v.store.entries[1].id;
    v.openMenu(v.chartPanelMenu({ name: 'temp', metrics: ['temp'], t, nearest }), { x: 10, y: 10 });
    pick(v, 'Jump to the nearest line');
    expect(v.selected).toBe(nearest);
    v.openMenu(v.chartPanelMenu({ name: 'temp', metrics: ['temp'], t, nearest }), { x: 10, y: 10 });
    pick(v, 'Save to logbuch.config.json');
    expect(saved[0]).toMatchObject({ kind: 'metrics', item: { name: 'temp' } });
    v.openMenu(v.chartPanelMenu({ name: 'temp', metrics: ['temp'], t, nearest }), { x: 10, y: 10 });
    pick(v, 'Edit (as your own copy)…');
    expect(dlgTitle(v)).toContain('temp');
    v.dialogs.dismiss();
    v.openMenu(v.chartPanelMenu({ name: 'temp', metrics: ['temp'], t, nearest }), { x: 10, y: 10 });
    pick(v, 'Hide chart');
    expect(v.metrics()).toEqual([]);
    v.openMenu(v.machinePanelMenu({ name: 'st', violations: 1, t, key: null, state: 'IDLE', nearest }), { x: 10, y: 10 });
    expect(labels(v)).toEqual(expect.arrayContaining(['Jump to where this state began', 'Next unexpected transition (1)', 'Copy as JSON', 'Save to logbuch.config.json']));
    pick(v, 'Next unexpected transition (1)');
    v.openMenu(v.machinePanelMenu({ name: 'st', violations: 0, t, key: null, state: 'IDLE', nearest }), { x: 10, y: 10 });
    pick(v, 'Save to logbuch.config.json');
    expect(saved[1]).toMatchObject({ kind: 'stateMachines', item: { name: 'st' } });
    v.openMenu(v.machinePanelMenu({ name: 'st', violations: 0, t, key: null, state: 'IDLE', nearest }), { x: 10, y: 10 });
    pick(v, 'Hide state machine');
    expect(v.machines()).toEqual([]);
  });

  it('the zoom bar buttons and the panels resizer', async () => {
    const v = await viewer(LOG, { ...CONFIG, metrics: [{ name: 'temp', regex: 'temperature=(\\d+)' }] });
    const press = (z: string) => q(v, `[data-k="zoombar"] [data-z="${z}"]`).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    press('in');
    await tick(40);
    expect(v.zoom).not.toBeNull();
    press('out');
    press('reset');
    await tick(40);
    expect(v.zoom).toBeNull();
    const rz = el(v, 'panelsRz');
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(v.panelsHeight).toBeDefined();
    rz.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(v.panelsHeight).toBeUndefined();
    rz.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    v.openMenu(v.panelsMenu(), { x: 10, y: 10 });
    pick(v, 'Automatic height');
    expect(v.panelsHeight).toBeUndefined();
    const dock = el(v, 'dockRz');
    dock.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(v.dockHeight).not.toBe(220);
    dock.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(v.dockHeight).toBe(220);
  });
});

describe('repeated lines and runs', () => {
  it('setCollapseRepeats folds runs into one row; the run expands and collapses', async () => {
    const v = await viewer([LOG[0], LOG[1], LOG[1], LOG[1], LOG[2]]);
    v.setCollapseRepeats(true);
    expect(msgs(v).length).toBe(3);
    const id = v.result.view[1].id;
    v.toggleRun(id);
    expect(msgs(v).length).toBe(5);
    v.toggleRun(id);
    expect(msgs(v).length).toBe(3);
  });
});
