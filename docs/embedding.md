# Embedding the viewer

`<logbuch-viewer>` (package [`@logbuch/web`](../packages/web)) is a framework-free web component: one element that brings the table, filters, search, timeline, charts, exports and live streams into any page or host application. This page is the reference for attributes, events, the JavaScript API and everything a host tool needs. What goes into the configuration (formats, columns, mappings, watches …) is in the [configuration reference](configuration.md); how the viewer is used is in [Using the viewer](viewer.md).

- [Quick start](#quick-start)
- [Attributes](#attributes)
- [Styling](#styling)
- [Events](#events)
- [Methods and properties](#methods-and-properties)
- [Embedding in a host application](#embedding-in-a-host-application)
- [Using it without a bundler](#using-it-without-a-bundler)
- [Browser support](#browser-support)

## Quick start

```html
<logbuch-viewer id="viewer" style="height:100vh"></logbuch-viewer>
<script type="module">
  import '@logbuch/web';
  const viewer = document.getElementById('viewer');
  viewer.config = { builtins: { logcat: 'off' }, defaultFilters: { level: { exclude: ['DEBUG'] } } };
  // engineering tools: text badges instead of emoji – viewer.config = { defaultVariant: 'plain', … }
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

Live sources: WebSocket, Server-Sent Events, `ReadableStream` or your own transport; partial lines are reassembled; updates are batched and filtered incrementally (10,000 lines/s stays smooth, also with a full 200,000-line buffer). The viewer shows its own live state (● Live pill, Pause, *↓ n new lines*, Export); a host does not need to duplicate them – see also the [host API for live streams](../packages/web/README.md#host-api-for-live-streams).

Several logs side by side: `<logbuch-split>` shows several logs as tabs, columns or stacked; selecting a line in one log jumps to the same time in the others – see [Several logs side by side](configuration.md#several-logs-side-by-side).

## Attributes

| Attribute | Meaning |
| --- | --- |
| `src="…"` | URL of a log to load. |
| `ws="wss://…"` | WebSocket URL to connect to (live). |
| `config-src="…/logbuch.config.json"` | Load the configuration from a URL (also resolves `valuesFrom` files relative to it). |
| `formats="jsonl,my-format"` | Only these format ids exist; all others are hidden. |
| `no-builtins` | Start without the built-in formats (read when the element is created). |
| `theme="auto\|light\|dark"` | Colour theme; `auto` follows the operating system. |
| `no-theme-toggle` | Hide the theme toggle (e.g. when the host sets the theme, as VS Code does). The host owns the theme then: it is neither saved in nor restored from the UI state (`persist-key`). Set the theme with the `theme` attribute or `viewer.theme`. |
| `landmark="main\|region"` | The viewer is no landmark by default – the page owns its `<main>`. `main`: the table area is the page's main landmark (a page that is only the viewer; the VS Code extension and the interactive page use it); `region`: a region named by `aria-label` on the element or the string `landmark.label` (“Log”). |
| `heading-level="2"` | The titles of the sidebar sections and the empty view become headings of this level (`role="heading"`, `aria-level`). Without it they are plain labels, so the viewer does not break the page's heading order. The web app uses `2`. |
| `sidebar="left\|right\|hidden"` | Position of the filter sidebar. |
| `detail="panel\|none"` | Line details below the table, or none (listen to `logbuch:detail` to show them elsewhere). |
| `persist-key="…"` | Remember the UI state (filters, columns, bookmarks, anchors …) under this key – in `localStorage` (`logbuch:<key>`), or in `viewer.storage` when the host sets one; changing it switches to the state of the new key. |
| `export-name="device-a_serial"` | Name of exported files: `device-a_serial_filtered_<stamp>.log` (visible lines), `…_all_…`, `…_selected_…`, `…_page_…` (interactive page), `…_notes_…` (notes summary). Without it: `logbuch-visible-<stamp>.log` etc. |
| `compact-columns` | Kept for compatibility: every viewer narrower than 760 px now starts with time, level, message and origin. |
| `log-name="gateway.log"` | Name of the log, used to name a detected format (“Detected – gateway.log”). |
| `no-drop` | Do not open files dropped onto the viewer. |
| `no-paste` | Do not open pasted text as a log (Ctrl/⌘ V outside the viewer's text fields). |
| `no-detect` | Do not detect a format when most lines match none (see `detectFormat`). |
| `notify="host"` | Watch notifications are only dispatched (`logbuch:watch`), not shown as cards – the host shows them. |
| `page-bundle="…/logbuch.bundle.js"` | URL of the standalone script embedded into the interactive page (Export) – the ES module or the IIFE (needed with bundlers; the standalone files find themselves). |
| `config-save="logbuch.config.json"` | Offer **Save to …** for watches, charts and state machines (dispatches `logbuch:save-config`). |

`<logbuch-split>` has its own attributes (`layout`, `nosync`), see [Several logs side by side](configuration.md#several-logs-side-by-side).

## Styling

Colours can be overridden with CSS custom properties on the element, e.g. `--logbuch-bg`, `--logbuch-fg`, `--logbuch-selection`, `--logbuch-ok` (durations and relative times) or `--logbuch-anchor` / `--logbuch-anchor-fg` (time anchors).

- **Accent – two variables:** `--logbuch-accent` is the accent used as **text and lines** (links such as *＋ Watch, chart or state machine…*, focus marks, the active tab line): keep it at 4.5:1 against `--logbuch-bg`. `--logbuch-accent-strong` is the **fill** of active buttons, toggles, segments, tabs and the hovered menu entry, with `--logbuch-on-accent` as the text on it (4.5:1 against the fill). A host's button colour usually belongs in `--logbuch-accent-strong`, not in `--logbuch-accent`.

- **Status colours:** `--logbuch-warn`, `--logbuch-error`, `--logbuch-good` (text, keep 4.5:1), `--logbuch-error-line`, `--logbuch-warn-bg` / `--logbuch-error-bg` / `--logbuch-good-bg` (bars and fills), `--logbuch-highlight-fg` (text on search highlights).
- **Focus and high contrast:** `--logbuch-focus`, `--logbuch-contrast`, `--logbuch-contrast-active`, `--logbuch-input-border`.
- **Sizes:** `--logbuch-font-size` (table and details) and `--logbuch-font-size-ui`; rows and the table header follow the table font (also browser zoom) – or set `--logbuch-row-height` / `--logbuch-header-height`.
- **Everything else** is a variable as well: `--logbuch-on-accent` (text on active buttons), `--logbuch-badge-fg` and `--logbuch-badge-neutral`, per level `--logbuch-level-<id>-bg` / `--logbuch-level-<id>-fg` (e.g. `--logbuch-level-error-bg`; overrides the configured level colour), the mark and bookmark palette `--logbuch-palette-1` … `--logbuch-palette-13` (yellow, orange, red, pink, purple, indigo, blue, cyan, teal, green, lime, brown, gray), `--logbuch-watch` (watches without a colour), `--logbuch-note`, `--logbuch-violation`, `--logbuch-shadow`, `--logbuch-backdrop`, `--logbuch-json-number` / `--logbuch-json-keyword`, `--logbuch-diff-gone` / `--logbuch-diff-fewer` / `--logbuch-diff-same`, `--logbuch-timeline-other`.

In forced-colours mode (Windows high contrast) the viewer uses the system colours with a visible focus and selection.

## Events

All events bubble and cross the shadow root (`composed`), except `logbuch:status` and `logbuch:sync`, which are dispatched on the element itself.

| Event | `detail` | When |
| --- | --- | --- |
| `logbuch:select` | `{ entry, selection }` | A line was selected. |
| `logbuch:detail` | `EntryDetail` (serializable fields, raw text, note, JSON structures) | The details of the selected line – show them elsewhere with `detail="none"`. |
| `logbuch:open-source` | `{ file, line, entry }` | A source location was clicked (jump to source). |
| `logbuch:config-change` | `{ config }` | The configuration was applied. |
| `logbuch:status` | `{ status, detail, origin }` | Live source status: `connecting` (from `connect()` on), `open`, `closed`, `error` – also for states the host reports with `setSourceStatus`. |
| `logbuch:loaded` | `LoadSummary`: `{ lines, unparsed, formats: { [id]: n }, dropped, filtered, ms }` | A load finished (`load`, `loadSources`, `loadFiles`, drop, paste): lines, lines no format matched, lines per format, older lines dropped by the line limit, lines the input filter dropped. `load()` resolves with the same object. |
| `logbuch:progress` | `{ done, total }` | A large `load()` is parsed in slices (lines done of all) – for a progress display outside the viewer. |
| `logbuch:pause` | `{ paused, held }` | Pause was switched on or off (`held`: lines held back). |
| `logbuch:export` | `{ filename, mime, content, format, lines, redacted?, dropped?, held?, heldBack?, from?, to?, snapshotAt }` – cancelable (`format`: `raw`, `shown`, `json`, `page` or `notes`; `lines`: exported lines, for `page` / `notes` the bookmarks; `dropped`: older lines the line limit removed; `held` / `heldBack`: lines held back by Pause that are / are not in the content; `from` / `to`: time of the first / last line) | An export is ready; `preventDefault()` to save it yourself instead of downloading. |
| `logbuch:state` | `ViewerState` | The UI state changed (debounced) – store it and pass it to `setState` later. |
| `logbuch:watch` | `{ watch, line, entry, notify, ratePerMinute, absent?, silentMs? }` | A watch matched a line, or a heartbeat watch misses its line. |
| `logbuch:pick-compare` | – cancelable | *Compare with log…* was chosen; cancel it and call `compareWith(text, name)` where file inputs do not work. |
| `logbuch:pick-files` | – cancelable | *Open log files…* was chosen (right-click on the empty table); cancel it and open files yourself where file inputs do not work (VS Code does). |
| `logbuch:paste` | `{ text }` cancelable | Text was pasted outside the text fields (or `viewer.pasteLog(text)`); cancel it to handle the text yourself. Otherwise an empty viewer shows it, and one with lines asks before replacing them. |
| `logbuch:save-view` | `{ view, views }` | A view was saved in the UI. |
| `logbuch:save-format` | `{ format, formats }` or `{ format: null, formats, deleted }` | A format was saved in the studio, or deleted. |
| `logbuch:save-config` | `{ kind, item }` | **Save to …** was chosen for a watch, chart or state machine (`kind`: `watches`, `metrics`, `stateMachines`). |
| `logbuch:files` | `{ sources, errors, summary }` | Files were opened (`loadFiles`, drag and drop): which logs and parts were found, and the `LoadSummary`. |
| `logbuch:sync` | `{ time, from }` | On `<logbuch-split>`: the panes were synchronised to a time. |

## Methods and properties

`load(text)` (resolves with a `LoadSummary`), `appendLines(lines)`, `loadSources([{ name, text }])`, `loadFiles(files)`, `loadSummary`, `inputFilter`, `setSourceStatus(status, detail)`, `setSearch(query, { onlyMatches?, caseSensitive?, wholeWord?, regex? })` – free text on its own **highlights** matching lines and keeps the others (`onlyMatches: true` hides them), while field terms such as `app:mqtt`, `-text` and comparisons **filter** (see [Filter or highlight?](configuration.md#query-language)), `connect(source, { origin, keepOthers: true })`, `compareWith(text)`, `pickFiles()`, `addWatch({ name, regex })`, `saveView(name)`, `applyView(view)`, `getState()` / `setState(state)`, `loadConfig(url)`, `export(kind, scope, { redact, minutes, held, header })` (scopes `visible`, `selected`, `all`, `range` – visible lines in the time range –, `last` – the last `minutes` of the log –, `since` – from the selected line on), `exportPage({ redact, title, bundle })` (the interactive page), `exportNotes({ redact, title })` (the Markdown summary), `showExportDialog(format?, scope?)`, `showShortcuts()`, `setPaused(on)` / `paused` / `live`, `setContext(n)`, `focusSearch()`, `setFollow(on?)`, `goTo(lineOrTime)` (also `+30s`, `-5m` from the selected line), `jumpLevel('error' | 'warn', 1 | -1)`, `formatStudio()`, `copyItem(kind, item)`, `saveItemToConfig(kind, item)`.

The line details panel below the table stays folded until a line is selected (▴ Expand opens it anyway). Show line details somewhere else: set `viewer.detail = 'none'` (or `<logbuch-viewer detail="none">`) and listen to `logbuch:detail`.

Own storage formats plug in as decoders (`registerDecoder`, see [Own storage formats](configuration.md#own-storage-formats)); named transforms are added with `registerTransform(name, fn)` (see [Format](configuration.md#format)).

## Embedding in a host application

Everything a host tool (a bench tool, a device console, an IDE panel) needs to make the viewer its own. The [`embedding` tests](../packages/web/test/embedding.test.ts) show each of these in use.

### Line records

`appendLines` (and `load`) take text, lines, or records `{ text, fields?, seq? }`. `text` is parsed, shown, searched and exported; `fields` lie under the parsed fields and work in columns, facets and queries; `seq` (a server-assigned sequence number) stays on the entry (`entry.seq`, also the field `seq` for a column) and reaches every event and callback with an entry. With `"dedupe": "seq"` in the configuration, a record whose `seq` is not greater than the last one appended is ignored – the overlap a reconnecting stream sends again (also while paused).

```js
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.type === 'hello') { if (epoch !== null && msg.epoch !== epoch) viewer.clear(); epoch = msg.epoch; }
  else if (msg.type === 'backlog' || msg.type === 'lines') viewer.appendLines(msg.lines); // [{ seq, text }]
};
```

### Line filter for every input path

`viewer.inputFilter = (line, { origin }) => text | null` runs once on every line wherever it enters – `load`, `appendLines`, `loadFiles`, dropped and pasted files (also `.gz`, archives and rotated parts) – before `input.terminal`. Return the text to keep, or `null` to drop the line (counted as `filtered` in `logbuch:loaded`). Carriage returns reach the filter instead of being dropped, so a host's own terminal resolver sees what the target sent. Set it before loading; lines already shown are not filtered again. In a configuration file use `"input": { "filter": "name" }` with `registerInputFilter(name, fn)`.

```js
viewer.inputFilter = (line) => terminal.resolve(line); // the same resolver the host's other features use
```

### Live status for `appendLines` hosts

A host that pushes lines with `appendLines` (a serial port, its own WebSocket) reports the state of its transport with `viewer.setSourceStatus('connecting' | 'open' | 'closed' | 'error', detail)`. The ● Live pill and the status bar then follow it instead of turning on with the first line: `closed` reads *Stopped*, `error` *Connection error*, the detail is shown in their tooltips (`"idle · no port configured"`) – without the pause glyph, since a stopped source sends nothing to pause (held-back lines can still be resumed) –, a lost and regained connection gets a reconnect marker, and `logbuch:status` is dispatched. `setSourceStatus(null)` hands the state back. Alternatively wrap the transport in `customSource` – its `sink.status(state, detail)` does the same through `connect()`.

```js
socket.on('status', (s) => viewer.setSourceStatus(s.port ? (s.open ? 'open' : 'closed') : 'closed', s.text));
socket.on('lines', (lines) => viewer.appendLines(lines));
```

### Host decides about removing lines

`viewer.onRemoveBefore = async (entry, count) => boolean` is awaited before *Remove lines → Remove n lines before line x* removes anything: the viewer asks for confirmation (its own dialog styled as dangerous, or `ui.confirm`), disables the entry while the hook runs, removes the lines when it resolves `true` – without Undo, since the host deleted them as well – keeps them on `false`, and shows the message of a rejection as an error. `viewer.onClear = async (count) => boolean` does the same for *Clear log*. Logs opened from files (`loadFiles`, drag and drop) keep the local behaviour with Undo.

```js
viewer.onRemoveBefore = async (entry, count) => {
  const r = await fetch(`/api/log/truncate?before=${entry.seq}`, { method: 'POST' });
  if (!r.ok) throw new Error(await r.text()); // shown as an error, the lines stay
  return true;
};
```

### Texts, numbers and icons

Every visible text has a stable key (`DEFAULT_STRINGS`, typed: a misspelled key is a type error). `viewer.strings` is merged over the defaults; a value is a string – with `{name}` placeholders for the message's values – or a function `(values, { n }) => string` (`n` formats a number in the viewer's locale). Texts are plain text; `**bold**` and `` `code` `` render as such where the viewer shows formatted text. `viewer.locale = 'de-DE'` formats numbers and clock times. `viewer.icons = { close: '<svg …>', … }` replaces the glyphs of the chrome (keys in `DEFAULT_ICONS`; SVG strings or elements, `currentColor`, about 1em). Changes apply at once.

```js
viewer.strings = {
  'remove.before': ({ count, line }) => `Delete ${count} older lines (up to line ${line})`,
  'live.newLines': ({ count }) => `${count} new lines – jump to the end`,
  'status.dropped': 'Oldest {count} lines dropped (keeps {limit})',
};
viewer.locale = 'de-DE';
```

### Features

`viewer.features = { … }` switches parts off – they disappear from the toolbar, menus, sidebar, keyboard shortcuts and help: `detectFormat`, `formatStudio`, `formatSelector`, `watches`, `charts`, `stateMachines`, `spans`, `compare`, `paste`, `configSave`, `themeToggle`, `timeline`, `bookmarks`, `dropFiles`, `openFiles`, `anchors`, `views`, `share` (interactive page and notes summary in Export), `clockOffsets` (all on by default, `DEFAULT_FEATURES`). The `no-*` attributes still work.

### Keyboard

`viewer.shortcuts = { find: false, … }` switches single shortcuts off, e.g. when the host owns Ctrl/⌘+F. All of them are listed in the exported `SHORTCUTS` table (`id`, `keys`, the feature they belong to; the text is `shortcut.<id>` in the string table), so a host can show them in its own help; `viewer.shortcutRows()` gives the rows shown in the viewer's help. With several viewers on a page, Ctrl/⌘+F (while nothing has the focus) goes to the viewer used last. The shortcuts themselves are listed in [Using the viewer](viewer.md#keyboard).

### Dialogs, messages, storage

`viewer.ui = { confirm(options) → Promise<boolean>, toast(text, { kind, undo?, ms? }) }` lets the host show confirmations (`{ title, message, confirmLabel, cancelLabel, danger }`) and messages in its own style and live region; both are optional. A message with `undo` needs an Undo button: a host toast without one returns `false` for it, and the viewer shows that message in its own toast (with Undo) – every other message stays with the host. `viewer.storage = { get(key), set(key, value) }` keeps the UI state (`persist-key`) and the open/closed help boxes where the host wants (`get` may return a promise); keys are the `persist-key` and `help:<id>`.

### Names from the host

`viewer.resolveValue = (field, value) => name | undefined` names values the configured mappings do not know (a module registry, names per bench). Like mappings, the name is for display and search; facets and filters keep the value. A field term matches the raw value, the name alone or the whole cell text – for `0x310 · Network stack`: `module:0x310`, `module:Network*`, `module:"Network stack"`, `module:*stack*` – and free text finds the name as well (`Network`, highlighted in the cell; `search: { mappedText: false }` turns that off). After a rename call `viewer.refreshMappings()` – it shows the new names without parsing the lines again (`setConfig` would). Configured `mappings` can also name numeric ranges: `"ranges": [{ "from": "0x300", "to": "0x3ff", "text": "Storage subsystem" }]`.

### Moving between panes

A viewer (or `<logbuch-split>`) that is moved with `appendChild` into another container keeps its live source, filters, selection and scroll position; only an element that stays out of the document is torn down (its source stops).

### State across versions

`getState()` carries a version (`v`); `setState` and `migrateState(state)` bring older states up to date, so an upgrade keeps the user's layout instead of resetting it.

### Stable test hooks

Kept across minor versions: `part` names `root`, `sidebar`, `toolbar`, `table`, `row` (a row that matches the free text has `part="row match"` and `data-match` – select it with `[part~="match"]`), `cell`, `facet`, `search`, `detail`, `status`; `data-field` on every cell (the field, or the template of a composed column; `raw` for unparsed lines); `data-f` and `data-v` on the entries of a facet (`[part="facet"] li[data-f="level"][data-v="ERROR"]`) and `data-fq` on a facet's filter box (the field); `await viewer.whenIdle()` resolves once pending refreshes and loads are rendered; `getState()`. The shadow root contains no `<main>` and no fixed heading levels (see `landmark`, `heading-level`).

```js
viewer.appendLines([{ seq: 1, text: 'E boom' }]);
await viewer.whenIdle();
const cell = viewer.shadowRoot.querySelector('[part="row"] [data-field="msg"]');
```

### Content Security Policy

The viewer needs no `unsafe-eval` and no inline scripts. Styles come from a constructed style sheet (`adoptedStyleSheets`; a `<style>` element only where that is missing) and dynamic values are set through the CSSOM, so it works under `style-src 'self'` without `'unsafe-inline'`.

### Security model

Everything that comes from a log – lines, fields, values, file names, host `fields` – is text: it is escaped (`& < > " '`) wherever it is shown and never becomes markup, a link, a style or an event handler; terminal escape sequences (OSC 8 hyperlinks included) are removed with `"input": { "terminal": true }`. The configuration, `strings`, `icons`, `resolveValue` and the hooks come from the host and are trusted – with one exception: colours from the configuration and the saved UI state are checked against a strict pattern (`#rgb[a]`, `#rrggbb[aa]`, a named colour, `var(--…)`, numeric `rgb()`/`hsl()`) before they reach the page, so a pasted configuration cannot load anything. Icon SVGs are inserted as given: pass only your own. [`security.test.ts`](../packages/web/test/security.test.ts) feeds hostile lines and configurations.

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

**It fetches nothing by itself at runtime** – no CDN, no web fonts, no workers, no dynamic `import()`. `fetch` is used only for URLs the host configures: the `src` and `config-src` attributes (and `loadConfig(url)`), the `valuesFrom` files of a configuration loaded from a URL (resolved relative to it), and the `page-bundle` attribute. Live connections are opened only by `connect()` / the `ws` attribute.

The interactive page embeds the script that runs it: the ES module knows its own URL (`import.meta.url`) and is embedded as an inline `<script type="module">`, which also runs from a page opened as a `file://` – one copied file is enough. Only with a bundler (the module is then part of your own bundle) point `page-bundle` at a copy of `logbuch.bundle.js` (or `logbuch.iife.js`). The notes summary and all other exports need nothing.

**Classic script instead of a module:** `<script src="../vendor/logbuch/logbuch.iife.js"></script>` (also `node_modules/@logbuch/web/dist/`, with a `.map`) defines the elements as well and exposes the same API on the global `Logbuch` (`Logbuch.registerTransform(…)`). It also finds itself for the interactive page.

## Browser support

The build targets ES2022 and uses CSS `color-mix()` and container queries (styles are a constructed style sheet where `adoptedStyleSheets` exists, else a `<style>` element), RegExp lookbehind (in regular expression literals, so an older engine rejects the whole file) and `structuredClone`: **Chrome / Edge 111+, Firefox 113+, Safari 16.4+** (`color-mix()`: Chrome 111, Firefox 113, Safari 16.2; lookbehind: Safari 16.4; `structuredClone`: Chrome 98, Firefox 94, Safari 15.4). Opening `.gz` / `.zip` files additionally needs `DecompressionStream` (same minimums).
