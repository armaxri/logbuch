/**
 * Logbuch web app: a page around <logbuch-viewer> for logs on your own computer – open or drop files (also .gz,
 * .zip, .tar), paste a log, load one from a URL or connect to a live stream. Recently opened logs, the
 * configuration and the state of every log (filters, bookmarks, notes) stay in this browser.
 *
 * Calm by default: the bar shows only what fits the current state (no Share without a log, a live bar only while a
 * stream is open), the start page has one primary action, and everything else is one level deeper in a menu.
 */
import { eventSourceSource, webSocketSource, type LogbuchConfig, type LogbuchViewer, type LogSink, type LogSource, type SourceStatus, type ViewerState } from '@logbuch/web';
import { KEEP_BYTES, clearRecent, configBackup, filesId, listRecent, loadConfig, removeRecent, saveRecent, storeConfig, type RecentLog, type SaveResult } from './storage';
import { STREAM_BYTES, followHandle, needsDecoder, tailLines } from './files';
import { MAX_LINK, describeView, shareLink, sharedFileFromLocation, viewFromLocation } from './share';
import { PREVIEW, STORAGE_NS, pageTitle } from './preview';

/* ---------------- elements and small helpers ---------------- */

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const viewer = $<LogbuchViewer>('logbuch-viewer');
const start = $('#start');
const titleEl = $('#title');
const statusEl = $('#status');
const followBox = $<HTMLInputElement>('#follow');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
const fmtN = (n: number) => n.toLocaleString('en-US');
const fmtTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtAgo = (t: number) => {
  const s = (Date.now() - t) / 1000;
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString();
};
const plural = (n: number, word: string, many = `${word}s`) => `${fmtN(n)} ${n === 1 ? word : many}`;
function setStatus(text: string) { statusEl.textContent = text; }
function download(name: string, content: BlobPart, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
/** A file name from a title: keeps letters of every script, replaces only what file systems reject. */
const fileName = (title: string) => title.replace(/[\\/:*?"<>|\s\u0000-\u001f]+/g, '_').replace(/^\.+/, '') || 'log';

/* ---------------- app messages: a live region of the page (visible on the start page) or inside the open dialog ---------------- */

type Action = { label: string; run: () => void };
interface SayOptions { kind?: 'info' | 'error'; actions?: Action[]; ms?: number }
const msgEl = $('#msg');
const dlg = $<HTMLDialogElement>('#dlg');
let msgTimer: ReturnType<typeof setTimeout> | undefined;
let msgHold = false;

/**
 * Tell the user something. While a dialog is open the message appears inside it (above its fields), otherwise as a
 * toast of the page – both are live regions, so screen readers announce them. Errors and messages with actions stay
 * longer, and as long as the pointer or the focus is on them.
 */
function say(text: string, o: SayOptions = {}) {
  const kind = o.kind ?? 'info';
  const dlgOpen = dlg.open;
  document.dispatchEvent(new CustomEvent('logbuch-app:message', { detail: { text, kind, where: dlgOpen ? 'dialog' : 'page' } }));
  if (dlgOpen) {
    const m = $('#dlgMsg');
    m.textContent = text;
    m.className = `dlg-msg ${kind}`;
    m.hidden = false;
    return;
  }
  $('#msgText').textContent = text;
  const acts = $('#msgActs');
  acts.innerHTML = '';
  for (const a of o.actions ?? []) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'link';
    b.textContent = a.label;
    b.addEventListener('click', () => { hideMsg(); a.run(); });
    acts.append(b);
  }
  msgEl.className = `toast on ${kind}`;
  armMsg(o.ms ?? (o.actions?.length ? 12_000 : kind === 'error' ? 9000 : 4500));
}
function armMsg(ms: number) {
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => { if (msgHold) armMsg(1500); else hideMsg(); }, ms);
}
function hideMsg() {
  clearTimeout(msgTimer);
  msgEl.classList.remove('on');
  // emptied a little later, so the fade-out still shows the text
  setTimeout(() => { if (!msgEl.classList.contains('on')) { $('#msgText').textContent = ''; $('#msgActs').innerHTML = ''; } }, 250);
}
$('#msgClose').addEventListener('click', hideMsg);
msgEl.addEventListener('pointerenter', () => { msgHold = true; });
msgEl.addEventListener('pointerleave', () => { msgHold = false; });
msgEl.addEventListener('focusin', () => { msgHold = true; });
msgEl.addEventListener('focusout', () => { msgHold = false; });

/* ---------------- configuration ---------------- */

let appConfig: LogbuchConfig = loadConfig();
/** A configuration that belongs to the open log only (an example, a session) – not stored. */
let logConfig: LogbuchConfig | null = null;

function applyConfig() {
  const err = viewer.setConfig(logConfig ? { ...appConfig, ...logConfig } : appConfig);
  if (err) say(`Configuration: ${err}`, { kind: 'error' });
}

/** Lists in the configuration that the viewer saves items to (by `name`, formats by `id`). */
function upsert<T extends { name?: string; id?: string }>(list: T[] | undefined, item: T): T[] {
  const key = (x: T) => x.id ?? x.name;
  return [...(list ?? []).filter((x) => key(x) !== key(item)), item];
}

viewer.setAttribute('config-save', 'the browser configuration');
viewer.addEventListener('logbuch:save-config', (ev) => {
  const { kind, item } = (ev as CustomEvent<{ kind: 'watches' | 'metrics' | 'stateMachines' | 'highlights'; item: { name: string } }>).detail;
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

/** “3 formats, 2 watches” – what a configuration holds, for messages. */
function configSummary(c: LogbuchConfig): string {
  const parts: string[] = [];
  const add = (list: unknown, word: string, many?: string) => { if (Array.isArray(list) && list.length) parts.push(plural(list.length, word, many)); };
  add(c.formats, 'format'); add(c.watches, 'watch', 'watches'); add(c.metrics, 'chart'); add(c.stateMachines, 'state machine'); add(c.views, 'view');
  return parts.join(', ');
}

/* ---------------- the open log ---------------- */

interface Current { id: string; title: string; handle?: FileSystemFileHandle; /** Query parameters that open this log again (`src`, `example`). */ params?: Record<string, string>; /** A live stream (its address). */ stream?: string }
let current: Current | null = null;
let stopFollow: (() => void) | null = null;
/** A view from a shared link, applied once the log is there (`file`: the log it belongs to, if the link names it). */
let pendingView = viewFromLocation();
let pendingFile = pendingView ? sharedFileFromLocation() : null;

/** Switch to another log: its own remembered state (persist-key), title, no configuration of the previous one. */
function begin(id: string, title: string, extra: Partial<Current> = {}, config: LogbuchConfig | null = null) {
  stopFollow?.(); stopFollow = null;
  endLive();
  viewer.disconnect();
  current = { id, title, ...extra };
  if (config !== logConfig) { logConfig = config; applyConfig(); }
  viewer.setAttribute('persist-key', id);
  viewer.setAttribute('log-name', title);
  titleEl.title = extra.stream ?? title;
  document.title = pageTitle(`${title} – Logbuch`);
  followBox.parentElement!.hidden = !extra.handle;
  showStart(false);
  setStatus('');
  const u = new URL(location.href);
  u.search = new URLSearchParams(extra.params ?? {}).toString();
  history.replaceState(null, '', u.toString());
}

/** After loading: apply a view from a shared link – to the log it was made for, or to any log if the link names none. */
function finish() {
  if (!pendingView || !current) return;
  if (pendingFile && !current.title.split(' + ').includes(pendingFile)) return;
  viewer.setState({ ...viewer.getState(), ...pendingView } as ViewerState);
  say(`Applied the shared view: ${describeView(pendingView)}`);
  dropPendingView();
}
function dropPendingView() {
  pendingView = null; pendingFile = null;
  history.replaceState(null, '', location.pathname + location.search);
  renderNotes();
}

/** “app.log + 2 more files” for long lists of files; the full list is in the tooltip. */
const filesTitle = (names: string[]) => (names.length > 2 ? `${names[0]} + ${names.length - 1} more files` : names.join(' + '));

/** Tell the user what saving the recent entry changed (copy not kept, logs that left the list). */
function reportSaved(r: SaveResult | undefined, title: string) {
  if (!r) return;
  const notes: string[] = [];
  if (r.withoutCopy) notes.push(`This browser's storage is full – “${title}” will need to be chosen again next time`);
  for (const e of r.evicted.filter((x) => x.keptState)) notes.push(`“${e.title}” left the recent logs – its bookmarks and notes are kept and come back when you open it again`);
  if (notes.length) say(notes.join('. ') + '.');
}

/** Above this total size, several files (or compressed ones) are read whole – ask first. */
const ASK_BYTES = 512 * 1024 * 1024;

async function openFiles(files: File[], handles?: FileSystemFileHandle[]) {
  if (!files.length) return;
  const session = files.length === 1 && /\.logbuch\.json$/i.test(files[0].name);
  if (session) { await openSession(files[0]); return; }
  const id = filesId(files);
  const title = filesTitle(files.map((f) => f.name));
  const size = files.reduce((s, f) => s + f.size, 0);
  const single = files.length === 1 ? files[0] : null;
  const streamed = !!single && !needsDecoder(single.name) && single.size > STREAM_BYTES;
  if (!streamed && size > ASK_BYTES && !(await confirmDialog('Open these large files?', `These files add up to ${fmtSize(size)}. They are read whole, which can take a while and use much memory; Logbuch then keeps the last ${fmtN(viewer.store.maxLines)} lines.`, 'Open'))) return;
  const handle = single && !needsDecoder(single.name) ? handles?.[0] : undefined;
  begin(id, title, { handle });
  titleEl.title = files.map((f) => f.name).join(' + ');
  if (streamed && single) {
    const keep = viewer.store.maxLines;
    const { lines, skipped } = await tailLines(single, keep, (d, t) => setStatus(`Reading ${single.name}: ${Math.round((d / t) * 100)} %`));
    setStatus('');
    await viewer.load(lines);
    if (skipped) say(`Large file: showing the last ${fmtN(keep)} lines (${fmtN(skipped)} earlier lines skipped – raise maxLines in the configuration to keep more)`);
  } else await viewer.loadFiles(files);
  finish();
  if (handle && single) startFollow(handle, single);
  reportSaved(await saveRecent({ id, title, kind: 'files', openedAt: Date.now(), size, files: size <= KEEP_BYTES ? files : undefined, handles }), title);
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
  reportSaved(await saveRecent({ id, title, kind: 'paste', openedAt: Date.now(), size: text.length, text: text.length <= KEEP_BYTES ? text : undefined }), title);
}

/**
 * Open a log from a URL. The log is fetched first: only when that worked does the app switch to it (title, address
 * bar, remembered state). A failure leaves everything as it was and says why.
 */
async function openUrl(url: string, config: LogbuchConfig | null = null, title?: string, params: Record<string, string> = { src: url }) {
  let u: URL;
  try { u = new URL(url, location.href); } catch { say(`“${url}” is not a complete address.`, { kind: 'error', actions: [{ label: 'Edit address', run: () => void askUrl(url) }] }); return; }
  if (!/^https?:$/.test(u.protocol)) { say(`“${url}” is not a web address – it should start with https:// or http://.`, { kind: 'error', actions: [{ label: 'Edit address', run: () => void askUrl(url) }] }); return; }
  const name = decodeURIComponent(u.pathname.split('/').pop() || u.host || url);
  setStatus(`Loading ${title ?? name} …`);
  let blob: Blob;
  try {
    let res: Response;
    try { res = await fetch(url); } catch {
      const cross = u.origin !== location.origin;
      throw new Error(cross ? `Couldn't reach ${u.host}. You may be offline, the address may be wrong, or the server doesn't allow other sites to read it (CORS).` : `Couldn't reach ${u.host} – you may be offline.`);
    }
    if (!res.ok) throw new Error(`Could not load ${url}: ${res.status} ${res.statusText}`);
    blob = await res.blob();
  } catch (e) {
    setStatus('');
    if (params.src && new URLSearchParams(location.search).get('src') === params.src) history.replaceState(null, '', location.pathname + location.hash);
    if (!current) showStart(true);
    say((e as Error).message, { kind: 'error', actions: [{ label: 'Try again', run: () => void openUrl(url, config, title, params) }, ...(params.src ? [{ label: 'Edit address', run: () => void askUrl(url) }] : [])] });
    return;
  }
  begin(`u:${url}`, title ?? name, { params }, config);
  try { await viewer.loadFiles([new File([blob], name)]); } finally { setStatus(''); }
  finish();
  if (!config) reportSaved(await saveRecent({ id: `u:${url}`, title: title ?? name, kind: 'url', openedAt: Date.now(), size: blob.size, url }), title ?? name);
}

/* ---------------- live streams: the live bar, reconnects, honest exports ---------------- */

type LiveState = 'connecting' | 'live' | 'reconnecting' | 'failed' | 'stopped';
interface Live { url: string; sse: boolean; state: LiveState; fails: number; everOpen: boolean; lostAt: number | null; gen: number }
let live: Live | null = null;
let liveGen = 0;
let liveTimer: ReturnType<typeof setInterval> | undefined;
/** Failed attempts in a row before the app stops retrying. */
const MAX_FAILS = 5;

/** Short title of a stream address: host and path, without scheme and query (the full address is in the tooltip). */
function streamTitle(url: string): string {
  try { const u = new URL(url); return `${u.host}${u.pathname === '/' ? '' : u.pathname}`; } catch { return url; }
}

/** Check a stream address: ws(s):// is a WebSocket, http(s):// Server-Sent Events. Returns an error text or ''. */
function checkStreamUrl(url: string): string {
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(url)) {
    const guess = `ws://${url.replace(/^\/+/, '')}`;
    return `“${url}” has no scheme. Start it with ws:// or wss:// for a WebSocket, or http(s):// for Server-Sent Events – for example ${guess}`;
  }
  if (!/^(wss?|https?):/i.test(url)) return `“${url}” is not a stream address – use ws://, wss://, http:// or https://.`;
  try { new URL(url); } catch { return `“${url}” is not a complete address.`; }
  return '';
}

/**
 * Wrap a source, so the app sees the status of this connection (and not the late “closed” of the previous one), and
 * can record every incoming line to a file.
 */
function watched(src: LogSource, gen: number): LogSource {
  return {
    ...src,
    start: (sink: LogSink) => src.start({
      lines: (l) => { if (live?.gen === gen) record(l.join('\n') + '\n', l.length); sink.lines(l); },
      text: (t) => { if (live?.gen === gen) record(t, (t.match(/\n/g) ?? []).length); sink.text(t); },
      status: (s, d) => { if (live?.gen === gen) onLiveStatus(s); sink.status?.(s, d); },
    }),
  };
}

/* Recording (File System Access API, Chromium): every line of the stream goes into a file until it is stopped – the
   only way to keep more lines than the line limit (`maxLines`). */
interface Recorder { name: string; lines: number; chain: Promise<unknown>; writable: { write(d: string): Promise<void>; close(): Promise<void> } }
let recorder: Recorder | null = null;
const canRecord = () => 'showSaveFilePicker' in window;
function record(text: string, lines: number) {
  const r = recorder;
  if (!r) return;
  r.lines += lines;
  r.chain = r.chain.then(() => r.writable.write(text)).catch((e) => { if (recorder === r) { recorder = null; say(`Recording stopped: ${(e as Error).message}`, { kind: 'error' }); renderLive(); } });
}
async function startRecording() {
  if (!live) return;
  try {
    const handle = await (window as unknown as { showSaveFilePicker(o: object): Promise<FileSystemFileHandle> }).showSaveFilePicker({ suggestedName: `${fileName(streamTitle(live.url))}-${new Date().toISOString().slice(0, 10)}.log` });
    const writable = await (handle as unknown as { createWritable(): Promise<Recorder['writable']> }).createWritable();
    recorder = { name: handle.name, lines: 0, chain: Promise.resolve(), writable };
    say(`Recording to ${handle.name} – every new line of the stream is written to it until you stop the recording.`);
    renderLive();
  } catch (e) { if ((e as Error).name !== 'AbortError') say(`Could not record: ${(e as Error).message}`, { kind: 'error' }); }
}
async function stopRecording() {
  const r = recorder;
  if (!r) return;
  recorder = null;
  renderLive();
  await r.chain;
  try { await r.writable.close(); say(`Recording saved: ${plural(r.lines, 'line')} in ${r.name}.`); } catch (e) { say(`Could not finish ${r.name}: ${(e as Error).message}`, { kind: 'error' }); }
}

function connectStream(url: string, check = true): boolean {
  if (check) { const err = checkStreamUrl(url); if (err) { say(err, { kind: 'error', actions: [{ label: 'Edit address', run: () => void askStream(url) }] }); return false; } }
  begin(`c:${url}`, streamTitle(url), { stream: url });
  void viewer.load([]);
  startLive(url);
  void saveRecent({ id: `c:${url}`, title: url, kind: 'url', openedAt: Date.now(), size: 0, url: `stream:${url}` }).then((r) => reportSaved(r, url));
  return true;
}

function startLive(url: string) {
  const sse = !/^wss?:/i.test(url);
  const gen = ++liveGen;
  live = { url, sse, state: 'connecting', fails: 0, everOpen: false, lostAt: null, gen };
  const src = (sse ? eventSourceSource(url) : webSocketSource(url)) as LogSource;
  viewer.connect(typeof src.start === 'function' ? watched(src, gen) : src);
  clearInterval(liveTimer);
  liveTimer = setInterval(renderLive, 1000);
  renderLive();
}

/** Stop the stream: the lines received so far stay and can be exported. */
function stopLive(state: LiveState = 'stopped') {
  if (!live) return;
  void stopRecording();
  live.state = state;
  live.gen = -1; // ignore the status of the stopped connection
  viewer.disconnect();
  renderLive();
}

/** Leave the stream entirely (another log is opened). */
function endLive() {
  void stopRecording();
  if (!live) return;
  stopLive();
  live = null;
  clearInterval(liveTimer);
  renderLive();
}

function onLiveStatus(s: SourceStatus) {
  const l = live;
  if (!l) return;
  if (s === 'connecting') { if (l.state !== 'live') l.state = l.everOpen || l.fails ? 'reconnecting' : 'connecting'; }
  else if (s === 'open') {
    if (l.lostAt) say(`Reconnected – lines sent between ${fmtTime(l.lostAt)} and ${fmtTime(Date.now())} may be missing.`);
    l.state = 'live'; l.fails = 0; l.everOpen = true; l.lostAt = null;
  } else if ((s === 'closed' && !l.sse) || (s === 'error' && l.sse)) {
    if (l.state === 'live') { l.lostAt = Date.now(); say('Connection lost – reconnecting…', { kind: 'error' }); }
    l.fails++;
    if (l.fails >= MAX_FAILS) {
      stopLive('failed');
      say(`Can't reach ${streamTitle(l.url)} – gave up after ${MAX_FAILS} attempts.`, { kind: 'error', actions: [{ label: 'Retry', run: () => retryLive() }, { label: 'Edit address', run: () => void askStream(l.url) }] });
      return;
    }
    l.state = 'reconnecting';
  }
  renderLive();
}

function retryLive() {
  if (!live) return;
  const { url } = live;
  startLive(url);
}

/**
 * The app's part of a live stream: the connection itself – Stop / Reconnect, giving up after failed attempts, the
 * address, and recording to a file. The live state, Pause, new-line counts and the (honest) export dialog are the
 * viewer's: it shows them in VS Code too.
 */
function renderLive() {
  const bar = $('#live');
  const waiting = $('#waiting');
  bar.hidden = !live || !start.hidden;
  document.body.classList.toggle('streaming', !!live);
  if (!live) { waiting.hidden = true; return; }
  const running = live.state !== 'stopped' && live.state !== 'failed';
  const stop = $('#liveStop');
  stop.innerHTML = running ? '<span aria-hidden="true">■</span><span class="lbl"> Stop</span>' : '<span aria-hidden="true">↻</span><span class="lbl"> Reconnect</span>';
  stop.setAttribute('aria-label', running ? 'Stop' : 'Reconnect');
  stop.title = running ? `Stop the stream from ${live.url} – the lines received so far stay` : `Connect to ${live.url} again`;
  const rec = $('#liveRec');
  rec.hidden = !recorder;
  if (recorder) { rec.textContent = `● Recording · ${plural(recorder.lines, 'line')}`; rec.title = `Every new line is written to ${recorder.name} – Share ▸ Stop recording`; }
  // a stream without any line yet: say what the connection is doing instead of showing an empty table
  const n = viewer.store?.entries?.length ?? 0;
  const empty = n === 0 && start.hidden;
  waiting.hidden = !empty;
  if (empty) {
    const t = live.state === 'live' ? `Connected to ${live.url} – waiting for the first lines…`
      : live.state === 'failed' ? `Can't reach ${live.url}.`
        : live.state === 'stopped' ? `Stopped – no lines were received from ${live.url}.`
          : `Waiting for ${live.url} … (no connection yet – retrying every 2 s)`;
    if ($('#waitingText').textContent !== t) $('#waitingText').textContent = t;
    $('#waitRetry').hidden = running;
    $('#waitStop').hidden = !running;
  }
}

$('#liveStop').addEventListener('click', () => {
  if (!live) return;
  if (live.state === 'stopped' || live.state === 'failed') { retryLive(); return; }
  stopLive();
  say(`Stopped the stream – ${plural(viewer.store.entries.length, 'line')} stay and can be exported.`, { actions: [{ label: 'Reconnect', run: retryLive }] });
});
$('#waitRetry').addEventListener('click', () => retryLive());
$('#waitStop').addEventListener('click', () => { stopLive(); });
$('#waitEdit').addEventListener('click', () => void askStream(live?.url));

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
  const name = `${fileName(current.title)}.logbuch.json`;
  download(name, JSON.stringify(session), 'application/json');
  if (live) {
    const dropped = viewer.store.dropped ?? 0;
    const running = live.state !== 'stopped' && live.state !== 'failed';
    say(`Saved a snapshot of ${plural(viewer.store.entries.length, 'line')} as ${name}${running ? ' (the stream is still running)' : ''}. Reopening it shows these lines – it doesn't reconnect.${dropped ? ` ${fmtN(dropped)} older lines were dropped by the line limit and are not in it.` : ''}`, { ms: 10_000 });
  } else say(`Session saved: ${name} – reopen it with Open ▸ Open a saved session… or drop it here (log, filters, bookmarks, notes and configuration).`);
}

async function openSession(file: File) {
  let s: Session | null = null;
  try { s = JSON.parse(await file.text()) as Session; } catch { /* reported below */ }
  if (s?.type !== 'logbuch-session' || !Array.isArray(s.sources)) { say(`${file.name} is not a Logbuch session file.`, { kind: 'error' }); return; }
  const id = `s:${file.name}`;
  begin(id, s.title, {}, s.config ?? null);
  if (s.sources.length === 1) await viewer.load(s.sources[0].text);
  else viewer.loadSources(s.sources);
  viewer.setState(s.state);
  finish();
  reportSaved(await saveRecent({ id, title: s.title, kind: 'session', openedAt: Date.now(), size: file.size, files: file.size <= KEEP_BYTES ? [file] : undefined }), s.title);
}

/* ---------------- opening: picker, drop, paste, launch queue ---------------- */

const hasPicker = 'showOpenFilePicker' in window;

async function pickFiles() {
  if (hasPicker) {
    try {
      const handles = await (window as unknown as { showOpenFilePicker(o: object): Promise<FileSystemFileHandle[]> }).showOpenFilePicker({ multiple: true });
      await openFiles(await Promise.all(handles.map((h) => h.getFile())), handles);
    } catch (e) { if ((e as Error).name !== 'AbortError') say((e as Error).message, { kind: 'error' }); }
    return;
  }
  pickWithInput('', true);
}
function pickWithInput(accept: string, multiple: boolean) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = multiple;
  if (accept) input.accept = accept;
  input.addEventListener('change', () => { if (input.files?.length) void openFiles([...input.files]); });
  input.click();
}
/** Saved sessions: a picker that shows only `.logbuch.json` files (well, `.json` – browsers filter by the last extension). */
const pickSession = () => pickWithInput('.json,application/json', false);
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
  if (!text.trim()) text = (await askText('Paste a log', 'Paste the log lines here (Ctrl/⌘ V):', '', true, 'Open')) ?? '';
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
    if (r.url?.startsWith('stream:')) {
      const url = r.url.slice(7);
      if (await confirmDialog('Reconnect to the live stream?', `Connects to ${url} again. Lines are shown from now on – the lines of the last time are not kept.`, 'Connect')) connectStream(url, false);
      return;
    }
    if (r.url) return await openUrl(r.url);
    if (r.files?.length) return await openFiles(r.files, r.handles);
    if (r.handles?.length) {
      for (const h of r.handles) {
        const hp = h as FileSystemFileHandle & { requestPermission?(o: object): Promise<PermissionState> };
        if (hp.requestPermission && (await hp.requestPermission({ mode: 'read' })) !== 'granted') { say(`Logbuch may not read “${r.title}” – allow it, or choose the file again.`, { actions: [{ label: 'Choose file…', run: () => void pickFiles() }] }); return; }
      }
      return await openFiles(await Promise.all(r.handles.map((h) => h.getFile())), r.handles);
    }
    say(`“${r.title}” was too big to keep in this browser. Choose it again to reopen it with its filters and notes.`, { actions: [{ label: 'Choose file…', run: () => void pickFiles() }] });
  } catch (e) { say(`Could not reopen “${r.title}”: ${(e as Error).message}`, { kind: 'error' }); }
}

const isStream = (r: RecentLog) => !!r.url?.startsWith('stream:');
const kindIcon = (r: RecentLog) => (isStream(r) ? '📡' : { files: '📄', paste: '📋', url: '🌐', session: '💼' }[r.kind]);
/** The first line of a pasted log tells pasted logs apart. */
const snippet = (text: string) => { const l = text.split('\n').find((x) => x.trim()) ?? ''; return l.length > 48 ? `${l.slice(0, 47)}…` : l; };
function recentName(r: RecentLog): string {
  if (r.kind === 'paste' && r.text) return `${r.title} – “${snippet(r.text)}”`;
  if (isStream(r)) return streamTitle(r.url!.slice(7));
  return r.kind === 'files' ? filesTitle(r.title.split(' + ')) : r.title;
}
function recentMeta(r: RecentLog): string {
  if (isStream(r)) return `live stream · ${fmtAgo(r.openedAt)}`;
  const reopenable = r.files || r.text || r.url || r.handles;
  return `${r.size ? `${fmtSize(r.size)} · ` : ''}${fmtAgo(r.openedAt)}${reopenable ? '' : ' · choose the file again to reopen'}`;
}

async function renderRecent() {
  const list = await listRecent();
  const host = $('#recent');
  host.hidden = !list.length;
  $('#recentList').innerHTML = list.map((r) => `<li>
    <button class="rec" data-id="${esc(r.id)}" title="${esc(r.kind === 'files' ? r.title : r.url?.replace(/^stream:/, '') ?? r.title)}"><span aria-hidden="true">${kindIcon(r)}</span> <span class="nm">${esc(recentName(r))}</span>
      <span class="meta">${esc(recentMeta(r))}</span></button>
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
  if (await confirmDialog('Forget all recent logs?', 'Removes the kept files, filters, bookmarks and notes of all recent logs from this browser. The configuration stays.', 'Forget all', true)) { await clearRecent(); await renderRecent(); }
});

/* ---------------- start page and the state of the bar ---------------- */

/** Notes at the top of the start page: a shared view that waits for its log, the log that is still open. */
function renderNotes() {
  const notes: string[] = [];
  if (current) {
    const liveBadge = live && (live.state === 'live' || live.state === 'reconnecting' || live.state === 'connecting') ? ' <span class="badge" aria-label="(live)">● Live</span>' : '';
    notes.push(`<button id="back" class="back"><span aria-hidden="true">←</span> Back to <b>${esc(current.stream ? streamTitle(current.stream) : current.title)}</b>${liveBadge}</button>`);
  }
  if (pendingView) {
    notes.push(`<div class="note" role="note"><span><b>A shared view is waiting:</b> ${esc(describeView(pendingView))}. ${pendingFile ? `Open <b>${esc(pendingFile)}</b> to apply it.` : 'It is applied to the next log you open.'}</span>
      <span class="acts"><button id="pvOpen" class="link">Open file…</button> <button id="pvDrop" class="link">Discard</button></span></div>`);
  }
  $('#startNotes').innerHTML = notes.join('');
  document.querySelector('#back')?.addEventListener('click', () => showStart(false));
  document.querySelector('#pvOpen')?.addEventListener('click', () => void pickFiles());
  document.querySelector('#pvDrop')?.addEventListener('click', () => { dropPendingView(); say('Discarded the shared view'); });
}

/** Show the start page or the open log; the bar offers what fits (no Share or Open ▾ on the start page). */
function showStart(on: boolean) {
  start.hidden = !on;
  viewer.hidden = on;
  document.body.classList.toggle('viewing', !on);
  $('#openBtn').hidden = on;
  $('#shareBtn').hidden = on || !current;
  titleEl.textContent = on ? '' : current ? (current.stream ? streamTitle(current.stream) : current.title) : '';
  followBox.parentElement!.hidden = on || !current?.handle;
  document.title = pageTitle(on || !current ? 'Logbuch – log viewer' : `${current.title} – Logbuch`);
  if (on) { void renderRecent(); renderNotes(); }
  renderLive();
}
$('#home').addEventListener('click', () => showStart(true));

/* ---------------- dialogs ---------------- */

type Button = [label: string, value: string, cls?: string];
function dialog(title: string, body: string, buttons: Button[]): Promise<string | null> {
  $('#dlgTitle').textContent = title;
  // messages about this dialog (invalid JSON, a wrong address) appear here, above the fields
  $('#dlgBody').innerHTML = `<p id="dlgMsg" class="dlg-msg" role="alert" hidden></p>${body}`;
  // the main button comes first in the markup (Enter in a field presses it) and is shown last (row-reverse)
  $('#dlgFoot').innerHTML = [...buttons].reverse().map(([l, v, c], i) => `<button value="${esc(v)}" class="${i === 0 ? 'primary' : ''} ${c ?? ''}">${esc(l)}</button>`).join('');
  dlg.returnValue = '';
  if (!dlg.open) dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue || null), { once: true }));
}
$('#dlgClose').addEventListener('click', () => dlg.close(''));
async function askText(title: string, label: string, value = '', multiline = false, ok = 'OK', error = ''): Promise<string | null> {
  const field = multiline ? `<textarea id="dlgField" rows="12" spellcheck="false">${esc(value)}</textarea>` : `<input id="dlgField" type="text" value="${esc(value)}" spellcheck="false" autocomplete="off">`;
  const p = dialog(title, `<label for="dlgField">${esc(label)}</label>${field}`, [['Cancel', ''], [ok, 'ok']]);
  if (error) say(error, { kind: 'error' });
  const text = $<HTMLInputElement>('#dlgField');
  setTimeout(() => { text.focus(); if (!multiline) text.setSelectionRange?.(text.value.length, text.value.length); });
  const res = await p;
  return res ? text.value : null;
}
async function confirmDialog(title: string, text: string, ok = 'OK', danger = false): Promise<boolean> {
  return (await dialog(title, `<p>${esc(text)}</p>`, [['Cancel', ''], [ok, 'ok', danger ? 'danger' : '']])) === 'ok';
}

async function askUrl(value?: string) {
  const u = await askText('Open a log from a URL', 'Address of the log (the server must allow cross-origin requests):', value ?? current?.params?.src ?? 'https://', false, 'Open');
  if (u?.trim()) await openUrl(u.trim());
}
async function askStream(value?: string) {
  for (let v = value ?? 'wss://', error = ''; ;) {
    const u = await askText('Connect to a live stream', 'Address of the stream – ws:// or wss:// for a WebSocket, http(s):// for Server-Sent Events:', v, false, 'Connect', error);
    if (!u?.trim()) return;
    error = checkStreamUrl(u.trim());
    if (!error) { connectStream(u.trim(), false); return; }
    v = u.trim();
  }
}

/* ---------------- menus of the bar ---------------- */

type Item = { label: string; hint?: string; danger?: boolean; run: () => void } | 'sep';
const menuEl = $('#menu');
let menuFor: HTMLElement | null = null;
function openMenu(btn: HTMLElement, items: Item[]) {
  if (menuFor === btn) { closeMenu(); return; }
  if (menuFor) closeMenu(false);
  menuEl.innerHTML = items.map((it, i) => (it === 'sep' ? '<div class="sep" role="separator"></div>'
    : `<button role="menuitem" data-i="${i}"${it.danger ? ' class="danger"' : ''}>${esc(it.label)}${it.hint ? `<span class="hint">${esc(it.hint)}</span>` : ''}</button>`)).join('');
  menuEl.setAttribute('aria-labelledby', btn.id);
  menuEl.hidden = false;
  // keep the menu inside the viewport (8 px margin)
  const r = btn.getBoundingClientRect();
  const w = menuEl.offsetWidth || 280;
  menuEl.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  menuEl.style.top = `${r.bottom + 4}px`;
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
function closeMenu(focusButton = true) {
  menuEl.hidden = true;
  menuFor?.setAttribute('aria-expanded', 'false');
  if (focusButton) menuFor?.focus();
  menuFor = null;
}
document.addEventListener('mousedown', (ev) => { if (menuFor && !menuEl.contains(ev.target as Node) && !menuFor.contains(ev.target as Node)) closeMenu(false); });
// Tab, or the focus moving elsewhere, closes the menu
document.addEventListener('focusin', (ev) => { if (menuFor && !menuEl.contains(ev.target as Node) && ev.target !== menuFor) closeMenu(false); });
menuEl.addEventListener('keydown', (ev) => {
  const btns = [...menuEl.querySelectorAll<HTMLElement>('button')];
  const i = btns.indexOf(document.activeElement as HTMLElement);
  if (ev.key === 'Escape') { ev.preventDefault(); closeMenu(); }
  else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); btns[(i + (ev.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length]?.focus(); }
  else if (ev.key === 'Home' || ev.key === 'End') { ev.preventDefault(); btns[ev.key === 'Home' ? 0 : btns.length - 1]?.focus(); }
  else if (ev.key === 'Tab') closeMenu(false);
});

const openItems = (): Item[] => [
  { label: 'Open files…', hint: 'Ctrl/⌘ O', run: () => void pickFiles() },
  { label: 'Paste a log', hint: 'Ctrl/⌘ V', run: () => void pasteFromClipboard() },
  { label: 'Open from URL…', run: () => void askUrl() },
  { label: 'Connect to a live stream…', run: () => void askStream() },
  'sep',
  { label: 'Open a saved session…', hint: '.logbuch.json', run: () => pickSession() },
  { label: 'Example: IoT gateway', hint: 'charts, states', run: () => void openExample('gateway') },
  { label: 'Example: many log formats', run: () => void openExample('mixed') },
];
$('#openBtn').addEventListener('click', (ev) => openMenu(ev.currentTarget as HTMLElement, openItems()));

/** Share ▾: the “send it to someone” jobs, each saying what the other person gets. */
const shareItems = (): Item[] => {
  const running = !!live && live.state !== 'stopped' && live.state !== 'failed';
  return [
    { label: 'Copy link to this view', hint: current?.params ? 'opens this log, filtered' : 'filters & search – not the log', run: () => void copyLink() },
    { label: running ? 'Save snapshot as session…' : 'Save session file…', hint: 'log + notes, one file', run: saveSession },
    ...(recorder ? [{ label: 'Stop recording', hint: recorder.name, run: () => void stopRecording() }]
      : running && canRecord() ? [{ label: 'Record to a file…', hint: 'every new line', run: () => void startRecording() }] : []),
  ];
};
$('#shareBtn').addEventListener('click', (ev) => openMenu(ev.currentTarget as HTMLElement, shareItems()));

async function copyLink() {
  if (!current) { say('Open a log first'); return; }
  const link = shareLink(viewer.getState(), current.params, current.params || current.stream ? undefined : current.title.split(' + ')[0]);
  if (link.length > MAX_LINK) { say('This view is too large for a link – use Share ▸ Save session file… instead.', { kind: 'error', actions: [{ label: 'Save session', run: saveSession }] }); return; }
  try { await navigator.clipboard.writeText(link); } catch {
    const p = dialog('Link to this view', `<label for="dlgField">Copy the link:</label><input id="dlgField" type="text" readonly value="${esc(link)}">`, [['Close', ''], ['Copy', 'copy']]);
    const f = $<HTMLInputElement>('#dlgField');
    setTimeout(() => { f.focus(); f.select(); });
    if ((await p) === 'copy') { f.select(); document.execCommand?.('copy'); say('Link copied'); }
    return;
  }
  say(current.params ? 'Link copied – it opens this log with the current filters and search'
    : 'Link copied. It holds the filters and search only – send the log too, or use Save session to share both.');
}

$('#configBtn').addEventListener('click', (ev) => openMenu(ev.currentTarget as HTMLElement, [
  { label: 'Edit configuration…', hint: 'JSON', run: () => void editConfig() },
  { label: 'Load configuration file…', hint: 'logbuch.config.json', run: () => void loadConfigFile() },
  { label: 'Download configuration', run: () => downloadConfig() },
  'sep',
  { label: 'Reset configuration…', danger: true, run: () => void resetConfig() },
]));

/** Help ▾: in the app (works offline), the documentation one level deeper. */
let installPrompt: (Event & { prompt(): Promise<void> }) | null = null;
window.addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); installPrompt = ev as typeof installPrompt; });
const DOCS = 'https://github.com/armaxri/logbuch#readme';
$('#helpBtn').addEventListener('click', (ev) => {
  openMenu(ev.currentTarget as HTMLElement, [
    ...(!viewer.hidden ? [{ label: 'Keyboard shortcuts', hint: '?', run: () => viewer.showShortcuts() }] : []),
    { label: 'How to open a log', run: () => void showHowTo() },
    'sep',
    { label: 'Configuration reference ↗', run: () => window.open('https://github.com/armaxri/logbuch#configuration', '_blank', 'noopener') },
    { label: 'Documentation ↗', run: () => window.open(DOCS, '_blank', 'noopener') },
    ...(installPrompt ? ['sep' as const, { label: 'Install as app', hint: 'works offline', run: () => { void installPrompt?.prompt(); installPrompt = null; } }] : []),
  ]);
});
async function showHowTo() {
  await dialog('How to open a log', `<ul class="howto">
    <li><b>Files:</b> Open ▸ Open files… (Ctrl/⌘ O) or drop them anywhere – .log, .txt, .gz, .zip, .tar; rotated parts are merged by time. In Chrome and Edge a file is followed while it grows.</li>
    <li><b>Paste:</b> Ctrl/⌘ V anywhere outside a text field.</li>
    <li><b>From a URL:</b> the server must allow other sites to read the file (CORS).</li>
    <li><b>Live stream:</b> ws:// or wss:// for a WebSocket, http(s):// for Server-Sent Events. Pause, Stop and Export are in the bar while it runs.</li>
    <li><b>Sessions:</b> Share ▸ Save session file… writes the log with its filters, bookmarks and notes into one file; open it like a log.</li>
    </ul><p>Nothing is uploaded – logs, settings and notes stay in this browser.</p>`, [['Close', '']]);
}

document.addEventListener('keydown', (ev) => {
  if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'o') { ev.preventDefault(); void pickFiles(); }
});

/* ---------------- configuration dialogs ---------------- */

const CONFIG_HINT = 'Logbuch configuration as JSON – the same as logbuch.config.json. For example: { "formats": [ … ], "watches": [ … ], "maxLines": 500000 }';

/** Where a JSON.parse error points to (“line 1, column 16”), if the message tells the position. */
function jsonErrorAt(text: string, message: string): { line: number; col: number; pos: number } | null {
  const m = /position (\d+)/.exec(message);
  if (!m) return null;
  const pos = +m[1];
  const before = text.slice(0, pos).split('\n');
  return { line: before.length, col: before[before.length - 1].length + 1, pos };
}

async function editConfig() {
  for (let value = JSON.stringify(appConfig, null, 2), error = '', caret = -1; ;) {
    const p = askText('Configuration', CONFIG_HINT, value, true, 'Save', error);
    if (caret >= 0) setTimeout(() => $<HTMLTextAreaElement>('#dlgField').setSelectionRange(caret, caret), 0);
    const text = await p;
    if (text == null) return;
    let cfg: LogbuchConfig;
    try { cfg = text.trim() ? JSON.parse(text) as LogbuchConfig : {}; } catch (e) {
      const at = jsonErrorAt(text, (e as Error).message);
      error = `Not valid JSON – nothing was saved: ${(e as Error).message}${at && !/line \d/.test((e as Error).message) ? ` (line ${at.line}, column ${at.col})` : ''}`;
      caret = at?.pos ?? -1;
      value = text;
      continue;
    }
    const err = viewer.setConfig(logConfig ? { ...cfg, ...logConfig } : cfg);
    if (err) { error = `${err} – nothing was saved.`; value = text; caret = -1; continue; }
    const before = appConfig;
    appConfig = cfg; storeConfig(appConfig);
    say('Configuration saved in this browser', { actions: [{ label: 'Undo', run: () => restoreConfig(before, 'Configuration restored') }] });
    return;
  }
}

function restoreConfig(cfg: LogbuchConfig, message: string) {
  appConfig = cfg; storeConfig(appConfig); applyConfig();
  say(message);
}

async function resetConfig() {
  const what = configSummary(appConfig);
  if (!(await confirmDialog('Reset the configuration?', `Removes all formats, watches, charts, state machines and views saved in this browser${what ? ` (${what})` : ''}. You can undo it right after, or download a copy first with Settings ▸ Download configuration.`, 'Reset', true))) return;
  const before = appConfig;
  appConfig = {}; storeConfig(appConfig); applyConfig();
  say(`Configuration reset${what ? ` – ${what} removed` : ''}.`, { actions: [{ label: 'Undo', run: () => restoreConfig(before, 'Configuration restored') }, { label: 'Download the old one', run: () => downloadConfig(before) }] });
}

/** Merge two configurations: lists by `id` / `name` (the loaded one wins), other settings from the loaded one. */
function mergeConfig(mine: LogbuchConfig, theirs: LogbuchConfig): LogbuchConfig {
  const out: Record<string, unknown> = { ...mine, ...theirs };
  for (const [k, v] of Object.entries(theirs)) {
    const m = (mine as Record<string, unknown>)[k];
    if (Array.isArray(v) && Array.isArray(m)) out[k] = (v as { id?: string; name?: string }[]).reduce((list, item) => upsert(list, item), m as { id?: string; name?: string }[]);
  }
  return out as LogbuchConfig;
}

async function loadConfigFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    let cfg: LogbuchConfig;
    try { cfg = JSON.parse(await f.text()) as LogbuchConfig; } catch (e) { say(`${f.name} is not valid JSON – nothing was loaded: ${(e as Error).message}`, { kind: 'error' }); return; }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) { say(`${f.name} is not a Logbuch configuration – nothing was loaded.`, { kind: 'error' }); return; }
    let next = cfg;
    if (configSummary(appConfig)) {
      const choice = await dialog(`Load ${f.name}`, `<p>${esc(`Your configuration has ${configSummary(appConfig)}. Add the items of ${f.name} to it, or replace it?`)}</p>`, [['Cancel', ''], ['Replace', 'replace'], ['Add to mine', 'add']]);
      if (!choice) return;
      if (choice === 'add') next = mergeConfig(appConfig, cfg);
    }
    const err = viewer.setConfig(logConfig ? { ...next, ...logConfig } : next);
    if (err) { applyConfig(); say(`${f.name}: ${err} – nothing was loaded.`, { kind: 'error' }); return; }
    const before = appConfig;
    appConfig = next; storeConfig(appConfig);
    say(`Configuration loaded from ${f.name}`, { actions: [{ label: 'Undo', run: () => restoreConfig(before, 'Configuration restored') }] });
  });
  input.click();
}

function downloadConfig(cfg: LogbuchConfig = appConfig) {
  download('logbuch.config.json', JSON.stringify(cfg, null, 2) + '\n', 'application/json');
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
$('#startUrl').addEventListener('click', () => void askUrl());
$('#startStream').addEventListener('click', () => void askStream());

/* ---------------- theme, service worker, start ---------------- */

// the bar follows the viewer's theme (its ◐ button, or the system)
const syncTheme = () => { document.documentElement.dataset.mode = viewer.dataset.mode ?? 'dark'; };
new MutationObserver(syncTheme).observe(viewer, { attributes: true, attributeFilter: ['data-mode'] });
syncTheme();

if (PREVIEW) {
  // a pull request preview: its own storage for the viewer's state too, a bar that says what this is, no offline cache
  viewer.storage = {
    get: (k) => { try { return localStorage.getItem(`logbuch:${STORAGE_NS}${k}`); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(`logbuch:${STORAGE_NS}${k}`, v); } catch { /* storage unavailable */ } },
  };
  const bar = document.createElement('div');
  bar.className = 'preview-bar';
  bar.setAttribute('role', 'note');
  bar.innerHTML = `<span>Preview of <strong></strong> – its own storage, separate from the app</span>`;
  bar.querySelector('strong')!.textContent = PREVIEW.label;
  if (PREVIEW.url) { const a = document.createElement('a'); a.href = PREVIEW.url; a.textContent = 'Pull request ↗'; a.target = '_blank'; a.rel = 'noopener'; bar.append(' · ', a); }
  const main = document.createElement('a'); main.href = '../../'; main.textContent = 'Main version'; bar.append(' · ', main);
  document.body.prepend(bar);
  document.title = pageTitle(document.title);
} else if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* offline use unavailable */ });
}

applyConfig();
const params = new URLSearchParams(location.search);
const src = params.get('src'), example = params.get('example');
if (src) void openUrl(src);
else if (example === 'gateway' || example === 'mixed') void openExample(example);
else showStart(true);
const damaged = configBackup();
if (damaged) say("Your saved configuration couldn't be read – it was kept as a backup. Check it, fix it and load it again.", { kind: 'error', actions: [{ label: 'Download backup', run: () => download('logbuch.config.backup.json', damaged, 'application/json') }] });
