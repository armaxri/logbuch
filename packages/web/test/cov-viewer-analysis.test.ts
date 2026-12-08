// @vitest-environment happy-dom
// Analyse: span analysis, comparing logs, notes summary and interactive page, watches (notifications, heartbeats), charts and state machines.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, LOG, actions, answer, cellOf, dlgOpen, dlgTitle, el, labels, menu, msgs, pick, q, rightClick, row, selMsg, sr, tick, toast, viewer, type V } from './cov-viewer-helpers';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const press = (b: Element) => b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));

const JOBS = [
  '2026-01-01T00:00:00.000Z INFO job=a start',
  '2026-01-01T00:00:01.000Z INFO job=b start',
  '2026-01-01T00:00:03.000Z INFO job=a done',
  '2026-01-01T00:00:09.000Z INFO job=b done',
  '2026-01-01T00:00:10.000Z INFO job=c start',
  '2026-01-01T00:00:10.500Z INFO boot begin',
  '2026-01-01T00:00:11.000Z INFO boot end',
];
const JOB_CONFIG = {
  formats: [{ id: 'j', name: 'Jobs', patterns: ['^(?<time>\\S+) (?<level>\\w+) (?:job=(?<job>\\w+) )?(?<msg>.*)$'] }],
  facets: [{ field: 'level' }, { field: 'span', label: 'Span' }],
  spans: [{ name: 'job', key: 'job', start: { regex: '^start$' }, end: { regex: '^done$' } }, { name: 'boot', start: { regex: 'begin' }, end: { regex: 'end' } }],
};

describe('span analysis', () => {
  it('shows count and the slowest instances; tabs, scope and “only end lines”', async () => {
    const v = await viewer(JOBS, JOB_CONFIG);
    actions(v, 'Analyse', 'Span analysis…');
    expect(dlgTitle(v)).toMatch(/span/i);
    const body = () => q(v, '.dialog .body');
    expect(body().querySelectorAll('tr[data-end]').length).toBe(2);
    expect(body().querySelectorAll('tr[data-open]').length).toBe(1); // job c never ended
    expect(body().textContent).toMatch(/8(\.0)?\s?s/); // b took 8 s
    // the other tab
    (body().querySelector('[data-span="boot"]') as HTMLElement).click();
    expect(body().querySelector('[data-span="boot"]')!.classList.contains('on')).toBe(true);
    // scope: all lines
    (body().querySelector('[data-scope="all"]') as HTMLElement).click();
    expect(body().querySelector('[data-scope="all"]')!.getAttribute('aria-pressed')).toBe('true');
    (body().querySelector('[data-only]') as HTMLElement).click();
    expect(dlgOpen(v)).toBe(false);
    expect(msgs(v)).toEqual(['boot end']);
  });

  it('a click on a slow instance jumps to its end or start line; an open one to its start', async () => {
    const v = await viewer(JOBS, JOB_CONFIG);
    v.showSpans('job');
    (q(v, '.dialog tr[data-end] button[data-end]') as HTMLElement).click();
    expect(selMsg(v)).toBe('done');
    expect(v.store.entries.find((e: any) => e.id === v.selected).fields.job).toBe('b');
    v.showSpans('job');
    (q(v, '.dialog button[data-start]') as HTMLElement).click();
    expect(v.store.entries.find((e: any) => e.id === v.selected).fields.job).toBe('b');
    expect(selMsg(v)).toBe('start');
    v.showSpans();
    (q(v, '.dialog tr[data-open]') as HTMLElement).click();
    expect(v.store.entries.find((e: any) => e.id === v.selected).fields.job).toBe('c');
  });

  it('the span facet and the duration column lead to the analysis; without spans a toast says so', async () => {
    const v = await viewer(JOBS, JOB_CONFIG);
    const li = q(v, 'li[data-f="span"][data-v="boot"]');
    expect(li).not.toBeNull();
    menu(v, li, /^Span analysis “boot”/);
    expect(q(v, '.dialog [data-span="boot"]')!.classList.contains('on')).toBe(true);
    v.dialogs.dismiss();
    menu(v, q(v, '.hd[data-sec="facet:span"]'), 'Span analysis…');
    expect(dlgTitle(v)).toMatch(/span/i);
    const plain = await viewer();
    plain.showSpans();
    expect(toast(plain)).toMatch(/span/i);
  });
});

describe('compare with another log', () => {
  const OTHER = [LOG[0], LOG[1], LOG[1], 'I I gw-09 0x21 2026-11-13T09:12:09.000Z <x> a.c:1 | brand new problem here'];

  it('compareWith shows new / gone patterns; tabs filter; a row shows only that pattern', async () => {
    const v = await viewer();
    const diff = await v.compareWith(OTHER, 'yesterday.log');
    expect(diff.some((d: any) => d.status === 'new')).toBe(true);
    expect(dlgTitle(v)).toContain('yesterday.log');
    const tabs = () => [...sr(v).querySelectorAll<HTMLElement>('.dialog [data-st]')];
    expect(tabs().find((b) => b.classList.contains('on'))!.dataset.st).toBe('new');
    tabs().find((b) => b.dataset.st === 'all')!.click();
    expect(sr(v).querySelectorAll('.dialog tr[data-i]').length).toBe(diff.length);
    // a pattern only in the other log cannot be shown here
    tabs().find((b) => b.dataset.st === 'gone')!.click();
    q(v, '.dialog tr[data-i]').click();
    expect(toast(v)).toMatch(/other/i);
    tabs().find((b) => b.dataset.st === 'new')!.click();
    q(v, '.dialog tr[data-i]').click();
    expect(dlgOpen(v)).toBe(false);
    expect(v.getState().included.pattern).toBeDefined();
    // reopen from the ⋯ menu
    actions(v, 'Analyse', /^Compare results \(yesterday\.log\)/);
    expect(dlgTitle(v)).toContain('yesterday.log');
  });

  it('Compare with another log… asks the host first (logbuch:pick-compare)', async () => {
    const v = await viewer();
    let asked = 0;
    v.addEventListener('logbuch:pick-compare', (e: Event) => { asked++; e.preventDefault(); });
    actions(v, 'Analyse', 'Compare with another log…');
    expect(asked).toBe(1);
  });

  it('without a host handler a file input is used and its file compared', async () => {
    const v = await viewer();
    let input: HTMLInputElement | null = null;
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => { const e = create(tag); if (tag === 'input') { input = e as HTMLInputElement; (e as HTMLInputElement).click = () => {}; } return e; }) as typeof document.createElement);
    actions(v, 'Analyse', 'Compare with another log…');
    expect(input).not.toBeNull();
    const file = new File([OTHER.join('\n')], 'other.log');
    Object.defineProperty(input!, 'files', { value: [file] });
    input!.dispatchEvent(new Event('change'));
    await tick(60);
    expect(dlgTitle(v)).toContain('other.log');
  });
});

describe('notes summary and interactive page', () => {
  it('the Export dialog saves the notes summary (Markdown) with redaction', async () => {
    const v = await viewer();
    v.setState({ bookmarks: [{ line: 4, color: 'red', note: 'call http://example.org/api' }] });
    await tick();
    const got: any[] = [];
    v.addEventListener('logbuch:export', (e: CustomEvent) => got.push(e.detail));
    v.showExportDialog('notes');
    const box = q<HTMLInputElement>(v, '.dialog [data-red]');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(q(v, '.dialog [data-red-prev]').textContent).not.toBe('');
    // edit the rules, then reset them
    const ta = q<HTMLTextAreaElement>(v, '.dialog [data-red-rules]');
    ta.value = 'gw-\\d+ ⇒ NODE';
    ta.dispatchEvent(new Event('input'));
    await tick(200);
    expect(q(v, '.dialog [data-red-prev]').textContent).toMatch(/NODE/);
    q(v, '.dialog [data-red-reset]').click();
    expect(ta.value).not.toContain('NODE');
    q(v, '.dialog [data-save]').click();
    await tick();
    expect(got[0].mime).toBe('text/markdown');
    expect(got[0].format).toBe('notes');
    expect(got[0].filename).toMatch(/^logbuch-notes-.*\.md$/);
    expect(got[0].redacted).toBe(true);
  });

  it('the interactive page fetches the viewer bundle from page-bundle and embeds log and state', async () => {
    const v = await viewer(LOG, CONFIG, { 'page-bundle': 'https://example.test/logbuch.js' });
    v.setState({ bookmarks: [{ line: 2, color: 'blue', note: 'n' }], anchors: [1] });
    await tick();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => 'console.log("bundle")' })));
    const d = await v.exportPage({ title: 'T', redact: false });
    expect(d.mime).toBe('text/html');
    expect(d.format).toBe('page');
    expect(d.filename).toMatch(/^logbuch-page-.*\.html$/);
    expect(d.content).toContain('console.log("bundle")');
    expect(d.content).toContain('peer reset connection');
  });

  it('a failing bundle download is reported in a toast', async () => {
    const v = await viewer(LOG, CONFIG, { 'page-bundle': 'https://example.test/missing.js' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, text: async () => '' })));
    expect(await v.exportPage()).toBeNull();
    expect(toast(v)).toMatch(/404/);
  });

  it('the bookmarks section menu opens the Export dialog with the notes summary chosen', async () => {
    const v = await viewer();
    v.setState({ bookmarks: [1] });
    await tick();
    rightClick(el(v, 'bmarks'));
    pick(v, 'Export notes and bookmarks…');
    expect(q<HTMLSelectElement>(v, '.dialog select[data-x="kind"]').value).toBe('notes');
  });
});

describe('watches', () => {
  const W = { ...CONFIG, watches: [{ name: 'timeouts', regex: 'timed out|timeout' }] };
  const wli = (v: V) => q(v, 'li[data-wi="0"]');

  it('the watch menu: next / previous hit, only, notifications', async () => {
    const v = await viewer(LOG, W);
    menu(v, wli(v), 'Next hit');
    expect(selMsg(v)).toBe('[mqtt] disconnected: keepalive timeout');
    menu(v, wli(v), 'Next hit');
    expect(selMsg(v)).toBe('connect to upstream timed out');
    menu(v, wli(v), 'Previous hit');
    expect(selMsg(v)).toBe('[mqtt] disconnected: keepalive timeout');
    menu(v, wli(v), 'Show only these lines');
    expect(msgs(v)).toEqual(['[mqtt] disconnected: keepalive timeout', 'connect to upstream timed out']);
    menu(v, wli(v), 'Notifications');
    expect(v.notifyOf(v.store.watchStatus()[0])).toBe(true);
  });

  it('a configured watch is hidden (with Undo) and can be shown again from the section menu', async () => {
    const v = await viewer(LOG, W);
    menu(v, wli(v), 'Hide');
    expect(v.store.watchStatus().length).toBe(0);
    expect(toast(v)).toMatch(/timeouts/);
    q(v, '[data-k="toast"] [data-undo]').click();
    expect(v.store.watchStatus().length).toBe(1);
    menu(v, wli(v), 'Hide');
    await tick(150);
    menu(v, el(v, 'watches'), 'Expand section');
    const hid = () => q(v, 'li[data-whid="timeouts"]');
    rightClick(hid());
    expect(labels(v)).toEqual(expect.arrayContaining(['Show again', 'Copy as JSON', 'Add watch…']));
    pick(v, 'Show again');
    expect(v.store.watchStatus().length).toBe(1);
    await tick(150);
    menu(v, wli(v), 'Hide');
    await tick(150);
    press(hid().querySelector('[data-wa="show"]')!);
    expect(v.store.watchStatus().length).toBe(1);
    await tick(150);
    menu(v, wli(v), 'Hide');
    menu(v, el(v, 'watches'), /^Show hidden watches/);
    expect(v.store.watchStatus().length).toBe(1);
  });

  it('add a watch in the editor; edit it; remove it from the ⋯ menu', async () => {
    const v = await viewer();
    v.editWatch();
    const f = (k: string) => q<HTMLInputElement>(v, `.dialog [data-f="${k}"]`);
    f('regex').value = 'mqtt';
    f('regex').dispatchEvent(new Event('input'));
    expect(f('test').textContent).toMatch(/3/);
    f('regex').value = '(';
    f('regex').dispatchEvent(new Event('input'));
    expect(f('test').textContent).not.toBe('');
    q(v, '.dialog [data-save]').click();
    await tick();
    expect(dlgOpen(v)).toBe(true); // invalid pattern: stays open
    f('regex').value = 'mqtt';
    f('name').value = 'broker';
    f('absentFor').value = 'nonsense';
    q(v, '.dialog [data-save]').click();
    await tick();
    expect(f('test').textContent).toMatch(/nonsense/);
    f('absentFor').value = '';
    (q(v, '.dialog [data-color]') as HTMLElement).click();
    q(v, '.dialog [data-save]').click();
    await tick();
    expect(dlgOpen(v)).toBe(false);
    expect(v.store.watchStatus().find((w: any) => w.name === 'broker').count).toBe(3);
    await tick(150); // the sidebar follows with the next refresh
    menu(v, wli(v), 'Edit…');
    f('name').value = 'broker2';
    q(v, '.dialog [data-save]').click();
    await tick();
    expect(v.store.watchStatus().map((w: any) => w.name)).toEqual(['broker2']);
    actions(v, 'Analyse', 'Remove watch “broker2”');
    expect(v.store.watchStatus()).toEqual([]);
    q(v, '[data-k="toast"] [data-undo]').click();
    expect(v.store.watchStatus().map((w: any) => w.name)).toEqual(['broker2']);
  });

  it('“Copy as JSON” in the editor saves and copies; Save to config dispatches logbuch:save-config', async () => {
    const v = await viewer(LOG, CONFIG, { 'config-save': 'logbuch.config.json' });
    const saved: any[] = [];
    v.addEventListener('logbuch:save-config', (e: CustomEvent) => saved.push(e.detail));
    v.editWatch(undefined, { name: 'errs', regex: 'ERROR', field: 'level' });
    q(v, '.dialog [data-then="copy"]').click();
    await tick(80);
    expect(toast(v)).toMatch(/JSON|copy/i);
    v.saveItemToConfig('watches', { name: 'errs', regex: 'ERROR', field: '' });
    expect(saved[0]).toEqual({ kind: 'watches', item: { name: 'errs', regex: 'ERROR' } });
  });

  it('live hits show a notification card; its menu shows only these lines, edits, mutes, closes and shows the line', async () => {
    const v = await viewer([], { ...CONFIG, watches: [{ name: 'timeouts', regex: 'timed out|timeout', notify: true }] });
    const events: any[] = [];
    v.addEventListener('logbuch:watch', (e: CustomEvent) => events.push(e.detail));
    v.appendLines([LOG[5]]);
    await tick();
    const card = () => q(v, '.notice[data-w="timeouts"]');
    expect(card()).not.toBeNull();
    expect(events[0]).toMatchObject({ notify: true, line: LOG[5] });
    rightClick(card());
    expect(labels(v)).toEqual(expect.arrayContaining(['Show this line', 'Edit watch…', 'Turn notifications off', 'Close (snooze 5 minutes)']));
    pick(v, 'Show only these lines');
    expect(v.search.query).toContain('timed out');
    menu(v, card(), 'Edit watch…');
    expect(dlgTitle(v)).toContain('timeouts');
    v.dialogs.dismiss();
    menu(v, card(), 'Close (snooze 5 minutes)');
    expect(card()).toBeNull();
    // snoozed: the next hit shows no card
    v.watchAlertAt.clear();
    v.appendLines([LOG[3]]);
    await tick(150);
    expect(card()).toBeNull();
    v.noticeSnooze.clear(); v.watchAlertAt.clear(); v.setSearch('');
    v.appendLines([LOG[5]]);
    await tick(150);
    expect(card().textContent).toMatch(/×2|timeouts/);
    menu(v, card(), 'Show this line');
    expect(selMsg(v)).toBe('connect to upstream timed out');
    expect(card()).toBeNull();
  });

  it('“Turn notifications off” on a card mutes the watch', async () => {
    const v = await viewer([], { ...CONFIG, watches: [{ name: 'timeouts', regex: 'timed out|timeout', notify: true }] });
    v.appendLines([LOG[5]]);
    await tick();
    menu(v, q(v, '.notice[data-w="timeouts"]'), 'Turn notifications off');
    expect(q(v, '.notice[data-w="timeouts"]')).toBeNull();
    expect(v.notifyOf(v.store.watchStatus()[0])).toBe(false);
    expect(toast(v)).toMatch(/timeouts/);
  });

  // BUG: the card counts hits in `data-n`, and its buttons are found with the selector `[data-n]` – so a click on
  // the card body (“show this line”) is taken for the close button and snoozes the watch for 5 minutes.
  it('clicking the notification body to show the line does not snooze the watch', async () => {
    const v = await viewer([], { ...CONFIG, watches: [{ name: 'timeouts', regex: 'timed out|timeout', notify: true }] });
    v.appendLines([LOG[5]]);
    await tick();
    const nb = q(v, '.notice[data-w="timeouts"] .nb');
    nb.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    nb.click();
    expect(v.noticeSnooze.has('timeouts')).toBe(false);
  });

  it('the status bar watch item has the watch menu', async () => {
    const v = await viewer(LOG, W);
    const item = q(v, '[data-k="status"] [data-wname]');
    menu(v, item, 'Next hit');
    expect(selMsg(v)).toBe('[mqtt] disconnected: keepalive timeout');
  });
});

describe('heartbeat watches', () => {
  it('a missing heartbeat raises a notification and a logbuch:watch event', async () => {
    const v = await viewer([], { ...CONFIG, watches: [{ name: 'beat', regex: 'connected', absentFor: '1s' }] });
    const events: any[] = [];
    v.addEventListener('logbuch:watch', (e: CustomEvent) => events.push(e.detail));
    v.appendLines([LOG[0]]);
    await tick();
    const now = Date.now();
    v.store.now = () => now + 5000;
    v.checkAbsence();
    expect(events.some((e) => e.absent)).toBe(true);
    const card = q(v, '.notice[data-w="beat"]');
    expect(card).not.toBeNull();
    (card.querySelector('[data-n="close"]') as HTMLElement).click();
    expect(q(v, '.notice[data-w="beat"]')).toBeNull();
  });
});

describe('charts and state machines from the UI', () => {
  const TEMP = Array.from({ length: 6 }, (_, i) => `I I gw-0${(i % 2) + 1} 0x20 2026-11-13T09:12:0${i}.000Z <poller> a.c:1 | read temperature=2${i}.0C state=${i < 3 ? 'IDLE' : 'BUSY'}`);

  it('the chart editor previews, rejects an empty pattern and adds a chart', async () => {
    const v = await viewer(TEMP);
    actions(v, 'Analyse', 'Add chart…');
    const f = (k: string) => q<HTMLInputElement>(v, `.dialog [data-f="${k}"]`);
    q(v, '.dialog [data-save]').click();
    expect(f('test').textContent).not.toBe('');
    f('regex').value = 'temperature=(\\d+(?:\\.\\d+)?)';
    f('regex').dispatchEvent(new Event('input'));
    expect(f('test').textContent).toMatch(/6/);
    f('name').value = 'temp';
    f('unit').value = '°C';
    q(v, '.dialog [data-save]').click();
    await tick();
    expect(v.metrics().map((m: any) => m.name)).toEqual(['temp']);
    expect(v.getState().metrics ?? v.runtimeMetrics).toBeTruthy();
    // its sidebar item: edit, copy, remove (with undo)
    const item = () => q(v, '[data-k="mlist"] [data-mname="temp"]');
    expect(item()).not.toBeNull();
    menu(v, item(), 'Edit…');
    expect(dlgTitle(v)).toContain('temp');
    v.dialogs.dismiss();
    menu(v, item(), 'Copy as JSON');
    menu(v, item(), 'Remove');
    expect(v.metrics()).toEqual([]);
    q(v, '[data-k="toast"] [data-undo]').click();
    expect(v.metrics().map((m: any) => m.name)).toEqual(['temp']);
  });

  it('a configured chart is hidden and shown again; the charts section menu', async () => {
    const v = await viewer(TEMP, { metrics: [{ name: 'temp', regex: 'temperature=(\\d+)' }] });
    const item = () => q(v, '[data-k="mlist"] [data-mname="temp"]');
    menu(v, item(), 'Hide');
    expect(v.metrics()).toEqual([]);
    rightClick(el(v, 'mlist'));
    pick(v, /^Show hidden charts/);
    expect(v.metrics().map((m: any) => m.name)).toEqual(['temp']);
    menu(v, el(v, 'mlist'), 'Show charts');
    expect(v.showCharts).toBe(false);
    v.removeMetric('temp');
    expect(item()).not.toBeNull();
    menu(v, item(), 'Show again');
    expect(v.metrics().map((m: any) => m.name)).toEqual(['temp']);
  });

  it('the state machine editor: rules mode needs a state, value mode needs a regex; saved machine in the sidebar', async () => {
    const v = await viewer(TEMP);
    actions(v, 'Analyse', 'Add state machine…');
    const f = (k: string) => q<HTMLInputElement>(v, `.dialog [data-f="${k}"]`);
    f('rules').value = 'temperature=20 => COLD\ntemperature=25';
    f('rules').dispatchEvent(new Event('input', { bubbles: true }));
    q(v, '.dialog [data-save]').click();
    expect(f('test').textContent).not.toBe('');
    expect(dlgOpen(v)).toBe(true);
    (f('mode') as unknown as HTMLSelectElement).value = 'regex';
    f('mode').dispatchEvent(new Event('change', { bubbles: true }));
    q(v, '.dialog [data-save]').click();
    expect(dlgOpen(v)).toBe(true);
    f('regex').value = 'state=(\\w+)';
    f('regex').dispatchEvent(new Event('input', { bubbles: true }));
    expect(f('test').textContent).toMatch(/IDLE/);
    f('trans').value = 'IDLE->BUSY';
    f('trans').dispatchEvent(new Event('input', { bubbles: true }));
    f('name').value = 'worker';
    q(v, '.dialog [data-save]').click();
    await tick();
    expect(v.machines().map((m: any) => m.name)).toEqual(['worker']);
    const item = () => q(v, '[data-k="slist"] [data-sname="worker"]');
    menu(v, item(), 'Edit…');
    f('name').value = 'worker2';
    q(v, '.dialog [data-save]').click();
    await tick();
    expect(v.machines().map((m: any) => m.name)).toEqual(['worker2']);
    rightClick(el(v, 'slist'));
    expect(labels(v)).toEqual(expect.arrayContaining(['Add state machine…', 'Show state machines']));
    menu(v, q(v, '[data-k="slist"] [data-sname="worker2"]'), 'Remove');
    expect(v.machines()).toEqual([]);
  });

  it('“Track as a state” from a line with KEY=VALUE pre-fills the editor; adding a line to a rules machine', async () => {
    const v = await viewer(TEMP);
    menu(v, cellOf(v, 0, 'msg'), 'More for this line', 'Track as a state', /^Track “state” as a state/);
    expect(q<HTMLInputElement>(v, '.dialog [data-f="regex"]').value).toContain('state');
    v.dialogs.dismiss();
    v.addMachine({ name: 'rules', events: [{ match: 'IDLE', state: 'IDLE' }] });
    menu(v, cellOf(v, 4, 'msg'), 'More for this line', 'Track as a state', 'Add this line to “rules”…');
    expect(q<HTMLTextAreaElement>(v, '.dialog [data-f="rules"]').value.split('\n').length).toBe(2);
    v.dialogs.dismiss();
    menu(v, cellOf(v, 4, 'msg'), 'More for this line', 'Track as a state', 'New state machine: this line sets a state…');
    await tick();
    expect(q<HTMLTextAreaElement>(v, '.dialog [data-f="rules"]').value).toMatch(/=> $/);
  });

  it('the add menu (＋ in the sidebar) and the panels menu', async () => {
    const v = await viewer(TEMP);
    el(v, 'addLink').click();
    expect(labels(v)).toEqual(expect.arrayContaining(['Watch – count lines and get notified…', 'Chart – a number over time…', 'State machine – states over time…']));
    pick(v, 'Chart – a number over time…');
    expect(dlgTitle(v)).toMatch(/chart/i);
    v.dialogs.dismiss();
    v.addMetric({ name: 't', regex: 'temperature=(\\d+)' });
    await tick();
    rightClick(el(v, 'zoombar'));
    expect(labels(v)).toEqual(expect.arrayContaining(['Zoom in', 'Show charts', 'Automatic height']));
    pick(v, 'Show charts');
    expect(v.showCharts).toBe(false);
  });
});
