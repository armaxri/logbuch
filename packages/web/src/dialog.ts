import { esc } from './util';

/**
 * Minimal modal inside the shadow root (window.prompt does not work in sandboxed frames or webviews).
 * A dialog with changes (typed text, chosen options) is not discarded by a click on the backdrop, and Esc asks
 * for a second press; Cancel or ✕ always close it.
 */
export class Dialogs {
  readonly el: HTMLDivElement;
  /** Called after a dialog closed (the viewer puts the focus back on the table). */
  onClosed: (() => void) | null = null;
  private close: (() => void) | null = null;
  private dirty = false;
  private warned = false;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'overlay';
    this.el.addEventListener('mousedown', (e) => { if (e.target === this.el) { e.preventDefault(); this.request('backdrop'); } }); // keeps the focus in the dialog
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); this.request('escape'); return; }
      if (e.key === 'Tab') { this.trapTab(e); return; }
      // Enter in a single-line field saves forms that have a Save button (unless the field handles Enter itself)
      const t = e.target as HTMLElement;
      if (e.key === 'Enter' && !e.defaultPrevented && !e.isComposing && t instanceof HTMLInputElement && (t.type === 'text' || t.type === '')) {
        const save = this.el.querySelector<HTMLButtonElement>('[data-save]');
        if (save) { e.preventDefault(); save.click(); }
      }
    });
    const touch = () => { this.dirty = true; };
    this.el.addEventListener('input', touch);
    this.el.addEventListener('change', touch);
  }

  get open() { return this.el.classList.contains('on'); }

  /** Elements of the open dialog that Tab can reach. */
  private focusables(): HTMLElement[] {
    const dlg = this.el.querySelector('.dialog');
    if (!dlg) return [];
    return [...dlg.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex]:not([tabindex="-1"])')]
      .filter((x) => !(x as HTMLButtonElement).disabled && x.getClientRects().length > 0);
  }

  /** Focus trap: Tab and Shift+Tab cycle inside the dialog (it is modal). */
  private trapTab(e: KeyboardEvent) {
    const list = this.focusables();
    if (!list.length) { e.preventDefault(); return; }
    const root = this.el.getRootNode() as Document | ShadowRoot;
    const active = root.activeElement as HTMLElement | null;
    const i = active ? list.indexOf(active) : -1;
    if (e.shiftKey && (i <= 0)) { e.preventDefault(); list[list.length - 1].focus(); }
    else if (!e.shiftKey && (i < 0 || i === list.length - 1)) { e.preventDefault(); list[0].focus(); }
  }

  /** The user changed something in the open dialog (for changes that do not fire input events). */
  markDirty() { this.dirty = true; }

  dismiss() { this.close?.(); }

  /** Esc anywhere in the viewer. */
  escape() { this.request('escape'); }

  /** Close unless there are unsaved changes; then keep the draft and say how to discard it. */
  private request(how: 'backdrop' | 'escape') {
    if (!this.dirty || (how === 'escape' && this.warned)) { this.dismiss(); return; }
    this.warned = how === 'escape';
    const dlg = this.el.querySelector<HTMLElement>('.dialog');
    if (!dlg) return;
    let warn = dlg.querySelector<HTMLElement>('.dlg-warn');
    if (!warn) {
      warn = document.createElement('div');
      warn.className = 'dlg-warn';
      warn.setAttribute('role', 'alert');
      (dlg.querySelector('.foot') ?? dlg).prepend(warn);
    }
    warn.textContent = how === 'escape' ? 'Unsaved changes – press Esc again to discard them' : 'Unsaved changes – use Cancel or ✕ to discard them';
    dlg.classList.remove('shake'); void dlg.offsetWidth; dlg.classList.add('shake');
  }

  /** Elements made inert while a dialog is open (the content behind it). */
  private inerted: HTMLElement[] = [];

  /**
   * Modal for assistive technology too: `aria-modal` alone is not honoured everywhere inside a shadow root, so the
   * content behind the dialog becomes `inert`. Menus (text-field menus inside dialogs), toasts and live regions stay.
   */
  private setInert(on: boolean) {
    for (const el of this.inerted) el.removeAttribute('inert');
    this.inerted = [];
    if (!on || !this.el.parentElement) return;
    for (const el of this.el.parentElement.children) {
      if (el === this.el || !(el instanceof HTMLElement) || el.matches('[inert], .ctx, .toast, [role=status], [aria-live]')) continue;
      el.setAttribute('inert', '');
      this.inerted.push(el);
    }
  }

  /** Show arbitrary content; returns the body element. */
  show(title: string, bodyHtml: string, footHtml = '<button class="btn" data-dlg-close>Close</button>'): HTMLElement {
    this.close?.();
    const root = this.el.getRootNode() as Document | ShadowRoot;
    const before = (root.activeElement ?? null) as HTMLElement | null;
    this.el.innerHTML = `<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="lb-dlg-title"><h3><span id="lb-dlg-title">${esc(title)}</span><button class="btn" data-dlg-close title="Close" aria-label="Close">✕</button></h3><div class="body">${bodyHtml}</div>${footHtml ? `<div class="foot">${footHtml}</div>` : ''}</div>`;
    this.el.classList.add('on');
    this.setInert(true);
    this.dirty = false; this.warned = false;
    const done = () => {
      this.el.classList.remove('on'); this.el.innerHTML = ''; this.close = null; this.dirty = false;
      this.setInert(false);
      // back to where the focus was before (e.g. the button that opened it), else the viewer decides
      if (before?.isConnected && !this.el.contains(before)) before.focus({ preventScroll: true });
      this.onClosed?.();
    };
    this.close = done;
    this.el.querySelectorAll('[data-dlg-close]').forEach((b) => b.addEventListener('click', () => this.dismiss()));
    // the first field, else the main button, gets the focus (unless the caller focuses something itself)
    setTimeout(() => {
      const dlg = this.el.querySelector('.dialog');
      const active = (this.el.getRootNode() as Document | ShadowRoot).activeElement;
      if (!dlg || (active && dlg.contains(active))) return;
      const first = dlg.querySelector<HTMLElement>('.body input:not([type=hidden]):not([disabled]), .body select, .body textarea')
        ?? dlg.querySelector<HTMLElement>('[data-save], .foot .btn.on') ?? this.focusables()[0];
      first?.focus({ preventScroll: true });
    });
    return this.el.querySelector('.body')!;
  }

  /** Ask for a line of text. Resolves null when cancelled. */
  ask(title: string, label: string, value = '', opts: { multiline?: boolean } = {}): Promise<string | null> {
    return new Promise((resolve) => {
      const field = opts.multiline
        ? `<textarea rows="5" spellcheck="true">${esc(value)}</textarea>`
        : `<input type="text" value="${esc(value)}" spellcheck="false">`;
      const body = this.show(title, `<label>${esc(label)}<br>${field}</label>`,
        '<button class="btn" data-dlg-close>Cancel</button><button class="btn on" data-ok>OK</button>');
      const input = body.querySelector<HTMLInputElement | HTMLTextAreaElement>('input,textarea')!;
      const prev = this.close!;
      let settled = false;
      const finish = (v: string | null) => { if (settled) return; settled = true; prev(); resolve(v); };
      this.close = () => finish(null);
      this.el.querySelector('[data-ok]')!.addEventListener('click', () => finish(input.value.trim() || (opts.multiline ? '' : null)));
      input.addEventListener('keydown', (e) => {
        const ke = e as KeyboardEvent;
        if (ke.key === 'Enter' && (!opts.multiline || ke.ctrlKey || ke.metaKey)) { e.preventDefault(); finish(input.value.trim() || (opts.multiline ? '' : null)); }
      });
      setTimeout(() => { input.focus(); input.select(); });
    });
  }
}
