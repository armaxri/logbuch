// @vitest-environment happy-dom
/** Dialogs: Enter saves single-line forms, the backdrop keeps changed drafts, confirm/ask resolve as promised. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialogs } from '../src/dialog';

afterEach(() => { document.body.innerHTML = ''; });
const make = () => { const d = new Dialogs(); document.body.appendChild(d.el); return d; };
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => { const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }); el.dispatchEvent(ev); return ev; };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('Enter in a form', () => {
  it('saves a form with a Save button from a single-line text field', () => {
    const d = make();
    const body = d.show('T', '<input type="text"><textarea></textarea><input type="checkbox">', '<button data-save>Save</button>');
    const save = vi.fn();
    d.el.querySelector('[data-save]')!.addEventListener('click', save);
    const ev = key(body.querySelector('input[type=text]')!, 'Enter');
    expect(save).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(true);
    key(body.querySelector('textarea')!, 'Enter');
    key(body.querySelector('input[type=checkbox]')!, 'Enter');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('leaves Enter alone when the field handled it or there is no Save button', () => {
    const d = make();
    const body = d.show('T', '<input type="text">', '<button data-save>Save</button>');
    const save = vi.fn();
    d.el.querySelector('[data-save]')!.addEventListener('click', save);
    const input = body.querySelector('input')!;
    input.addEventListener('keydown', (e) => e.preventDefault());
    key(input, 'Enter');
    expect(save).not.toHaveBeenCalled();
    const d2 = make();
    const b2 = d2.show('T', '<input>');
    expect(key(b2.querySelector('input')!, 'Enter').defaultPrevented).toBe(false);
  });
});

describe('backdrop and Escape', () => {
  it('a click on the backdrop closes a pristine dialog and keeps a changed one with a hint', () => {
    const d = make();
    const closed = vi.fn();
    d.onClosed = closed;
    d.show('T', '<input>');
    d.el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(d.open).toBe(false);
    expect(closed).toHaveBeenCalledTimes(1);
    const body = d.show('T', '<input>');
    body.querySelector('input')!.dispatchEvent(new Event('input', { bubbles: true }));
    d.el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(d.open).toBe(true);
    expect(d.el.querySelector('.dlg-warn')!.textContent).toBe('Unsaved changes – use Cancel or ✕ to discard them');
    // a mousedown inside the dialog is not the backdrop
    body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(d.open).toBe(true);
    d.escape();
    expect(d.el.querySelector('.dlg-warn')!.textContent).toBe('Unsaved changes – press Esc again to discard them');
    d.escape();
    expect(d.open).toBe(false);
  });

  it('Tab in a dialog without reachable controls keeps the focus where it is', () => {
    const d = make();
    d.show('T', '<p>text</p>', '');
    // happy-dom has no layout: nothing has client rects, so nothing is reachable
    expect(key(d.el.querySelector('.dialog')!, 'Tab').defaultPrevented).toBe(true);
  });
});

describe('confirm and ask', () => {
  it('confirm resolves true for the confirm button and false for cancel; danger focuses Cancel', async () => {
    const d = make();
    const yes = d.confirm({ title: 'Sure?', message: 'm', confirmLabel: 'Do it', cancelLabel: 'No' });
    (d.el.querySelector('[data-ok]') as HTMLElement).click();
    expect(await yes).toBe(true);
    const no = d.confirm({ title: 'Sure?', message: 'm', confirmLabel: 'Delete', cancelLabel: 'Keep', danger: true });
    expect(d.el.querySelector('[data-ok]')!.className).toContain('danger');
    await tick();
    expect(document.activeElement).toBe(d.el.querySelector('[data-cancel]'));
    d.escape();
    expect(await no).toBe(false);
  });

  it('ask resolves the trimmed text, null for empty or cancel; multi-line uses Ctrl+Enter and allows empty', async () => {
    const d = make();
    let p = d.ask('Name', 'Name', '  x  ');
    key(d.el.querySelector('input')!, 'Enter');
    expect(await p).toBe('x');
    p = d.ask('Name', 'Name', '');
    (d.el.querySelector('[data-ok]') as HTMLElement).click();
    expect(await p).toBeNull();
    p = d.ask('Name', 'Name', 'y');
    d.dismiss();
    expect(await p).toBeNull();
    p = d.ask('Note', 'Note', 'a\nb', { multiline: true });
    const ta = d.el.querySelector('textarea')!;
    expect(key(ta, 'Enter').defaultPrevented).toBe(false); // a new line
    ta.value = '   ';
    key(ta, 'Enter', { ctrlKey: true });
    expect(await p).toBe('');
  });
});
