export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

export const fmtN = (n: number) => n.toLocaleString('en');

/** `1 line`, `2 lines` (with thousands separators). */
export const plural = (n: number, one: string, many = `${one}s`) => `${fmtN(n)} ${n === 1 ? one : many}`;

export const short = (s: string, n = 32) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Copy text; falls back to a hidden textarea where the async API is unavailable. */
export async function copyText(text: string, host: Node): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    (host as ParentNode & Node).appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

/** Trigger a browser download. */
export function download(filename: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface MenuItem {
  label?: string;
  hint?: string;
  action?: () => void;
  disabled?: boolean;
  checked?: boolean;
  /** Render a separator instead of an item. */
  sep?: boolean;
  /** Small heading above a group. */
  heading?: string;
  /** Opens a flyout submenu instead of running an action. */
  submenu?: MenuItem[];
  /** Colour preview shown in front of the label. */
  swatch?: string;
}

/** Render items that were already passed through `cleanMenu` (indices must match). */
export function menuHtml(items: MenuItem[]): string {
  return items.map((it, i) => {
    if (it.sep) return '<div class="msep"></div>';
    if (it.heading) return `<div class="mhead">${esc(it.heading)}</div>`;
    return `<button class="mi${it.submenu ? ' has-sub' : ''}" data-mi="${i}" ${it.disabled ? 'disabled' : ''}><span class="mc">${it.checked ? '✓' : ''}</span>${it.swatch ? `<span class="sw" style="background:${esc(it.swatch)}"></span>` : ''}<span class="ml">${esc(it.label)}</span><span class="mh">${esc(it.submenu ? '▸' : it.hint ?? '')}</span></button>`;
  }).join('');
}

export function cleanMenu(items: MenuItem[]): MenuItem[] {
  const cleaned: MenuItem[] = [];
  for (const it of items) {
    if (it.sep && (!cleaned.length || cleaned[cleaned.length - 1].sep)) continue;
    cleaned.push(it);
  }
  while (cleaned.length && cleaned[cleaned.length - 1].sep) cleaned.pop();
  return cleaned;
}

/**
 * Act on mouse-down instead of click for buttons inside `el`. Containers that are re-rendered while live data
 * arrives would lose clicks whose mouse-down and mouse-up land on different (replaced) elements.
 */
export function onPress(el: HTMLElement, fn: (ev: MouseEvent, button: HTMLElement) => void, selector = 'button'): void {
  el.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    const b = (ev.target as HTMLElement).closest<HTMLElement>(selector);
    if (!b || !el.contains(b) || (b as HTMLButtonElement).disabled) return;
    ev.preventDefault();
    fn(ev, b);
  });
  // keyboard activation (Enter/Space on a focused button) still arrives as click with detail 0
  el.addEventListener('click', (ev) => {
    if (ev.detail !== 0) return;
    const b = (ev.target as HTMLElement).closest<HTMLElement>(selector);
    if (b && el.contains(b)) fn(ev, b);
  });
}

/**
 * Like `onPress` for containers with their own hit testing: `fn` runs on left mouse-down and on keyboard
 * activation (Enter/Space on a focused button or checkbox: a click with detail 0) and returns true when it
 * handled the event (the default action is then prevented).
 */
export function onActivate(el: HTMLElement, fn: (ev: MouseEvent, target: HTMLElement) => boolean | void): void {
  el.addEventListener('mousedown', (ev) => { if (ev.button === 0 && fn(ev, ev.target as HTMLElement)) ev.preventDefault(); });
  el.addEventListener('click', (ev) => { if (ev.detail === 0 && fn(ev, ev.target as HTMLElement)) ev.preventDefault(); });
}
