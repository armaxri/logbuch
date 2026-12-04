// @vitest-environment happy-dom
// A live stream at the ring-buffer limit: 2,000-line batches with follow on, a search and a facet filter.
// Checks that nothing grows without bound and that the work per batch stays the same as the buffer stays full.
import { afterEach, describe, expect, it } from 'vitest';
import '@logbuch/web';

{ const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!; Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } }); }
type V = any;
const MAX = 40_000, BATCH = 2_000;
const CONFIG = {
  maxLines: MAX,
  dedupe: 'seq',
  formats: [{ id: 'p', name: 'P', patterns: ['^(?<time>\\S+) (?<level>[A-Z]+) \\[(?<app>[^\\]]+)\\] (?<msg>.*)$'] }],
  facets: [{ field: 'level', label: 'Level' }, { field: 'app', label: 'App' }],
  columns: [{ field: 'time', label: 'Time', render: 'time' }, { field: 'level', label: 'Level' }, { field: 'seq', label: 'Seq' }, { field: 'msg', label: 'Message', width: '1fr' }],
  watches: [{ name: 'timeouts', regex: 'timeout' }],
};
const LEVELS = ['INFO', 'DEBUG', 'WARN', 'ERROR'];
const batch = (from: number) => Array.from({ length: BATCH }, (_, k) => {
  const i = from + k;
  return { seq: i, text: `${new Date(Date.UTC(2026, 10, 13, 9) + i * 5).toISOString()} ${LEVELS[i % 4]} [app${i % 7}] message ${i}${i % 50 ? '' : ' timeout'}` };
});
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
afterEach(async () => { await tick(100); for (const x of [...document.querySelectorAll('logbuch-viewer')]) x.remove(); });

describe('live stream at the ring-buffer limit', () => {
  it('holds memory and render work per batch steady (paused buffer, marks, anchors, bookmarks, rows)', async () => {
    const v = document.createElement('logbuch-viewer') as V;
    document.body.appendChild(v);
    v.config = CONFIG;
    await tick();
    v.setSearch('message 1');        // a search that highlights
    v.setFilter('level', ['DEBUG']); // a facet filter
    v.setFollow(true);
    const times: number[] = [];
    const rowsInDom: number[] = [];
    let seq = 0;
    for (let b = 0; b < 60; b++) {
      v.appendLines(batch(seq)); seq += BATCH;
      if (b % 3 === 0) v.appendLines(batch(seq - BATCH)); // a reconnect resends the last batch (dropped by dedupe)
      // a bookmark and an anchor now and then on the newest line, like a user would
      if (b % 10 === 5) { const e = v.store.entries[v.store.entries.length - 1]; v.bookmarks.set(e.id, 'purple'); v.anchors.push(e); }
      const t0 = performance.now();
      v.refresh();
      times.push(performance.now() - t0);
      rowsInDom.push(v.shadowRoot.querySelectorAll('.row').length);
    }
    expect(v.store.entries.length).toBeLessThanOrEqual(MAX * 1.1);
    expect(v.store.entries.length).toBeGreaterThanOrEqual(MAX);
    expect(v.store.lastSequence).toBe(seq - 1);
    // nothing was held back, and nothing piles up on the side
    expect(v.pausedBuffer.length).toBe(0);
    expect(v.reconnectMarks.size).toBe(0);
    expect(v.watchHits.get('timeouts')?.length ?? 0).toBeLessThanOrEqual(5000);
    // marks of dropped lines are not kept: bookmarks, anchors and the selection point at lines in the buffer
    const ids = new Set(v.store.entries.map((e: any) => e.id));
    expect([...v.bookmarks.keys()].filter((id) => !ids.has(id))).toEqual([]);
    expect(v.anchors.filter((a: any) => !ids.has(a.id))).toEqual([]);
    expect([...v.selection].filter((id) => !ids.has(id))).toEqual([]);
    // the DOM holds a window of rows, never the buffer
    expect(Math.max(...rowsInDom)).toBeLessThan(200);
    // the work per batch does not grow once the buffer is full (median of the last third vs. the third after filling)
    const med = (a: number[]) => a.slice().sort((x, y) => x - y)[a.length >> 1];
    const full = Math.ceil(MAX / BATCH) + 2;
    const early = med(times.slice(full, full + 15)), late = med(times.slice(-15));
    expect(late).toBeLessThan(Math.max(early * 2.5, early + 40));
  }, 120_000);
});
