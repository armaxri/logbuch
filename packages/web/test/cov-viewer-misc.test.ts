// @vitest-environment happy-dom
// Smaller paths: removing each kind of filter chip, menus inside dialogs, the facet filter field, submenus on hover,
// help examples in the editors, matches inside folded runs, and the “range is above / below” jump buttons.
import { describe, expect, it } from 'vitest';
import { CONFIG, LOG, actions, cellOf, el, labels, menu, msgs, pick, q, rightClick, row, selMsg, sr, tick, toast, viewer, type V } from './cov-viewer-helpers';

const chipX = (v: V, id: string) => q(v, `[data-k="chips"] button[data-chip="${id}"]`);
const press = (b: Element) => b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));

describe('removing filter chips with ✕', () => {
  it('lines before / after, time range, anchors, unparsed, only matches', async () => {
    const v = await viewer([...LOG, 'garbage']);
    menu(v, cellOf(v, 2, 'msg'), 'More for this line', 'Hide lines before this');
    menu(v, cellOf(v, 2, 'msg'), 'More for this line', 'Hide lines after this');
    expect(v.result.view.map((e: any) => e.line)).toEqual([2, 3, 4]);
    press(chipX(v, 'from'));
    press(chipX(v, 'to'));
    expect(v.result.view.length).toBe(LOG.length + 1);
    v.setTimeRange(v.fullRange.min, v.fullRange.min + 2000);
    expect(chipX(v, 'time')).not.toBeNull();
    press(q(v, '[data-k="chips"] [data-tmode]'));
    press(chipX(v, 'time'));
    expect(v.getState().timeRange).toBeUndefined();
    menu(v, cellOf(v, 3, 'msg'), 'More for this line', 'Set time anchor');
    press(chipX(v, 'anchors'));
    expect(v.getState().anchors ?? []).toEqual([]);
    rightClick(q(v, '.side-head'));
    pick(v, 'Show unparsed lines');
    press(chipX(v, 'unparsed'));
    expect(msgs(v)).toContain('garbage');
    v.setSearch('mqtt', { onlyMatches: true });
    press(chipX(v, 'only'));
    expect(v.onlyMatches).toBe(false);
    v.setContext(2);
    press(chipX(v, 'context'));
    expect(v.getState().context).toBeUndefined();
  });
});

describe('menus inside dialogs', () => {
  it('a row of a dialog table can be opened or copied; selected text copied', async () => {
    const v = await viewer();
    await v.compareWith([LOG[0], 'I I gw-09 0x21 2026-11-13T09:12:09.000Z <x> a.c:1 | brand new'], 'other');
    rightClick(q(v, '.dialog tr[data-i]'));
    expect(labels(v)).toEqual(['Open', 'Copy row']);
    pick(v, 'Copy row');
    await tick();
    expect(toast(v)).toMatch(/cop/i);
    rightClick(q(v, '.dialog tr[data-i]'));
    pick(v, 'Open');
    expect(sr(v).querySelector('.dialog')).toBeNull();
    // a text field in a dialog has the text menu; elsewhere in a dialog there is no menu without selected text
    v.editWatch();
    rightClick(q(v, '.dialog [data-f="regex"]'));
    expect(labels(v).length).toBeGreaterThan(0);
    v.closeMenu();
    rightClick(q(v, '.dialog .form'));
    expect(el(v, 'ctx').classList.contains('on')).toBe(false);
  });
});

describe('the facet filter field', () => {
  it('filters the values; its menu clears it', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `I I node-${String(i).padStart(2, '0')} 0x21 2026-11-13T09:12:${String(i).padStart(2, '0')}.000Z <a> f.c:1 | m ${i}`);
    const v = await viewer(lines, { ...CONFIG, facets: [{ field: 'host', label: 'Node', search: true }] });
    const input = q<HTMLInputElement>(v, 'input[data-fq="host"]');
    expect(input).not.toBeNull();
    input.value = 'node-3';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(sr(v).querySelectorAll('li[data-f="host"]').length).toBeLessThan(40);
    rightClick(q(v, 'input[data-fq="host"]'));
    pick(v, 'Clear this filter field');
    expect(sr(v).querySelectorAll('li[data-f="host"]').length).toBeGreaterThan(10);
  });
});

describe('submenus', () => {
  it('hovering an item with a submenu opens it; hovering another closes it', async () => {
    const v = await viewer();
    actions(v);
    const item = [...el(v, 'ctx').querySelectorAll<HTMLElement>('.mi')].find((b) => b.textContent!.includes('Go to'))!;
    item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(el(v, 'ctx2').classList.contains('on')).toBe(true);
    const plain = [...el(v, 'ctx').querySelectorAll<HTMLElement>('.mi')].find((b) => b.textContent!.includes('Export…'))!;
    plain.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(el(v, 'ctx2').classList.contains('on')).toBe(false);
  });
});

describe('editor help', () => {
  it('an example in the watch help fills the form', async () => {
    const v = await viewer();
    v.editWatch();
    const ex = q(v, '.dialog [data-ex]');
    expect(ex).not.toBeNull();
    ex.click();
    expect(q<HTMLInputElement>(v, '.dialog [data-f="regex"]').value).not.toBe('');
    const help = q<HTMLDetailsElement>(v, '.dialog details[data-help]');
    help.open = !help.open;
    help.dispatchEvent(new Event('toggle'));
  });
});

describe('matches inside folded runs', () => {
  it('Enter in the search unfolds a run that hides the next match', async () => {
    const v = await viewer([LOG[0], LOG[1], LOG[1], LOG[1], LOG[2]]);
    v.setCollapseRepeats(true);
    expect(v.result.view.length).toBe(3);
    v.setSearch('nack');
    const input = el(v, 'q');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(selMsg(v)).toBe('i2c bus 1 addr 0x77 nack');
    expect(v.result.view.length).toBe(5);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }));
    expect(selMsg(v)).toBe('i2c bus 1 addr 0x77 nack');
  });
});

describe('the time range is out of view', () => {
  it('the jump buttons scroll to the dimmed time range', async () => {
    const lines = Array.from({ length: 200 }, (_, i) => `I I gw-01 0x21 2026-11-13T09:${String(10 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z <a> f.c:1 | line ${i}`);
    const v = await viewer(lines);
    v.timeMode = 'dim';
    v.setTimeRange(v.store.timeKey(v.store.entries[150]), v.store.timeKey(v.store.entries[160]));
    await tick();
    expect(v.result.view.length).toBe(200);
    expect(v.inRange.first).toBe(150);
    press(el(v, 'rjDown'));
    press(el(v, 'rjUp'));
    expect(v.following).toBe(false);
  });
});

describe('row clicks', () => {
  it('the ⚓ handle of the time cell sets a time anchor', async () => {
    const v = await viewer();
    const h = row(v, 2).querySelector('.anc-h, .anc')!;
    h.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(v.getState().anchors).toEqual([2]);
  });
});
