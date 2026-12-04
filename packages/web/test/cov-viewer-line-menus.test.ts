// @vitest-environment happy-dom
// The line context menu (values, message, unparsed lines, time windows, clocks, export) and the line details menus.
import { describe, expect, it } from 'vitest';
import { CONFIG, LOG, answer, cellOf, dlgTitle, el, labels, menu, msgs, pick, q, rightClick, row, selMsg, sr, tick, toast, viewer, type V } from './cov-viewer-helpers';

const selLine = (v: V) => v.store.entries.find((e: any) => e.id === v.selected)?.line;

describe('line menu: a value', () => {
  it('filter by / exclude the clicked value', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 2, 'host'), 'Filter by this value');
    expect(new Set(v.result.view.map((e: any) => e.fields.host))).toEqual(new Set(['gw-02']));
    v.clearFilters(true);
    menu(v, cellOf(v, 2, 'host'), 'Exclude this value');
    expect(v.result.view.every((e: any) => e.fields.host !== 'gw-02')).toBe(true);
  });

  it('More for this value: search, copy shown text, mark with a colour, remove the mark', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 0, 'app'), 'More for this value', 'Search for this value');
    expect(v.search.query).toBe('0x21');
    menu(v, cellOf(v, 0, 'app'), 'More for this value', 'Search only for this value');
    expect(v.search.query).toBe('0x21');
    menu(v, cellOf(v, 0, 'app'), 'More for this value', 'Copy shown text');
    await tick();
    expect(toast(v)).toMatch(/copied/i);
    menu(v, cellOf(v, 0, 'host'), 'More for this value', 'Mark lines with this value', /red/i);
    expect(v.getState().marks).toEqual([{ field: 'host', value: 'gw-01', color: 'red' }]);
    menu(v, cellOf(v, 0, 'host'), 'More for this value', 'Mark lines with this value', /Remove mark/i);
    expect(v.getState().marks ?? []).toEqual([]);
  });

  it('a numeric value offers a chart over time', async () => {
    const v = await viewer(['2026-01-01T00:00:00Z INFO 12 ms', '2026-01-01T00:00:01Z INFO 15 ms'], {
      formats: [{ id: 'n', name: 'n', patterns: ['^(?<time>\\S+) (?<level>\\w+) (?<took>\\d+) ms$'] }],
      columns: [{ field: 'time', render: 'time' }, { field: 'level', render: 'badge' }, { field: 'took', label: 'Took' }],
    });
    menu(v, cellOf(v, 0, 'took'), 'More for this value', /^Chart Took over time/);
    expect(dlgTitle(v)).toMatch(/chart/i);
    expect(q<HTMLInputElement>(v, '.dialog [data-f="regex"]').value).toContain('\\d+');
  });

  it('the location column opens the source', async () => {
    const v = await viewer(LOG, { ...CONFIG, columns: [...CONFIG.columns, { field: 'file', label: 'Where', render: 'location' }] });
    const got: any[] = [];
    v.addEventListener('logbuch:open-source', (e: CustomEvent) => got.push(e.detail));
    menu(v, cellOf(v, 0, 'file'), 'Open source location');
    expect(got[0]).toMatchObject({ file: 'src/mqtt/client.c', line: 10 });
  });
});

describe('line menu: the message', () => {
  it('Show only / hide similar messages (by pattern)', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 0, 'msg'), 'Show only similar messages');
    expect(msgs(v)).toEqual(['[mqtt] connected to broker', '[mqtt] connected to broker']);
    v.clearFilters(true);
    menu(v, cellOf(v, 0, 'msg'), 'Hide similar messages');
    expect(msgs(v)).not.toContain('[mqtt] connected to broker');
  });

  it('More for this message: hide exactly, search, copy', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 1, 'msg'), 'More for this message', 'Hide lines with exactly this message');
    expect(msgs(v)).not.toContain('i2c bus 1 addr 0x77 nack');
    v.clearFilters(true);
    menu(v, cellOf(v, 2, 'msg'), 'More for this message', 'Search for this message');
    expect(v.search.query).toBe('"peer reset connection, retry 1/5"');
    menu(v, cellOf(v, 2, 'msg'), 'More for this message', 'Copy message');
    await tick();
    expect(toast(v)).toMatch(/copied/i);
  });
});

describe('line menu: unparsed lines', () => {
  it('hide lines like this; create a format from this line opens the studio', async () => {
    const v = await viewer([...LOG, 'garbage that matches nothing']);
    const i = v.result.view.findIndex((e: any) => e.unparsed);
    menu(v, row(v, i), 'Create a format from this line…');
    expect(dlgTitle(v)).toMatch(/format/i);
    v.dialogs.dismiss();
    menu(v, row(v, i), 'Hide lines like this');
    expect(v.result.view.some((e: any) => e.unparsed)).toBe(false);
  });
});

describe('line menu: line actions', () => {
  it('Copy as shown / as JSON', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 0, 'msg'), 'Copy as', 'Copy line as shown');
    await tick();
    expect(toast(v)).toMatch(/copied/i);
    menu(v, cellOf(v, 0, 'msg'), 'Copy as', 'Copy line as JSON');
    await tick();
    expect(toast(v)).toMatch(/copied/i);
  });

  it('Hide lines before / after this line', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 2, 'msg'), 'More for this line', 'Hide lines before this');
    expect(v.result.view.length).toBe(LOG.length - 2);
    menu(v, cellOf(v, 3, 'msg'), 'More for this line', 'Hide lines after this');
    expect(v.result.view.map((e: any) => e.line)).toEqual([2, 3, 4, 5]);
  });

  it('a time window around the line hides the rest; Undo brings it back', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 4, 'msg'), 'More for this line', 'Time window around this line', '± 10 seconds');
    expect(v.result.view.length).toBe(LOG.length);
    const wide = ['2026-11-13T09:00:00.000Z', '2026-11-13T09:12:04.000Z', '2026-11-13T09:40:00.000Z'].map((t, i) => `I I gw-01 0x21 ${t} <a> f.c:1 | line ${i}`);
    await v.load(wide);
    await tick();
    menu(v, cellOf(v, 1, 'msg'), 'More for this line', 'Time window around this line', '± 1 minute');
    expect(msgs(v)).toEqual(['line 1']);
    expect(toast(v)).toMatch(/line 2/);
    q(v, '[data-k="toast"] [data-undo]').click();
    expect(msgs(v).length).toBe(3);
    menu(v, cellOf(v, 1, 'msg'), 'More for this line', 'Time window around this line', '± 30 minutes');
    expect(msgs(v)).toEqual(['line 0', 'line 1', 'line 2']);
    menu(v, cellOf(v, 1, 'msg'), 'More for this line', 'Time window around this line', '± 5 minutes');
    expect(msgs(v)).toEqual(['line 1']);
  });

  it('Set / remove a time anchor', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 2, 'msg'), 'More for this line', 'Set time anchor');
    expect(v.getState().anchors).toEqual([2]);
    menu(v, cellOf(v, 2, 'msg'), 'More for this line', 'Remove time anchor');
    expect(v.getState().anchors ?? []).toEqual([]);
  });

  it('Add note… asks for the text; the note shows in the details and can be removed', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 3, 'msg'), 'Add note…');
    await answer(v, 'broker went away');
    expect(v.getState().bookmarks).toEqual([{ line: 3, note: 'broker went away' }]);
    menu(v, cellOf(v, 3, 'msg'), 'More for this line', 'Remove note');
    expect(v.getState().bookmarks).toEqual([3]);
  });

  it('Export / save submenu exports visible, shown, JSON, selected and the whole log', async () => {
    const v = await viewer();
    const got: any[] = [];
    v.addEventListener('logbuch:export', (e: CustomEvent) => got.push(e.detail));
    for (const label of ['Save whole log (.log)', 'Save visible lines (.log)', 'Save visible as shown (.tsv)', 'Save visible as JSON', /^Save selected lines/]) {
      menu(v, cellOf(v, 0, 'msg'), 'Export / save', label);
    }
    expect(got.map((d) => d.filename.split('.').pop())).toEqual(['log', 'log', 'tsv', 'json', 'log']);
    expect(got[4].lines).toBe(1);
    menu(v, cellOf(v, 0, 'msg'), 'Export / save', 'Export… (format, lines, redaction)');
    expect(q(v, '.dialog [data-save]')).not.toBeNull();
  });

  it('Report (.md) from the menu exports Markdown with the bookmarks', async () => {
    const v = await viewer();
    v.setState({ bookmarks: [{ line: 3, color: 'red', note: 'look here' }] });
    await tick();
    const got: any[] = [];
    v.addEventListener('logbuch:export', (e: CustomEvent) => got.push(e.detail));
    menu(v, cellOf(v, 0, 'msg'), 'Export / save', 'Report: notes & bookmarks (.md)');
    await tick();
    expect(got[0].mime).toBe('text/markdown');
    expect(got[0].content).toContain('look here');
  });

  it('Show this line in context clears the filters around it', async () => {
    const v = await viewer();
    menu(v, q(v, 'li[data-f="level"][data-v="ERROR"]'), 'Show only this');
    menu(v, cellOf(v, 0, 'msg'), 'Show this line in context');
    expect(v.result.view.length).toBe(LOG.length);
    expect(selMsg(v)).toBe('[mqtt] disconnected: keepalive timeout');
  });
});

describe('line menu: clocks of several sources', () => {
  const A = ['I I gw-01 0x21 2026-11-13T09:12:00.000Z <a> f.c:1 | a one', 'I I gw-01 0x21 2026-11-13T09:12:10.000Z <a> f.c:1 | a two'];
  const B = ['I I gw-02 0x21 2026-11-13T09:12:05.000Z <b> f.c:1 | b one', 'I I gw-02 0x21 2026-11-13T09:12:20.000Z <b> f.c:1 | b two'];
  async function two(): Promise<V> {
    const v = await viewer([]);
    v.loadSources([{ name: 'a.log', text: A.join('\n') }, { name: 'b.log', text: B.join('\n') }]);
    await tick();
    return v;
  }
  const idx = (v: V, m: string) => v.result.view.findIndex((e: any) => e.fields.msg === m);

  it('align a source with the line selected before; reset the offset', async () => {
    const v = await two();
    row(v, idx(v, 'a two')).dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    menu(v, cellOf(v, idx(v, 'b two'), 'msg'), 'More for this line', 'Clock of this source', /^Align b\.log here/);
    expect(v.store.timeOffset('b.log')).toBe(-10_000);
    expect(toast(v)).toMatch(/b\.log/);
    menu(v, cellOf(v, idx(v, 'b two'), 'msg'), 'More for this line', 'Clock of this source', 'Reset offset');
    expect(v.store.timeOffset('b.log')).toBe(0);
  });

  it('set an offset by hand; an invalid one is rejected; the status bar clock item resets it', async () => {
    const v = await two();
    menu(v, cellOf(v, idx(v, 'a one'), 'msg'), 'More for this line', 'Clock of this source', /^Set time offset of a\.log/);
    await answer(v, '+2s');
    expect(v.store.timeOffset('a.log')).toBe(2000);
    menu(v, cellOf(v, idx(v, 'a one'), 'msg'), 'More for this line', 'Clock of this source', /^Set time offset of a\.log/);
    await answer(v, 'soon');
    expect(toast(v)).toMatch(/soon/);
    expect(v.store.timeOffset('a.log')).toBe(2000);
    const off = q(v, '[data-k="status"] [data-toff="a.log"]');
    expect(off).not.toBeNull();
    menu(v, off, 'Reset offset');
    expect(v.store.timeOffset('a.log')).toBe(0);
    menu(v, q(v, '[data-k="status"] [data-toff]') ?? el(v, 'status'));
  });
});

describe('line details menus', () => {
  async function withDetail(lines: string[] = LOG, config: object = CONFIG, i = 3): Promise<V> {
    const v = await viewer(lines, config);
    row(v, i).dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    await tick();
    return v;
  }

  it('a field row: filter, copy field name; a hidden column can be shown from here', async () => {
    const v = await withDetail(LOG, { ...CONFIG, columns: [...CONFIG.columns, { field: 'thread', label: 'Thread', visible: false }] });
    const tr = (f: string) => q(v, `[data-k="detail"] tr[data-df="${f}"]`);
    expect(tr('thread')).not.toBeNull();
    menu(v, tr('thread'), 'Copy field name');
    await tick();
    expect(toast(v)).toMatch(/copied/i);
    menu(v, tr('thread'), /^Show column/);
    expect(v.columns().map((c: any) => c.field)).toContain('thread');
    menu(v, tr('host'), 'Filter by this value');
    expect(new Set(v.result.view.map((e: any) => e.fields.host))).toEqual(new Set(['gw-02']));
  });

  it('the file row opens the source; the line items show it in the table and copy it', async () => {
    const v = await withDetail();
    const got: any[] = [];
    v.addEventListener('logbuch:open-source', (e: CustomEvent) => got.push(e.detail));
    menu(v, q(v, '[data-k="detail"] tr[data-df="file"]'), 'Open source location');
    expect(got[0].file).toBe('src/mqtt/client.c');
    menu(v, q(v, '[data-k="detail"] tr[data-df="host"]'), 'Show in the table');
    expect(selLine(v)).toBe(3);
    menu(v, q(v, '[data-k="detail"] tr[data-df="host"]'), 'Copy raw line');
    menu(v, q(v, '[data-k="detail"] tr[data-df="host"]'), 'Copy as JSON');
    menu(v, q(v, '[data-k="detail"] tr[data-df="host"]'), 'Bookmark', /green/i);
    expect(v.getState().bookmarks).toEqual([{ line: 3, color: 'green' }]);
  });

  it('the dock header: collapse, default height, hide line details', async () => {
    const v = await withDetail();
    const head = q(v, '.dock-head');
    menu(v, head, 'Collapse');
    expect(el(v, 'dock').classList.contains('collapsed')).toBe(true);
    menu(v, head, 'Expand');
    expect(el(v, 'dock').classList.contains('collapsed')).toBe(false);
    rightClick(head);
    expect(labels(v)).toContain('Default height');
    pick(v, 'Hide line details');
    expect(v.detail).toBe('none');
  });

  it('a note in the details: edit, copy, remove', async () => {
    const v = await withDetail();
    const e = v.store.entries[3];
    v.setNote(e, 'first note');
    await tick();
    const box = q(v, '[data-k="detail"] .notebox');
    expect(box).not.toBeNull();
    menu(v, box, 'Edit note…');
    await answer(v, 'second note');
    expect(v.notes.get(e.id)).toBe('second note');
    menu(v, q(v, '[data-k="detail"] .notebox'), 'Copy note');
    menu(v, q(v, '[data-k="detail"] .notebox'), 'Remove note');
    expect(v.notes.has(e.id)).toBe(false);
  });

  it('a JSON line: copy a path, copy a subtree, filter by a leaf field, expand all', async () => {
    const lines = ['{"time":"2026-01-01T00:00:00Z","level":"info","msg":"hello","ctx":{"user":"ann","tags":{"a":1}}}', '{"time":"2026-01-01T00:00:01Z","level":"warn","msg":"bye","ctx":{"user":"bob","tags":{"a":2}}}'];
    const v = await withDetail(lines, {}, 0);
    const node = (p: string) => q(v, `[data-k="detail"] [data-jp="${p}"]`);
    rightClick(node('ctx'));
    expect(labels(v)).toEqual(expect.arrayContaining(['Copy path', 'Copy subtree as JSON']));
    pick(v, 'Copy subtree as JSON');
    await tick();
    expect(toast(v)).toMatch(/copied/i);
    const details = node('ctx').closest('details')!;
    menu(v, node('ctx'), 'Expand all below');
    expect(details.open).toBe(true);
    expect([...details.querySelectorAll('details')].every((d) => d.open)).toBe(true);
    menu(v, node('ctx'), 'Collapse');
    expect(details.open).toBe(false);
    menu(v, node('ctx.user'), 'Copy path');
    menu(v, node('ctx.user'), 'Search for this value');
    expect(v.search.query).toBe('ann');
  });

  it('the empty details panel menu still offers the dock items', async () => {
    const v = await viewer();
    rightClick(q(v, '[data-k="detail"] .empty'));
    expect(labels(v)).toEqual(expect.arrayContaining(['Hide line details']));
  });
});

describe('table area menu', () => {
  it('Select all visible lines, Go to end and follow, More actions', async () => {
    const v = await viewer();
    const blank = el(v, 'scroller');
    menu(v, blank, 'Select all visible lines');
    expect(v.selection.size).toBe(LOG.length);
    menu(v, blank, 'Go to end and follow');
    expect(v.following).toBe(true);
    rightClick(blank);
    pick(v, /^More actions/);
    expect(labels(v, 1)).toEqual(expect.arrayContaining(['Export…']));
  });

  it('an empty viewer says no log is loaded and offers to open files', async () => {
    const v = await viewer([]);
    const picks: Event[] = [];
    v.addEventListener('logbuch:pick-files', (e: Event) => { picks.push(e); e.preventDefault(); });
    menu(v, el(v, 'scroller'), 'Open log files…');
    expect(picks.length).toBe(1);
  });
});

describe('selected text', () => {
  it('a selection in a row puts selection items first', async () => {
    const v = await viewer();
    const orig = sr(v).getSelection;
    (sr(v) as any).getSelection = () => ({ toString: () => 'keepalive' });
    try {
      rightClick(cellOf(v, 3, 'msg'));
      expect(labels(v)[0]).toBe('Copy selection');
      pick(v, 'More for the selection', 'Show only lines containing selection');
      expect(msgs(v)).toEqual(['[mqtt] disconnected: keepalive timeout']);
      rightClick(el(v, 'status'));
      rightClick(el(v, 'scroller'));
      expect(labels(v)).toContain('Search for selection');
    } finally { (sr(v) as any).getSelection = orig; }
  });
});
