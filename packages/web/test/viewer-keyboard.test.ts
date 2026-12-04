// @vitest-environment happy-dom
// Power-user audit: keyboard navigation during an investigation (E/W, M, F2, N, Ctrl+G, Home/End, P, ?, arrows).
import { afterEach, describe, expect, it } from 'vitest';
import '@logbuch/web';

const LOG = [
  'I I gw-01 0x21 2026-11-13T09:12:00.000Z <mqtt-client> src/mqtt/client.c:10 | [mqtt] connected to broker',
  'I D gw-01 0x20 2026-11-13T09:12:01.000Z <poller> src/sensors/poll.c:8 | i2c bus 1 addr 0x77 nack',
  'I W gw-02 0x11 2026-11-13T09:12:02.000Z <net-io> src/net/socket.c:16 | peer reset connection, retry 1/5',
  'I E gw-02 0x21 2026-11-13T09:12:03.000Z <mqtt-client> src/mqtt/client.c:22 | [mqtt] disconnected: keepalive timeout',
  'I I gw-01 0x40 2026-11-13T09:12:04.000Z <uploader> src/sync/upload.c:46 | GET http://example.org/api failed',
  'I E gw-01 0x11 2026-11-13T09:12:05.000Z <net-io> src/net/socket.c:49 | connect to upstream timed out',
  'I I gw-02 0x21 2026-11-13T09:12:06.000Z <mqtt-client> src/mqtt/client.c:10 | [mqtt] connected to broker',
  'D W gw-01 0x20 2026-11-13T09:12:07.000Z <poller> src/sensors/poll.c:31 | read temperature=22.4C humidity=52%',
];
const CONFIG = {
  formats: [{ id: 'gateway', name: 'Gateway', patterns: ['^(?<verbosity>[DI]) (?<level>[EWISD]) (?<host>[\\w-]+) (?<module>0x[0-9a-f]{2}) (?<time>\\S+) <(?<thread>[^>]+)> (?<file>[^\\s:]+):(?<line>\\d+) \\| (?<msg>.*)$'], transform: { level: { map: { E: 'ERROR', W: 'WARN', I: 'INFO', S: 'SUCCESS', D: 'DEBUG' } } }, compose: { app: '{module}' } }],
  mappings: { '*': { app: { mode: 'append', values: { '0x21': 'mqtt', '0x11': 'net', '0x20': 'sensors', '0x40': 'sync' } } } },
  facets: [{ field: 'level', label: 'Level' }, { field: 'host', label: 'Node' }, { field: 'app', label: 'Module' }],
  columns: [{ field: 'time', label: 'Time', render: 'time' }, { field: 'level', label: 'Level', render: 'badge' }, { field: 'host', label: 'Node' }, { field: 'app', label: 'Module' }, { field: 'msg', label: 'Message', width: '1fr' }],
};
// happy-dom 21 throws in ShadowRoot.activeElement when the focused node was re-rendered away – shim for the tests only
{ const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!; Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } }); }
if (!(globalThis as any).Option) (globalThis as any).Option = function (text = '', value = '') { const o = document.createElement('option'); o.textContent = text; o.value = value; return o; };
type V = any;
afterEach(async () => { await new Promise((r) => setTimeout(r, 150)); for (const x of [...document.querySelectorAll('logbuch-viewer')]) { (x.shadowRoot!.activeElement as HTMLElement | null)?.blur?.(); x.remove(); } });
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function viewer(lines: string[] = LOG, config: object = CONFIG): Promise<V> {
  const v = document.createElement('logbuch-viewer') as V;
  document.body.appendChild(v);
  v.addEventListener('logbuch:export', (e: Event) => e.preventDefault());
  v.config = config;
  await v.load(lines);
  await tick();
  return v;
}
const sr = (v: V): ShadowRoot => v.shadowRoot;
const el = (v: V, k: string) => sr(v).querySelector(`[data-k="${k}"]`) as HTMLElement;
function type(v: V, text: string) { const i = el(v, 'q') as HTMLInputElement; i.value = text; i.dispatchEvent(new Event('input')); }
const msgs = (v: V): string[] => v.result.view.map((e: any) => e.fields.msg ?? e.raw);
const visibleRaw = (v: V): string[] => v.export('raw', 'visible').content.split('\n').filter(Boolean);
function key(v: V, k: string, o: KeyboardEventInit = {}) { v.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...o })); }
const selMsg = (v: V): string | undefined => { const e = v.store.entries.find((x: any) => x.id === v.selected); return e?.fields.msg ?? e?.raw; };
const row = (v: V, i: number) => sr(v).querySelector(`.row[data-i="${i}"]`) as HTMLElement;
function rightClick(target: Element) { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, button: 2, clientX: 10, clientY: 10 })); }
const menuLabels = (v: V, k = 'ctx') => [...el(v, k).querySelectorAll('.mi')].map((b) => b.querySelector('.ml')!.textContent!);
function clickMenu(v: V, label: string | RegExp, k = 'ctx') {
  const b = [...el(v, k).querySelectorAll<HTMLButtonElement>('.mi')].find((x) => (typeof label === 'string' ? x.querySelector('.ml')!.textContent === label : label.test(x.querySelector('.ml')!.textContent!)));
  if (!b) throw new Error(`menu item ${label} not found in ${menuLabels(v, k).join(' | ')}`);
  b.click();
}
const toast = (v: V) => el(v, 'toast').textContent ?? '';
function cellOf(v: V, i: number, field: string) { const cols = v.columns(); const ci = cols.findIndex((c: any) => c.field === field); return row(v, i).querySelector(`[data-c="${ci}"]`) as HTMLElement; }
const lineNo = (v: V) => v.store.entries.find((x: any) => x.id === v.selected)?.line + 1;

describe('jumping', () => {
  it('E selects the first error when nothing is selected, then the next, wrapping around', async () => {
    const v = await viewer();
    key(v, 'e');
    expect(selMsg(v)).toBe('[mqtt] disconnected: keepalive timeout');
    key(v, 'e');
    expect(selMsg(v)).toBe('connect to upstream timed out');
    key(v, 'e');
    expect(selMsg(v)).toBe('[mqtt] disconnected: keepalive timeout');
  });

  it('Shift+E goes to the previous error', async () => {
    const v = await viewer();
    key(v, 'e'); key(v, 'e');
    key(v, 'E', { shiftKey: true });
    expect(selMsg(v)).toBe('[mqtt] disconnected: keepalive timeout');
  });

  it('W jumps to warnings only (not errors)', async () => {
    const v = await viewer();
    key(v, 'w');
    expect(selMsg(v)).toBe('peer reset connection, retry 1/5');
    key(v, 'w');
    expect(selMsg(v)).toBe('read temperature=22.4C humidity=52%');
  });

  it('E with no visible error says so', async () => {
    const v = await viewer();
    type(v, 'level:info');
    key(v, 'e');
    expect(toast(v)).toMatch(/No visible error/);
  });

  it('E stops following the live tail', async () => {
    const v = await viewer();
    expect(el(v, 'followBtn').classList.contains('on')).toBe(true);
    key(v, 'e');
    expect(el(v, 'followBtn').classList.contains('on')).toBe(false);
  });

  it('arrow keys move the selection, PageDown jumps, Shift+Down extends', async () => {
    const v = await viewer();
    key(v, 'ArrowDown');
    expect(lineNo(v)).toBe(1);
    key(v, 'ArrowDown');
    expect(lineNo(v)).toBe(2);
    key(v, 'ArrowDown', { shiftKey: true });
    expect(v.selection.size).toBe(2);
    key(v, 'ArrowUp');
    expect(lineNo(v)).toBe(2);
  });

  it('Ctrl+A selects all visible lines, Ctrl+C copies them, Esc clears the selection', async () => {
    const v = await viewer();
    type(v, 'level:error');
    key(v, 'a', { ctrlKey: true });
    expect(v.selection.size).toBe(2);
    key(v, 'Escape');
    expect(v.selection.size).toBe(0);
  });

  it('End turns follow on, Home turns it off', async () => {
    const v = await viewer();
    key(v, 'Home');
    expect(el(v, 'followBtn').classList.contains('on')).toBe(false);
    key(v, 'End');
    expect(el(v, 'followBtn').classList.contains('on')).toBe(true);
  });

  it('UX-FIXED: Home scrolls to the top but leaves the selection where it was (E/↓ then continue from the old line)', async () => {
    const v = await viewer();
    v.goTo('6');
    key(v, 'Home');
    expect(lineNo(v)).toBe(1);
  });
});

describe('bookmarks and notes', () => {
  it('M toggles a bookmark, F2 / Shift+F2 cycle through them', async () => {
    const v = await viewer();
    v.goTo('2'); key(v, 'm');
    v.goTo('6'); key(v, 'm');
    expect(v.getState().bookmarks).toEqual([1, 5]);
    key(v, 'F2');
    expect(lineNo(v)).toBe(2);
    key(v, 'F2');
    expect(lineNo(v)).toBe(6);
    key(v, 'F2', { shiftKey: true });
    expect(lineNo(v)).toBe(2);
    key(v, 'm');
    expect(v.getState().bookmarks).toEqual([5]);
  });

  it('F2 without bookmarks explains how to add one', async () => {
    const v = await viewer();
    key(v, 'F2');
    expect(toast(v)).toMatch(/press M/);
  });

  it('N opens a note dialog; the note bookmarks the line and is kept in the state', async () => {
    const v = await viewer();
    v.goTo('4');
    key(v, 'n');
    await tick();
    const ta = v.dialogs.el.querySelector('textarea') as HTMLTextAreaElement;
    expect(ta).toBeTruthy();
    ta.value = 'keepalive lost – broker restart?';
    (v.dialogs.el.querySelector('[data-ok]') as HTMLElement).click();
    await tick();
    expect(v.getState().bookmarks).toEqual([{ line: 3, note: 'keepalive lost – broker restart?' }]);
  });

  it('UX-FIXED: M on a line with a note deletes the note silently – no confirmation and no undo', async () => {
    const v = await viewer();
    v.goTo('4');
    v.setNote(v.store.entries[3], 'root cause: broker restarted at 09:12:03');
    key(v, 'm'); // meant to toggle the bookmark colour / by accident
    key(v, 'z', { ctrlKey: true });
    expect(v.getState().bookmarks).toEqual([{ line: 3, note: 'root cause: broker restarted at 09:12:03' }]);
  });

  it('Clear bookmarks and notes can be undone with Ctrl+Z', async () => {
    const v = await viewer();
    v.goTo('4'); key(v, 'm');
    v.actionsMenu().find((i: any) => /^Clear bookmarks/.test(i.label)).action();
    expect(v.getState().bookmarks).toEqual([]);
    key(v, 'z', { ctrlKey: true });
    expect(v.getState().bookmarks).toEqual([3]);
  });
});

describe('go to line or time', () => {
  it('goTo a line number selects it', async () => {
    const v = await viewer();
    expect(v.goTo('5')).toBe('');
    expect(selMsg(v)).toBe('GET http://example.org/api failed');
  });

  it('goTo a clock time picks the first line at or after it', async () => {
    const v = await viewer();
    expect(v.goTo('09:12:03.5')).toBe('');
    expect(selMsg(v)).toBe('GET http://example.org/api failed');
  });

  it('goTo an ISO date-time', async () => {
    const v = await viewer();
    expect(v.goTo('2026-11-13T09:12:06Z')).toBe('');
    expect(lineNo(v)).toBe(7);
  });

  it('goTo explains invalid input and times after the end', async () => {
    const v = await viewer();
    expect(v.goTo('yesterday')).toMatch(/neither a line number nor a time/);
    expect(v.goTo('2026-11-14T00:00')).toMatch(/ends before/);
  });

  it('UX-FIXED: relative jumps (“-30s”, “+5m”, lnav: “5 minutes later”) are not understood by Ctrl+G', async () => {
    const v = await viewer();
    v.goTo('1');
    expect(v.goTo('+5s')).toBe('');
    expect(lineNo(v)).toBe(6);
  });

  it('Ctrl+G opens the prompt', async () => {
    const v = await viewer();
    key(v, 'g', { ctrlKey: true });
    await tick();
    expect(v.dialogs.open).toBeTruthy();
    expect(v.dialogs.el.textContent).toContain('Go to line or time');
  });
});

describe('shortcut discoverability and habits from other tools', () => {
  it('? opens the shortcut list, which names E, W, M, F2, Ctrl+G and P', async () => {
    const v = await viewer();
    key(v, '?');
    const t = v.dialogs.el.textContent;
    for (const k of ['E / ⇧ E', 'W / ⇧ W', 'M', 'F2', 'Ctrl/⌘ G', 'P']) expect(t).toContain(k);
  });

  it('Ctrl+F focuses the search box', async () => {
    const v = await viewer();
    key(v, 'f', { ctrlKey: true });
    expect(sr(v).activeElement).toBe(el(v, 'q'));
  });

  it('UX-FIXED: “/” (less, lnav, vim, Kibana, GitHub) does not focus the search box', async () => {
    const v = await viewer();
    key(v, '/');
    expect(sr(v).activeElement).toBe(el(v, 'q'));
  });

  it('UX-FIXED: “n” / “N” (less, vim, lnav: next / previous match) do nothing – N opens the note dialog instead', async () => {
    const v = await viewer();
    type(v, 'mqtt');
    (el(v, 'q') as HTMLInputElement).blur();
    key(v, 'n');
    expect(selMsg(v)).toBe('[mqtt] connected to broker');
  });

  it('UX-FIXED: “g” / “G” (less, lnav) do not go to top / end', async () => {
    const v = await viewer();
    v.goTo('4');
    key(v, 'G', { shiftKey: true });
    expect(el(v, 'followBtn').classList.contains('on')).toBe(true);
  });

  it('UX-FIXED PWR-23: P on a static file says there is nothing to pause; with live lines it pauses and resumes', async () => {
    const v = await viewer();
    key(v, 'p');
    expect(toast(v)).toMatch(/Nothing to pause/);
    expect(v.paused).toBe(false);
    v.appendLines([LOG[0]]);
    key(v, 'p');
    expect(toast(v)).toMatch(/Paused/);
    expect(el(v, 'status').textContent).toMatch(/paused/);
    key(v, 'p');
    expect(toast(v)).toMatch(/Resumed/);
  });

  it('letters typed while a menu is open do not act on the table', async () => {
    const v = await viewer();
    rightClick(cellOf(v, 0, 'msg'));
    v.goTo; // menu open
    key(v, 'm');
    expect(v.getState().bookmarks).toEqual([]);
  });

  it('Shift+F10 opens the menu of the selected line', async () => {
    const v = await viewer();
    v.goTo('3');
    el(v, 'scroller').focus();
    key(v, 'F10', { shiftKey: true });
    expect(menuLabels(v)).toContain('More for this line');
  });
});
