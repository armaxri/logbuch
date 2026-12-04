// @vitest-environment happy-dom
/**
 * `<logbuch-split>` moved in the DOM (`appendChild` into another container): the teardown of `disconnectedCallback`
 * waits a microtask and is skipped when the element is back, and `connectedCallback` attaches nothing twice.
 * Also: the split's own `strings`, `locale` and `icons`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@logbuch/web';
import type { LogbuchSplit } from '../src/split';

{
  const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!;
  Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } });
}
{
  const noop = () => undefined;
  const ctx: unknown = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 0 }) : k === 'createLinearGradient' ? () => ({ addColorStop: noop }) : k === 'getImageData' ? () => ({ data: [] }) : noop), set: () => true });
  (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => ctx;
}

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const LOG = Array.from({ length: 20 }, (_, i) => `2024-01-01T00:00:${String(i).padStart(2, '0')}Z INFO message number ${i}`).join('\n');

/** Net number of window `blur` listeners (added minus removed) since the spy started. */
function blurListeners() {
  const live = new Set<unknown>();
  const add0 = window.addEventListener.bind(window), rem0 = window.removeEventListener.bind(window);
  const add = vi.spyOn(window, 'addEventListener').mockImplementation((type: string, fn: unknown, o?: unknown) => {
    if (type === 'blur') live.add(fn);
    add0(type, fn as EventListener, o as AddEventListenerOptions);
  });
  const rem = vi.spyOn(window, 'removeEventListener').mockImplementation((type: string, fn: unknown, o?: unknown) => {
    if (type === 'blur') live.delete(fn);
    rem0(type, fn as EventListener, o as EventListenerOptions);
  });
  return { count: () => live.size, restore: () => { add.mockRestore(); rem.mockRestore(); } };
}

async function split(parent: HTMLElement) {
  const sp = document.createElement('logbuch-split') as LogbuchSplit;
  sp.style.height = '600px';
  parent.appendChild(sp);
  void sp.addPane('a.log', { text: LOG }); void sp.addPane('b.log', { text: LOG });
  await tick(150);
  return { sp, s: sp.shadowRoot! };
}

const menuOpen = (s: ShadowRoot) => s.querySelector('.ctx')!.classList.contains('on');
const openTabMenu = (s: ShadowRoot) => {
  const tab = s.querySelector<HTMLElement>('.tab')!;
  tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, clientX: 10, clientY: 10 }));
};

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

describe('moving <logbuch-split> in the DOM', () => {
  it('keeps its panes working and does not duplicate its window listeners', async () => {
    const spy = blurListeners();
    const a = document.body.appendChild(document.createElement('div'));
    const b = document.body.appendChild(document.createElement('div'));
    const { sp, s } = await split(a);
    const before = spy.count();
    expect(before).toBeGreaterThan(0);

    b.appendChild(sp);
    await tick(150);
    expect(sp.parentElement).toBe(b);
    expect(spy.count()).toBe(before);

    // the panes and their viewers still work
    expect(sp.names).toEqual(['a.log', 'b.log']);
    expect(sp.viewer('b.log')!.store.entries.length).toBe(20);
    sp.layout = 'tabs'; await tick();
    s.querySelectorAll<HTMLElement>('.tab')[1].click(); await tick();
    expect(s.querySelector('.tab[aria-selected="true"]')!.textContent).toContain('b.log');

    // the window listener of the split is still there: a window blur closes its menu
    openTabMenu(s);
    expect(menuOpen(s)).toBe(true);
    window.dispatchEvent(new Event('blur'));
    expect(menuOpen(s)).toBe(false);

    // moving twice in a row attaches nothing twice either
    a.appendChild(sp); b.appendChild(sp);
    await tick(150);
    expect(spy.count()).toBe(before);

    // removed for good: the split's listener goes (after the microtask)
    sp.remove();
    await tick(150);
    expect(spy.count()).toBeLessThan(before);
    spy.restore();
  });
});

describe('<logbuch-split> strings, locale and icons', () => {
  it('rewords its chrome and passes the table on to its panes', async () => {
    const { sp, s } = await split(document.body);
    expect(s.querySelector('.sync')!.textContent).toBe(' Sync time');
    expect(s.querySelector('[data-l="columns"]')!.textContent).toBe('Side by side');
    expect(s.querySelector('.tab')!.textContent).toBe('a.log✕');

    sp.strings = { 'split.sync': 'Zeit koppeln', 'split.columns': 'Nebeneinander', 'split.closed': ({ name }) => `${name} geschlossen` };
    sp.icons = { close: '<svg class="mine"></svg>' };
    await tick();
    expect(s.querySelector('.sync')!.textContent).toBe(' Zeit koppeln');
    expect(s.querySelector('[data-l="columns"]')!.textContent).toBe('Nebeneinander');
    expect(s.querySelector('.tab .x svg.mine')).not.toBeNull();
    expect(sp.viewer('a.log')!.strings['split.sync']).toBe('Zeit koppeln');

    s.querySelector<HTMLElement>('.tab .x')!.click(); await tick();
    expect(s.querySelector('.undo')!.textContent).toContain('a.log geschlossen');
    sp.strings = {};
    await tick();
    expect(s.querySelector('.undo')!.textContent).toContain('“a.log” closed');
    s.querySelector<HTMLElement>('.undo button')!.click(); await tick();
    expect(sp.names).toEqual(['a.log', 'b.log']);

    const later = sp.addPane('c.log', { text: LOG });
    expect(later.icons.close).toBe('<svg class="mine"></svg>');
    sp.locale = 'de';
    expect(sp.viewer('b.log')!.locale).toBe('de');
  });
});
