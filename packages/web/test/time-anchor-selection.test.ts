// @vitest-environment happy-dom
// Time column menu on a time cell, anchors in both directions, the ⚓ handle in narrow columns, exporting the selection.
import { describe, expect, it } from 'vitest';
import { cellOf, labels, menu, q, sr, viewer, type V } from './cov-viewer-helpers';

const exported = (v: V) => new Promise<any>((resolve) => v.addEventListener('logbuch:export', (e: CustomEvent) => resolve(e.detail), { once: true }));

describe('right-click on a time', () => {
  it('offers the time anchor, time format, time zone and the time window', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 2, 'time'));
    const l = labels(v);
    for (const x of ['Set time anchor', 'Time format', 'Time zone', 'Time window around this line']) expect(l).toContain(x);
    menu(v, cellOf(v, 2, 'time'), 'Set time anchor');
    expect(v.getState().anchors).toHaveLength(1);
    menu(v, cellOf(v, 4, 'time'), 'Time format', 'Time only');
    expect(v.getState().timeFormat).toBe('time');
    menu(v, cellOf(v, 2, 'time'));
    expect(labels(v)).toContain('Remove time anchor');
  });
});

describe('time anchors in both directions', () => {
  it('lines before the anchor show a negative difference in red, lines after a positive one in green', async () => {
    const v = await viewer();
    menu(v, cellOf(v, 3, 'time'), 'Set time anchor');
    const before = cellOf(v, 1, 'time'), after = cellOf(v, 5, 'time');
    expect(before.textContent).toBe('-2.000s');
    expect(before.querySelector('.rel.neg')).not.toBeNull();
    expect(after.textContent).toBe('+2.000s');
    expect(after.querySelector('.rel')!.classList.contains('neg')).toBe(false);
    expect(cellOf(v, 3, 'time').querySelector('.anc')).not.toBeNull();
    // a second anchor: lines after it relate to it, lines before the first still to the first one
    menu(v, cellOf(v, 6, 'time'), 'Set time anchor');
    expect(cellOf(v, 7, 'time').textContent).toBe('+1.000s');
    expect(cellOf(v, 5, 'time').textContent).toBe('+2.000s');
    expect(cellOf(v, 0, 'time').textContent).toBe('-3.000s');
  });
  it('the ⚓ handle lies on the cell (absolutely placed), so a narrow column still shows it', async () => {
    const v = await viewer();
    const css = [...(sr(v).adoptedStyleSheets ?? [])].flatMap((s) => [...s.cssRules].map((r) => r.cssText)).join('\n') + [...sr(v).querySelectorAll('style')].map((s) => s.textContent).join('\n');
    expect(css).toMatch(/\.ct \.anc-h\s*\{[^}]*position:\s*absolute/);
    expect(cellOf(v, 1, 'time').querySelector('.anc-h')).not.toBeNull();
  });
});

describe('exporting the selection', () => {
  it('several selected lines: the line menu exports them, the export menu offers them first, the dialog preselects them', async () => {
    const v = await viewer();
    v.clickSelect(1, { shiftKey: false } as MouseEvent);
    v.clickSelect(3, { shiftKey: true } as MouseEvent);
    expect(v.selection.size).toBe(3);
    menu(v, cellOf(v, 2, 'msg'));
    expect(labels(v)).toContain('Export 3 selected lines…');
    menu(v, cellOf(v, 2, 'msg'), 'Export 3 selected lines…');
    expect((q(v, '.dialog select[data-x="scope"]') as HTMLSelectElement).value).toBe('selected');
    (q(v, '.dialog [data-dlg-close]') as HTMLElement).click();
    const done = exported(v);
    menu(v, cellOf(v, 2, 'msg'), 'Export / save', 'Save selected lines as JSON (3)');
    const d = await done;
    expect(d.lines).toBe(3);
    expect(d.mime).toContain('json');
    expect(JSON.parse(d.content)).toHaveLength(3);
  });
});

describe('Shift/Ctrl+click selects lines, not text', () => {
  it('the press is not left to the browser (no text selection) and the lines get selected', async () => {
    const v = await viewer();
    const down = (i: number, opts: MouseEventInit) => {
      const ev = new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true, button: 0, ...opts });
      cellOf(v, i, 'msg').dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    expect(down(1, {})).toBe(false); // a plain press still allows selecting text
    cellOf(v, 1, 'msg').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(down(4, { shiftKey: true })).toBe(true);
    cellOf(v, 4, 'msg').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, shiftKey: true }));
    expect(v.selection.size).toBe(4);
    expect(down(6, { ctrlKey: true })).toBe(true);
  });
});
