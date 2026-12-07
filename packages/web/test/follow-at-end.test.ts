// @vitest-environment happy-dom
// Scrolling (back) to the end of a live log turns Follow on again – also for lines pushed with appendLines.
import { afterEach, describe, expect, it } from 'vitest';
import '@logbuch/web';

type V = any;
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
afterEach(async () => { await tick(60); for (const x of [...document.querySelectorAll('logbuch-viewer')]) x.remove(); localStorage.clear(); });
const sr = (v: V): ShadowRoot => v.shadowRoot;
const el = (v: V, k: string) => sr(v).querySelector(`[data-k="${k}"]`) as HTMLElement;
const following = (v: V) => el(v, 'followBtn').classList.contains('on');

/** A live viewer (lines from appendLines) whose scroller reports a 100-line log in a 200 px window. */
async function live(): Promise<{ v: V; sc: HTMLElement; setTop: (t: number) => void }> {
  const v = document.createElement('logbuch-viewer') as V;
  document.body.appendChild(v);
  v.appendLines(Array.from({ length: 100 }, (_, i) => `line ${i}`));
  await tick();
  const sc = el(v, 'scroller');
  let top = 0;
  Object.defineProperty(sc, 'scrollHeight', { configurable: true, get: () => 2000 });
  Object.defineProperty(sc, 'clientHeight', { configurable: true, get: () => 200 });
  Object.defineProperty(sc, 'scrollTop', { configurable: true, get: () => top, set: (x: number) => { top = x; } });
  return { v, sc, setTop: (t) => { top = t; } };
}
const scrollTo = (sc: HTMLElement, set: (t: number) => void, top: number) => {
  sc.dispatchEvent(new WheelEvent('wheel', { deltaY: top ? 100 : -100 }));
  set(top);
  sc.dispatchEvent(new Event('scroll'));
};

describe('Follow at the end', () => {
  it('scrolling up stops following, scrolling back to the end follows again', async () => {
    const { v, sc, setTop } = await live();
    expect(v.live).toBe(true);
    expect(following(v)).toBe(true);
    scrollTo(sc, setTop, 500);
    expect(following(v)).toBe(false);
    scrollTo(sc, setTop, 1800);
    expect(following(v)).toBe(true);
  });
  it('wheeling down while already at the end follows again (no scroll event there)', async () => {
    const { v, sc, setTop } = await live();
    v.follow = false; v.syncFollow();
    setTop(1800);
    sc.dispatchEvent(new WheelEvent('wheel', { deltaY: 40 }));
    expect(following(v)).toBe(true);
  });
  it('a scroll the viewer makes itself (bringing a clicked line into view) does not follow again', async () => {
    const { v, sc, setTop } = await live();
    v.follow = false; v.syncFollow();
    setTop(1800);
    sc.dispatchEvent(new Event('scroll'));
    expect(following(v)).toBe(false);
  });
  it('a static file has nothing to follow', async () => {
    const v = document.createElement('logbuch-viewer') as V;
    document.body.appendChild(v);
    await v.load(Array.from({ length: 100 }, (_, i) => `line ${i}`));
    const sc = el(v, 'scroller');
    Object.defineProperty(sc, 'scrollHeight', { configurable: true, get: () => 2000 });
    Object.defineProperty(sc, 'clientHeight', { configurable: true, get: () => 200 });
    Object.defineProperty(sc, 'scrollTop', { configurable: true, get: () => 1800, set: () => {} });
    v.follow = false;
    sc.dispatchEvent(new WheelEvent('wheel', { deltaY: 40 }));
    expect(v.follow).toBe(false);
  });
});
