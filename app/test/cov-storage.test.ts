// @vitest-environment happy-dom
// Browser storage edge cases: every recent log holds work, failing IndexedDB requests, blocked localStorage.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecentLog } from '../src/storage';

interface FakeIdb { stores: Map<string, Map<string, unknown>>; failPut: ((v: unknown) => boolean) | null; failDelete: boolean; failOpen: boolean }
function installFakeIndexedDb(): FakeIdb {
  const state: FakeIdb = { stores: new Map(), failPut: null, failDelete: false, failOpen: false };
  const request = <T>(run: () => T) => {
    const req: { result?: T; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
    setTimeout(() => { try { req.result = run(); req.onsuccess?.(); } catch (e) { req.error = e; req.onerror?.(); } });
    return req;
  };
  const store = (name: string) => ({
    getAll: () => request(() => [...state.stores.get(name)!.values()]),
    put: (v: { id: string }) => request(() => { if (state.failPut?.(v)) throw new DOMException('Quota exceeded', 'QuotaExceededError'); state.stores.get(name)!.set(v.id, v); return v.id; }),
    delete: (id: string) => request(() => { if (state.failDelete) throw new DOMException('fail', 'UnknownError'); state.stores.get(name)!.delete(id); }),
  });
  const db = { createObjectStore: (name: string) => { state.stores.set(name, new Map()); return store(name); }, transaction: (name: string) => ({ objectStore: () => store(name) }) };
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = {
    open: () => {
      const req: { result?: unknown; error?: unknown; onupgradeneeded?: () => void; onsuccess?: () => void; onerror?: () => void } = {};
      setTimeout(() => {
        if (state.failOpen) { req.error = new DOMException('blocked', 'SecurityError'); req.onerror?.(); return; }
        req.result = db; if (!state.stores.size) req.onupgradeneeded?.(); req.onsuccess?.();
      });
      return req;
    },
  };
  return state;
}
class MemStorage { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, String(v)); } removeItem(k: string) { this.m.delete(k); } clear() { this.m.clear(); } }
const ls = new MemStorage();
Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });

let idb: FakeIdb;
let S: typeof import('../src/storage');
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.resetModules();
  ls.clear();
  idb = installFakeIndexedDb();
  S = await import('../src/storage');
});
const entry = (id: string, openedAt: number, extra: Partial<RecentLog> = {}): RecentLog => ({ id, title: id, kind: 'paste', openedAt, size: 10, text: 'x', ...extra });

describe('recent logs', () => {
  it('when every log holds bookmarks or notes, the oldest leaves the list but keeps them', async () => {
    for (let i = 0; i < 12; i++) { await S.saveRecent(entry(`w${i}`, i)); ls.setItem(`logbuch:w${i}`, '{"bookmarks":[{"line":1}]}'); }
    const r = await S.saveRecent(entry('new', 100));
    expect(r!.evicted).toEqual([{ title: 'w0', keptState: true }]);
    expect((await S.listRecent()).map((x) => x.id)).not.toContain('w0');
    expect(ls.getItem('logbuch:w0')).not.toBeNull();
  });

  it('a failing delete while evicting a log with work is ignored', async () => {
    for (let i = 0; i < 12; i++) { await S.saveRecent(entry(`w${i}`, i)); ls.setItem(`logbuch:w${i}`, '{"notes":{"1":"n"}}'); }
    idb.failDelete = true;
    const r = await S.saveRecent(entry('new', 100));
    expect(r!.evicted).toEqual([{ title: 'w0', keptState: true }]);
  });

  it('empty notes, unreadable state and no state at all are no work', async () => {
    ls.setItem('logbuch:a', '{"notes":{}}');
    ls.setItem('logbuch:b', 'not json');
    expect(S.hasWork('a')).toBe(false);
    expect(S.hasWork('b')).toBe(false);
    expect(S.hasWork('none')).toBe(false);
  });

  it('a log without a copy that cannot be stored is not listed, and the result says nothing', async () => {
    idb.failPut = () => true;
    expect(await S.saveRecent(entry('u', 1, { kind: 'url', text: undefined, url: 'https://x/a.log' }))).toBeUndefined();
    expect(await S.listRecent()).toEqual([]);
  });

  it('forgetting works even when IndexedDB or localStorage refuse', async () => {
    await S.saveRecent(entry('a', 1));
    ls.setItem('logbuch:a', '{}');
    idb.failDelete = true;
    vi.spyOn(ls, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    await expect(S.removeRecent('a')).resolves.toBeUndefined();
    expect((await S.listRecent()).map((x) => x.id)).toEqual(['a']);
  });

  it('a database that cannot be opened lists nothing and saves nothing', async () => {
    idb.failOpen = true;
    expect(await S.listRecent()).toEqual([]);
    expect(await S.saveRecent(entry('a', 1))).toBeUndefined();
  });
});

describe('configuration', () => {
  it('blocked localStorage loads an empty configuration', () => {
    vi.spyOn(ls, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(S.loadConfig()).toEqual({});
    expect(S.configBackup()).toBeNull();
  });

  it('a damaged configuration is still reported when the backup cannot be written', () => {
    ls.setItem('logbuch-app:config', '{broken');
    vi.spyOn(ls, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(S.loadConfig()).toEqual({});
    expect(S.configBackup()).toBe('{broken');
  });
});
