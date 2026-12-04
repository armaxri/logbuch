// @vitest-environment happy-dom
/**
 * attachZoom: Ctrl/⌘ + wheel zooms around the time under the pointer, a horizontal (or Shift) wheel pans, a drag on
 * a canvas selects a time range (with a visible selection box), a double click resets; `dragged()` tells a click
 * handler that the click ended a drag.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachZoom, type ZoomCallbacks } from '../src/zoom';

const rect = (left: number, width: number, top = 0, height = 40) =>
  ({ left, right: left + width, top, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

function setup(timeAtX: (c: HTMLCanvasElement, x: number) => number = (_c, x) => x * 10) {
  const root = document.createElement('div');
  const canvas = document.createElement('canvas');
  const label = document.createElement('span');
  root.append(label, canvas);
  document.body.appendChild(root);
  canvas.getBoundingClientRect = () => rect(10, 300);
  root.getBoundingClientRect = () => rect(0, 400);
  Object.defineProperty(canvas, 'clientWidth', { configurable: true, get: () => 200 });
  Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => 120 });
  Object.defineProperty(root, 'scrollTop', { configurable: true, get: () => 30 });
  const cb: { [K in keyof ZoomCallbacks]: ReturnType<typeof vi.fn> } = { onZoom: vi.fn(), onPan: vi.fn(), onRange: vi.fn(), onReset: vi.fn() };
  const spy = vi.fn(timeAtX);
  const z = attachZoom(root, spy, cb as unknown as ZoomCallbacks);
  return { root, canvas, label, cb, z, timeAtX: spy };
}

const wheel = (el: Element, init: WheelEventInit & { offsetX?: number }) => {
  const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  // happy-dom's WheelEvent is a UIEvent: no modifier keys or pointer position – add them as a browser has them
  for (const k of ['ctrlKey', 'metaKey', 'shiftKey', 'clientX', 'offsetX'] as const) {
    Object.defineProperty(ev, k, { value: init[k] ?? (k.endsWith('Key') ? false : 0) });
  }
  el.dispatchEvent(ev);
  return ev;
};
const mouse = (el: EventTarget, type: string, init: MouseEventInit = {}) => {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
  el.dispatchEvent(ev);
  return ev;
};

afterEach(() => { document.body.innerHTML = ''; });

describe('wheel', () => {
  it('Ctrl + wheel zooms around the time under the pointer (factor < 1 zooms in) and keeps the page from scrolling', () => {
    const { canvas, cb } = setup();
    const ev = wheel(canvas, { ctrlKey: true, deltaY: -150, clientX: 50 });
    expect(cb.onZoom).toHaveBeenCalledTimes(1);
    const [factor, t] = cb.onZoom.mock.calls[0];
    expect(factor).toBeCloseTo(Math.exp(-0.5));
    expect(t).toBe(500);
    expect(ev.defaultPrevented).toBe(true);
    expect(cb.onPan).not.toHaveBeenCalled();
  });

  it('⌘ + wheel zooms too and a large delta is clamped to one e-fold', () => {
    const { canvas, cb } = setup();
    wheel(canvas, { metaKey: true, deltaY: 5000, clientX: 0 });
    wheel(canvas, { ctrlKey: true, deltaY: -5000, clientX: 0 });
    expect(cb.onZoom.mock.calls[0][0]).toBeCloseTo(Math.E);
    expect(cb.onZoom.mock.calls[1][0]).toBeCloseTo(1 / Math.E);
  });

  it('a horizontal wheel pans by a fraction of the canvas width', () => {
    const { canvas, cb } = setup();
    const ev = wheel(canvas, { deltaX: 50, deltaY: 10 });
    expect(cb.onPan).toHaveBeenCalledWith(0.25);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('Shift + vertical wheel pans with the vertical delta', () => {
    const { canvas, cb } = setup();
    wheel(canvas, { shiftKey: true, deltaY: -100 });
    expect(cb.onPan).toHaveBeenCalledWith(-0.5);
  });

  it('a plain vertical wheel is left to the page (scrolling) and does not zoom or pan', () => {
    const { canvas, cb } = setup();
    const ev = wheel(canvas, { deltaY: 100 });
    expect(cb.onZoom).not.toHaveBeenCalled();
    expect(cb.onPan).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);
  });

  it('wheel events outside a canvas are ignored', () => {
    const { label, cb } = setup();
    const ev = wheel(label, { ctrlKey: true, deltaY: 100 });
    expect(cb.onZoom).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe('drag to select a range', () => {
  it('shows a selection box while dragging and reports the range on release', () => {
    const { root, canvas, cb, z } = setup();
    mouse(canvas, 'mousedown', { clientX: 100 });
    expect(root.querySelector('.zoomsel')).toBeNull();
    mouse(window, 'mousemove', { clientX: 160 });
    const sel = root.querySelector<HTMLElement>('.zoomsel')!;
    expect(sel).not.toBeNull();
    expect(sel.style.left).toBe('100px');
    expect(sel.style.width).toBe('60px');
    expect(sel.style.top).toBe('30px');
    expect(sel.style.height).toBe('120px');
    mouse(window, 'mouseup', { clientX: 160 });
    expect(cb.onRange).toHaveBeenCalledWith(1000, 1600);
    expect(root.querySelector('.zoomsel')).toBeNull();
    expect(z.dragged()).toBe(true);
  });

  it('dragged() is true only until the click that follows the drag has been handled', async () => {
    const { canvas, z } = setup();
    mouse(canvas, 'mousedown', { clientX: 100 });
    mouse(window, 'mousemove', { clientX: 200 });
    mouse(window, 'mouseup', { clientX: 200 });
    expect(z.dragged()).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(z.dragged()).toBe(false);
  });

  it('a drag to the left gives the range in time order, and the end is clamped to the canvas', () => {
    const { canvas, cb } = setup();
    mouse(canvas, 'mousedown', { clientX: 200 });
    mouse(window, 'mousemove', { clientX: -50 });
    mouse(window, 'mouseup', { clientX: -50 });
    // the canvas starts at x = 10
    expect(cb.onRange).toHaveBeenCalledWith(100, 2000);
  });

  it('the selection box is clamped to the canvas while dragging past its right edge', () => {
    const { root, canvas } = setup();
    mouse(canvas, 'mousedown', { clientX: 250 });
    mouse(window, 'mousemove', { clientX: 900 });
    const sel = root.querySelector<HTMLElement>('.zoomsel')!;
    expect(sel.style.left).toBe('250px');
    expect(sel.style.width).toBe('60px'); // right edge at 310
    mouse(window, 'mousemove', { clientX: 280 });
    expect(root.querySelectorAll('.zoomsel').length).toBe(1);
    mouse(window, 'mouseup', { clientX: 900 });
  });

  it('a tiny movement is a click, not a drag: no range, dragged() stays false', () => {
    const { root, canvas, cb, z } = setup();
    mouse(canvas, 'mousedown', { clientX: 100 });
    mouse(window, 'mousemove', { clientX: 103 });
    expect(root.querySelector('.zoomsel')).toBeNull();
    mouse(window, 'mouseup', { clientX: 103 });
    expect(cb.onRange).not.toHaveBeenCalled();
    expect(z.dragged()).toBe(false);
  });

  it('no range when start and end map to the same time', () => {
    const { canvas, cb, z } = setup(() => 42);
    mouse(canvas, 'mousedown', { clientX: 100 });
    mouse(window, 'mousemove', { clientX: 200 });
    mouse(window, 'mouseup', { clientX: 200 });
    expect(cb.onRange).not.toHaveBeenCalled();
    expect(z.dragged()).toBe(true);
  });

  it('only the primary button starts a drag, and only on a canvas', () => {
    const { root, canvas, label, cb } = setup();
    mouse(canvas, 'mousedown', { clientX: 100, button: 2 });
    mouse(window, 'mousemove', { clientX: 200 });
    mouse(window, 'mouseup', { clientX: 200 });
    mouse(label, 'mousedown', { clientX: 100 });
    mouse(window, 'mousemove', { clientX: 200 });
    mouse(window, 'mouseup', { clientX: 200 });
    expect(root.querySelector('.zoomsel')).toBeNull();
    expect(cb.onRange).not.toHaveBeenCalled();
  });

  it('stops listening to the window after the release', () => {
    const { root, canvas, cb } = setup();
    mouse(canvas, 'mousedown', { clientX: 100 });
    mouse(window, 'mousemove', { clientX: 200 });
    mouse(window, 'mouseup', { clientX: 200 });
    mouse(window, 'mousemove', { clientX: 250 });
    mouse(window, 'mouseup', { clientX: 250 });
    expect(root.querySelector('.zoomsel')).toBeNull();
    expect(cb.onRange).toHaveBeenCalledTimes(1);
  });
});

describe('double click', () => {
  it('on a canvas resets the zoom; elsewhere it does nothing', () => {
    const { canvas, label, cb } = setup();
    mouse(label, 'dblclick');
    expect(cb.onReset).not.toHaveBeenCalled();
    mouse(canvas, 'dblclick');
    expect(cb.onReset).toHaveBeenCalledTimes(1);
  });
});
