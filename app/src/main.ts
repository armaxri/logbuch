/**
 * Logbuch web app: a page around <logbuch-viewer> for logs on your own computer – open or drop files (also .gz,
 * .zip, .tar), paste a log, load one from a URL or connect to a live stream. Recently opened logs, the
 * configuration and the state of every log (filters, bookmarks, notes) stay in this browser.
 */
import { eventSourceSource, webSocketSource, type LogbuchConfig, type LogbuchViewer, type ViewerState } from '@logbuch/web';
import { KEEP_BYTES, clearRecent, filesId, listRecent, loadConfig, removeRecent, saveRecent, storeConfig, type RecentLog } from './storage';
import { STREAM_BYTES, followHandle, needsDecoder, tailLines } from './files';
import { shareLink, viewFromLocation } from './share';

/* ---------------- elements and small helpers ---------------- */

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const viewer = $<LogbuchViewer>('logbuch-viewer');
const start = $('#start');
const titleEl = $('#title');
const statusEl = $('#status');
const followBox = $<HTMLInputElement>('#follow');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
const fmtAgo = (t: number) => {
  const s = (Date.now() - t) / 1000;
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString();
};
const say = (text: string) => viewer.showMessage(text);
function setStatus(text: string) { statusEl.textContent = text; statusEl.hidden = !text; }

/* ---------------- configuration ---------------- */

let appConfig: LogbuchConfig = loadConfig();
/** A configuration that belongs to the open log only (an example, a session) – not stored. */
let logConfig: LogbuchConfig | null = null;

function applyConfig() {
  const err = viewer.setConfig(logConfig ? { ...appConfig, ...logConfig } : appConfig);
  if (err) say(`Configuration: ${err}`);
}

/** Lists in the configuration that the viewer saves items to (by `name`, formats by `id`). */
function upsert<T extends { name?: string; id?: string }>(list: T[] | undefined, item: T): T[] {
  const key = (x: T) => x.id ?? x.name;
  return [...(list ?? []).filter((x) => key(x) !== key(item)), item];
}

viewer.setAttribute('config-save', 'the browser configuration');
viewer.addEventListener('logbuch:save-config', (ev) => {
  const { kind, item } = (ev as CustomEvent<{ kind: 'watches' | 'metrics' | 'stateMachines'; item: { name: string } }>).detail;
  appConfig = { ...appConfig, [kind]: upsert(appConfig[kind] as { name: string }[] | undefined, item) };
  storeConfig(appConfig); applyConfig();
  say(`Saved to the browser configuration`);
});
viewer.addEventListener('logbuch:save-format', (ev) => {
  const { format, deleted } = (ev as CustomEvent<{ format: { id: string } | null; deleted?: string }>).detail;
  const formats = (appConfig.formats ?? []).filter((f) => f.id !== (format?.id ?? deleted));
  appConfig = { ...appConfig, formats: format ? [...formats, format as never] : formats };
  storeConfig(appConfig);
});
viewer.addEventListener('logbuch:save-view', (ev) => {
  const { view } = (ev as CustomEvent<{ view: { name: string } }>).detail;
  appConfig = { ...appConfig, views: upsert(appConfig.views as { name: string }[] | undefined, view) as never };
  storeConfig(appConfig);
});

/* ---------------- the open log ---------------- */

interface Current { id: string; title: string; handle?: FileSystemFileHandle; /** Query parameters that open this log again (`src`, `example`). */ params?: Record<string, string> }
let current: Current | null = null;
let stopFollow: (() => void) | null = null;
/** A view from a shared link, applied once the log is there. */
let pendingView = viewFromLocation();

/** Switch to another log: its own remembered state (persist-key), title, no configuration of the previous one. */
function begin(id: string, title: string, extra: Partial<Current> = {}, config: LogbuchConfig | null = null) {
  stopFollow?.(); stopFollow = null;
  viewer.disconnect();
  current = { id, title, ...extra };
  if (config !== logConfig) { logConfig = config; applyConfig(); }
  viewer.setAttribute('persist-key', id);
  titleEl.textContent = title;
  titleEl.title = title;
  document.title = `${title} – Logbuch`;
  followBox.parentElement!.hidden = !extra.handle;
  showStart(false);
  setStatus('');
  const u = new URL(location.href);
  u.search = new URLSearchParams(extra.params ?? {}).toString();
  history.replaceState(null, '', u.toString());
}

/** After loading: apply a view from a shared link. */
function finish() {
  if (!pendingView) return;
  viewer.setState({ ...viewer.getState(), ...pendingView } as ViewerState);
  pendingView = null;
  history.replaceState(null, '', location.pathname + location.search);
}

async function openFiles(files: File[], handles?: FileSystemFileHandle[]) {
  if (!files.length) return;
  const session = files.length === 1 && /\.logbuch\.json$/i.test(files[0].name);
  if (session) { await openSession(files[0]); return; }
  const id = filesId(files);
  const title = files.map((f) => f.name).join(' + ');
  const size = files.reduce((s, f) => s + f.size, 0);
  const single = files.length === 1 ? files[0] : null;
  const handle = single && !needsDecoder(single.name) ? handles?.[0] : undefined;
  begin(id, title, { handle });
  if (single && !needsDecoder(single.name) && single.size > STREAM_BYTES) {
    const keep = viewer.store.maxLines;
    const { lines, skipped } = await tailLines(single, keep, (d, t) => setStatus(`Reading ${single.name}: ${Math.round((d / t) * 100)} %`));
    setStatus('');
    await viewer.load(lines);
    if (skipped) say(`Large file: showing the last ${keep.toLocaleString()} lines (${skipped.toLocaleString()} earlier lines skipped – raise maxLines in the configuration to keep more)`);
  } else await viewer.loadFiles(files);
  finish();
  if (handle && single) startFollow(handle, single);
  await saveRecent({ id, title, kind: 'files', openedAt: Date.now(), size, files: size <= KEEP_BYTES ? files : undefined, handles });
}

function startFollow(handle: FileSystemFileHandle, file: File) {
  stopFollow?.(); stopFollow = null;
  if (!followBox.checked) return;
  stopFollow = followHandle(handle, file, (lines) => viewer.appendLines(lines), () => { void handle.getFile().then((f) => openFiles([f], [handle])); });
}
followBox.addEventListener('change', async () => {
  if (!current?.handle) return;
  if (followBox.checked) startFollow(current.handle, await current.handle.getFile());
  else { stopFollow?.(); stopFollow = null; }
});

async function openText(text: string, title = 'Pasted log', id = `p:${Date.now()}`) {
  begin(id, title);
  const lines = text.replace(/\r/g, '').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  await viewer.load(lines);
  finish();
  await saveRecent({ id, title, kind: 'paste', openedAt: Date.now(), size: text.length, text: text.length <= KEEP_BYTES ? text : undefined });
}

async function openUrl(url: string, config: LogbuchConfig | null = null, title?: string, params: Record<string, string> = { src: url }) {
  const name = decodeURIComponent(new URL(url, location.href).pathname.split('/').pop() || url);
  begin(`u:${url}`, title ?? name, { params }, config);
  setStatus(`Loading ${name} …`);
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    const blob = await res.blob();
    await viewer.loadFiles([new File([blob], name)]);
    finish();
    if (!config) await saveRecent({ id: `u:${url}`, title: title ?? name, kind: 'url', openedAt: Date.now(), size: blob.size, url });
  } catch (e) {
    say(`Could not load ${url}: ${(e as Error).message}${/^https?:/.test(url) && new URL(url).origin !== location.origin ? ' (the server must allow cross-origin requests – CORS)' : ''}`);
  } finally { setStatus(''); }
}

function connectStream(url: string) {
  begin(`c:${url}`, url);
  void viewer.load([]);
  viewer.connect(/^wss?:/i.test(url) ? webSocketSource(url) : eventSourceSource(url));
  void saveRecent({ id: `c:${url}`, title: url, kind: 'url', openedAt: Date.now(), size: 0, url: `stream:${url}` });
}

/* ---------------- sessions: log + state + configuration in one file ---------------- */

interface Session { type: 'logbuch-session'; version: 1; title: string; savedAt: string; config?: LogbuchConfig; state: ViewerState; sources: { name: string; text: string }[] }

function saveSession() {
  if (!current || !viewer.store.entries.length) { say('Open a log first'); return; }
  const byOrigin = new Map<string, string[]>();
  for (const e of viewer.store.entries) {
    const o = e.fields.origin ?? '';
    let l = byOrigin.get(o);
    if (!l) byOrigin.set(o, (l = []));
    l.push(e.raw);
  }
  const sources = [...byOrigin].map(([name, lines]) => ({ name: name || current!.title, text: lines.join('\n') + '\n' }));
  const session: Session = { type: 'logbuch-session', version: 1, title: current.title, savedAt: new Date().toISOString(), config: logConfig ? { ...appConfig, ...logConfig } : appConfig, state: viewer.getState(), sources };
  const blob = new Blob([JSON.stringify(session)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${current.title.replace(/[^\w.-]+/g, '_')}.logbuch.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  say(`Session saved: ${a.download} – open it again with Open… (log, filters, bookmarks, notes and configuration)`);
}

async function openSession(file: File) {
  let s: Session;
  try { s = JSON.parse(await file.text()) as Session; } catch { say(`${file.name} is no Logbuch session`); return; }
  if (s?.type !== 'logbuch-session' || !Array.isArray(s.sources)) { say(`${file.name} is no Logbuch session`); return; }
  const id = `s:${file.name}`;
  begin(id, s.title, {}, s.config ?? null);
  if (s.sources.length === 1) await viewer.load(s.sources[0].text);
  else viewer.loadSources(s.sources);
  viewer.setState(s.state);
  finish();
  await saveRecent({ id, title: s.title, kind: 'session', openedAt: Date.now(), size: file.size, files: file.size <= KEEP_BYTES ? [file] : undefined });
}

/* ---------------- opening: picker, drop, paste, launch queue ---------------- */

const hasPicker = 'showOpenFilePicker' in window;

async function pickFiles() {
  if (hasPicker) {
    try {
      const handles = await (window as unknown as { showOpenFilePicker(o: object): Promise<FileSystemFileHandle[]> }).showOpenFilePicker({ multiple: true });
      await openFiles(await Promise.all(handles.map((h) => h.getFile())), handles);
    } catch (e) { if ((e as Error).name !== 'AbortError') say((e as Error).message); }
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.addEventListener('change', () => { if (input.files?.length) void openFiles([...input.files]); });
  input.click();
}
viewer.addEventListener('logbuch:pick-files', (ev) => { ev.preventDefault(); void pickFiles(); });

// drop anywhere on the page; with handles (Chromium) a dropped file can be followed and reopened later
viewer.setAttribute('no-drop', '');
document.addEventListener('dragover', (ev) => { if ([...(ev.dataTransfer?.types ?? [])].includes('Files')) { ev.preventDefault(); document.body.classList.add('dropping'); } });
document.addEventListener('dragleave', (ev) => { if (!ev.relatedTarget) document.body.classList.remove('dropping'); });
document.addEventListener('drop', async (ev) => {
  document.body.classList.remove('dropping');
  const dt = ev.dataTransfer;
  if (!dt?.files.length) return;
  ev.preventDefault();
  const items = [...dt.items].filter((i) => i.kind === 'file');
  const files = [...dt.files];
  const getHandle = (i: DataTransferItem) => (i as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }).getAsFileSystemHandle?.();
  let handles: FileSystemFileHandle[] | undefined;
  try {
    const hs = await Promise.all(items.map(getHandle));
    if (hs.length && hs.every((h) => h?.kind === 'file')) handles = hs as FileSystemFileHandle[];
  } catch { /* no handles: open the files only */ }
  await openFiles(files, handles);
});

async function pasteFromClipboard() {
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch { /* not allowed: ask */ }
  if (!text.trim()) text = (await askText('Paste a log', 'Paste the log lines here (Ctrl/⌘ V):', '', true)) ?? '';
  if (text.trim()) await openText(text);
}
// Ctrl/⌘ V in the viewer (outside its text fields) and anywhere else on the page
viewer.addEventListener('logbuch:paste', (ev) => { ev.preventDefault(); void openText((ev as CustomEvent<{ text: string }>).detail.text); });
document.addEventListener('paste', (ev) => {
  const t = ev.target as HTMLElement;
  if (t.closest('input, textarea, logbuch-viewer, dialog')) return;
  const text = ev.clipboardData?.getData('text/plain') ?? '';
  if (text.trim()) { ev.preventDefault(); void openText(text); }
});

// installed app: logs opened with "Open with Logbuch" in the file manager
const lq = (window as unknown as { launchQueue?: { setConsumer(f: (p: { files: FileSystemFileHandle[] }) => void): void } }).launchQueue;
lq?.setConsumer(async (p) => { if (p.files.length) await openFiles(await Promise.all(p.files.map((h) => h.getFile())), p.files); });

/* ---------------- recent logs ---------------- */

async function reopen(r: RecentLog) {
  try {
    if (r.kind === 'paste' && r.text != null) return await openText(r.text, r.title, r.id);
    if (r.url?.startsWith('stream:')) return connectStream(r.url.slice(7));
    if (r.url) return await openUrl(r.url);
    if (r.files?.length) return await openFiles(r.files, r.handles);
    if (r.handles?.length) {
      for (const h of r.handles) {
        const hp = h as FileSystemFileHandle & { requestPermission?(o: object): Promise<PermissionState> };
        if (hp.requestPermission && (await hp.requestPermission({ mode: 'read' })) !== 'granted') return;
      }
      return await openFiles(await Promise.all(r.handles.map((h) => h.getFile())), r.handles);
    }
    say(`“${r.title}” was too large to keep in the browser – open the file again`);
  } catch (e) { say(`Could not reopen “${r.title}”: ${(e as Error).message}`); }
}

const KIND_ICON: Record<RecentLog['kind'], string> = { files: '📄', paste: '📋', url: '🌐', session: '💼' };

async function renderRecent() {
  const list = await listRecent();
  const host = $('#recent');
  host.hidden = !list.length;
  $('#recentList').innerHTML = list.map((r) => `<li>
    <button class="rec" data-id="${esc(r.id)}" title="${esc(r.title)}"><span aria-hidden="true">${KIND_ICON[r.kind]}</span> <span class="nm">${esc(r.title)}</span>
      <span class="meta">${r.size ? `${fmtSize(r.size)} · ` : ''}${fmtAgo(r.openedAt)}${!r.files && !r.text && !r.url && !r.handles ? ' · open again' : ''}</span></button>
    <button class="x" data-del="${esc(r.id)}" title="Forget “${esc(r.title)}” and its filters, bookmarks and notes" aria-label="Forget ${esc(r.title)}">✕</button></li>`).join('');
}
$('#recentList').addEventListener('click', async (ev) => {
  const t = ev.target as HTMLElement;
  const del = t.closest<HTMLElement>('[data-del]');
  if (del) { await removeRecent(del.dataset.del!); await renderRecent(); return; }
  const id = t.closest<HTMLElement>('[data-id]')?.dataset.id;
  const r = id && (await listRecent()).find((x) => x.id === id);
  if (r) await reopen(r);
});
$('#forgetAll').addEventListener('click', async () => {
  if (await confirmDialog('Forget all recent logs?', 'Removes the kept files, filters, bookmarks and notes of all recent logs from this browser. The configuration stays.')) { await clearRecent(); await renderRecent(); }
});

function showStart(on: boolean) {
  start.hidden = !on;
  viewer.hidden = on;
  $('#home').setAttribute('aria-pressed', String(on));
  if (on) void renderRecent();
}
$('#home').addEventListener('click', () => { if (current) showStart(start.hidden); });

/* ---------------- dialogs ---------------- */

const dlg = $<HTMLDialogElement>('#dlg');
function dialog(title: string, body: string, buttons: [label: string, value: string][]): Promise<string | null> {
  $('#dlgTitle').textContent = title;
  $('#dlgBody').innerHTML = body;
  // the main button comes first in the markup (Enter in a field presses it) and is shown last (row-reverse)
  $('#dlgFoot').innerHTML = [...buttons].reverse().map(([l, v], i) => `<button value="${esc(v)}" class="${i === 0 ? 'primary' : ''}">${esc(l)}</button>`).join('');
  dlg.returnValue = '';
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue || null), { once: true }));
}
async function askText(title: string, label: string, value = '', multiline = false): Promise<string | null> {
  const field = multiline ? `<textarea id="dlgField" rows="12" spellcheck="false">${esc(value)}</textarea>` : `<input id="dlgField" type="text" value="${esc(value)}" spellcheck="false">`;
  const p = dialog(title, `<label for="dlgField">${esc(label)}</label>${field}`, [['Cancel', ''], ['OK', 'ok']]);
  setTimeout(() => $<HTMLInputElement>('#dlgField').focus());
  const text = $<HTMLInputElement>('#dlgField');
  const ok = await p;
  return ok ? text.value : null;
}
async function confirmDialog(title: string, text: string): Promise<boolean> {
  return (await dialog(title, `<p>${esc(text)}</p>`, [['Cancel', ''], ['OK', 'ok']])) === 'ok';
}

/* ---------------- menus of the bar ---------------- */

type Item = { label: string; hint?: string; run: () => void } | 'sep';
const menuEl = $('#menu');
let menuFor: HTMLElement | null = null;
function openMenu(btn: HTMLElement, items: Item[]) {
  if (menuFor === btn) { closeMenu(); return; }
  menuEl.innerHTML = items.map((it, i) => (it === 'sep' ? '<div class="sep" role="separator"></div>'
    : `<button role="menuitem" data-i="${i}">${esc(it.label)}${it.hint ? `<span class="hint">${esc(it.hint)}</span>` : ''}</button>`)).join('');
  const r = btn.getBoundingClientRect();
  menuEl.style.left = `${Math.min(r.left, innerWidth - 300)}px`;
  menuEl.style.top = `${r.bottom + 4}px`;
  menuEl.hidden = false;
  menuFor = btn;
  btn.setAttribute('aria-expanded', 'true');
  menuEl.querySelector<HTMLElement>('button')?.focus();
  menuEl.onclick = (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (!b) return;
    const it = items[+b.dataset.i!];
    closeMenu();
    if (it !== 'sep') it.run();
  };
}
function closeMenu() {
  menuEl.hidden = true;
  menuFor?.setAttribute('aria-expanded', 'false');
  menuFor?.focus();
  menuFor = null;
}
document.addEventListener('mousedown', (ev) => { if (menuFor && !menuEl.contains(ev.target as Node) && !menuFor.contains(ev.target as Node)) closeMenu(); });
menuEl.addEventListener('keydown', (ev) => {
  const btns = [...menuEl.querySelectorAll<HTMLElement>('button')];
  const i = btns.indexOf(document.activeElement as HTMLElement);
  if (ev.key === 'Escape') { ev.preventDefault(); closeMenu(); }
  else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); btns[(i + (ev.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length]?.focus(); }
});

const openItems = (): Item[] => [
  { label: 'Open files…', hint: 'Ctrl/⌘ O', run: () => void pickFiles() },
  { label: 'Paste a log', hint: 'Ctrl/⌘ V', run: () => void pasteFromClipboard() },
  { label: 'Open from URL…', run: async () => { const u = await askText('Open a log from a URL', 'Address of the log (the server must allow cross-origin requests):', current?.params?.src ?? 'https://'); if (u?.trim()) await openUrl(u.trim()); } },
  { label: 'Connect to a live stream…', run: async () => { const u = await askText('Connect to a live stream', 'WebSocket (ws://, wss://) or Server-Sent Events (https://):', 'wss://'); if (u?.trim()) connectStream(u.trim()); } },
  'sep',
  { label: 'Open a saved session…', hint: '.logbuch.json', run: () => void pickFiles() },
  { label: 'Try an example', run: () => void openExample() },
];
$('#openBtn').addEventListener('click', (ev) => openMenu(ev.currentTarget as HTMLElement, openItems()));

$('#configBtn').addEventListener('click', (ev) => openMenu(ev.currentTarget as HTMLElement, [
  { label: 'Edit configuration…', run: () => void editConfig() },
  { label: 'Load configuration file…', hint: 'logbuch.config.json', run: () => void loadConfigFile() },
  { label: 'Download configuration', run: () => downloadConfig() },
  'sep',
  { label: 'Reset configuration', run: async () => { if (await confirmDialog('Reset the configuration?', 'Removes all formats, watches, charts, state machines and views saved in this browser.')) { appConfig = {}; storeConfig(appConfig); applyConfig(); } } },
]));

$('#shareBtn').addEventListener('click', async () => {
  if (!current) { say('Open a log first'); return; }
  const link = shareLink(viewer.getState(), current.params);
  try { await navigator.clipboard.writeText(link); } catch { await askText('Link to this view', 'Copy the link:', link); return; }
  say(current.params ? 'Link copied – it opens this log with the current filters and search' : 'Link copied – it holds filters, search and time range; the log itself is not in it, so the other person opens the same file');
});
$('#sessionBtn').addEventListener('click', saveSession);

document.addEventListener('keydown', (ev) => {
  if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'o') { ev.preventDefault(); void pickFiles(); }
});

/* ---------------- configuration dialogs ---------------- */

async function editConfig() {
  for (let value = JSON.stringify(appConfig, null, 2); ;) {
    const text = await askText('Configuration', 'Logbuch configuration as JSON (the same as logbuch.config.json – see the documentation):', value, true);
    if (text == null) return;
    try {
      const cfg = text.trim() ? JSON.parse(text) as LogbuchConfig : {};
      const err = viewer.setConfig(logConfig ? { ...cfg, ...logConfig } : cfg);
      if (err) { say(err); value = text; continue; }
      appConfig = cfg; storeConfig(appConfig);
      say('Configuration saved in this browser');
      return;
    } catch (e) { say(`Not valid JSON: ${(e as Error).message}`); value = text; }
  }
}

async function loadConfigFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const cfg = JSON.parse(await f.text()) as LogbuchConfig;
      appConfig = cfg; storeConfig(appConfig); applyConfig();
      say(`Configuration loaded from ${f.name}`);
    } catch (e) { say(`${f.name}: ${(e as Error).message}`); }
  });
  input.click();
}

function downloadConfig() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(appConfig, null, 2) + '\n'], { type: 'application/json' }));
  a.download = 'logbuch.config.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------------- examples ---------------- */

async function openExample(which = 'gateway') {
  const base = new URL('examples/', location.href);
  if (which === 'gateway') {
    const config = await fetch(new URL('gateway.config.json', base)).then((r) => r.json() as Promise<LogbuchConfig>).catch(() => null);
    await openUrl(new URL('gateway.log', base).toString(), config, 'Example: IoT gateway', { example: 'gateway' });
  } else await openUrl(new URL('mixed.log', base).toString(), {}, 'Example: many formats', { example: 'mixed' });
}
$('#exGateway').addEventListener('click', () => void openExample('gateway'));
$('#exMixed').addEventListener('click', () => void openExample('mixed'));
$('#startOpen').addEventListener('click', () => void pickFiles());
$('#startPaste').addEventListener('click', () => void pasteFromClipboard());
$('#startUrl').addEventListener('click', () => (openItems()[2] as Exclude<Item, 'sep'>).run());
$('#startStream').addEventListener('click', () => (openItems()[3] as Exclude<Item, 'sep'>).run());

/* ---------------- theme, service worker, start ---------------- */

// the bar follows the viewer's theme (its ◐ button, or the system)
const syncTheme = () => { document.documentElement.dataset.mode = viewer.dataset.mode ?? 'dark'; };
new MutationObserver(syncTheme).observe(viewer, { attributes: true, attributeFilter: ['data-mode'] });
syncTheme();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* offline use unavailable */ });
}

applyConfig();
const params = new URLSearchParams(location.search);
const src = params.get('src'), example = params.get('example');
if (src) void openUrl(src);
else if (example === 'gateway' || example === 'mixed') void openExample(example);
else showStart(true);
