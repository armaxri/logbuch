import { esc } from './util';

/** Minimal modal inside the shadow root (window.prompt does not work in sandboxed frames or webviews). */
export class Dialogs {
  readonly el: HTMLDivElement;
  private close: (() => void) | null = null;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'overlay';
    this.el.addEventListener('mousedown', (e) => { if (e.target === this.el) this.dismiss(); });
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); this.dismiss(); } });
  }

  get open() { return this.el.classList.contains('on'); }

  dismiss() { this.close?.(); }

  /** Show arbitrary content; returns the body element. */
  show(title: string, bodyHtml: string, footHtml = '<button class="btn" data-dlg-close>Close</button>'): HTMLElement {
    this.close?.();
    this.el.innerHTML = `<div class="dialog" role="dialog"><h3><span>${esc(title)}</span><button class="btn" data-dlg-close title="Close">✕</button></h3><div class="body">${bodyHtml}</div>${footHtml ? `<div class="foot">${footHtml}</div>` : ''}</div>`;
    this.el.classList.add('on');
    const done = () => { this.el.classList.remove('on'); this.el.innerHTML = ''; this.close = null; };
    this.close = done;
    this.el.querySelectorAll('[data-dlg-close]').forEach((b) => b.addEventListener('click', () => this.dismiss()));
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
