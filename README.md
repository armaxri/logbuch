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

> Status: early (0.1). APIs may still change.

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
| `persist-key="…"` | Remember the UI state (filters, columns, bookmarks, anchors …) in `localStorage` under this key; changing it switches to the state of the new key. |
| `compact-columns` | Kept for compatibility: every viewer narrower than 760 px now starts with time, level, message and origin. |
| `log-name="gateway.log"` | Name of the log, used to name a detected format (“Detected – gateway.log”). |
| `no-drop` | Do not open files dropped onto the viewer. |
| `no-paste` | Do not open pasted text as a log (Ctrl/⌘ V outside the viewer's text fields). |
| `no-detect` | Do not detect a format when most lines match none (see `detectFormat`). |
| `notify="host"` | Watch notifications are only dispatched (`logbuch:watch`), not shown as cards – the host shows them. |
| `report-bundle="…/logbuch.iife.js"` | URL of the standalone script embedded into interactive HTML reports (needed with bundlers). |
| `config-save="logbuch.config.json"` | Offer **Save to …** for watches, charts and state machines (dispatches `logbuch:save-config`). |

Colours can be overridden with CSS custom properties on the element, e.g. `--logbuch-bg`, `--logbuch-fg`, `--logbuch-accent`, `--logbuch-selection`, `--logbuch-ok` (durations and relative times) or `--logbuch-anchor` / `--logbuch-anchor-fg` (time anchors). Status colours: `--logbuch-warn`, `--logbuch-error`, `--logbuch-good` (text, keep 4.5:1), `--logbuch-error-line`, `--logbuch-warn-bg` / `--logbuch-error-bg` / `--logbuch-good-bg` (bars and fills), `--logbuch-highlight-fg` (text on search highlights). Focus and high contrast: `--logbuch-focus`, `--logbuch-contrast`, `--logbuch-contrast-active`, `--logbuch-input-border`. Sizes: `--logbuch-font-size` (table and details, 10–15 px) and `--logbuch-font-size-ui`.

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
