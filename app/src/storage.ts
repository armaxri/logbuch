/**
 * Browser storage of the app: recently opened logs (IndexedDB, with the files or their file handles) and the
 * configuration (localStorage). Everything stays in this browser.
 */
import type { LogbuchConfig } from '@logbuch/web';

/** Files up to this size are kept in the browser, so a recent log reopens without asking for the file again. */
export const KEEP_BYTES = 30 * 1024 * 1024;
const MAX_RECENT = 12;

export interface RecentLog {
  /** Also the `persist-key` of the viewer: filters, bookmarks and notes are remembered per log. */
  id: string;
  title: string;
  kind: 'files' | 'paste' | 'url' | 'session';
  openedAt: number;
  size: number;
  /** Kept copies of the files (small logs) … */
  files?: File[];
  /** … or handles to reopen them (File System Access API, Chromium). */
  handles?: FileSystemFileHandle[];
  /** Pasted text. */
  text?: string;
  /** Log loaded from a URL. */
  url?: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('logbuch-app', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('recent', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => new Promise<T>((resolve, reject) => {
    const req = run(d.transaction('recent', mode).objectStore('recent'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

export async function listRecent(): Promise<RecentLog[]> {
  try { return ((await tx('readonly', (s) => s.getAll())) as RecentLog[]).sort((a, b) => b.openedAt - a.openedAt); } catch { return []; }
}

export async function saveRecent(entry: RecentLog): Promise<void> {
  try {
    await tx('readwrite', (s) => s.put(entry));
    const all = await listRecent();
    for (const old of all.slice(MAX_RECENT)) await removeRecent(old.id);
  } catch { /* storage unavailable or full: the log still opens */ }
}

export async function removeRecent(id: string): Promise<void> {
  try { await tx('readwrite', (s) => s.delete(id)); } catch { /* ignore */ }
  try { localStorage.removeItem(`logbuch:${id}`); } catch { /* ignore */ }
}

export async function clearRecent(): Promise<void> {
  for (const r of await listRecent()) await removeRecent(r.id);
}

/**
 * A stable id for a set of files: the same file names reopen with their remembered filters and bookmarks (the size is
 * left out, so a log that grew is still the same log; browsers do not tell the folder).
 */
export function filesId(files: { name: string }[]): string {
  return 'f:' + files.map((f) => f.name).sort().join('|');
}

const CONFIG_KEY = 'logbuch-app:config';

export function loadConfig(): LogbuchConfig {
  try { const raw = localStorage.getItem(CONFIG_KEY); return raw ? JSON.parse(raw) as LogbuchConfig : {}; } catch { return {}; }
}

export function storeConfig(config: LogbuchConfig): void {
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch { /* storage unavailable */ }
}
