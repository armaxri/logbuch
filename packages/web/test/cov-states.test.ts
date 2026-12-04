// @vitest-environment happy-dom
/**
 * State machine lanes: one block per machine, colours by the meaning of state names, header legend and hover info,
 * text alternative, click to jump (to a transition or the start of a state), violation stepping, edit/remove
 * buttons, context-menu lookup, cursor/marker overlays and the shared zoom gestures.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineResult } from '@logbuch/core';
import { StateLanes, type StateLanesCallbacks } from '../src/states';

type Call = { op: string; args: unknown[]; fill: string; stroke: string };
let calls: Call[] = [];
function recordingContext() {
  const st: Record<string, unknown> = { fillStyle: '', strokeStyle: '', globalAlpha: 1, font: '', textBaseline: '' };
  return new Proxy(st, {
    get: (t, k) => {
      if (k === 'measureText') return (s: string) => ({ width: s.length * 6 });
      if (typeof k === 'string' && k in t) return t[k];
      return (...args: unknown[]) => { calls.push({ op: String(k), args, fill: String(t.fillStyle), stroke: String(t.strokeStyle) }); };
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

const CONN: MachineResult = {
  name: 'conn',
  states: ['booting', 'running', 'crashed'],
  violations: 1,
  instances: [
    {
      key: 'a',
      segments: [{ state: 'booting', from: 0, to: 100, id: 1 }, { state: 'running', from: 100, to: 600, id: 2 }, { state: 'crashed', from: 600, to: 1000, id: 3 }],
      transitions: [{ from: 'booting', to: 'running', t: 100, id: 2, allowed: true }, { from: 'running', to: 'crashed', t: 600, id: 3, allowed: false }],
    },
    { key: 'b', segments: [{ state: 'running', from: 0, to: 1000, id: 10 }], transitions: [] },
  ],
};
const SOLO: MachineResult = { name: 'solo', states: ['x'], violations: 0, instances: [{ key: '', segments: [], transitions: [] }] };

function make(extra: Partial<StateLanesCallbacks> = {}) {
  const mocks = {
    onJump: vi.fn(), onCursor: vi.fn(), onEdit: vi.fn(), onRemove: vi.fn(),
    onZoom: vi.fn(), onPan: vi.fn(), onRange: vi.fn(), onReset: vi.fn(),
  };
  const s = new StateLanes({ ...mocks, formatTime: (k: number) => `T${k}`, ...extra });
  document.body.appendChild(s.el);
  return { s, cb: mocks };
}
/** Canvases are 100 px wide starting at x = 0, y = 0: with the range 0…1000 one px is 10 time units. */
function sizeCanvases(s: StateLanes) {
  for (const c of s.el.querySelectorAll('canvas')) {
    c.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 36, width: 100, height: 36, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    Object.defineProperty(c, 'clientWidth', { configurable: true, get: () => 100 });
  }
}
const loaded = (extra: Partial<StateLanesCallbacks> = {}) => {
  const m = make(extra);
  m.s.update([CONN, SOLO], 0, 1000, {});
  sizeCanvases(m.s);
  calls = [];
  return m;
};
const box = (s: StateLanes, name: string) => s.el.querySelector<HTMLElement>(`[data-machine="${name}"]`)!;
const mouse = (el: EventTarget, type: string, init: MouseEventInit = {}) => {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
  el.dispatchEvent(ev);
  return ev;
};
/** The colour the header legend shows for a state. */
const legendColor = (s: StateLanes, machine: string, state: string) => {
  const li = [...box(s, machine).querySelectorAll('.li')].find((x) => x.textContent === state);
  return /background:([^"]+)/.exec(li?.querySelector('i')?.getAttribute('data-css') ?? '')?.[1];
};

describe('blocks and text alternative', () => {
  it('builds one block per machine with a canvas lane per instance and a label naming the current states', () => {
    const { s } = make();
    expect(s.size).toBe(0);
    s.update([CONN, SOLO], 0, 1000, {});
    expect(s.size).toBe(2);
    const c = box(s, 'conn').querySelector('canvas')!;
    expect(c.getAttribute('role')).toBe('img');
    expect(c.style.height).toBe('36px');
    expect(c.getAttribute('aria-label')).toBe('State machine conn, 2 instances – now a: crashed; b: running – 1 unexpected transitions');
    expect(box(s, 'solo').querySelector('canvas')!.getAttribute('aria-label')).toBe('State machine solo, 1 instance – now solo: no state');
  });

  it('lists at most 12 current states in the label', () => {
    const { s } = make();
    const many: MachineResult = { name: 'm', states: ['up'], violations: 0, instances: Array.from({ length: 14 }, (_, i) => ({ key: `k${i}`, segments: [{ state: 'up', from: 0, to: 1, id: i }], transitions: [] })) };
    s.update([many], 0, 1, {});
    const label = box(s, 'm').querySelector('canvas')!.getAttribute('aria-label')!;
    expect(label).toContain('k11: up …');
    expect(label).not.toContain('k12');
  });

  it('keeps the DOM when only the data changes, rebuilds it when machines or instance counts change', () => {
    const { s } = make();
    s.update([CONN, SOLO], 0, 1000, {});
    const before = box(s, 'conn');
    s.update([{ ...CONN, violations: 0 }, SOLO], 0, 1000, {});
    expect(box(s, 'conn')).toBe(before);
    expect(box(s, 'conn').querySelector('.viol')).toBeNull();
    s.update([{ ...CONN, instances: CONN.instances.slice(0, 1) }, SOLO], 0, 1000, {});
    expect(box(s, 'conn')).not.toBe(before);
    s.update([SOLO], 0, 1000, {});
    expect(s.size).toBe(1);
  });
});

describe('colours and header', () => {
  it('colours states by meaning: good, retry, warning, error, starting, else a palette', () => {
    const { s } = make();
    const states = ['running', 'reconnecting', 'degraded', 'crashed', 'booting', 'zebra', 'quux'];
    s.update([{ name: 'm', states, violations: 0, instances: [] }], 0, 1, {});
    expect(states.map((x) => legendColor(s, 'm', x))).toEqual(['#46c37b', '#c084fc', '#f5a524', '#ff6b6b', '#5aa9ff', '#94a3b8', '#5aa9ff']); // palette by position: 5, then 6 % 6 = 0
  });

  it('a configured colour wins when it is safe; unsafe ones fall back to the meaning', () => {
    const { s } = make();
    s.update([CONN], 0, 1000, { conn: { running: '#123456', crashed: 'url(javascript:x)' } });
    expect(legendColor(s, 'conn', 'running')).toBe('#123456');
    expect(legendColor(s, 'conn', 'crashed')).toBe('#ff6b6b');
  });

  // BUG (states.ts:24, :28): the "good" pattern is anchored only at the start of a word, so names that merely
  // begin with up/ok/run … count as good ("upgrade_failed" is green), and "disconnected" fails every error
  // pattern but matches "connect" and is drawn in the blue of starting states.
  it('failure states whose names start with “up” or contain “connect” get a failure colour', () => {
    const { s } = make();
    s.update([{ name: 'm', states: ['upgrade_failed', 'disconnected'], violations: 0, instances: [] }], 0, 1, {});
    expect(legendColor(s, 'm', 'upgrade_failed')).toBe('#ff6b6b');
    expect(legendColor(s, 'm', 'disconnected')).toBe('#ff6b6b');
  });

  it('the header names the machine, instances, violations and has edit/remove buttons; configured machines are hidden instead', () => {
    const { s } = loaded();
    const head = box(s, 'conn').querySelector('.shead')!;
    expect(head.querySelector('.cn')!.textContent).toBe('conn (2 instances)');
    expect(head.querySelector('.viol')!.textContent).toContain('1 unexpected');
    expect(head.querySelector('[data-sa="edit"]')!.getAttribute('title')).toBe('Edit how states are read');
    expect(head.querySelector('[data-sa="remove"]')!.getAttribute('title')).toBe('Remove');
    s.configured.add('conn');
    s.update([CONN, SOLO], 0, 1000, {});
    expect(box(s, 'conn').querySelector('[data-sa="remove"]')!.getAttribute('title')).toBe('Hide (from configuration)');
    expect(box(s, 'conn').querySelector('[data-sa="edit"]')!.getAttribute('title')).toMatch(/own copy/);
  });
});

describe('pointer', () => {
  it('hover over a lane reports the time and shows the state, its span and duration in the header', () => {
    const { s, cb } = loaded();
    const canvas = box(s, 'conn').querySelector('canvas')!;
    mouse(canvas, 'mousemove', { clientX: 30, clientY: 5 });
    expect(cb.onCursor).toHaveBeenLastCalledWith(300);
    expect(box(s, 'conn').querySelector('.when')!.textContent).toBe('a · running · T100 → T600 (500 ms)');
    mouse(canvas, 'mousemove', { clientX: 50, clientY: 20 }); // lane of b
    expect(box(s, 'conn').querySelector('.when')!.textContent).toBe('b · running · T0 → T1000 (1.0 s)');
    mouse(canvas, 'mousemove', { clientX: 50, clientY: 80 }); // below the lanes: no state
    expect(box(s, 'conn').querySelector('.when')).toBeNull();
    expect(box(s, 'conn').querySelector('.li')).not.toBeNull();
    mouse(canvas, 'mousemove', { clientX: 30, clientY: 5 });
    mouse(s.el, 'mouseleave');
    expect(cb.onCursor).toHaveBeenLastCalledWith(null);
    expect(box(s, 'conn').querySelector('.when')).toBeNull();
  });

  it('outside a canvas the cursor is cleared', () => {
    const { s, cb } = loaded();
    mouse(box(s, 'conn').querySelector('.shead')!, 'mousemove', { clientX: 30 });
    expect(cb.onCursor).toHaveBeenLastCalledWith(null);
  });

  it('formats durations in s, min and h', () => {
    const { s } = make();
    const H = 3_600_000;
    s.update([{
      name: 'd', states: ['p', 'q', 'r'], violations: 0,
      instances: [{ key: '', segments: [{ state: 'p', from: 0, to: 30_000, id: 1 }, { state: 'q', from: 30_000, to: 30_000 + 125_000, id: 2 }, { state: 'r', from: 155_000, to: 155_000 + 2.5 * H, id: 3 }], transitions: [] }],
    }], 0, 155_000 + 2.5 * H, {});
    sizeCanvases(s);
    const canvas = box(s, 'd').querySelector('canvas')!;
    const span = 155_000 + 2.5 * H;
    const at = (t: number) => { mouse(canvas, 'mousemove', { clientX: (t / span) * 100, clientY: 1 }); return box(s, 'd').querySelector('.when')!.textContent!; };
    expect(at(10_000)).toMatch(/\(30\.0 s\)$/);
    expect(at(100_000)).toMatch(/\(2 min 5 s\)$/);
    expect(at(H)).toMatch(/\(2\.5 h\)$/);
  });

  it('a click near a transition jumps to it, elsewhere to the start of the state', () => {
    const { s, cb } = loaded();
    const canvas = box(s, 'conn').querySelector('canvas')!;
    mouse(canvas, 'click', { clientX: 58, clientY: 5 }); // t = 580, 2 px from the transition at 600
    expect(cb.onJump).toHaveBeenLastCalledWith(3);
    mouse(canvas, 'click', { clientX: 35, clientY: 5 }); // t = 350, far from both transitions → running started at line 2
    expect(cb.onJump).toHaveBeenLastCalledWith(2);
    mouse(canvas, 'click', { clientX: 35, clientY: 20 }); // lane b has no transitions
    expect(cb.onJump).toHaveBeenLastCalledWith(10);
    cb.onJump.mockClear();
    mouse(canvas, 'click', { clientX: 35, clientY: 80 }); // no lane
    mouse(box(s, 'conn').querySelector('.shead')!, 'click', { clientX: 35 });
    expect(cb.onJump).not.toHaveBeenCalled();
  });

  it('the click that ends a zoom drag does not jump', () => {
    const { s, cb } = loaded();
    const canvas = box(s, 'conn').querySelector('canvas')!;
    mouse(canvas, 'mousedown', { clientX: 10, clientY: 5 });
    mouse(window, 'mousemove', { clientX: 60, clientY: 5 });
    mouse(window, 'mouseup', { clientX: 60, clientY: 5 });
    expect(cb.onRange).toHaveBeenCalledWith(100, 600);
    mouse(canvas, 'click', { clientX: 60, clientY: 5 });
    expect(cb.onJump).not.toHaveBeenCalled();
  });

  it('wheel and double click on a lane reach the zoom callbacks with the time under the pointer', () => {
    const { s, cb } = loaded();
    const canvas = box(s, 'conn').querySelector('canvas')!;
    const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -300 });
    Object.defineProperty(ev, 'ctrlKey', { value: true });
    Object.defineProperty(ev, 'clientX', { value: 25 });
    canvas.dispatchEvent(ev);
    expect(cb.onZoom.mock.calls[0][0]).toBeCloseTo(1 / Math.E);
    expect(cb.onZoom.mock.calls[0][1]).toBe(250);
    mouse(canvas, 'dblclick');
    expect(cb.onReset).toHaveBeenCalled();
  });

  it('edit and remove buttons report the machine; the violation button steps through the unexpected transitions', () => {
    const two: MachineResult = { ...CONN, violations: 2, instances: [CONN.instances[0], { key: 'b', segments: CONN.instances[1].segments, transitions: [{ from: 'running', to: 'running', t: 50, id: 9, allowed: false }] }] };
    const { s, cb } = make();
    s.update([two], 0, 1000, {});
    const head = box(s, 'conn').querySelector('.shead')!;
    mouse(head.querySelector('[data-sa="edit"]')!, 'mousedown');
    expect(cb.onEdit).toHaveBeenCalledWith('conn');
    mouse(head.querySelector('[data-sa="remove"]')!, 'mousedown');
    expect(cb.onRemove).toHaveBeenCalledWith('conn');
    const viol = () => box(s, 'conn').querySelector('[data-viol]')!;
    mouse(viol(), 'mousedown');
    mouse(viol(), 'mousedown');
    mouse(viol(), 'mousedown');
    expect(cb.onJump.mock.calls.map((c: unknown[]) => c[0])).toEqual([9, 3, 9]); // sorted by time, wrapping around
    // clicks on these buttons never jump to a line
    cb.onJump.mockClear();
    mouse(viol(), 'click', { detail: 1 });
    expect(cb.onJump).not.toHaveBeenCalled();
  });

  it('nextViolation ignores unknown machines and machines without violations', () => {
    const { s, cb } = loaded();
    s.nextViolation('nope');
    s.nextViolation('solo');
    expect(cb.onJump).not.toHaveBeenCalled();
  });
});

describe('hitAt for context menus', () => {
  it('on a lane: machine, time, instance, state and its first line', () => {
    const { s } = loaded();
    const canvas = box(s, 'conn').querySelector('canvas')!;
    expect(s.hitAt({ target: canvas, clientX: 70, clientY: 5 })).toEqual({ name: 'conn', violations: 1, t: 700, key: 'a', state: 'crashed', nearest: 3 });
  });

  it('on the header: only the machine', () => {
    const { s } = loaded();
    expect(s.hitAt({ target: box(s, 'conn').querySelector('.cn'), clientX: 0, clientY: 0 })).toEqual({ name: 'conn', violations: 1, t: null, key: null, state: null, nearest: null });
  });

  it('elsewhere: null', () => {
    const { s } = loaded();
    expect(s.hitAt({ target: document.body, clientX: 0, clientY: 0 })).toBeNull();
    expect(s.hitAt({ target: null, clientX: 0, clientY: 0 })).toBeNull();
  });
});

describe('drawing', () => {
  it('draws segments with state names where they fit, instance labels and red marks for unexpected transitions', () => {
    const { s } = make();
    s.update([CONN], 0, 1000, {});
    const texts = calls.filter((c) => c.op === 'fillText').map((c) => c.args[0]);
    // 600 px wide fallback: “booting” (60 px, minus the lane label “a”) has no room for its name
    expect(texts).toEqual(expect.arrayContaining(['running', 'crashed', 'a', 'b']));
    expect(texts).not.toContain('booting');
    const fills = calls.filter((c) => c.op === 'fillRect').map((c) => c.fill);
    expect(fills).toEqual(expect.arrayContaining(['#5aa9ff', '#46c37b', '#ff6b6b', '#ff3b3b']));
    expect(calls.filter((c) => c.op === 'closePath')).toHaveLength(1); // one violation triangle
  });

  it('skips segments outside the visible range and names that do not fit', () => {
    const { s } = make();
    s.update([CONN], 700, 1000, {});
    const texts = calls.filter((c) => c.op === 'fillText').map((c) => c.args[0]);
    expect(texts).not.toContain('booting');
    expect(texts).toContain('crashed');
    calls = [];
    s.update([{ ...CONN, instances: [{ key: '', segments: [{ state: 'running', from: 0, to: 1, id: 1 }], transitions: [] }] }], 0, 1000, {});
    expect(calls.filter((c) => c.op === 'fillText')).toHaveLength(0);
  });

  it('cursor (solid, accent) and marker (dashed, muted) are drawn over the lanes', () => {
    const { s } = loaded();
    s.setCursor(500);
    let dashes = calls.filter((c) => c.op === 'setLineDash').map((c) => c.args[0]);
    expect(dashes).toEqual([[], []]); // one per machine
    expect(calls.filter((c) => c.op === 'stroke').map((c) => c.stroke)).toEqual(['#5aa9ff', '#5aa9ff']);
    calls = [];
    s.setMarker(200);
    dashes = calls.filter((c) => c.op === 'setLineDash').map((c) => c.args[0]);
    expect(dashes).toEqual([[3, 3], [], [3, 3], []]);
    s.setMarker(null);
    calls = [];
    s.setCursor(null);
    expect(calls.filter((c) => c.op === 'stroke')).toHaveLength(0);
    expect(calls.filter((c) => c.op === 'drawImage').length).toBeGreaterThan(0);
  });

  it('a range of zero width is widened so that nothing divides by zero', () => {
    const { s } = make();
    s.update([CONN], 5, 5, {});
    const rects = calls.filter((c) => c.op === 'fillRect');
    expect(rects.every((c) => c.args.every((a) => Number.isFinite(a as number)))).toBe(true);
  });
});
