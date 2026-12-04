// @vitest-environment happy-dom
/**
 * Timeline (error/warning histogram over time): bucketing, text alternative, keyboard slider, click to jump,
 * drag to select a range, wheel zoom/pan, hover tip, context-menu lookup and what it draws.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogEntry } from '@logbuch/core';
import { Timeline, type TimelineCallbacks } from '../src/timeline';

/** A 2D context that records fillRect calls with the fill colour and alpha in effect. */
type Rect = { x: number; y: number; w: number; h: number; fill: string; alpha: number };
let rects: Rect[] = [];
function recordingContext() {
  const st = { fillStyle: '', globalAlpha: 1 };
  return new Proxy(st as Record<string, unknown>, {
    get: (t, k) => {
      if (k === 'fillRect') return (x: number, y: number, w: number, h: number) => rects.push({ x, y, w, h, fill: String(t.fillStyle), alpha: Number(t.globalAlpha) });
      if (k in t) return t[k as string];
      return () => undefined;
    },
    set: (t, k, v) => { t[k as string] = v; return true; },
  });
}
let origGetContext: unknown;
beforeEach(() => {
  rects = [];
  origGetContext = HTMLCanvasElement.prototype.getContext;
  (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = recordingContext;
});
afterEach(() => {
  (HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = origGetContext;
  document.body.innerHTML = '';
});

type E = { k: number | null; l?: string };
const key = (e: LogEntry) => (e as unknown as E).k;
const level = (e: LogEntry) => (e as unknown as E).l;
const entries = (xs: E[]) => xs as unknown as LogEntry[];

/** 400 px wide → 100 buckets; with range 0…100 bucket i covers [i, i+1). */
const DATA = entries([
  { k: 0, l: 'ERROR' }, // 0
  { k: null, l: 'ERROR' }, // 1: no time
  { k: 10, l: 'WARN' }, // 2
  { k: 10.5, l: 'INFO' }, // 3
  { k: 50, l: 'FATAL' }, // 4
  { k: 50.2, l: 'ERROR' }, // 5
  { k: 99.5 }, // 6
  { k: 150, l: 'ERROR' }, // 7: outside the range
]);

function make(extra: Partial<TimelineCallbacks> = {}, size = { w: 400, h: 40 }) {
  const mocks = { onJump: vi.fn(), onRange: vi.fn(), onZoom: vi.fn(), onPan: vi.fn() };
  const tl = new Timeline({ ...mocks, formatTime: (k: number) => `T${Math.round(k * 10) / 10}`, ...extra });
  Object.defineProperty(tl.el, 'clientWidth', { configurable: true, get: () => size.w });
  Object.defineProperty(tl.el, 'clientHeight', { configurable: true, get: () => size.h });
  tl.el.getBoundingClientRect = () => ({ left: 100, top: 0, right: 100 + size.w, bottom: size.h, width: size.w, height: size.h, x: 100, y: 0, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(tl.el);
  return { tl, cb: mocks };
}
const loaded = (extra: Partial<TimelineCallbacks> = {}) => {
  const m = make(extra);
  m.tl.update(DATA, key, level, { from: 0, to: 100 });
  rects = [];
  return m;
};

const kd = (el: Element, k: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(ev);
  return ev;
};
const mouse = (el: EventTarget, type: string, init: MouseEventInit & { offsetX?: number } = {}) => {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init } as MouseEventInit);
  el.dispatchEvent(ev);
  return ev;
};
const wheel = (el: Element, init: { deltaX?: number; deltaY?: number; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; offsetX?: number }) => {
  const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: init.deltaX, deltaY: init.deltaY });
  // happy-dom's WheelEvent lacks the MouseEvent fields
  for (const k of ['ctrlKey', 'metaKey', 'shiftKey', 'offsetX'] as const) Object.defineProperty(ev, k, { value: init[k] ?? (k === 'offsetX' ? 0 : false) });
  el.dispatchEvent(ev);
  return ev;
};

describe('buckets and text alternative', () => {
  it('starts as a focusable slider without data', () => {
    const { tl } = make();
    expect(tl.el.getAttribute('role')).toBe('slider');
    expect(tl.el.tabIndex).toBe(0);
    expect(tl.empty).toBe(true);
  });

  it('says so when the log has no times', () => {
    const { tl } = make();
    tl.update(entries([{ k: null }, { k: null }]), key, level);
    expect(tl.empty).toBe(true);
    expect(tl.at(150)).toBeNull();
  });

  it('counts lines, errors (ERROR and FATAL) and warnings in the range and names the peak', () => {
    const { tl } = make();
    tl.update(DATA, key, level, { from: 0, to: 100 });
    expect(tl.empty).toBe(false);
    expect(tl.el.getAttribute('aria-valuemax')).toBe('99');
    // line 7 lies outside the range, line 1 has no time
    expect(tl.el.getAttribute('aria-label')).toBe('Timeline T0 to T100: 6 lines, 3 errors, 1 warning, most at T50');
    expect(tl.el.getAttribute('aria-valuetext')).toBe('No time selected – use the arrow keys');
  });

  it('without a range spans the times of the entries; a single time gets a width of 1', () => {
    const { tl } = make();
    tl.update(entries([{ k: 5, l: 'INFO' }, { k: 5, l: 'INFO' }]), key, level);
    expect(tl.el.getAttribute('aria-label')).toBe('Timeline T5 to T6: 2 lines, 0 errors, 0 warnings');
    tl.update(entries([{ k: 1 }, { k: 9, l: 'WARN' }]), key, level);
    expect(tl.el.getAttribute('aria-label')).toMatch(/^Timeline T1 to T9: 2 lines, 0 errors, 1 warning, most at T/);
  });

  it('uses at least 20 and at most 400 buckets', () => {
    const narrow = make({}, { w: 10, h: 40 }).tl;
    narrow.update(DATA, key, level, { from: 0, to: 100 });
    expect(narrow.el.getAttribute('aria-valuemax')).toBe('19');
    const wide = make({}, { w: 5000, h: 40 }).tl;
    wide.update(DATA, key, level, { from: 0, to: 100 });
    expect(wide.el.getAttribute('aria-valuemax')).toBe('399');
  });
});

describe('drawing', () => {
  it('stacks other, warnings and errors per bucket in their colours', () => {
    const { tl } = make();
    tl.update(DATA, key, level, { from: 0, to: 100 });
    const fills = new Set(rects.map((r) => r.fill));
    expect(fills).toEqual(new Set(['#ff6b6b', '#f5a524', '#5b6678']));
    // bucket 10 holds a warning and an info line: two stacked rectangles, info (other) at the bottom
    const b10 = rects.filter((r) => Math.floor(r.x) === 40);
    expect(b10.map((r) => r.fill)).toEqual(['#5b6678', '#f5a524']);
    expect(b10[1].y + b10[1].h).toBeCloseTo(b10[0].y);
  });

  it('draws the overview bar when zoomed into a part of the whole log', () => {
    const { tl } = make();
    tl.update(DATA, key, level, { from: 0, to: 100 }, { min: 0, max: 400 });
    const bar = rects.filter((r) => r.h === 3);
    expect(bar).toHaveLength(2);
    expect(bar[0]).toMatchObject({ x: 0, w: 400, alpha: 0.35 });
    expect(bar[1]).toMatchObject({ x: 0, w: 100, fill: '#5aa9ff', alpha: 1 });
  });

  it('uses the light colour for other lines when the host is in light mode', () => {
    const host = document.createElement('div');
    host.setAttribute('data-mode', 'light');
    document.body.appendChild(host);
    const { tl } = make();
    host.attachShadow({ mode: 'open' }).appendChild(tl.el);
    tl.update(entries([{ k: 1, l: 'INFO' }]), key, level, { from: 0, to: 100 });
    expect(rects.map((r) => r.fill)).toContain('#a8b3c0');
  });

  it('draws nothing while it has no size', () => {
    const { tl } = make({}, { w: 0, h: 0 });
    tl.update(DATA, key, level, { from: 0, to: 100 });
    expect(rects).toHaveLength(0);
  });
});

describe('keyboard', () => {
  it('ignores keys while empty', () => {
    const { tl } = make();
    expect(kd(tl.el, 'ArrowRight').defaultPrevented).toBe(false);
  });

  it('arrows, Ctrl+arrows, Page keys, Home and End move the cursor over the buckets', () => {
    const { tl } = loaded();
    const now = () => Number(tl.el.getAttribute('aria-valuenow'));
    expect(kd(tl.el, 'ArrowRight').defaultPrevented).toBe(true);
    expect(now()).toBe(0);
    expect(tl.el.getAttribute('aria-valuetext')).toBe('T0: 1 line, 1 error');
    expect(tl.el.querySelector('.cur')!.classList.contains('on')).toBe(true);
    expect((tl.el.querySelector('.cur') as HTMLElement).style.left).toBe('0.5%');
    kd(tl.el, 'ArrowRight'); expect(now()).toBe(1);
    kd(tl.el, 'ArrowRight', { ctrlKey: true }); expect(now()).toBe(11);
    kd(tl.el, 'ArrowLeft', { metaKey: true }); expect(now()).toBe(1);
    kd(tl.el, 'PageDown'); expect(now()).toBe(11);
    kd(tl.el, 'PageUp'); expect(now()).toBe(1);
    kd(tl.el, 'ArrowLeft'); kd(tl.el, 'ArrowLeft'); expect(now()).toBe(0);
    kd(tl.el, 'End'); expect(now()).toBe(99);
    kd(tl.el, 'PageDown'); expect(now()).toBe(99);
    kd(tl.el, 'Home'); expect(now()).toBe(0);
  });

  it('the first ← or End starts at the last bucket', () => {
    const a = loaded().tl;
    kd(a.el, 'ArrowLeft');
    expect(a.el.getAttribute('aria-valuenow')).toBe('99');
    const b = loaded().tl;
    kd(b.el, 'End');
    expect(b.el.getAttribute('aria-valuenow')).toBe('99');
  });

  it('Shift+arrows select a time range from where the cursor was', () => {
    const { tl, cb } = loaded();
    kd(tl.el, 'ArrowRight'); kd(tl.el, 'ArrowRight'); // cursor on bucket 1
    kd(tl.el, 'ArrowRight', { shiftKey: true });
    expect(cb.onRange).toHaveBeenLastCalledWith(1, 3);
    kd(tl.el, 'ArrowRight', { shiftKey: true });
    expect(cb.onRange).toHaveBeenLastCalledWith(1, 4);
    kd(tl.el, 'Home', { shiftKey: true });
    expect(cb.onRange).toHaveBeenLastCalledWith(0, 2);
  });

  it('Shift+arrow without a cursor starts the range at the new position', () => {
    const { tl, cb } = loaded();
    kd(tl.el, 'ArrowRight', { shiftKey: true });
    expect(cb.onRange).toHaveBeenLastCalledWith(0, 1);
  });

  it('Enter / Space jump to the first line of the bucket, or of the next bucket with lines', () => {
    const { tl, cb } = loaded();
    kd(tl.el, 'Enter');
    expect(cb.onJump).not.toHaveBeenCalled(); // no cursor yet
    kd(tl.el, 'ArrowRight');
    kd(tl.el, 'Enter');
    expect(cb.onJump).toHaveBeenLastCalledWith(0);
    kd(tl.el, 'ArrowRight'); // bucket 1 is empty → next with lines is 10
    kd(tl.el, ' ');
    expect(cb.onJump).toHaveBeenLastCalledWith(2);
    kd(tl.el, 'End'); kd(tl.el, 'ArrowLeft'); kd(tl.el, 'ArrowLeft'); // bucket 97 … 99 holds line 6
    kd(tl.el, 'Enter');
    expect(cb.onJump).toHaveBeenLastCalledWith(6);
  });

  it('Enter on an empty bucket after the last line does nothing', () => {
    const { tl, cb } = make();
    tl.update(entries([{ k: 0 }]), key, level, { from: 0, to: 100 });
    kd(tl.el, 'End');
    kd(tl.el, 'Enter');
    expect(cb.onJump).not.toHaveBeenCalled();
  });

  it('Escape clears the range when there is a cursor, and is left to others otherwise', () => {
    const { tl, cb } = loaded();
    expect(kd(tl.el, 'Escape').defaultPrevented).toBe(false);
    expect(cb.onRange).not.toHaveBeenCalled();
    kd(tl.el, 'ArrowRight', { shiftKey: true });
    const ev = kd(tl.el, 'Escape');
    expect(ev.defaultPrevented).toBe(true);
    expect(cb.onRange).toHaveBeenLastCalledWith(null, null);
  });

  it('other keys are not handled', () => {
    const { tl } = loaded();
    expect(kd(tl.el, 'a').defaultPrevented).toBe(false);
  });

  it('keeps the cursor inside when the number of buckets shrinks', () => {
    const { tl } = loaded();
    kd(tl.el, 'End');
    Object.defineProperty(tl.el, 'clientWidth', { configurable: true, get: () => 80 });
    tl.update(DATA, key, level, { from: 0, to: 100 });
    expect(tl.el.getAttribute('aria-valuenow')).toBe('19');
  });
});

describe('mouse', () => {
  it('a click jumps to the first line of the bucket under the pointer (or the next bucket with lines)', () => {
    const { tl, cb } = loaded();
    mouse(tl.el, 'mousedown', { offsetX: 41 });
    const up = mouse(window, 'mouseup');
    expect(cb.onJump).toHaveBeenCalledWith(2);
    expect(up.defaultPrevented).toBe(true);
    mouse(tl.el, 'mousedown', { offsetX: 100 }); // bucket 25 is empty → bucket 50
    mouse(window, 'mouseup');
    expect(cb.onJump).toHaveBeenLastCalledWith(4);
    expect(cb.onRange).not.toHaveBeenCalled();
  });

  it('a click behind the last line does not jump', () => {
    const { tl, cb } = make();
    tl.update(entries([{ k: 0 }]), key, level, { from: 0, to: 100 });
    mouse(tl.el, 'mousedown', { offsetX: 300 });
    mouse(window, 'mouseup');
    expect(cb.onJump).not.toHaveBeenCalled();
  });

  it('a drag selects the time range under it and shows the selection while dragging', () => {
    const { tl, cb } = loaded();
    mouse(tl.el, 'mousedown', { offsetX: 200 });
    mouse(window, 'mousemove', { clientX: 140 }); // 40 px into the timeline (left edge at 100)
    const sel = rects.find((r) => r.fill.startsWith('rgba'));
    expect(sel).toMatchObject({ x: 40, w: 160, h: 40 });
    mouse(window, 'mouseup');
    expect(cb.onRange).toHaveBeenCalledWith(10, 50);
    expect(cb.onJump).not.toHaveBeenCalled();
  });

  it('a drag past the edges is clamped to the timeline', () => {
    const { tl, cb } = loaded();
    mouse(tl.el, 'mousedown', { offsetX: 200 });
    mouse(window, 'mousemove', { clientX: 5000 });
    mouse(window, 'mouseup');
    expect(cb.onRange).toHaveBeenCalledWith(50, 100);
  });

  it('ignores other buttons and an empty timeline', () => {
    const { tl, cb } = loaded();
    mouse(tl.el, 'mousedown', { offsetX: 0, button: 2 });
    mouse(window, 'mouseup');
    const e = make();
    mouse(e.tl.el, 'mousedown', { offsetX: 0 });
    mouse(window, 'mouseup');
    expect(cb.onJump).not.toHaveBeenCalled();
    expect(e.cb.onJump).not.toHaveBeenCalled();
  });

  it('a double click clears the time range', () => {
    const { tl, cb } = loaded();
    mouse(tl.el, 'dblclick');
    expect(cb.onRange).toHaveBeenCalledWith(null, null);
  });

  it('hover shows a tip with the counts of the bucket; leaving hides it', () => {
    const { tl } = loaded();
    const tip = tl.el.querySelector<HTMLElement>('.tip')!;
    mouse(tl.el, 'mousemove', { offsetX: 201 });
    expect(tip.style.display).toBe('block');
    expect(tip.textContent).toBe('T50 · 2 lines · 2 errors');
    expect(tip.style.left).toBe('211px');
    mouse(tl.el, 'mouseleave');
    expect(tip.style.display).toBe('none');
  });

  it('no tip while empty', () => {
    const { tl } = make();
    mouse(tl.el, 'mousemove', { offsetX: 10 });
    expect(tl.el.querySelector<HTMLElement>('.tip')!.style.display).toBe('');
  });
});

describe('wheel', () => {
  it('Ctrl/⌘ + wheel zooms around the time under the pointer', () => {
    const { tl, cb } = loaded();
    const ev = wheel(tl.el, { ctrlKey: true, deltaY: 300, offsetX: 100 });
    expect(ev.defaultPrevented).toBe(true);
    expect(cb.onZoom.mock.calls[0][0]).toBeCloseTo(Math.E);
    expect(cb.onZoom.mock.calls[0][1]).toBe(25);
    wheel(tl.el, { metaKey: true, deltaY: -30, offsetX: 0 });
    expect(cb.onZoom.mock.calls[1][0]).toBeCloseTo(Math.exp(-0.1));
  });

  it('a horizontal or Shift wheel pans by a fraction of the width', () => {
    const { tl, cb } = loaded();
    wheel(tl.el, { deltaX: 100, deltaY: 0 });
    wheel(tl.el, { shiftKey: true, deltaY: -40 });
    expect(cb.onPan.mock.calls).toEqual([[0.25], [-0.1]]);
  });

  it('a vertical wheel scrolls the page; nothing happens while empty or without handlers', () => {
    const { tl, cb } = loaded();
    expect(wheel(tl.el, { deltaY: 100 }).defaultPrevented).toBe(false);
    const e = make();
    expect(wheel(e.tl.el, { ctrlKey: true, deltaY: 100 }).defaultPrevented).toBe(false);
    const bare = make({ onZoom: undefined, onPan: undefined });
    bare.tl.update(DATA, key, level, { from: 0, to: 100 });
    expect(() => wheel(bare.tl.el, { ctrlKey: true, deltaY: 100 })).not.toThrow();
    expect(cb.onZoom).not.toHaveBeenCalled();
  });
});

describe('at() for context menus', () => {
  it('gives the time, bucket and first line under a viewport x position', () => {
    const { tl } = loaded();
    expect(tl.at(140)).toEqual({ t: 10, from: 10, to: 11, first: 2 });
    // an empty bucket refers to the next one with lines
    expect(tl.at(120)).toEqual({ t: 5, from: 10, to: 11, first: 2 });
    // behind the last line: the bucket itself, without a line
    const { tl: one } = make();
    one.update(entries([{ k: 0 }]), key, level, { from: 0, to: 100 });
    expect(one.at(300)).toMatchObject({ t: 50, from: 50, first: -1 });
  });
});
