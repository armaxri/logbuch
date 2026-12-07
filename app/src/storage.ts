/**
 * Browser storage of the app: recently opened logs (IndexedDB, with the files or their file handles) and the
 * configuration (localStorage). Everything stays in this browser.
 */
import type { LogbuchConfig } from '@logbuch/web';
import { STORAGE_NS } from './preview';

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
    const req = indexedDB.open(STORAGE_NS ? `logbuch-app-${STORAGE_NS.slice(0, -1)}` : 'logbuch-app', 1);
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

/** What saving a recent log changed besides adding it – the app tells the user. */
export interface SaveResult {
  /** The kept copy did not fit into the browser storage: the log is listed, but must be chosen again to reopen. */
  withoutCopy: boolean;
  /** Logs that left the list (limit of 12); `keptState`: their filters, bookmarks and notes were kept anyway. */
  evicted: { title: string; keptState: boolean }[];
}

/** Does the remembered state of a log hold the user's own work (bookmarks, notes)? Such state is never thrown away silently. */
export function hasWork(id: string): boolean {
  try {
    const raw = localStorage.getItem(`logbuch:${STORAGE_NS}${id}`);
    if (!raw) return false;
    const st = JSON.parse(raw) as { bookmarks?: unknown[]; notes?: object };
    return !!(st.bookmarks?.length || (st.notes && Object.keys(st.notes).length));
  } catch { return false; }
}

/**
 * Remember an opened log. If its kept copy does not fit (quota), it is remembered without the copy. Above 12 logs
 * the oldest without bookmarks or notes leaves the list; if every log has some, the oldest leaves the list but its
 * filters, bookmarks and notes stay (they come back when the same log is opened again).
 */
export async function saveRecent(entry: RecentLog): Promise<SaveResult | undefined> {
  const result: SaveResult = { withoutCopy: false, evicted: [] };
  try {
    try { await tx('readwrite', (s) => s.put(entry)); } catch (e) {
      if (!entry.files && entry.text == null) throw e;
      await tx('readwrite', (s) => s.put({ ...entry, files: undefined, text: undefined }));
      result.withoutCopy = true;
    }
    let all = await listRecent();
    while (all.length > MAX_RECENT) {
      const old = all.filter((r) => r.id !== entry.id);
      const victim = [...old].reverse().find((r) => !hasWork(r.id)) ?? old[old.length - 1];
      const keptState = hasWork(victim.id);
      if (keptState) { try { await tx('readwrite', (s) => s.delete(victim.id)); } catch { /* ignore */ } } else await removeRecent(victim.id);
      result.evicted.push({ title: victim.title, keptState });
      all = all.filter((r) => r !== victim);
    }
    return result;
  } catch { /* storage unavailable or full: the log still opens */ return undefined; }
}

export async function removeRecent(id: string): Promise<void> {
  try { await tx('readwrite', (s) => s.delete(id)); } catch { /* ignore */ }
  try { localStorage.removeItem(`logbuch:${STORAGE_NS}${id}`); } catch { /* ignore */ }
}

export async function clearRecent(): Promise<void> {
  for (const r of await listRecent()) await removeRecent(r.id);
}

/**
 * A stable id for a set of files: the same file names reopen with their remembered filters and bookmarks (the size is
 * left out, so a log that grew is still the same log; browsers do not tell the folder).
 */
export function filesId(files: { name: string }[]): string {
  // a "|" inside a name is escaped, so "a|b" is not the same log as a + b (names without "|" keep their old id)
  return 'f:' + files.map((f) => f.name.replace(/\\/g, '\\\\').replace(/\|/g, '\\|')).sort().join('|');
}

const CONFIG_KEY = `logbuch-app:${STORAGE_NS}config`;
/** A stored configuration that could not be read is kept here, so the next save does not lose it for good. */
export const CONFIG_BACKUP_KEY = `logbuch-app:${STORAGE_NS}config-backup`;
let damaged: string | null = null;

export function loadConfig(): LogbuchConfig {
  let raw: string | null = null;
  try { raw = localStorage.getItem(CONFIG_KEY); } catch { return {}; }
  if (!raw) return {};
  try { return JSON.parse(raw) as LogbuchConfig; } catch {
    damaged = raw;
    try { localStorage.setItem(CONFIG_BACKUP_KEY, raw); } catch { /* storage unavailable */ }
    return {};
  }
}

/**
 * The text of a stored configuration that `loadConfig` could not read (it was kept under `CONFIG_BACKUP_KEY`), or
 * null when the configuration was fine.
 */
export function configBackup(): string | null {
  return damaged;
}

export function storeConfig(config: LogbuchConfig): void {
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch { /* storage unavailable */ }
}
