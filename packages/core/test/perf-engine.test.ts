// Performance audit: complexity / regression guards for the engine (store, query, streams).
// Budgets are deliberately generous (5–20× the measured time on a laptop) so they do not flake on CI;
// they catch accidental O(n²) behaviour, not small regressions. `it('PERF-FIXED: …')` documents a real defect.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LogStore, LineSplitter, connectSource, customSource, type QueryState } from '../src';
import { BUILTIN_FORMATS, DEFAULT_CONFIG } from '../../formats/src';

const LEVELS = ['INFO', 'DEBUG', 'WARN', 'ERROR'];
const APPS = ['api', 'db', 'auth', 'mqtt', 'net', 'sync', 'ui', 'cron'];
/** `n` lines of a simple format; time advances 7 ms per line from `from`. */
const gen = (n: number, from = 0, tag = '') => Array.from({ length: n }, (_, k) => {
  const i = from + k;
  const t = new Date(Date.UTC(2026, 10, 13, 9, 0, 0) + i * 7).toISOString();
  return `${t} ${LEVELS[i % 4]} [${APPS[i % 8]}] ${tag}request ${i} took ${i % 997} ms user=${i % 50}`;
});
const FORMAT = { id: 'p', name: 'P', patterns: ['^(?<time>\\S+) (?<level>[A-Z]+) \\[(?<app>[^\\]]+)\\] (?<msg>.*)$'] };
const FACETS = [{ field: 'level' }, { field: 'app' }];
const ms = (f: () => void) => { const t = performance.now(); f(); return performance.now() - t; };

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('load and query budgets', () => {
  const lines = gen(100_000);

  it('parses 100k lines and runs a filtered, searched query within budget', () => {
    const s = new LogStore({ formats: [FORMAT], facets: FACETS, maxLines: 200_000 });
    const load = ms(() => s.load(lines));
    expect(s.entries).toHaveLength(100_000);
    expect(load).toBeLessThan(4000); // ~150 ms measured
    let r = s.query({});
    const q = ms(() => { r = s.query({ excluded: { level: new Set(['DEBUG']) }, search: { query: 'took 99' }, onlyMatches: true }); });
    expect(r.view.length).toBeGreaterThan(0);
    expect(r.view.every((e) => e.fields.level !== 'DEBUG' && e.raw.includes('took 99'))).toBe(true);
    expect(q).toBeLessThan(1500); // ~15 ms measured
  });

  it('loadAsync yields between slices and reports monotonic progress up to the total', async () => {
    const s = new LogStore({ formats: [FORMAT], facets: FACETS });
    const progress: number[] = [];
    let yields = 0;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void) => { yields++; fn(); return 0; }) as never);
    await s.loadAsync(lines.slice(0, 60_000), { sliceMs: 1, onProgress: (d, t) => { expect(t).toBe(60_000); progress.push(d); } });
    spy.mockRestore();
    expect(progress.at(-1)).toBe(60_000);
    expect(progress.length).toBeGreaterThan(2);
    for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThan(progress[i - 1]);
    expect(yields).toBe(progress.length - 1);
  });

  it('caches message patterns on the entry: the pattern facet does not normalise twice', () => {
    const s = new LogStore({ formats: [FORMAT], facets: [{ field: 'pattern' }] });
    s.load(lines.slice(0, 20_000));
    s.query({});
    expect(s.entries.every((e) => typeof e.pattern === 'string')).toBe(true);
    const first = s.entries[0].pattern;
    s.query({ search: { query: 'x' } });
    expect(s.entries[0].pattern).toBe(first); // same cached string, not recomputed
  });

  it('the default config (9 facets) and 11 built-in formats load 50k mixed lines within budget', () => {
    const s = new LogStore(DEFAULT_CONFIG, { builtins: BUILTIN_FORMATS });
    const mixed = gen(50_000).map((l, i) => (i % 3 === 0 ? `{"level":"info","time":"2026-11-13T09:00:00Z","msg":"json ${i}"}` : i % 3 === 1 ? `level=warn msg="logfmt ${i}" app=x` : l));
    const t = ms(() => s.load(mixed));
    expect(s.entries.length).toBe(50_000);
    expect(t).toBeLessThan(6000); // ~250 ms measured
    const q = ms(() => s.query({}));
    expect(q).toBeLessThan(3000); // ~60 ms measured (cold pattern cache ~150 ms)
  });
});

describe('ring buffer and live append', () => {
  it('keeps the ring buffer bound on every append (≤ maxLines × 1.1) and the newest lines', () => {
    const s = new LogStore({ formats: [FORMAT], maxLines: 5000 });
    for (let b = 0; b < 60; b++) {
      s.append(gen(500, b * 500));
      expect(s.entries.length).toBeLessThanOrEqual(5500);
    }
    expect(s.entries.at(-1)!.raw).toContain('request 29999 ');
    expect(s.dropped + s.entries.length).toBe(30_000);
  });

  it('append cost does not grow with the buffer size (no O(n) work per batch apart from the amortised trim)', () => {
    const cfg = { formats: [FORMAT], facets: FACETS, maxLines: 400_000 };
    const small = new LogStore(cfg); small.load(gen(1000));
    const big = new LogStore(cfg); big.load(gen(200_000));
    const batch = gen(1000, 300_000);
    const run = (s: LogStore) => { const t: number[] = []; for (let i = 0; i < 15; i++) t.push(ms(() => s.append(batch))); return t.sort((a, b) => a - b)[7]; };
    run(small); run(big); // warm up
    const a = run(small), b = run(big);
    // 200× more lines held: a per-batch O(n) step would make this ~50–200× slower
    expect(b).toBeLessThan(Math.max(a * 15, 25));
  });

  it('merges two live origins by time without quadratic insertion (20k lines each)', () => {
    const s = new LogStore({ formats: [FORMAT], maxLines: 100_000 });
    const t = ms(() => { for (let b = 0; b < 20; b++) { s.append(gen(1000, b * 1000, 'A '), 'A'); s.append(gen(1000, b * 1000, 'B '), 'B'); } });
    expect(s.entries).toHaveLength(40_000);
    for (let i = 1; i < s.entries.length; i++) expect(s.entries[i].ts!).toBeGreaterThanOrEqual(s.entries[i - 1].ts!);
    expect(t).toBeLessThan(4000); // ~150 ms measured
  });

  it('PERF-FIXED: load parses every line even when the ring buffer keeps only the last maxLines (PERF-5)', () => {
    const s = new LogStore({ formats: [FORMAT], maxLines: 1000 });
    const match = vi.spyOn(LogStore.prototype as never, 'match' as never);
    s.load(gen(20_000));
    expect(match.mock.calls.length).toBeLessThanOrEqual(2 * 1000 + 100);
  });
});

describe('query work per keystroke', () => {
  it('PERF-FIXED: a highlight-only search (no "only matches") recounts every facet value of every line (PERF-1)', () => {
    const s = new LogStore({ formats: [FORMAT], facets: FACETS });
    s.load(gen(10_000));
    s.query({ search: { query: 'req' } });
    const value = vi.spyOn(s, 'value');
    // only the search text changes: view and facet counts cannot change, only `matches`
    const r = s.query({ search: { query: 'requ' } });
    expect(r.matches.length).toBe(10_000);
    expect(value.mock.calls.length).toBeLessThan(10_000);
  });
});

describe('streams: reassembly and batching', () => {
  it('reassembles partial lines across chunk boundaries, also with huge chunks', () => {
    const lines = gen(50_000);
    const text = lines.join('\n') + '\n';
    const sp = new LineSplitter();
    const out: string[] = [];
    // two huge chunks split in the middle of a line, then many small ones
    const cut = Math.floor(text.length / 3) + 7;
    out.push(...sp.push(text.slice(0, cut)).slice());
    let rest = text.slice(cut);
    const second = rest.slice(0, rest.length / 2 | 0); rest = rest.slice(second.length);
    for (const l of sp.push(second)) out.push(l);
    for (let i = 0; i < rest.length; i += 97) for (const l of sp.push(rest.slice(i, i + 97))) out.push(l);
    expect(sp.pending).toBe('');
    expect(out).toHaveLength(50_000);
    expect(out[0]).toBe(lines[0]);
    expect(out.at(-1)).toBe(lines.at(-1));
    expect(out.join('\n')).toBe(lines.join('\n'));
  });

  it('handles CRLF split between two chunks', () => {
    const sp = new LineSplitter();
    expect(sp.push('a\r')).toEqual([]);
    expect(sp.push('\nb\r\n')).toEqual(['a', 'b']);
  });

  it('connectSource coalesces many small deliveries into one batch per interval', () => {
    vi.useFakeTimers();
    let sink!: { lines(l: string[]): void; text(c: string): void };
    const batches: string[][] = [];
    const stop = connectSource(customSource((s) => { sink = s; }), (l) => batches.push(l), { intervalMs: 100 });
    for (let i = 0; i < 1000; i++) sink.lines([`line ${i}`]);
    for (let i = 0; i < 100; i++) sink.text(`chunk ${i}\n`);
    expect(batches).toHaveLength(0);
    vi.advanceTimersByTime(100);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(1100);
    for (let i = 0; i < 10; i++) sink.lines([`late ${i}`]);
    vi.advanceTimersByTime(100);
    expect(batches).toHaveLength(2);
    stop();
  });

  it('PERF-FIXED: connectSource throws RangeError for one delivery of ~200k lines (spread into push) (PERF-3)', () => {
    let got = 0;
    const many = gen(200_000);
    const stop = connectSource(customSource((s) => { s.lines(many); }), (l) => { got += l.length; }, { intervalMs: 1 });
    stop();
    expect(got).toBe(200_000);
  });

  it('PERF-FIXED: connectSource throws RangeError for one text chunk holding ~200k lines (PERF-3)', () => {
    let got = 0;
    const text = gen(200_000).join('\n') + '\n';
    const stop = connectSource(customSource((s) => { s.text(text); }), (l) => { got += l.length; }, { intervalMs: 1 });
    stop();
    expect(got).toBe(200_000);
  });

  it('PERF-FIXED: LineSplitter is quadratic for one long line delivered in small chunks (PERF-7)', () => {
    const sp = new LineSplitter();
    const piece = 'x'.repeat(1024);
    // 3 MB line in 1 KB chunks: linear work is a few ms; today every push re-scans the whole buffer (~1 s)
    const t = ms(() => { for (let i = 0; i < 3000; i++) sp.push(piece); });
    expect(sp.push('\n')[0]).toHaveLength(3000 * 1024);
    expect(t).toBeLessThan(150);
  });
});

describe('PERF regression: cached and incremental queries give the same result as a fresh pass', () => {
  const CFG = { formats: [{ ...FORMAT, continuation: '^\\s+at ' }], facets: [...FACETS, { field: 'pattern' }, { field: 'host' }] };
  /** Lines with stack-trace continuations and some unparsed lines. */
  const mixed = (n: number, from = 0) => gen(n, from).flatMap((l, k) => ((from + k) % 17 === 0 ? [l, '  at frame one', '  at frame two'] : (from + k) % 23 === 0 ? ['garbage line ' + (from + k)] : [l]));
  const summary = (r: ReturnType<LogStore['query']>) => ({
    view: r.view.map((e) => `${e.id}:${e.raw}`), matches: r.matches, total: r.total, unparsed: r.unparsed,
    facets: r.facets.map((f) => f.values.map((v) => `${v.value}=${v.count}${v.excluded ? '!' : ''}`)),
    formats: [...r.formatCounts], repeats: [...r.repeats],
  });
  const fresh = (s: LogStore, st: Parameters<LogStore['query']>[0]) => { (s as unknown as { queryCache: unknown[] }).queryCache = []; return summary(s.query(st)); };
  const states: QueryState[] = [
    {},
    { excluded: { level: new Set(['DEBUG']) }, search: { query: 'took 1' } },
    { excluded: { app: new Set(['db']) }, search: { query: 'took 1' }, onlyMatches: true },
    { included: { level: new Set(['ERROR', 'WARN']) }, excludeText: ['user=7'], collapseRepeats: true },
    { context: 2, search: { query: 'took 99' }, onlyMatches: true },
  ];

  it('live appends (incl. continuation lines in a later batch and ring-buffer trims) match a full re-query', () => {
    const s = new LogStore({ ...CFG, maxLines: 3000 });
    s.load(mixed(2000));
    for (const st of states) s.query(st);
    for (let b = 0; b < 12; b++) {
      s.append(mixed(250, 2000 + b * 250));
      if (b % 3 === 0) s.append(['  at late continuation of the previous line']);
      for (const st of states) expect(summary(s.query(st))).toEqual(fresh(s, st));
    }
  });

  it('a highlight-only search keeps view and facets and finds the new matches', () => {
    const s = new LogStore(CFG);
    s.load(mixed(3000));
    const a = s.query({ search: { query: 'took 1' } });
    const b = s.query({ search: { query: 'took 12' } });
    expect(b.view).toEqual(a.view);
    expect(b.facets).toEqual(a.facets);
    expect(summary(b)).toEqual(fresh(s, { search: { query: 'took 12' } }));
  });

  it('merged live origins (insertion in the middle) match a full re-query', () => {
    const s = new LogStore({ ...CFG, maxLines: 100_000 });
    s.append(gen(500, 0, 'A '), 'A'); s.append(gen(500, 0, 'B '), 'B');
    s.query({});
    for (let b = 1; b < 5; b++) {
      s.append(gen(300, b * 500, 'A '), 'A');
      expect(summary(s.query({ excluded: { level: new Set(['INFO']) } }))).toEqual(fresh(s, { excluded: { level: new Set(['INFO']) } }));
      s.append(gen(300, b * 500 - 200, 'B '), 'B');
      expect(summary(s.query({}))).toEqual(fresh(s, {}));
    }
  });

  it('restoring cleared lines brings their facet values back', () => {
    const s = new LogStore(CFG);
    s.load(gen(100));
    const before = summary(s.query({}));
    const removed = s.entries.slice();
    s.clear();
    s.restore(removed);
    expect(summary(s.query({})).facets).toEqual(before.facets);
  });

  it('a load larger than maxLines keeps exactly the entries a full parse would keep (multi-line entries)', async () => {
    const lines = mixed(6000);
    const all = new LogStore({ ...CFG, maxLines: 1_000_000 });
    all.load(lines);
    for (const max of [500, 2000]) {
      const want = all.entries.slice(-max).map((e) => `${e.line}:${e.raw}`);
      const s = new LogStore({ ...CFG, maxLines: max });
      s.load(lines);
      expect(s.entries.map((e) => `${e.line}:${e.raw}`)).toEqual(want);
      expect(s.loadDropped).toBeGreaterThan(0);
      const a = new LogStore({ ...CFG, maxLines: max });
      await a.loadAsync(lines);
      expect(a.entries.map((e) => `${e.line}:${e.raw}`)).toEqual(want);
    }
    // only stack traces: far fewer entries than lines, the tail is extended until it holds maxLines entries
    const traces = Array.from({ length: 3000 }, (_, i) => [gen(1, i)[0], ...Array.from({ length: 9 }, (__, k) => `  at f${k}`)]).flat();
    const t = new LogStore({ ...CFG, maxLines: 1000 });
    t.load(traces);
    expect(t.entries).toHaveLength(1000);
    expect(t.entries.every((e) => !e.unparsed && e.raw.split('\n').length === 10)).toBe(true);
  });

  it('LineSplitter (linear) still splits CRLF, empty lines and a line spanning many chunks', () => {
    const sp = new LineSplitter();
    expect(sp.push('a')).toEqual([]);
    expect(sp.push('b\r')).toEqual([]);
    expect(sp.pending).toBe('ab\r');
    expect(sp.push('\n\nc\r\nd')).toEqual(['ab', '', 'c']);
    expect(sp.flush()).toEqual(['d']);
    expect(sp.flush()).toEqual([]);
  });

  it('a 20k-line delivery of 200 KB lines in 1 KB chunks stays fast', () => {
    const sp = new LineSplitter();
    const piece = 'y'.repeat(1024);
    const t = ms(() => { for (let l = 0; l < 20; l++) { for (let i = 0; i < 200; i++) sp.push(piece); sp.push('\n'); } });
    expect(t).toBeLessThan(500);
  });

  it('query of 100k lines with the 9 default facets: highlight-only typing is much cheaper than a filter pass', () => {
    const s = new LogStore(DEFAULT_CONFIG, { builtins: BUILTIN_FORMATS });
    s.load(gen(100_000));
    s.query({ search: { query: 'req' } });
    const t = ms(() => { for (const q of ['requ', 'reque', 'reques', 'request']) s.query({ search: { query: q } }); });
    expect(t / 4).toBeLessThan(400); // ~10 ms measured
  });
});
