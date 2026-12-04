// @vitest-environment happy-dom
// <logbuch-split>: tab/pane menu (show, move, layout, sync, close + undo), keyboard, cross-log time sync, removing
// panes, and the texts and theme passed on to the panes.
import { describe, expect, it } from 'vitest';
import type { LogbuchSplit } from '../src/split';
import { tick } from './cov-viewer-helpers';

const log = (p: string, start: number) => Array.from({ length: 6 }, (_, i) => `2024-01-01T00:00:${String(start + i * 2).padStart(2, '0')}Z INFO ${p} message ${i}`).join('\n');

async function split(attrs: Record<string, string> = {}): Promise<{ sp: LogbuchSplit; s: ShadowRoot }> {
  const sp = document.createElement('logbuch-split') as LogbuchSplit;
  for (const [k, v] of Object.entries(attrs)) sp.setAttribute(k, v);
  document.body.appendChild(sp);
  sp.addPane('a.log', { text: log('a', 0) });
  sp.addPane('b.log', { text: log('b', 1) });
  sp.addPane('c.log', { text: log('c', 0) });
  await tick(60);
  return { sp, s: sp.shadowRoot! };
}
const tabs = (s: ShadowRoot) => [...s.querySelectorAll<HTMLElement>('.tab')];
const tab = (s: ShadowRoot, i: number) => s.querySelector<HTMLElement>(`.tab[data-i="${i}"]`)!;
const ctx = (s: ShadowRoot) => s.querySelector<HTMLElement>('.ctx')!;
const items = (s: ShadowRoot) => [...ctx(s).querySelectorAll<HTMLButtonElement>('.mi')];
const labels = (s: ShadowRoot) => items(s).map((b) => b.querySelector('.ml')?.textContent ?? b.textContent!.trim());
function openMenu(target: Element) { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, clientX: 10, clientY: 10 })); }
function choose(s: ShadowRoot, label: string | RegExp) {
  const b = items(s).find((x) => { const l = x.querySelector('.ml')?.textContent ?? x.textContent!.trim(); return typeof label === 'string' ? l === label : label.test(l); });
  if (!b) throw new Error(`no item ${label} in ${labels(s).join(' | ')}`);
  expect(b.disabled).toBe(false);
  b.click();
}

describe('tab menu', () => {
  it('moves a pane right and left (CSS order; the active pane stays active)', async () => {
    const { sp, s } = await split({ layout: 'tabs' });
    openMenu(tab(s, 0));
    expect(labels(s)).toEqual(expect.arrayContaining(['Move left', 'Move right', 'Tabs', 'Side by side', 'Stacked', 'Close pane']));
    expect(items(s).find((b) => b.textContent!.includes('Move left'))!.disabled).toBe(true);
    choose(s, 'Move right');
    expect(sp.names).toEqual(['b.log', 'a.log', 'c.log']);
    expect(tab(s, 1).classList.contains('on')).toBe(true); // a.log is still the active tab
    openMenu(tab(s, 1));
    choose(s, 'Move left');
    expect(sp.names).toEqual(['a.log', 'b.log', 'c.log']);
    sp.movePane(0, -1); sp.movePane(2, 1); // out of range: nothing happens
    expect(sp.names).toEqual(['a.log', 'b.log', 'c.log']);
  });

  it('Show switches the tab; layout items switch the layout; stacked says up / down', async () => {
    const { sp, s } = await split({ layout: 'tabs' });
    openMenu(tab(s, 2));
    choose(s, 'Show');
    expect(tab(s, 2).getAttribute('aria-selected')).toBe('true');
    openMenu(tab(s, 0));
    choose(s, 'Stacked');
    expect(sp.layout).toBe('rows');
    expect(s.querySelector('.body')!.className).toBe('body rows');
    openMenu(s.querySelector('.pane')!.querySelector('.ph')!);
    expect(labels(s)).toEqual(expect.arrayContaining(['Move up', 'Move down']));
    choose(s, 'Side by side');
    expect(sp.layout).toBe('columns');
    expect(tabs(s)[0].hasAttribute('role')).toBe(false);
  });

  it('the sync item toggles the nosync attribute and the checkbox', async () => {
    const { sp, s } = await split();
    openMenu(s.querySelector('.bar')!);
    choose(s, 'Sync time');
    expect(sp.hasAttribute('nosync')).toBe(true);
    expect(s.querySelector<HTMLInputElement>('.sync input')!.checked).toBe(false);
    const cb = s.querySelector<HTMLInputElement>('.sync input')!;
    cb.checked = true; cb.dispatchEvent(new Event('change'));
    expect(sp.hasAttribute('nosync')).toBe(false);
  });

  it('Close removes the pane with Undo; Undo puts it back at its place; the menu offers it too', async () => {
    const { sp, s } = await split();
    openMenu(tab(s, 1));
    choose(s, 'Close pane');
    expect(sp.names).toEqual(['a.log', 'c.log']);
    const undo = s.querySelector<HTMLElement>('.undo')!;
    expect(undo.hidden).toBe(false);
    expect(undo.textContent).toContain('b.log');
    openMenu(tab(s, 0));
    choose(s, /b\.log/);
    expect(sp.names).toEqual(['a.log', 'b.log', 'c.log']);
    expect(undo.hidden).toBe(true);
    // close, then close another: the first one is gone for good
    tab(s, 0).querySelector<HTMLElement>('.x')!.click();
    tab(s, 0).querySelector<HTMLElement>('.x')!.click();
    expect(sp.names).toEqual(['c.log']);
    undo.querySelector('button')!.click();
    expect(sp.names).toEqual(['b.log', 'c.log']);
  });
});

describe('menu keyboard', () => {
  it('Shift+F10 opens the menu of the focused tab; arrows move, Enter chooses, Escape closes', async () => {
    const { sp, s } = await split({ layout: 'tabs' });
    tab(s, 0).focus();
    s.querySelector('.tabs')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, composed: true, cancelable: true }));
    expect(ctx(s).classList.contains('on')).toBe(true);
    const key = (k: string) => ctx(s).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true }));
    key('ArrowDown'); key('ArrowUp'); key('ArrowDown');
    key('Escape');
    expect(ctx(s).classList.contains('on')).toBe(false);
    s.querySelector('.tabs')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, composed: true, cancelable: true }));
    const enabled = items(s).filter((b) => !b.disabled);
    enabled.find((b) => b.textContent!.includes('Side by side'))!.focus();
    key('Enter');
    expect(sp.layout).toBe('columns');
    expect(ctx(s).classList.contains('on')).toBe(false);
  });

  it('a mousedown outside the menu and window blur close it', async () => {
    const { s } = await split();
    openMenu(tab(s, 0));
    s.querySelector('.bar')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(ctx(s).classList.contains('on')).toBe(false);
    openMenu(tab(s, 0));
    window.dispatchEvent(new Event('blur'));
    expect(ctx(s).classList.contains('on')).toBe(false);
  });

  it('arrow keys switch tabs in the tabs layout', async () => {
    const { s } = await split({ layout: 'tabs' });
    const key = (k: string) => s.querySelector('.tabs')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    key('ArrowRight');
    expect(tab(s, 1).getAttribute('aria-selected')).toBe('true');
    key('End');
    expect(tab(s, 2).getAttribute('aria-selected')).toBe('true');
    key('ArrowRight');
    expect(tab(s, 0).getAttribute('aria-selected')).toBe('true');
    key('ArrowLeft');
    expect(tab(s, 2).getAttribute('aria-selected')).toBe('true');
    key('Home');
    expect(tab(s, 0).getAttribute('aria-selected')).toBe('true');
    s.querySelector<HTMLElement>('.seg [data-l="rows"]')!.click();
    expect(s.querySelector('.body')!.className).toBe('body rows');
  });
});

describe('time sync between panes', () => {
  it('selecting a line reveals the closest line in the other panes and emits logbuch:sync', async () => {
    const { sp } = await split();
    const syncs: any[] = [];
    sp.addEventListener('logbuch:sync', (e: Event) => syncs.push((e as CustomEvent).detail));
    const a = sp.viewer('a.log')!, b = sp.viewer('b.log')! as any;
    const e = (a as any).store.entries[3]; // 00:00:06
    a.dispatchEvent(new CustomEvent('logbuch:select', { detail: { entry: e } }));
    expect(syncs).toEqual([{ time: (a as any).store.timeKey(e), from: 'a.log' }]);
    const sel = b.store.entries.find((x: any) => x.id === b.selected);
    expect(sel.fields.msg).toMatch(/^b message [23]$/);
    // nosync: nothing happens
    sp.setAttribute('nosync', '');
    a.dispatchEvent(new CustomEvent('logbuch:select', { detail: { entry: (a as any).store.entries[0] } }));
    expect(syncs.length).toBe(1);
  });

  it('a line without time does not sync', async () => {
    const sp = document.createElement('logbuch-split') as LogbuchSplit;
    document.body.appendChild(sp);
    const a = sp.addPane('x', { text: 'no time\nnone either' });
    sp.addPane('y', { text: log('y', 0) });
    await tick(40);
    const syncs: unknown[] = [];
    sp.addEventListener('logbuch:sync', (e) => syncs.push(e));
    a.dispatchEvent(new CustomEvent('logbuch:select', { detail: { entry: (a as any).store.entries[0] } }));
    expect(syncs).toEqual([]);
  });
});

describe('panes', () => {
  it('removePane disconnects and removes a pane; unknown names are ignored', async () => {
    const { sp, s } = await split({ layout: 'tabs' });
    sp.removePane('nope');
    expect(sp.names.length).toBe(3);
    tab(s, 2).click();
    sp.removePane('c.log');
    expect(sp.names).toEqual(['a.log', 'b.log']);
    expect(s.querySelectorAll('.pane').length).toBe(2);
    expect(tab(s, 1).getAttribute('aria-selected')).toBe('true');
  });

  it('strings, locale, icons and theme are passed on to existing and new panes', async () => {
    const { sp, s } = await split();
    sp.strings = { 'split.sync': 'Gleichlauf' };
    expect(sp.strings['split.sync']).toBe('Gleichlauf');
    expect(s.querySelector('.sync-l')!.textContent).toContain('Gleichlauf');
    expect(sp.viewer('a.log')!.strings['split.sync']).toBe('Gleichlauf');
    sp.locale = 'de-DE';
    expect(sp.locale).toBe('de-DE');
    sp.icons = { close: 'X' };
    expect(sp.icons.close).toBe('X');
    sp.setAttribute('theme', 'dark');
    expect(sp.viewer('b.log')!.getAttribute('theme')).toBe('dark');
    const d = sp.addPane('d.log', { text: log('d', 0), attributes: { 'no-drop': '' } });
    expect(d.locale).toBe('de-DE');
    expect(d.getAttribute('theme')).toBe('dark');
    expect(d.hasAttribute('no-drop')).toBe(true);
    sp.removeAttribute('theme');
    expect(d.hasAttribute('theme')).toBe(false);
  });
});
