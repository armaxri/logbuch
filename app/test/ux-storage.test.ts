// @vitest-environment happy-dom
// UX audit (app shell): browser storage – recent logs (list, limit, forgetting) and the configuration.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecentLog } from '../src/storage';

// ---- a small in-memory IndexedDB (only what app/src/storage.ts uses) ----
interface FakeIdb { stores: Map<string, Map<string, unknown>>; failPut: ((value: unknown) => boolean) | null }

function installFakeIndexedDb(): FakeIdb {
  const state: FakeIdb = { stores: new Map(), failPut: null };
  const request = <T>(run: () => T) => {
    const req: { result?: T; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
    setTimeout(() => {
      try { req.result = run(); req.onsuccess?.(); } catch (e) { req.error = e; req.onerror?.(); }
    });
    return req;
  };
  const store = (name: string) => ({
    getAll: () => request(() => [...state.stores.get(name)!.values()]),
    put: (v: { id: string }) => request(() => {
      if (state.failPut?.(v)) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      state.stores.get(name)!.set(v.id, v);
      return v.id;
    }),
    delete: (id: string) => request(() => { state.stores.get(name)!.delete(id); }),
  });
  const db = {
    createObjectStore: (name: string) => { state.stores.set(name, new Map()); return store(name); },
    transaction: (name: string) => ({ objectStore: () => store(name) }),
  };
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = {
    open: () => {
      const req: { result?: unknown; onupgradeneeded?: () => void; onsuccess?: () => void; onerror?: () => void } = {};
      setTimeout(() => { req.result = db; if (!state.stores.size) req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    },
  };
  return state;
}

// Node 25 has its own localStorage global (unusable without --localstorage-file) that shadows the DOM one: use a Map.
class MemStorage { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, String(v)); } removeItem(k: string) { this.m.delete(k); } clear() { this.m.clear(); } }
const ls = new MemStorage();
Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });

let idb: FakeIdb;
let S: typeof import('../src/storage');
beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  idb = installFakeIndexedDb();
  S = await import('../src/storage');
});

const entry = (id: string, openedAt: number, extra: Partial<RecentLog> = {}): RecentLog => ({ id, title: id, kind: 'paste', openedAt, size: 10, text: 'x', ...extra });

describe('Recent logs', () => {
  it('lists the most recently opened log first', async () => {
    await S.saveRecent(entry('a', 1));
    await S.saveRecent(entry('b', 3));
    await S.saveRecent(entry('c', 2));
    expect((await S.listRecent()).map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });
  it('reopening a log moves it to the top instead of listing it twice', async () => {
    await S.saveRecent(entry('a', 1));
    await S.saveRecent(entry('b', 2));
    await S.saveRecent(entry('a', 3));
    expect((await S.listRecent()).map((r) => r.id)).toEqual(['a', 'b']);
  });
  it('keeps at most 12 logs and forgets the oldest', async () => {
    for (let i = 0; i < 15; i++) await S.saveRecent(entry(`l${i}`, i));
    const list = await S.listRecent();
    expect(list).toHaveLength(12);
    expect(list.at(-1)!.id).toBe('l3');
  });
  it('forgetting one log also forgets its filters, bookmarks and notes', async () => {
    await S.saveRecent(entry('a', 1));
    localStorage.setItem('logbuch:a', '{"notes":{"3":"x"}}');
    await S.removeRecent('a');
    expect(await S.listRecent()).toEqual([]);
    expect(localStorage.getItem('logbuch:a')).toBeNull();
  });
  it('"Forget all" clears every log and its state but keeps the configuration', async () => {
    S.storeConfig({ formats: [] } as never);
    for (const id of ['a', 'b']) { await S.saveRecent(entry(id, 1)); localStorage.setItem(`logbuch:${id}`, '{}'); }
    await S.clearRecent();
    expect(await S.listRecent()).toEqual([]);
    expect(localStorage.getItem('logbuch:a')).toBeNull();
    expect(S.loadConfig()).toEqual({ formats: [] });
  });
  it('an unknown id is forgotten without an error', async () => {
    await expect(S.removeRecent('nope')).resolves.toBeUndefined();
  });
  it('without IndexedDB (private window, blocked storage) the list is empty and saving does not fail', async () => {
    vi.resetModules();
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = { open: () => { throw new Error('blocked'); } };
    const T = await import('../src/storage');
    await expect(T.saveRecent(entry('a', 1))).resolves.toBeUndefined();
    await expect(T.listRecent()).resolves.toEqual([]);
  });
  it('keeps files up to 30 MB in the browser', () => {
    expect(S.KEEP_BYTES).toBe(30 * 1024 * 1024);
  });
  it('UX-BUG: when the kept copy does not fit (quota), the log silently vanishes from "Recent logs" instead of being listed without the copy', async () => {
    idb.failPut = (v) => !!(v as RecentLog).text;
    await S.saveRecent(entry('big', 1, { text: 'x'.repeat(1000) }));
    expect((await S.listRecent()).map((r) => r.id)).toEqual(['big']);
  });
  it('UX-BUG: opening a 13th log silently deletes the notes and bookmarks of the oldest one', async () => {
    await S.saveRecent(entry('with-notes', 0));
    localStorage.setItem('logbuch:with-notes', '{"notes":{"12":"root cause here"}}');
    for (let i = 1; i <= 12; i++) await S.saveRecent(entry(`p${i}`, i));
    expect(localStorage.getItem('logbuch:with-notes')).not.toBeNull();
  });
});

describe('filesId: which logs count as "the same log"', () => {
  it('ignores the order of the files (app.log + app.log.1 = app.log.1 + app.log)', () => {
    expect(S.filesId([{ name: 'app.log' }, { name: 'app.log.1' }])).toBe(S.filesId([{ name: 'app.log.1' }, { name: 'app.log' }]));
  });
  it('a log that grew is still the same log (the size is not part of the id)', () => {
    expect(S.filesId([{ name: 'app.log', size: 1 } as never])).toBe(S.filesId([{ name: 'app.log', size: 999 } as never]));
  });
  it('a single file and the same file with a rotated part are different logs', () => {
    expect(S.filesId([{ name: 'app.log' }])).not.toBe(S.filesId([{ name: 'app.log' }, { name: 'app.log.1' }]));
  });
  it('documents: two different files with the same name (e.g. app.log of two services) share filters, bookmarks and notes', () => {
    // browsers do not tell the folder; the app cannot tell them apart. See APP report (same-name logs share state).
    expect(S.filesId([{ name: 'app.log' }])).toBe(S.filesId([{ name: 'app.log' }]));
  });
  it('UX-BUG (minor): a file named "a|b" shares its state with the two files a + b', () => {
    expect(S.filesId([{ name: 'a|b' }])).not.toBe(S.filesId([{ name: 'a' }, { name: 'b' }]));
  });
});

describe('Configuration in the browser', () => {
  it('round-trips the configuration', () => {
    const cfg = { formats: [{ id: 'mine', patterns: ['^(?<msg>.*)$'] }], maxLines: 500000 };
    S.storeConfig(cfg as never);
    expect(S.loadConfig()).toEqual(cfg);
  });
  it('starts empty', () => {
    expect(S.loadConfig()).toEqual({});
  });
  it('a damaged stored configuration loads as empty instead of breaking the app', () => {
    localStorage.setItem('logbuch-app:config', '{oops');
    expect(S.loadConfig()).toEqual({});
  });
  it('UX-BUG (fixed): a damaged stored configuration is kept as a backup – the next save does not lose the user\'s formats', () => {
    localStorage.setItem('logbuch-app:config', '{"formats":[{"id":"mine"}],}');
    S.loadConfig();
    S.storeConfig({ watches: [] } as never);
    // the app offers the backup for download (configBackup) instead of keeping the damaged text in place
    expect(localStorage.getItem(S.CONFIG_BACKUP_KEY)).toContain('mine');
    expect(S.configBackup()).toContain('mine');
  });
  it('the saved result tells which logs left the list and whether their notes were kept', async () => {
    await S.saveRecent(entry('with-notes', 0));
    localStorage.setItem('logbuch:with-notes', '{"bookmarks":[{"line":3,"note":"x"}]}');
    let last: Awaited<ReturnType<typeof S.saveRecent>>;
    for (let i = 1; i <= 12; i++) last = await S.saveRecent(entry(`p${i}`, i));
    expect(last!.evicted).toEqual([{ title: 'p1', keptState: false }]);
    expect((await S.listRecent()).map((r) => r.id)).toContain('with-notes');
  });
  it('a log whose copy does not fit is listed without it and the result says so', async () => {
    idb.failPut = (v) => !!(v as RecentLog).text;
    const r = await S.saveRecent(entry('big', 1, { text: 'x'.repeat(1000) }));
    expect(r!.withoutCopy).toBe(true);
    expect((await S.listRecent())[0].text).toBeUndefined();
  });
  it('storage that throws (blocked cookies) does not break saving', () => {
    const spy = vi.spyOn(ls, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => S.storeConfig({} as never)).not.toThrow();
    spy.mockRestore();
  });
});
