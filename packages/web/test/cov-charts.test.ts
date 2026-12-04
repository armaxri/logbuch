// @vitest-environment happy-dom
/**
 * Charts (small multiples of metric series): grouping, series colours, legend values (last / at the cursor),
 * text alternative, value and count rendering (sparse lines, dense min/max bands, count bars), click to the
 * nearest point, edit/remove buttons, context-menu lookup, cursor/marker overlays and resize.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MetricSeries } from '@logbuch/core';
import { Charts, MIN_CHART_HEIGHT, type ChartCallbacks } from '../src/charts';

type Call = { op: string; args: unknown[]; fill: string; stroke: string; alpha: number };
let calls: Call[] = [];
function recordingContext() {
  const st: Record<string, unknown> = { fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1 };
  return new Proxy(st, {
    get: (t, k) => {
      if (typeof k === 'string' && k in t) return t[k];
      return (...args: unknown[]) => { calls.push({ op: String(k), args, fill: String(t.fillStyle), stroke: String(t.strokeStyle), alpha: Number(t.globalAlpha) }); };
    },
    set: (t, k, v) => { t[k as string] = v; return true; },
  });
}
let orig: unknown;
beforeEach(() => {
  calls = [];
  orig = HTMLCanvasElement.prototype.getContext;
  (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = recordingContext;
});
afterEach(() => {
  (HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = orig;
  document.body.innerHTML = '';
});

const series = (p: Partial<MetricSeries> & { t: number[]; v?: number[] }): MetricSeries => ({
  metric: 'temp', chart: 'temp', key: '', kind: 'value', ids: p.t.map((_, i) => 100 + i), v: p.v ?? p.t.map(() => 1), ...p,
});
const TEMP = series({ unit: '°C', t: [0, 100, 200, 300], v: [20, 22.5, 21, 30], color: '#abcdef' });
const HOSTS = [series({ metric: 'lat', chart: 'lat', key: 'gw-1', t: [0, 500], v: [5, 1500], ids: [1, 2] }), series({ metric: 'lat', chart: 'lat', key: 'gw-2', t: [250], v: [7.25], ids: [3], color: '#111111' })];
const HITS = series({ metric: 'hits', chart: 'hits', kind: 'count', t: [10, 12, 400], ids: [7, 8, 9] });

function make(extra: Partial<ChartCallbacks> = {}) {
  const mocks = {
    onJump: vi.fn(), onCursor: vi.fn(), onEdit: vi.fn(), onRemove: vi.fn(),
    onZoom: vi.fn(), onPan: vi.fn(), onRange: vi.fn(), onReset: vi.fn(),
  };
  const c = new Charts({ ...mocks, formatTime: (k: number) => `T${k}`, ...extra });
  document.body.appendChild(c.el);
  return { c, cb: mocks };
}
const chart = (c: Charts, name: string) => c.el.querySelector<HTMLElement>(`[data-chart="${name}"]`)!;
/** Canvases 100 px wide from x = 0: with the range 0…1000 one px is 10 time units. */
function sizeCanvases(c: Charts) {
  for (const cv of c.el.querySelectorAll('canvas')) {
    cv.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 64, width: 100, height: 64, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    Object.defineProperty(cv, 'clientWidth', { configurable: true, get: () => 100 });
  }
}
const loaded = () => {
  const m = make();
  m.c.update([TEMP, ...HOSTS, HITS], 0, 1000);
  sizeCanvases(m.c);
  calls = [];
  return m;
};
const mouse = (el: EventTarget, type: string, init: MouseEventInit = {}) => {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
  el.dispatchEvent(ev);
  return ev;
};
const legendValues = (c: Charts, name: string) => [...chart(c, name).querySelectorAll('.li')].map((x) => x.textContent);

describe('charts and legends', () => {
  it('groups series into one chart per chart name, in order', () => {
    const { c } = make();
    c.update([TEMP, ...HOSTS, HITS], 0, 1000);
    expect(c.size).toBe(3);
    expect([...c.el.querySelectorAll<HTMLElement>('.chart')].map((x) => x.dataset.chart)).toEqual(['temp', 'lat', 'hits']);
    expect(MIN_CHART_HEIGHT).toBe(64);
    expect(chart(c, 'temp').querySelector('canvas')!.style.height).toBe('64px');
  });

  it('shows the last value with its unit, the range and the name with unit', () => {
    const { c } = loaded();
    expect(legendValues(c, 'temp')).toEqual(['30 °C']);
    expect(chart(c, 'temp').querySelector('.cn')!.textContent).toBe('temp (°C)');
    expect(chart(c, 'temp').querySelector('.range')!.textContent).toBe('20 – 30');
  });

  it('several series are named by their key; values ≥ 1000 lose decimals, small ones get two', () => {
    const { c } = loaded();
    expect(legendValues(c, 'lat')).toEqual(['gw-1 1500', 'gw-2 7.25']);
  });

  it('count charts show the number of lines and say “per interval”', () => {
    const { c } = loaded();
    expect(legendValues(c, 'hits')).toEqual(['3×']);
    expect(chart(c, 'hits').querySelector('.cn')!.textContent).toBe('hits per interval');
    expect(chart(c, 'hits').querySelector('.range')!.textContent).toBe('');
  });

  it('a series colour is used when safe and for the first series only; the others take the palette', () => {
    const { c } = loaded();
    const swatch = (name: string) => [...chart(c, name).querySelectorAll('.li i')].map((i) => /background:(.*)/.exec(i.getAttribute('data-css')!)![1]);
    expect(swatch('temp')).toEqual(['#abcdef']);
    expect(swatch('lat')).toEqual(['#5aa9ff', '#f5a524']);
    c.update([{ ...TEMP, color: 'url(evil)' }], 0, 1000);
    expect(swatch('temp')).toEqual(['#5aa9ff']);
  });

  it('with a cursor the legend shows the value at that time and the time itself', () => {
    const { c } = loaded();
    c.setCursor(150);
    expect(legendValues(c, 'temp')).toEqual(['22.5 °C']);
    expect(chart(c, 'temp').querySelector('.when')!.textContent).toBe('T150');
    expect(legendValues(c, 'hits')).toEqual(['']); // counts have no value at a point
    c.setCursor(null);
    expect(legendValues(c, 'temp')).toEqual(['30 °C']);
    expect(chart(c, 'temp').querySelector('.when')).toBeNull();
  });

  it('own charts can be edited and removed; configured ones are edited as a copy and hidden', () => {
    const { c } = loaded();
    expect(chart(c, 'temp').querySelector('[data-ca="remove"]')!.getAttribute('title')).toBe('Remove chart');
    c.configured.add('temp');
    c.update([TEMP], 0, 1000);
    expect(chart(c, 'temp').querySelector('[data-ca="remove"]')!.getAttribute('title')).toBe('Hide chart (from configuration)');
    expect(chart(c, 'temp').querySelector('[data-ca="edit"]')!.getAttribute('title')).toMatch(/own copy/);
  });

  it('keeps the DOM while the set of charts stays the same', () => {
    const { c } = loaded();
    const before = chart(c, 'temp');
    c.update([TEMP, ...HOSTS, HITS], 0, 500);
    expect(chart(c, 'temp')).toBe(before);
    c.update([TEMP], 0, 500);
    expect(c.size).toBe(1);
    expect(chart(c, 'temp')).not.toBe(before);
  });
});

describe('text alternative', () => {
  it('names the chart, its range and the last value of each series', () => {
    const { c } = loaded();
    const label = (n: string) => chart(c, n).querySelector('canvas')!.getAttribute('aria-label');
    expect(label('temp')).toBe('Chart temp, 20 to 30 °C – last 30 °C');
    expect(label('lat')).toBe('Chart lat, 5 to 1500 – gw-1: last 1500; gw-2: last 7.25');
    expect(label('hits')).toMatch(/^Chart hits \(lines per interval\) – 3 lines$/);
  });

  it('says when a series has no values, and names series by metric when they share a chart', () => {
    const { c } = make();
    c.update([series({ metric: 'a', chart: 'mix', t: [] }), series({ metric: 'b', chart: 'mix', t: [1], v: [0.5] })], 0, 10);
    expect(chart(c, 'mix').querySelector('canvas')!.getAttribute('aria-label')).toBe('Chart mix, -0.50 to 1.50 – a: no values; b: last 0.50');
    expect(legendValues(c, 'mix')).toEqual(['a ', 'b 0.50']);
  });
});

describe('drawing', () => {
  it('a sparse value series is a line with dots in its colour', () => {
    const { c } = make();
    c.update([TEMP], 0, 1000);
    const strokes = calls.filter((x) => x.op === 'stroke').map((x) => x.stroke);
    expect(strokes).toContain('#abcdef');
    const dots = calls.filter((x) => x.op === 'arc');
    expect(dots).toHaveLength(4);
  });

  it('a dense value series is drawn as a min/max band plus a mean line', () => {
    const { c } = make();
    const t = Array.from({ length: 2000 }, (_, i) => i);
    c.update([series({ t, v: t.map((i) => i % 10) })], 0, 2000);
    expect(calls.filter((x) => x.op === 'arc')).toHaveLength(0);
    const band = calls.filter((x) => x.op === 'fillRect' && x.alpha === 0.25);
    expect(band.length).toBeGreaterThan(100);
    expect(calls.filter((x) => x.op === 'lineTo').length).toBeGreaterThan(100);
  });

  it('count series are bars, side by side when a chart has several', () => {
    const { c } = make();
    c.update([HITS], 0, 1000);
    const one = calls.filter((x) => x.op === 'fillRect');
    expect(one.length).toBe(2); // 10 and 12 share a bucket, 400 has its own
    expect(one.every((x) => x.alpha === 0.9)).toBe(true);
    calls = [];
    c.update([HITS, { ...HITS, key: 'b', t: [10], v: [1], ids: [7] }], 0, 1000);
    const two = calls.filter((x) => x.op === 'fillRect');
    expect(two.every((x) => x.alpha === 0.75)).toBe(true);
    expect(two.length).toBe(3);
    expect(c.el.querySelector('canvas')!.getAttribute('aria-label')).toBe('Chart hits (lines per interval) – hits: 3 lines; b: 1 line');
  });

  it('a constant series and a zero-width range still give a usable scale', () => {
    const { c } = make();
    c.update([series({ t: [5, 5], v: [3, 3] })], 5, 5);
    expect(chart(c, 'temp').querySelector('.range')!.textContent).toBe('2 – 4');
    expect(calls.filter((x) => x.op === 'lineTo').every((x) => x.args.every((a) => Number.isFinite(a as number)))).toBe(true);
  });

  it('cursor (solid) and marker (dashed) are drawn over every chart', () => {
    const { c } = loaded();
    c.setMarker(100);
    expect(calls.filter((x) => x.op === 'setLineDash').map((x) => x.args[0])).toEqual([[3, 3], [3, 3], [3, 3]]);
    calls = [];
    c.setMarker(null);
    c.setCursor(10);
    expect(calls.filter((x) => x.op === 'setLineDash').map((x) => x.args[0])).toEqual([[], [], []]);
  });

  it('resize re-draws all charts', () => {
    const { c } = loaded();
    c.resize();
    expect(calls.filter((x) => x.op === 'drawImage')).toHaveLength(3);
    expect(calls.filter((x) => x.op === 'arc').length).toBeGreaterThan(0);
  });
});

describe('pointer', () => {
  it('hover reports the time under the pointer; leaving clears it', () => {
    const { c, cb } = loaded();
    mouse(chart(c, 'temp').querySelector('canvas')!, 'mousemove', { clientX: 42 });
    expect(cb.onCursor).toHaveBeenLastCalledWith(420);
    mouse(chart(c, 'temp').querySelector('.legend')!, 'mousemove', { clientX: 42 });
    expect(cb.onCursor).toHaveBeenCalledTimes(1);
    mouse(c.el, 'mouseleave');
    expect(cb.onCursor).toHaveBeenLastCalledWith(null);
  });

  it('a click jumps to the nearest point of any series in the chart', () => {
    const { c, cb } = loaded();
    mouse(chart(c, 'temp').querySelector('canvas')!, 'click', { clientX: 16, detail: 1 }); // t = 160 → point at 200
    expect(cb.onJump).toHaveBeenLastCalledWith(102);
    mouse(chart(c, 'lat').querySelector('canvas')!, 'click', { clientX: 30, detail: 1 }); // t = 300 → gw-2 at 250
    expect(cb.onJump).toHaveBeenLastCalledWith(3);
    mouse(chart(c, 'lat').querySelector('canvas')!, 'click', { clientX: 90, detail: 1 }); // t = 900 → gw-1 at 500
    expect(cb.onJump).toHaveBeenLastCalledWith(2);
  });

  it('a click on a chart without points, on the legend or after a zoom drag does not jump', () => {
    const { c, cb } = make();
    c.update([series({ t: [] })], 0, 1000);
    sizeCanvases(c);
    mouse(chart(c, 'temp').querySelector('canvas')!, 'click', { clientX: 10, detail: 1 });
    mouse(chart(c, 'temp').querySelector('.legend')!, 'click', { clientX: 10, detail: 1 });
    const l = loaded();
    const canvas = chart(l.c, 'temp').querySelector('canvas')!;
    mouse(canvas, 'mousedown', { clientX: 10 });
    mouse(window, 'mousemove', { clientX: 50 });
    mouse(window, 'mouseup', { clientX: 50 });
    expect(l.cb.onRange).toHaveBeenCalledWith(100, 500);
    mouse(canvas, 'click', { clientX: 50, detail: 1 });
    expect(cb.onJump).not.toHaveBeenCalled();
    expect(l.cb.onJump).not.toHaveBeenCalled();
  });

  it('edit and remove act on every metric drawn in the chart, once each', () => {
    const { c, cb } = make();
    c.update([...HOSTS, series({ metric: 'lat2', chart: 'lat', t: [1] })], 0, 1000);
    mouse(chart(c, 'lat').querySelector('[data-ca="edit"]')!, 'mousedown');
    expect(cb.onEdit.mock.calls).toEqual([['lat'], ['lat2']]);
    mouse(chart(c, 'lat').querySelector('[data-ca="remove"]')!, 'mousedown');
    expect(cb.onRemove.mock.calls).toEqual([['lat'], ['lat2']]);
    // a click on these buttons does not jump
    mouse(chart(c, 'lat').querySelector('[data-ca="remove"]')!, 'click', { detail: 1 });
    expect(cb.onJump).not.toHaveBeenCalled();
  });

  it('wheel and double click on a chart reach the zoom callbacks', () => {
    const { c, cb } = loaded();
    const canvas = chart(c, 'temp').querySelector('canvas')!;
    const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 30 });
    Object.defineProperty(ev, 'metaKey', { value: true });
    Object.defineProperty(ev, 'clientX', { value: 75 });
    canvas.dispatchEvent(ev);
    expect(cb.onZoom.mock.calls[0][0]).toBeCloseTo(Math.exp(0.1));
    expect(cb.onZoom.mock.calls[0][1]).toBe(750);
    mouse(canvas, 'dblclick');
    expect(cb.onReset).toHaveBeenCalledTimes(1);
  });
});

describe('hitAt for context menus', () => {
  it('on the canvas: chart, metrics, time and nearest point', () => {
    const { c } = loaded();
    expect(c.hitAt({ target: chart(c, 'lat').querySelector('canvas'), clientX: 20 })).toEqual({ name: 'lat', metrics: ['lat'], t: 200, nearest: 3 });
  });

  it('on the legend: chart and metrics only; elsewhere null', () => {
    const { c } = loaded();
    expect(c.hitAt({ target: chart(c, 'temp').querySelector('.cn'), clientX: 0 })).toEqual({ name: 'temp', metrics: ['temp'], t: null, nearest: null });
    expect(c.hitAt({ target: document.body, clientX: 0 })).toBeNull();
    expect(c.hitAt({ target: null, clientX: 0 })).toBeNull();
  });
});
