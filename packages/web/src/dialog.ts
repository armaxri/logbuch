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
  ask(title: string, label: string, value = ''): Promise<string | null> {
    return new Promise((resolve) => {
      const body = this.show(title, `<label>${esc(label)}<br><input type="text" value="${esc(value)}" spellcheck="false"></label>`,
        '<button class="btn" data-dlg-close>Cancel</button><button class="btn on" data-ok>OK</button>');
      const input = body.querySelector('input')!;
      const prev = this.close!;
      let settled = false;
      const finish = (v: string | null) => { if (settled) return; settled = true; prev(); resolve(v); };
      this.close = () => finish(null);
      this.el.querySelector('[data-ok]')!.addEventListener('click', () => finish(input.value.trim() || null));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(input.value.trim() || null); });
      setTimeout(() => { input.focus(); input.select(); });
    });
  }
}
