// @vitest-environment happy-dom
// Performance audit: how often the viewer re-queries and how much DOM it builds.
// Counts calls instead of measuring time, so these tests are deterministic.
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@logbuch/web';

// happy-dom: ShadowRoot.activeElement may throw after re-rendering, and Option is missing
{ const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!; Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } }); }
if (!(globalThis as any).Option) (globalThis as any).Option = function (text = '', value = '') { const o = document.createElement('option'); o.textContent = text; o.value = value; return o; };

type V = any;
const CONFIG = {
  formats: [{ id: 'p', name: 'P', patterns: ['^(?<time>\\S+) (?<level>[A-Z]+) \\[(?<app>[^\\]]+)\\] (?<msg>.*)$'] }],
  facets: [{ field: 'level', label: 'Level' }, { field: 'app', label: 'App', search: true }],
  columns: [{ field: 'time', label: 'Time', render: 'time' }, { field: 'level', label: 'Level' }, { field: 'msg', label: 'Message', width: '1fr' }],
};
const LEVELS = ['INFO', 'DEBUG', 'WARN', 'ERROR'];
const gen = (n: number, from = 0) => Array.from({ length: n }, (_, k) => {
  const i = from + k;
  return `${new Date(Date.UTC(2026, 10, 13, 9) + i * 5).toISOString()} ${LEVELS[i % 4]} [app${i % 7}] message ${i}`;
});
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
afterEach(async () => { vi.restoreAllMocks(); await tick(150); for (const x of [...document.querySelectorAll('logbuch-viewer')]) { (x.shadowRoot!.activeElement as HTMLElement | null)?.blur?.(); x.remove(); } });

async function viewer(lines: string[]): Promise<V> {
  const v = document.createElement('logbuch-viewer') as V;
  document.body.appendChild(v);
  v.config = CONFIG;
  await v.load(lines);
  await tick();
  return v;
}
const q = (v: V) => v.shadowRoot.querySelector('[data-k="q"]') as HTMLInputElement;
const type = (v: V, text: string) => { q(v).value = text; q(v).dispatchEvent(new Event('input')); };

describe('viewer: re-query frequency', () => {
  it('coalesces many live batches into one re-query (scheduleRefresh)', async () => {
    const v = await viewer(gen(2000));
    const query = vi.spyOn(v.store, 'query');
    for (let b = 0; b < 25; b++) v.appendLines(gen(40, 2000 + b * 40));
    expect(query).not.toHaveBeenCalled(); // nothing synchronous per batch
    await v.whenIdle(); // the coalesced refresh (its delay grows with the cost of the last one)
    await tick(30);
    expect(query.mock.calls.length).toBe(1);
    expect(v.result.view.length).toBe(3000);
  });

  it('virtualises the table: only a window of rows is in the DOM for 20k lines', async () => {
    const v = await viewer(gen(20_000));
    expect(v.result.view.length).toBe(20_000);
    const rows = v.shadowRoot.querySelectorAll('.spacer .row').length;
    expect(rows).toBeGreaterThan(0);
    expect(rows).toBeLessThan(200);
  });

  it('typing in a facet filter field does not re-run the query', async () => {
    const v = await viewer(gen(2000));
    const query = vi.spyOn(v.store, 'query');
    const input = v.shadowRoot.querySelector('input[data-fq]') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    if (input) { input.value = 'app1'; input.dispatchEvent(new Event('input', { bubbles: true })); }
    await tick(50);
    expect(query).not.toHaveBeenCalled();
  });

  it('PERF-FIXED: every keystroke in the search box re-runs the full query synchronously – no debounce (PERF-1)', async () => {
    const v = await viewer(gen(5000));
    const query = vi.spyOn(v.store, 'query');
    for (const s of ['t', 'ti', 'tim', 'time', 'timeo', 'timeou', 'timeout']) type(v, s);
    // 7 keystrokes typed faster than a frame: one (or two) queries would do; today 7 full passes (~150 ms each at 200k lines)
    expect(query.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe('viewer: large single deliveries', () => {
  it('PERF-FIXED: appending ~200k lines while paused throws RangeError (spread into push) (PERF-3)', async () => {
    const v = await viewer(gen(10));
    v.setPaused(true);
    expect(() => v.appendLines(gen(200_000, 10))).not.toThrow();
  });
});

describe('viewer: PERF regressions', () => {
  it('large logs: keystrokes are coalesced, the result is right once applied, Enter applies pending text at once', async () => {
    const v = await viewer(gen(25_000));
    const query = vi.spyOn(v.store, 'query');
    for (const s of ['m', 'me', 'mes', 'message 1234']) type(v, s);
    expect(query).not.toHaveBeenCalled();
    await tick(250);
    expect(query.mock.calls.length).toBe(1);
    const got = [...v.result.matches];
    expect(got.length).toBeGreaterThan(0);
    v.refresh();
    expect(v.result.matches).toEqual(got); // same as an immediate refresh
    type(v, 'message 2468');
    q(v).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    expect(query.mock.calls.length).toBe(3);
    expect(v.store.entries.find((e: any) => e.id === v.selected)?.raw).toMatch(/2468/);
  });

  it('small logs still refresh synchronously on every keystroke', async () => {
    const v = await viewer(gen(500));
    const query = vi.spyOn(v.store, 'query');
    type(v, 'message 42');
    expect(query).toHaveBeenCalledTimes(1);
    expect(v.result.matches.length).toBeGreaterThan(0);
  });

  it('live batches into a large buffer extend the last query instead of re-filtering everything', async () => {
    const v = await viewer(gen(30_000));
    const value = vi.spyOn(v.store, 'value');
    v.appendLines(gen(500, 30_000));
    await v.whenIdle();
    expect(v.result.view.length).toBe(30_500);
    expect(v.result.facets[0].values.reduce((a: number, x: any) => a + x.count, 0)).toBe(30_500);
    expect(value.mock.calls.length).toBeLessThan(5000);
  });

  it('very many rows: the scroll space is capped and the last row is still reachable (PERF-8)', async () => {
    const v = await viewer(gen(50));
    const base = v.result.view[0];
    const n = 1_000_000;
    const view = Array.from({ length: n }, (_, i) => ({ ...base, id: 10_000 + i, raw: `row ${i}`, fields: { ...base.fields, msg: `row ${i}` } }));
    v.result = { ...v.result, view, matches: [] };
    v.renderHeader();
    const spacer = v.shadowRoot.querySelector('.spacer') as HTMLElement;
    expect(parseFloat(spacer.style.height)).toBeLessThanOrEqual(15_000_000);
    v.scrollToIndex(n - 1);
    const last = v.shadowRoot.querySelector(`.row[data-i="${n - 1}"]`) as HTMLElement | null;
    expect(last).not.toBeNull();
    expect(parseFloat(last!.style.top)).toBeLessThanOrEqual(15_000_000);
  });
});
