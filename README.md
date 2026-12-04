# ⚓ Logbuch

A configurable log viewer – as a TypeScript library, a framework-free web component and a VS Code extension.

**Try it in the browser: <https://armaxri.github.io/logbuch/>** – open, drop or paste a log; nothing is uploaded.

- **Useful out of the box:** 11 built-in formats (JSON Lines, logfmt, syslog RFC 5424/3164, Apache/Nginx access logs, JVM, Python, Rust, klog, logcat, generic), each in a *plain* and an *emoji* variant, each can be switched off.
- **Nested JSON:** nested objects and arrays become dotted fields (`http.status`, `err.stack`, `tags.0`) for facets, columns, query and charts; the line details show the structure as a collapsible tree – also for JSON inside a message.
- **Your formats first:** add regex/JSON/logfmt formats in a JSON config. Custom formats are tried before the built-ins; the first match wins.
- **Mappings configured up front:** turn IDs into readable names or emoji (`0x21` → `0x21 · 📡 mqtt`), rewrite messages with regex, add your own levels.
- **Filters that scale:** facets with live counts, search with case / whole word / regex, “matches only”, time anchors with relative times, hidden-by-default values, ring buffer.
- **Live data:** WebSocket, Server-Sent Events, `ReadableStream` or your own transport; partial lines are reassembled; updates are batched and filtered incrementally (10,000 lines/s stays smooth, also with a full 200,000-line buffer).
- **Right-click everywhere – own menus only:** every area has its own context menu (the browser's never opens, also not in VS Code); text fields get Cut / Copy / Paste / Select all; watches, charts, state machines and bookmarks can be added, edited, hidden or removed from their menus (see [Context menus](docs/configuration.md#context-menus)). On lines: filter by / exclude a value, hide lines containing a text selection, hide lines before/after a line, remove older lines, show in context, copy line / as shown / as JSON, bookmarks, time anchors, export (.log, .tsv, JSON) of visible, selected or all lines, pause live input, clear filters or log (removing lines and clearing bookmarks can be undone).
- **Keyboard:** `Ctrl/⌘ F` search · `↑ ↓ PgUp PgDn` move (⇧ extends) · `Ctrl/⌘ C` copy lines · `Ctrl/⌘ A` select all · `M` bookmark · `F2` next bookmark · `E`/`W` next error/warning (⇧ previous) · `H` next hit of the current watch · `Ctrl/⌘ G` go to line or time · `P` pause · `Home/End` · `?` all shortcuts. Alt+click a value filters by it; click a time to set an anchor (later times show the difference to it); the time format is switchable (ISO 8601, date and time, time only, European, US, syslog, Apache, Unix epoch, since the first line, since the line before), double-click a location opens the source.
- **Query language in the search box:** `level:error,warn -module:mqtt thread:worker-* -"queue full" file:/client\.c$/ timeout` – field filters, exclusions (`-x` or `NOT x`), wildcards, regex; comparisons `status:>=500`, `level:>=warn`, `time:>09:12:30`; `OR` / `or` and `( … )`; Loki-style `|= "text"` / `!= "text"`. Free text is highlighted – several words find lines that contain all of them (`mqtt timeout`), quotes an exact phrase; clock times, URLs and `file.c:46` are text. Invalid syntax is shown in red below the box, and a hint says when a part was read differently than it may look.
- **Analysis:** context lines around every hit (±N, like `grep -C`), a timeline of errors/warnings over time (click to jump, drag to filter a time range), pause markers between lines, durations between start/end lines (`spans`) with a span analysis (p50/p95/max, slowest and open spans), message patterns that group similar lines (numbers, ids, addresses masked) and collapse repeated lines into one row (× n), comparing two logs by pattern (new / gone / more / fewer), watches that mark, count and notify – also when an expected line (heartbeat) stops arriving.
- **Several sources:** load or stream several logs merged by timestamp, each line tagged with its `origin`; clocks that are off are corrected per source (`time.offsets`, or right-click → *Align this source here*).
- **Notes and reports:** attach notes to lines (N); export a Markdown report or a single interactive HTML file that contains the log and can still be filtered; exports and reports can redact IP and e-mail addresses, tokens and your own patterns (`redact`).
- **Value charts:** numbers from log lines over time (temperature, durations, queue depth …), several values and hosts in parallel on the time axis of the timeline; from the configuration or with a right-click on a line.
- **Format studio:** paste sample lines, click the parts of a line to name fields, check the generated regex against all samples and try filters before saving the format (VS Code writes it to `logbuch.config.json`).
- **Files and archives:** `.gz`, `.zip`, `.tar`/`.tgz`, UTF-16 and rotated parts (`app.log`, `app.log.1`, `app.log.2.gz`) open directly, also by drag and drop. Your own storage formats plug in as decoders (`registerDecoder`, or `"decoders"` in the VS Code config) – see the `archives` example workspace.
- **State machines:** several separate machines, each with one lane per instance (e.g. per host), read from log lines; transitions that are not allowed are marked and can be stepped through.
- **Side by side:** `<logbuch-split>` shows several logs as tabs, columns or stacked; selecting a line in one log jumps to the same time in the others.
- **Comfort:** saved views (config or UI), colour marks for values, resizable and reorderable columns, wrap mode, light/dark/automatic theme, remembered UI state (filters, columns, bookmarks), value decoders (`hex2dec`, `hexAscii`, `bytes`, …) and lookup tables from CSV/JSON (`valuesFrom`), time-sliced loading with progress for very large files (only the lines the line limit keeps are parsed; beyond the line limit a banner offers **Load all n lines** instead of dropping silently).
- **Accessible:** the table is an ARIA grid whose selected line (or cell, with ← / →) is the active descendant, so screen readers follow the arrow keys, E/W, F2 and Ctrl+G; rows describe their bookmarks, notes and matches. Toggles expose their state (`aria-pressed` / `aria-expanded`), sidebar sections fold from the keyboard, menus use menu roles and return the focus to their button, dialogs are modal (focus trap, the background is `inert`). Status changes, toasts, watch notifications and the match count are announced through polite live regions without chatter during live streams. The timeline is a keyboard slider (← → move, Enter jumps, Shift+← → selects a time range), charts and state lanes have text alternatives. Every control shows a focus ring; text colours reach 4.5:1 in both themes, high-contrast themes (VS Code) get contrast borders, and animations stop with *reduce motion*. `npm run check:a11y` checks this in headless Chrome (see [Development](#development)).
- **Time zones:** shows times as logged, in UTC, local time or any IANA zone; understands ISO 8601, syslog, CLF, logcat, klog, epoch and more.

> Status: early (0.2). APIs may still change.

## Packages

| Package | What it is |
| --- | --- |
| [`@logbuch/core`](packages/core) | Engine without DOM: config, matching, transforms, store, query, time, streams. Works in browsers, workers and Node. |
| [`@logbuch/formats`](packages/formats) | Built-in format presets and default columns/facets. |
| [`@logbuch/web`](packages/web) | `<logbuch-viewer>` web component; also shipped as a single IIFE file. |
| [`app`](app) | The web app on GitHub Pages: a page around the viewer for logs on your computer (`npm run site`). |
| [`logbuch-vscode`](packages/vscode) | VS Code custom editor for `*.log`, `*.txt` and archived logs with tail, live streams and jump-to-source. |

## Web app

<https://armaxri.github.io/logbuch/> runs the viewer as a tool of its own, built from `main` by [`.github/workflows/pages.yml`](.github/workflows/pages.yml). Everything happens in the browser:

- **Start page:** one primary action – *Open log files* (or drop them anywhere: also `.gz`, `.zip`, `.tar`, rotated parts – several files are merged by time – and saved sessions) – and three more ways in: **paste** a log (Ctrl/⌘ V anywhere), load one **from a URL** (the server must allow cross-origin requests) or connect to a **live stream** (`ws://` / `wss://` WebSocket, `http(s)://` Server-Sent Events). Two examples are below. While a log is open in the background, *← Back to …* returns to it.
- **The bar shows what fits:** on the start page only *Settings ⚙* and *Help ?*; with a log *Open ▾*, the title and *Share ▾*. Messages appear at the bottom of the page (also on the start page) or inside the open dialog, and are announced to screen readers.
- **Unknown formats** are detected: when no format matches, one is built from the lines (time, level, host, source, thread, file:line, message); *Keep* saves it to the configuration, *Edit…* opens it in the format studio.
- **Recent logs** are listed on the start page and reopen with their filters, bookmarks and notes. Files up to 30 MB are kept in the browser; larger ones are reopened through their file handle (Chromium browsers ask for permission once) or must be chosen again. At most 12 logs are listed: logs with bookmarks or notes are the last to leave the list, and their bookmarks and notes are kept even then.
- **Large files** (above 64 MB) are read as a stream and only the last `maxLines` lines are kept (default 200,000 – raise it in the configuration). Several files of more than 512 MB together are opened only after asking.
- **Follow file:** a file opened with the picker or dropped in a Chromium browser is followed while it grows (polled every 1.5 s; a file that shrank or was replaced is loaded again).
- **Live streams:** the viewer shows the live state, *Pause*, the new lines and an export dialog that says what a snapshot holds. The bar of the app adds what belongs to the connection: the stream's address as the title, *Stop* (then *Reconnect*), and a message when the connection is lost and how long the gap was. After 5 failed attempts in a row the app stops retrying and offers *Retry* / *Edit address*. A stream without lines yet says whether it is still connecting. *Share ▸ Save snapshot as session…* keeps the lines received so far (reopening it does not reconnect); *Share ▸ Record to a file…* (Chromium) writes every new line to a file until it is stopped – the only way to keep more than `maxLines` lines.
- **Share ▾:** *Copy link to this view* puts the search, filters, time range and time format into the URL fragment – the log itself is not in the link (except for logs opened from a URL or the examples, which the link opens as well); for a local file the link names the file, and the start page of the recipient says which file to open to apply the view. *Save session file…* writes one `.logbuch.json` file with the log, its state (filters, bookmarks, notes, anchors) and the configuration; open it like a log.
- **Settings ⚙:** edit the configuration as JSON (errors are shown in the dialog), load a `logbuch.config.json` (add to yours or replace it), download it, reset it – each with *Undo*. Formats from the format studio, saved views, and watches, charts and state machines saved with *Save to the browser configuration* are kept there. A stored configuration that cannot be read is kept as a backup to download.
- **Help ?:** keyboard shortcuts (with a log open), how to open a log, the configuration reference and the documentation, and *Install as app* when the browser offers it.
- **Install** it as an app (browser menu → *Install*): it then works offline (the examples too) and opens `.log`, `.txt`, archive, `.lrec` and session files from the file manager (Chromium).

`npm run site` builds it into `site/`; `npm run site -- --serve` rebuilds on changes and serves it on <http://localhost:5174/>. One-time setup of the repository: *Settings → Pages → Build and deployment → Source: GitHub Actions*.

## Quick start (web)

```html
<logbuch-viewer id="viewer" style="height:100vh"></logbuch-viewer>
<script type="module">
  import '@logbuch/web';
  const viewer = document.getElementById('viewer');
  viewer.config = { builtins: { logcat: 'off' }, defaultFilters: { level: { exclude: ['DEBUG'] } } };
  viewer.load(await (await fetch('/logs/app.log')).text());   // whole file
  viewer.connect('wss://example.org/logs/live');                // live stream
</script>
```

Bring your own transport:

```js
import { customSource } from '@logbuch/web';

viewer.connect(customSource((sink) => {
  const off = myBus.on('log', (text) => sink.text(text)); // partial lines are buffered
  return () => off();
}));
```


**A calm first screen.** The table gets the room; the toolbar holds only what matters during an investigation:

```
☰ Filters | Search or filter (level:error …)  3/42 | ✖ 313 ⚠ 310 ▾ | ● Live ⏸ | Follow | View ▾ | ⋯
```

- **✖ errors ⚠ warnings ▾** – counts in the current view (hidden when there are none); a click jumps to the next error (**E**), ▾ / right-click: previous/next error or warning, *Only errors and warnings* (`level:>=warn`).
- **● Live** (only while lines arrive): the connection state in words – *Connecting…*, *Live*, *Reconnecting…*, *Stopped* – and *Paused · 55 new* while paused; a click (or **P**) pauses and resumes. **Follow** appears with live input as well; when it is off, **↓ n new lines** floats above the status bar (click: follow again). While Follow is off the line you read stays in place even when the line limit drops older lines. A lost and regained connection leaves a marker row (*⟳ connection lost for 4 s – lines may be missing*).
- **View ▾** – everything about *how* the log is shown: time zone, time format, *Go to line or time…*, columns (also move and resize them from the keyboard), context lines (±N), saved views, wrap, collapse repeats, display of mapped values, panels (timeline, charts and state lanes, line details, sidebar) and the theme.
- **⋯** – *Pause* (while live), **Export…** and **Report…** at the top (no pause needed), *Copy & quick export ▸*, *Go to ▸*, *Search & filters ▸*, *Analyse ▸* (watch, chart, state machine, span analysis when the log has spans, compare, format studio), *View ▸*, *Remove lines ▸*, keyboard shortcuts. *Clear bookmarks / time anchors / colour marks* appear only when there are some.
- Search options **Aa \b .\*** show while the search box is used (or switched on); notes of the query parser (*“or” is read as OR*, *No line has a field …*) appear muted below the box, errors in red.
- The sidebar lists bookmarks and filters; **Watches**, **Charts** and **State machines** appear once there is one – *＋ Watch, chart or state machine…* at the end adds one. *Show unparsed lines* appears when the log has unparsed lines.
- More than two configured charts and state lanes start **folded into one line** (*▸ 📈 5 charts · 🚦 2 state machines ⚠ 3 unexpected*); a click shows them, the choice is saved (`panelsFolded`).
- Below 760 px the table starts with time, level, message and origin (**View ▾ → Columns** brings the others back), and columns with a configured width shrink.

### Attributes

| Attribute | Meaning |
| --- | --- |
| `src="…"` | URL of a log to load. |
| `ws="wss://…"` | WebSocket URL to connect to (live). |
| `config-src="…/logbuch.config.json"` | Load the configuration from a URL (also resolves `valuesFrom` files relative to it). |
| `formats="jsonl,my-format"` | Only these format ids exist; all others are hidden. |
| `no-builtins` | Start without the built-in formats (read when the element is created). |
| `theme="auto\|light\|dark"` | Colour theme; `auto` follows the operating system. |
| `no-theme-toggle` | Hide the theme toggle (e.g. when the host sets the theme, as VS Code does). |
| `sidebar="left\|right\|hidden"` | Position of the filter sidebar. |
| `detail="panel\|none"` | Line details below the table, or none (listen to `logbuch:detail` to show them elsewhere). |
| `persist-key="…"` | Remember the UI state (filters, columns, bookmarks, anchors …) under this key – in `localStorage` (`logbuch:<key>`), or in `viewer.storage` when the host sets one; changing it switches to the state of the new key. |
| `export-name="device-a_serial"` | Name of exported files: `device-a_serial_filtered_<stamp>.log` (visible lines), `…_all_…`, `…_selected_…`, `…_report_…`. Without it: `logbuch-visible-<stamp>.log` etc. |
| `compact-columns` | Kept for compatibility: every viewer narrower than 760 px now starts with time, level, message and origin. |
| `log-name="gateway.log"` | Name of the log, used to name a detected format (“Detected – gateway.log”). |
| `no-drop` | Do not open files dropped onto the viewer. |
| `no-paste` | Do not open pasted text as a log (Ctrl/⌘ V outside the viewer's text fields). |
| `no-detect` | Do not detect a format when most lines match none (see `detectFormat`). |
| `notify="host"` | Watch notifications are only dispatched (`logbuch:watch`), not shown as cards – the host shows them. |
| `report-bundle="…/logbuch.iife.js"` | URL of the standalone script embedded into interactive HTML reports (needed with bundlers). |
| `config-save="logbuch.config.json"` | Offer **Save to …** for watches, charts and state machines (dispatches `logbuch:save-config`). |

Colours can be overridden with CSS custom properties on the element, e.g. `--logbuch-bg`, `--logbuch-fg`, `--logbuch-accent`, `--logbuch-selection`, `--logbuch-ok` (durations and relative times) or `--logbuch-anchor` / `--logbuch-anchor-fg` (time anchors). Status colours: `--logbuch-warn`, `--logbuch-error`, `--logbuch-good` (text, keep 4.5:1), `--logbuch-error-line`, `--logbuch-warn-bg` / `--logbuch-error-bg` / `--logbuch-good-bg` (bars and fills), `--logbuch-highlight-fg` (text on search highlights). Focus and high contrast: `--logbuch-focus`, `--logbuch-contrast`, `--logbuch-contrast-active`, `--logbuch-input-border`. Sizes: `--logbuch-font-size` (table and details) and `--logbuch-font-size-ui`; rows and the table header follow the table font (also browser zoom) – or set `--logbuch-row-height` / `--logbuch-header-height`. Every other colour is a variable as well: `--logbuch-on-accent` (text on active buttons), `--logbuch-badge-fg` and `--logbuch-badge-neutral`, per level `--logbuch-level-<id>-bg` / `--logbuch-level-<id>-fg` (e.g. `--logbuch-level-error-bg`; overrides the configured level colour), the mark and bookmark palette `--logbuch-palette-1` … `--logbuch-palette-13` (yellow, orange, red, pink, purple, indigo, blue, cyan, teal, green, lime, brown, gray), `--logbuch-watch` (watches without a colour), `--logbuch-note`, `--logbuch-violation`, `--logbuch-shadow`, `--logbuch-backdrop`, `--logbuch-json-number` / `--logbuch-json-keyword`, `--logbuch-diff-gone` / `--logbuch-diff-fewer` / `--logbuch-diff-same`, `--logbuch-timeline-other`. In forced-colours mode (Windows high contrast) the viewer uses the system colours with a visible focus and selection.

### Events

All events bubble and cross the shadow root (`composed`), except `logbuch:status` and `logbuch:sync`, which are dispatched on the element itself.

| Event | `detail` | When |
| --- | --- | --- |
| `logbuch:select` | `{ entry, selection }` | A line was selected. |
| `logbuch:detail` | `EntryDetail` (serializable fields, raw text, note, JSON structures) | The details of the selected line – show them elsewhere with `detail="none"`. |
| `logbuch:open-source` | `{ file, line, entry }` | A source location was clicked (jump to source). |
| `logbuch:config-change` | `{ config }` | The configuration was applied. |
| `logbuch:status` | `{ status, detail, origin }` | Live source status: `connecting` (from `connect()` on), `open`, `closed`, `error`. |
| `logbuch:pause` | `{ paused, held }` | Pause was switched on or off (`held`: lines held back). |
| `logbuch:export` | `{ filename, mime, content, lines, redacted?, dropped?, held?, heldBack?, from?, to?, snapshotAt }` – cancelable (`dropped`: older lines the line limit removed; `held` / `heldBack`: lines held back by Pause that are / are not in the content; `from` / `to`: time of the first / last line) | An export or report is ready; `preventDefault()` to save it yourself instead of downloading. |
| `logbuch:state` | `ViewerState` | The UI state changed (debounced) – store it and pass it to `setState` later. |
| `logbuch:watch` | `{ watch, line, entry, notify, ratePerMinute, absent?, silentMs? }` | A watch matched a line, or a heartbeat watch misses its line. |
| `logbuch:pick-compare` | – cancelable | *Compare with log…* was chosen; cancel it and call `compareWith(text, name)` where file inputs do not work. |
| `logbuch:pick-files` | – cancelable | *Open log files…* was chosen (right-click on the empty table); cancel it and open files yourself where file inputs do not work (VS Code does). |
| `logbuch:paste` | `{ text }` cancelable | Text was pasted outside the text fields (or `viewer.pasteLog(text)`); cancel it to handle the text yourself. Otherwise an empty viewer shows it, and one with lines asks before replacing them. |
| `logbuch:save-view` | `{ view, views }` | A view was saved in the UI. |
| `logbuch:save-format` | `{ format, formats }` or `{ format: null, formats, deleted }` | A format was saved in the studio, or deleted. |
| `logbuch:save-config` | `{ kind, item }` | **Save to …** was chosen for a watch, chart or state machine (`kind`: `watches`, `metrics`, `stateMachines`). |
| `logbuch:files` | `{ sources, errors }` | Files were opened (`loadFiles`, drag and drop): which logs and parts were found. |
| `logbuch:sync` | `{ time, from }` | On `<logbuch-split>`: the panes were synchronised to a time. |


More API: `loadSources([{ name, text }])`, `loadFiles(files)`, `connect(source, { origin, keepOthers: true })`, `compareWith(text)`, `pickFiles()`, `addWatch({ name, regex })`, `saveView(name)`, `applyView(view)`, `getState()` / `setState(state)`, `loadConfig(url)`, `export(kind, scope, { redact, minutes, held, header })` (scopes `visible`, `selected`, `all`, `range` – visible lines in the time range –, `last` – the last `minutes` of the log –, `since` – from the selected line on), `exportReport(kind, { redact })`, `showExportDialog()`, `showReportDialog()`, `showShortcuts()`, `setPaused(on)` / `paused` / `live`, `setContext(n)`, `focusSearch()`, `setFollow(on?)`, `goTo(lineOrTime)` (also `+30s`, `-5m` from the selected line), `jumpLevel('error' | 'warn', 1 | -1)`, `formatStudio()`, `copyItem(kind, item)`, `saveItemToConfig(kind, item)`.

The line details panel below the table stays folded until a line is selected (▴ Expand opens it anyway). Show line details somewhere else: set `viewer.detail = 'none'` (or `<logbuch-viewer detail="none">`) and listen to `logbuch:detail`.

## Embedding in a host application

Everything a host tool (a bench tool, a device console, an IDE panel) needs to make the viewer its own. The [`embedding` tests](packages/web/test/embedding.test.ts) show each of these in use.

**Line records.** `appendLines` (and `load`) take text, lines, or records `{ text, fields?, seq? }`. `text` is parsed, shown, searched and exported; `fields` lie under the parsed fields and work in columns, facets and queries; `seq` (a server-assigned sequence number) stays on the entry (`entry.seq`, also the field `seq` for a column) and reaches every event and callback with an entry. With `"dedupe": "seq"` in the configuration, a record whose `seq` is not greater than the last one appended is ignored – the overlap a reconnecting stream sends again (also while paused).

```js
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.type === 'hello') { if (epoch !== null && msg.epoch !== epoch) viewer.clear(); epoch = msg.epoch; }
  else if (msg.type === 'backlog' || msg.type === 'lines') viewer.appendLines(msg.lines); // [{ seq, text }]
};
```

**Host decides about removing lines.** `viewer.onRemoveBefore = async (entry, count) => boolean` is awaited before *Remove lines → Remove n lines before line x* removes anything: the viewer asks for confirmation (its own dialog styled as dangerous, or `ui.confirm`), disables the entry while the hook runs, removes the lines when it resolves `true` – without Undo, since the host deleted them as well – keeps them on `false`, and shows the message of a rejection as an error. `viewer.onClear = async (count) => boolean` does the same for *Clear log*. Logs opened from files (`loadFiles`, drag and drop) keep the local behaviour with Undo.

```js
viewer.onRemoveBefore = async (entry, count) => {
  const r = await fetch(`/api/log/truncate?before=${entry.seq}`, { method: 'POST' });
  if (!r.ok) throw new Error(await r.text()); // shown as an error, the lines stay
  return true;
};
```

**Texts, numbers and icons.** Every visible text has a stable key (`DEFAULT_STRINGS`, typed: a misspelled key is a type error). `viewer.strings` is merged over the defaults; a value is a string – with `{name}` placeholders for the message's values – or a function `(values, { n }) => string` (`n` formats a number in the viewer's locale). Texts are plain text; `**bold**` and `` `code` `` render as such where the viewer shows formatted text. `viewer.locale = 'de-DE'` formats numbers and clock times. `viewer.icons = { close: '<svg …>', … }` replaces the glyphs of the chrome (keys in `DEFAULT_ICONS`; SVG strings or elements, `currentColor`, about 1em). Changes apply at once.

```js
viewer.strings = {
  'remove.before': ({ count, line }) => `Delete ${count} older lines (up to line ${line})`,
  'live.newLines': ({ count }) => `${count} new lines – jump to the end`,
  'status.dropped': 'Oldest {count} lines dropped (keeps {limit})',
};
viewer.locale = 'de-DE';
```

**Features.** `viewer.features = { … }` switches parts off – they disappear from the toolbar, menus, sidebar, keyboard shortcuts and help: `detectFormat`, `formatStudio`, `formatSelector`, `watches`, `charts`, `stateMachines`, `spans`, `compare`, `paste`, `configSave`, `themeToggle`, `timeline`, `bookmarks`, `dropFiles`, `openFiles`, `anchors`, `views`, `report`, `clockOffsets` (all on by default, `DEFAULT_FEATURES`). The `no-*` attributes still work.

**Keyboard.** `viewer.shortcuts = { find: false, … }` switches single shortcuts off, e.g. when the host owns Ctrl/⌘+F. All of them are listed in the exported `SHORTCUTS` table (`id`, `keys`, the feature they belong to; the text is `shortcut.<id>` in the string table), so a host can show them in its own help; `viewer.shortcutRows()` gives the rows shown in the viewer's help. With several viewers on a page, Ctrl/⌘+F (while nothing has the focus) goes to the viewer used last.

**Dialogs, messages, storage.** `viewer.ui = { confirm(options) → Promise<boolean>, toast(text, { kind, undo?, ms? }) }` lets the host show confirmations (`{ title, message, confirmLabel, cancelLabel, danger }`) and messages in its own style and live region; both are optional. `viewer.storage = { get(key), set(key, value) }` keeps the UI state (`persist-key`) and the open/closed help boxes where the host wants (`get` may return a promise); keys are the `persist-key` and `help:<id>`.

**Names from the host.** `viewer.resolveValue = (field, value) => name | undefined` names values the configured mappings do not know (a module registry, names per bench). Like mappings, the name is for display and search (`module:Network*`); facets and filters keep the value. After a rename call `viewer.refreshMappings()` – it shows the new names without parsing the lines again (`setConfig` would). Configured `mappings` can also name numeric ranges: `"ranges": [{ "from": "0x300", "to": "0x3ff", "text": "Storage subsystem" }]`.

**Moving between panes.** A viewer (or `<logbuch-split>`) that is moved with `appendChild` into another container keeps its live source, filters, selection and scroll position; only an element that stays out of the document is torn down (its source stops).

**State across versions.** `getState()` carries a version (`v`); `setState` and `migrateState(state)` bring older states up to date, so an upgrade keeps the user's layout instead of resetting it.

**Stable test hooks** (kept across minor versions): `part` names `root`, `sidebar`, `toolbar`, `table`, `row`, `cell`, `facet`, `search`, `detail`, `status`; `data-field` on every cell (the field, or the template of a composed column; `raw` for unparsed lines); `await viewer.whenIdle()` resolves once pending refreshes and loads are rendered; `getState()`.

```js
viewer.appendLines([{ seq: 1, text: 'E boom' }]);
await viewer.whenIdle();
const cell = viewer.shadowRoot.querySelector('[part="row"] [data-field="msg"]');
```

**Content Security Policy.** The viewer needs no `unsafe-eval` and no inline scripts. Styles come from a constructed style sheet (`adoptedStyleSheets`; a `<style>` element only where that is missing) and dynamic values are set through the CSSOM, so it works under `style-src 'self'` without `'unsafe-inline'`.

**Security model.** Everything that comes from a log – lines, fields, values, file names, host `fields` – is text: it is escaped (`& < > " '`) wherever it is shown and never becomes markup, a link, a style or an event handler; terminal escape sequences (OSC 8 hyperlinks included) are removed with `"input": { "terminal": true }`. The configuration, `strings`, `icons`, `resolveValue` and the hooks come from the host and are trusted – with one exception: colours from the configuration and the saved UI state are checked against a strict pattern (`#rgb[a]`, `#rrggbb[aa]`, a named colour, `var(--…)`, numeric `rgb()`/`hsl()`) before they reach the page, so a pasted configuration cannot load anything. Icon SVGs are inserted as given: pass only your own. [`security.test.ts`](packages/web/test/security.test.ts) feeds hostile lines and configurations.

## Using it without a bundler

`@logbuch/web` ships `dist/logbuch.bundle.js`: one self-contained, minified ES module (ES2022) with `@logbuch/core` and `@logbuch/formats` inlined – no bare imports, nothing to resolve. Hosts without a bundler (and without internet at runtime) copy it into their repository and import it as a native module:

```sh
mkdir -p vendor/logbuch
cp node_modules/@logbuch/web/dist/logbuch.bundle.js node_modules/@logbuch/web/dist/logbuch.bundle.js.map vendor/logbuch/
```

Copy the files byte-identical (no reformatting, no line-ending conversion), so the source map keeps matching and the file can be compared with the published one.

```html
<logbuch-viewer id="viewer" style="height:100vh"></logbuch-viewer>
<script type="module">
  import { LogbuchViewer, registerTransform } from '../vendor/logbuch/logbuch.bundle.js';
  // importing defines <logbuch-viewer> and <logbuch-split>
</script>
```

The bundle exports the whole API of `@logbuch/web`, `@logbuch/core` and `@logbuch/formats` (`LogbuchViewer`, `LogbuchSplit`, `registerDerive`, `registerTransform`, `registerDecoder`, `TRANSFORMS`, `DECODERS`, `BUILTIN_FORMATS`, …); its types are `@logbuch/web`'s (`import … from '@logbuch/web/bundle'` resolves to the same file).

**It fetches nothing by itself at runtime** – no CDN, no web fonts, no workers, no dynamic `import()`. `fetch` is used only for URLs the host configures: the `src` and `config-src` attributes (and `loadConfig(url)`), the `valuesFrom` files of a configuration loaded from a URL (resolved relative to it), and the `report-bundle` attribute. Live connections are opened only by `connect()` / the `ws` attribute.

Interactive HTML reports embed the classic script: a page that loads the ES module cannot find its own source, so copy `dist/logbuch.iife.js` as well and point `report-bundle="../vendor/logbuch/logbuch.iife.js"` at it (Markdown reports and all exports need nothing).

**Classic script instead of a module:** `<script src="../vendor/logbuch/logbuch.iife.js"></script>` (also `node_modules/@logbuch/web/dist/`, with a `.map`) defines the elements as well and exposes the same API on the global `Logbuch` (`Logbuch.registerTransform(…)`). It also finds itself for interactive reports.

**Browser support.** The build targets ES2022 and uses CSS `color-mix()` and container queries (styles are a constructed style sheet where `adoptedStyleSheets` exists, else a `<style>` element), RegExp lookbehind (in regular expression literals, so an older engine rejects the whole file) and `structuredClone`: **Chrome / Edge 111+, Firefox 113+, Safari 16.4+** (`color-mix()`: Chrome 111, Firefox 113, Safari 16.2; lookbehind: Safari 16.4; `structuredClone`: Chrome 98, Firefox 94, Safari 15.4). Opening `.gz` / `.zip` files additionally needs `DecompressionStream` (same minimums).

## Quick start (VS Code)

Build the extension (`pnpm package:vscode`) and install the `.vsix`. Open a `.log` file with **Open With… → Logbuch**, or run **Logbuch: Use Logbuch as default editor for .log files**. **Logbuch: Toggle Log View (Text ↔ Logbuch)** switches the active text editor to Logbuch and back – any text file, also unsaved (untitled) buffers; the tab is replaced unless it has unsaved changes. Select several `.log` files in the explorer and choose **Open logs merged by time…** to view them interleaved. **Open logs side by side (time in sync)…** shows them next to each other instead. Filters, columns and bookmarks are remembered per file (**Logbuch: Forget remembered …** resets them); saved views, formats, charts, watches and state machines created or edited in the UI can be written to `logbuch.config.json` for the team (**Save to logbuch.config.json** in their editor or the right-click menu of the sidebar item; deleting a format offers to remove it from the file as well); watches with `"notify": true` show notifications. Logbuch follows the VS Code colour theme. Line details appear in the **Logbuch → Line details** view in the bottom panel next to the terminal (setting `logbuch.details`: `panel`, `editor` or `off`). Exports open a save dialog. While a Logbuch editor is active (context key `logbuch.active`), the command palette offers **Export visible lines**, **Report**, **Focus search** (`Ctrl/⌘ F`), **Compare with file…**, **Next / Previous error** (`F8` / `⇧F8`), **Go to line or time…** (`Ctrl/⌘ G`, also with a line or time as argument), **Toggle follow** and **Format studio…**; they act on the active panel (in side-by-side panels on the pane that had the focus). **Logbuch: Connect to a stream…** opens a live log from a WebSocket (`ws://`, `wss://`), Server-Sent Events (`http(s)://`), a TCP socket (`host:port`) or – in trusted workspaces – the output of a shell command (`$ journalctl -f`). The connection runs in the extension host (the webview may not open connections), shows its status in the status bar, reconnects with a growing delay (`logbuch.streamReconnect`) and ends when the panel is closed; recent streams are offered again (`logbuch.recentStreams`). Followed files on remote or virtual file systems are polled (`logbuch.pollInterval`): a poll only asks for the size and modification time, and when the file grew only the new bytes are decoded (VS Code's file system API cannot read a byte range, so the file is read once per change); a file that shrank or whose beginning changed is loaded again. Shell command streams end with the command; `logbuch.commandRestart` starts them again with a growing delay. Configuration comes from the `logbuch.config` setting plus `logbuch.config.json` (or `.vscode/logbuch.json`) in the workspace, with autocomplete from the bundled JSON schema.

## Configuration

See [docs/configuration.md](docs/configuration.md). A minimal custom format:

```json
{
  "formats": [{
    "id": "my-device",
    "name": "My device",
    "patterns": ["^(?<level>[EWID]) (?<module>0x[0-9a-f]+) (?<time>\\S+) (?<msg>.*)$"],
    "transform": { "level": { "map": { "E": "ERROR", "W": "WARN", "I": "INFO", "D": "DEBUG" } } },
    "compose": { "app": "{module}" },
    "mappings": {
      "plain": { "app": { "values": { "0x21": "mqtt" } } },
      "emoji": { "app": { "values": { "0x21": "📡 mqtt" } } }
    }
  }],
  "defaultFilters": { "level": { "exclude": ["DEBUG"] } }
}
```

Keep organisation-specific configs in the projects that use them – not in this repository.

## Development

```bash
pnpm install            # once (npm works for the run commands below)

npm run dev             # web: watch build + live reload + fake live sources
npm run vscode          # VS Code: Extension Development Host with the example workspaces
npm test                # vitest
npm run typecheck
npm run check:a11y      # accessibility check in headless Chrome (after a build)
npm run site            # the web app (GitHub Pages) into site/; -- --serve: rebuild and serve on :5174
npm run build
npm run package:vscode  # .vsix in packages/vscode
```

### `npm run check:a11y`

Vitest runs without a DOM, so accessibility is checked by `scripts/check-a11y.mjs` in a real browser – without Playwright or a DOM library: it serves the repository on a free port, starts Chrome/Chromium headless through the DevTools protocol (Node 22's built-in `WebSocket`) and checks the example pages inside every shadow root: names of buttons (icon-only buttons need an `aria-label`), labels of form fields, the ARIA grid of the table (one `aria-selected` row after a click), menu roles of the ⋯ menu and of nested submenus (`aria-haspopup`, `aria-expanded`, labelled submenus), modal dialogs with a title and the focus, unique ids and an empty console. Run `npm run build` first. The browser is found as `google-chrome`, `chromium` or `chromium-browser` on the `PATH`, or set `CHROME=/path/to/chrome` (or pass `--chrome`). Exit code 0: no problems, 1: problems (listed), 2: the check could not run.

### `npm run dev`

Builds `@logbuch/web` in watch mode, serves everything on <http://localhost:5173> and **opens the app in your browser** with the custom example log and a live fake stream already running (`--no-open` to skip). Pages reload on every change; build errors and runtime errors are shown on the page.

The console lists more ready-made links, e.g. two logs merged by time, all built-in formats, 1,000 lines/s live, or a 100,000-line stress test. The basic example understands these URL parameters:

| Parameter | Example |
| --- | --- |
| `log` | `custom-format/gateway.log`, several merged: `custom-format/merge/gw-01.log,merge/gw-02.log` |
| `source` | `ws-lines`, `ws-chunks` (random chunking), `sse`, `stream`, `sim` |
| `kind`, `rate` | `gateway` / `mixed` / any built-in format id; lines per second |
| `big` | number of generated lines |

Fake sources on the same port: `ws://localhost:5173/fake/ws?kind=mixed&rate=100&mode=lines|chunks`, `/fake/sse`, `/fake/stream`, `/fake/kinds`. `PORT=5180 npm run dev` changes the port.

### `npm run vscode`

Builds the extension in watch mode and opens an Extension Development Host:

```bash
npm run vscode                    # all example workspaces (multi-root)
npm run vscode -- custom-format   # one workspace, or any folder path
npm run vscode -- --no-live       # without the live writer
VSCODE_BIN=code-insiders npm run vscode
```

While it runs, `examples/workspaces/live-tail/live.log` grows by about ten lines per second, so you can watch the tail. After code changes run **Developer: Reload Window** in the host. Alternatively press **F5** in this repository (“Run Logbuch extension”).

### Example workspaces

| Workspace | Shows |
| --- | --- |
| `custom-format` | Team-specific format: mapped module IDs, extra `SUCCESS` level, hidden verbosity column, `DEBUG` hidden by default, multi-line `DUMP` blocks, jump to source into `src/`. |
| `builtin-formats` | One log per built-in format plus `mixed.log`; no configuration. |
| `live-tail` | A file that grows while `npm run vscode` runs; times shown in local time. |
| `archives` | Compressed and archived logs: rotated `app.log`, `app.log.1`, `app.log.2.gz`, a `.zip` with logs of two hosts, a `.tar.gz`, and an own binary storage format (`*.lrec`) read by a decoder from `decoders/` with a value chart. |
| `services` | Nested JSON from an api and a worker: dotted fields, JSON in messages, spans with open requests, repeated lines, a missing heartbeat, and a worker clock that runs 1.8 s ahead. |

`npm run samples` regenerates the prepared logs (deterministic). `docs/prototype.html` is the original clickable prototype.

## License

[MIT](LICENSE)
