// Shared helpers for the cov-viewer-*.test.ts files (happy-dom). Not a test file itself.
import { afterEach, expect } from 'vitest';
import '@logbuch/web';

export const LOG = [
  'I I gw-01 0x21 2026-11-13T09:12:00.000Z <mqtt-client> src/mqtt/client.c:10 | [mqtt] connected to broker',
  'I D gw-01 0x20 2026-11-13T09:12:01.000Z <poller> src/sensors/poll.c:8 | i2c bus 1 addr 0x77 nack',
  'I W gw-02 0x11 2026-11-13T09:12:02.000Z <net-io> src/net/socket.c:16 | peer reset connection, retry 1/5',
  'I E gw-02 0x21 2026-11-13T09:12:03.000Z <mqtt-client> src/mqtt/client.c:22 | [mqtt] disconnected: keepalive timeout',
  'I I gw-01 0x40 2026-11-13T09:12:04.000Z <uploader> src/sync/upload.c:46 | GET http://example.org/api failed',
  'I E gw-01 0x11 2026-11-13T09:12:05.000Z <net-io> src/net/socket.c:49 | connect to upstream timed out',
  'I I gw-02 0x21 2026-11-13T09:12:06.000Z <mqtt-client> src/mqtt/client.c:10 | [mqtt] connected to broker',
  'D W gw-01 0x20 2026-11-13T09:12:07.000Z <poller> src/sensors/poll.c:31 | read temperature=22.4C humidity=52%',
];
export const CONFIG = {
  formats: [{ id: 'gateway', name: 'Gateway', patterns: ['^(?<verbosity>[DI]) (?<level>[EWISD]) (?<host>[\\w-]+) (?<module>0x[0-9a-f]{2}) (?<time>\\S+) <(?<thread>[^>]+)> (?<file>[^\\s:]+):(?<line>\\d+) \\| (?<msg>.*)$'], transform: { level: { map: { E: 'ERROR', W: 'WARN', I: 'INFO', S: 'SUCCESS', D: 'DEBUG' } } }, compose: { app: '{module}' } }],
  mappings: { '*': { app: { mode: 'append', values: { '0x21': 'mqtt', '0x11': 'net', '0x20': 'sensors', '0x40': 'sync' } } } },
  facets: [{ field: 'level', label: 'Level' }, { field: 'host', label: 'Node' }, { field: 'app', label: 'Module' }],
  columns: [{ field: 'time', label: 'Time', render: 'time' }, { field: 'level', label: 'Level', render: 'badge' }, { field: 'host', label: 'Node' }, { field: 'app', label: 'Module' }, { field: 'msg', label: 'Message', width: '1fr' }],
};

// happy-dom 21 throws in ShadowRoot.activeElement when the focused node was re-rendered away – shim for the tests only
{ const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!; Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } }); }
if (!(globalThis as any).Option) (globalThis as any).Option = function (text = '', value = '') { const o = document.createElement('option'); o.textContent = text; o.value = value; return o; };
{
  const noop = () => undefined;
  const ctx: unknown = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 0 }) : k === 'createLinearGradient' ? () => ({ addColorStop: noop }) : k === 'getImageData' ? () => ({ data: [] }) : noop), set: () => true });
  (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => ctx;
}

export type V = any;

afterEach(async () => {
  await new Promise((r) => setTimeout(r, 20));
  for (const x of [...document.querySelectorAll('logbuch-viewer, logbuch-split')]) { (x.shadowRoot!.activeElement as HTMLElement | null)?.blur?.(); x.remove(); }
});

export const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
export const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));

/** A viewer with the gateway log; `logbuch:export` is cancelled (no downloads). */
export async function viewer(lines: string[] | string = LOG, config: object = CONFIG, attrs: Record<string, string> = {}): Promise<V> {
  const v = document.createElement('logbuch-viewer') as V;
  for (const [k, val] of Object.entries(attrs)) v.setAttribute(k, val);
  document.body.appendChild(v);
  v.addEventListener('logbuch:export', (e: Event) => e.preventDefault());
  v.config = config;
  await v.load(lines);
  await tick();
  return v;
}

export const sr = (v: V): ShadowRoot => v.shadowRoot;
export const el = (v: V, k: string) => sr(v).querySelector(`[data-k="${k}"]`) as HTMLElement;
export const q = <T extends Element = HTMLElement>(v: V, sel: string) => sr(v).querySelector(sel) as T;
export function type(v: V, text: string) { const i = el(v, 'q') as HTMLInputElement; i.value = text; i.dispatchEvent(new Event('input')); }
export const msgs = (v: V): string[] => v.result.view.map((e: any) => e.fields.msg ?? e.raw);
export function key(v: V, k: string, o: KeyboardEventInit = {}) { v.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...o })); }
export const selMsg = (v: V): string | undefined => { const e = v.store.entries.find((x: any) => x.id === v.selected); return e?.fields.msg ?? e?.raw; };
export const row = (v: V, i: number) => sr(v).querySelector(`.row[data-i="${i}"]`) as HTMLElement;
export function rightClick(target: Element, x = 10, y = 10) { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, button: 2, clientX: x, clientY: y })); }
export function cellOf(v: V, i: number, field: string) { const cols = v.columns(); const ci = cols.findIndex((c: any) => c.field === field); return row(v, i).querySelector(`[data-c="${ci}"]`) as HTMLElement; }
export const toast = (v: V) => el(v, 'toast').textContent ?? '';
export const dlg = (v: V) => q(v, '.dialog');
export const dlgOpen = (v: V) => !!sr(v).querySelector('.dialog');
export const dlgTitle = (v: V) => q(v, '#lb-dlg-title')?.textContent ?? '';

/** Labels of the open menu (level 0) or of the open submenu `level`. */
export function labels(v: V, level = 0): string[] {
  const m: HTMLElement = level === 0 ? el(v, 'ctx') : v.subMenus[level - 1].el;
  return [...m.querySelectorAll('.mi')].map((b) => b.querySelector('.ml')!.textContent!);
}
const matches = (l: string, p: string | RegExp) => (typeof p === 'string' ? l === p : p.test(l));
/** Click through the open menu: the first label in the menu, the next ones in the submenus they open. */
export function pick(v: V, ...path: (string | RegExp)[]) {
  for (let i = 0; i < path.length; i++) {
    const m: HTMLElement = i === 0 ? el(v, 'ctx') : v.subMenus[i - 1].el;
    const b = [...m.querySelectorAll<HTMLButtonElement>('.mi')].find((x) => matches(x.querySelector('.ml')!.textContent!, path[i]));
    if (!b) throw new Error(`menu item ${path[i]} not found in ${labels(v, i).join(' | ')}`);
    expect(b.disabled, `menu item ${path[i]} is disabled`).toBe(false);
    b.click();
  }
}
/** Right-click `target`, then click through the menu. */
export function menu(v: V, target: Element, ...path: (string | RegExp)[]) {
  v.closeMenu();
  rightClick(target);
  if (path.length) pick(v, ...path);
}
/** Open the ⋯ menu and click through it. */
export function actions(v: V, ...path: (string | RegExp)[]) {
  v.closeMenu();
  v.openMenu(v.actionsMenu(), { x: 10, y: 10 });
  if (path.length) pick(v, ...path);
}
/** The menu items as data (labels flattened through submenus) – for checking what a menu offers. */
export function flatLabels(items: any[]): string[] {
  return items.flatMap((i) => [...(i.label ? [i.label as string] : []), ...(i.submenu ? flatLabels(i.submenu) : [])]);
}

/** Answer the open `dialogs.ask` prompt. */
export async function answer(v: V, text: string | null) {
  await tick(5);
  const input = q<HTMLInputElement>(v, '.dialog input, .dialog textarea');
  if (text == null) { (q(v, '.dialog [data-dlg-close]')).click(); return; }
  input.value = text;
  q(v, '.dialog [data-ok]').click();
  await tick(5);
}

