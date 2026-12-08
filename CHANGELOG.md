# Changelog

All notable changes of `@logbuch/core`, `@logbuch/formats` and `@logbuch/web`. The packages share one version.

## [Unreleased]

## [1.3.0]

### Added

- **Clear lines before this** directly in the line menu, next to *Clear log* (was hidden under *More for this line ▸* as *Remove … lines before line n*): drops everything older than the clicked line – e.g. to start over on a live stream. Undo in the toast; with `onRemoveBefore` the host decides as before.
- `longLines: 'cut' | 'wrap' | 'scroll'` in the configuration: how long lines start out. The user's choice in *View ▾ › Long lines* is kept in the state (`wrap`, `hscroll`, now also `longLines: 'cut'`) and wins.
- Stable test hook for free-text matches: matching rows have `part="row match"` and `data-match`.

### Changed

- Row colours: only rules with a `name` put a tooltip (*Row colour: Watchdog resets*) and an accessible description on their rows – unnamed rules, like the built-in one for errors, put none, and no row shows a regular expression any more. `row.highlight` / `row.highlightTitle` take `{ name }`.
- The Live pill of a stopped or failed source (`setSourceStatus('closed' | 'error')`, a stream that ended) shows the state without the pause glyph; its tooltip is the state and detail, and clicking it or **P** only explains that there is nothing to pause. Resuming held-back lines still works.

### Docs

- `setSearch()`: free text highlights, field terms filter – said where the method is listed.
- `facets`: an explicit list is not exclusive, the generic facets are appended unless hidden.
- `@logbuch/web` README: *Upgrading from 1.0 / 1.1 to 1.2* with the renamed API.

## [1.2.0]

### Fixed

- Marked rows (Ctrl/⌘ or ⇧ click) were hard to see and lost their selection colour on rows tinted by `highlights` or colour marks (e.g. errors): the tint was an inline background that beat the selection class. Tints are now a CSS variable (`--lb-rowbg`), marked rows get the full selection colour and an accent edge, and hover works on tinted rows too.

### Added

- **Share as an interactive page:** *Export… → Interactive page to share (.html)* – one HTML file with the viewer, the whole log, the configuration and the state (filters, search, bookmarks and notes, marks, watches, time anchors and range). It opens in any browser and now also with the sender's selected line selected and in view (`focus` in the embedded payload). The README presents it as a feature.
- **Row colours you can define:** *View ▾ › Row colours ▸* shows what colours the rows – a switch for all of them, then your own rules and the configuration's `highlights`, each with its colour, what it matches and how many lines it colours now, each switchable on its own – and **New rule…** adds your own (name, a field or the whole line, pattern, case, colour; *Edit your rules ▸* changes or removes them; *Colour rows with this value (rule)…* in a value's menu starts one). Your rules are tried before the configuration's, kept in the state (`highlights`, `hiddenHighlights`, `rowColors`) and, like watches, can be copied as JSON or saved to the team configuration (`logbuch:save-config` with `kind: 'highlights'`; VS Code and the web app store them). A coloured row's tooltip and accessible description name the rule. `highlights` rules take an optional `name`, and without `field` test the whole line. `LogStore.highlightRules()`, `setRuntimeHighlights()`, `rowHighlight(entry, off?)`.
- `ExportDetail.format` (`raw`, `shown`, `json`, `notes`, `page`) says what an export is.

### Changed (breaking)

Reports are folded into **Export…** – one place for every file the viewer writes:

- The *Report…* dialog and the ⋯ menu entry are gone. The Export dialog offers *Interactive page to share (.html)* and *Notes & bookmarks summary (.md)* (the former Markdown report) next to the line formats; the *Export…* button in the Bookmarks section and *Export notes and bookmarks…* in the bookmark menus open it with the summary chosen.
- API: `exportReport('md' | 'html', options)` → `exportNotes(options)` and `exportPage(options)`; `showReportDialog()` → `showExportDialog('notes' | 'page')`.
- Attribute `report-bundle` → `page-bundle`; feature `report` → `share`.
- File names `logbuch-report-<stamp>.md|html` → `logbuch-notes-<stamp>.md` and `logbuch-page-<stamp>.html` (`…_notes_…` / `…_page_…` with `export-name`).
- Strings `report.*` → `share.*`; `toast.reportSaved` → `toast.notesSaved` / `toast.pageSaved`, `toast.reportNoBundle` → `toast.pageNoBundle`; `bookmarks.report*` → `bookmarks.export*`, `menu.bookmarks.report` → `menu.bookmarks.export`, `menu.export.reportMd` / `reportHtml` → `menu.export.notes` / `page`; `report.title`, `report.intro`, `report.markdownInfo`, `report.htmlInfo`, `report.markdown`, `report.html` and `menu.actions.reportHint` are gone. The page's payload script is `#logbuch-page`.

## [1.1.0]

Feedback from a host application that replaced its own log grid with `<logbuch-viewer>`, and from testing the viewer.

### Accessibility
- The shadow root no longer contains a `<main>`: a host page keeps its own main landmark. `landmark="main"` (a page that is only the viewer – the VS Code extension and interactive reports use it) or `landmark="region"` make the table area a landmark again.
- No fixed heading levels inside the component: sidebar section titles and the empty view are plain labels, or headings of the level given by `heading-level` (the web app uses `2`). Dialog titles are labels (the dialog is named by them).
- The sidebar, details and charts resizers are complete `separator`s: `aria-valuenow` / `-valuemin` / `-valuemax` / `-valuetext` (pixels), named for the value (“Filters sidebar width”), updated while dragging and with the arrow keys.

### Fixes
- Shift+click (and Ctrl/⌘+click) on lines selects lines without also selecting the text across the rows; a text selection left from before is dropped.
- The ⚓ handle of a time lies on the right edge of the cell, so it can be clicked in a narrow time column as well.
- Filter lists: checking a value after **None** shows only that value – values that appear later (live lines) stay hidden instead of showing up checked.
- Field queries on mapped and host-resolved values match the name alone, not only the combined cell text: for `0x310 · Storage / Cache`, `app:Storage*` and `app:"Storage / Cache"` match (as `app:*Stor*` and `app:0x310` did) – for mapping tables, ranges, decoders and `resolveValue` alike.
- Free text finds mapped and resolved names (“search what you see”) and counts them as matches; `search: { mappedText: false }` searches the raw line only.
- With `no-theme-toggle` the host owns the theme: it is neither saved in nor restored from the UI state, so a stale theme no longer comes back after a reload.
- The generic extra facets (`origin`, `span`, `pattern`) added to a custom `facets` list can be switched off: `{ "field": "pattern", "hidden": true }`.
- `refreshMappings()` also drops filtered views that depended on the old names.

### Added
- Web app: previews of pull requests on GitHub Pages (`…/logbuch/pr/<number>/`), with a bar naming the pull request and storage of their own (see [Development](docs/development.md#pull-request-previews)); `npm run site -- --preview <n>`.
- Web app: the offline cache of the service worker is kept per scope, so another app below the same path does not delete it.
- Right-click on a time: set or remove a time anchor, time format, time zone and the time window around the line – the same as in the column header and View ▾.
- Time anchors work in both directions: lines before the anchor show the difference as `-2.000s` in red, lines after it `+2.000s` in green as before (lines before the first anchor relate to the first one).
- Several selected lines: **Export N selected lines…** in the line menu (the dialog opens with *Selected lines*), and *Save selected lines* raw, as shown and as JSON at the top of **Export / save**; the export dialog preselects the selection.
- Input filter for every input path: `viewer.inputFilter = (line, { origin }) => text | null` (or `input.filter` with `registerInputFilter`), applied once wherever a line enters – load, `appendLines`, opened, dropped and pasted files – before `input.terminal`.
- Load summary: `load()` resolves with `{ lines, unparsed, formats, dropped, filtered, ms }`, `loadSources()` returns it, `loadFiles()` and `logbuch:files` carry it, `logbuch:loaded` is dispatched after every load and `logbuch:progress` (`{ done, total }`) while a large log is parsed; `viewer.loadSummary` / `store.loadSummary()`.
- `viewer.setSourceStatus(status, detail)`: hosts that push lines with `appendLines` report the state of their own transport; the Live pill no longer turns on just because lines arrive.
- Transforms `{ "pad": { "length", "with", "side" } }` and `{ "template": "P{value}" }`, lists of transforms applied in order, templates that fill a missing field from other (transformed) fields, and `composeAfter` (compose after transform).
- Named groups starting with `_` are helpers (usable in `compose` / `transform`, never stored); top-level alternatives of one pattern may reuse a group name (split into alternatives where the engine does not support it).
- Interactive HTML reports embed the ES module bundle as well (`<script type="module">`, works from `file://`); `logbuch.bundle.js` finds itself, so a host without a bundler ships one file.
- Virtual fields `time.date` and `time.clock`: date and time of day of the timestamp in the display zone and format, for separate *Date* / *Time* columns, queries and facets.
- **View ▾ → Long lines**: cut off with … (default), wrapped, or **scrolled horizontally** – the message column becomes as wide as the longest line (state `hscroll`).
- **View ▾ → Mark pauses between lines** switches the pause markers off (state `gaps: false`; `time.gapMs: 0` does it in the configuration).
- `HostUi.toast` may return `false` to decline a message (e.g. one with Undo); the viewer shows that one itself.

### Changed
- Scrolling (back) to the end of a live log turns **Follow** on again – for connected sources as before, and now also for lines the host pushes with `appendLines`; wheeling down while already at the end does it too. A scroll the viewer makes itself (bringing a clicked line into view) does not.
- Right-click on a line: **Hide lines before this** and **Hide lines after this** are in the line menu itself (they were under *More for this line*).

### Documentation
- `--logbuch-accent` (text, 4.5:1 on the background) and `--logbuch-accent-strong` (fills, with `--logbuch-on-accent`) are documented; `defaultVariant: 'plain'` is suggested for engineering tools; `data-f`, `data-v` and `data-fq` are listed as stable test hooks.

## [1.0.1]

### Fixes
- Filter lists: on macOS (overlay scrollbars) the scrollbar no longer covers the counts of a long list such as *Message patterns*.

### Documentation
- The npm packages have READMEs with examples, links to the documentation and an overview of the Logbuch family, and better descriptions and keywords.
- The VS Code extension's README is a front page with screenshots; the reference follows below.

## [1.0.0]

The first release on npm (`@logbuch/core`, `@logbuch/formats`, `@logbuch/web`) and of the VS Code extension (the `.vsix` below). From now on all of them share one version.

### Fixes
- Watch notifications: clicking the card body to show the line no longer closes the card and snoozes the watch for 5 minutes.
- State machine colours: state names match whole words only (`upgrade_failed` is not "up", so it is no longer green), and `disconnected` is drawn as a failure instead of a starting state.
- Format studio: editing a format with stored samples checks its regex against them right away (no more "0 of 0 entries match" until you type).
- Timeline texts use the singular for one line, error or warning.

### Documentation and tests
- A new README with screenshots (`npm run screenshots` regenerates them); the reference moved to `docs/` (web app, embedding, viewer, VS Code, development).
- `npm run test:coverage` (V8 coverage); tests for the previously uncovered parts of the viewer, split view, timeline, zoom, charts, state lanes, format studio, streams, the VS Code webview and the web app.

## [0.2.0]

Embedding in host applications: tools without a bundler, with their own design system, plain-language texts and live device streams.

### Packaging
- `@logbuch/web` ships `dist/logbuch.bundle.js`, a self-contained ES module with core and formats inlined (`exports["./bundle"]`), next to the IIFE; both with source maps. Every package contains its `LICENSE`.
- Releases are tagged (`vX.Y.Z`) and published from CI (`docs/releasing.md`). The README states the browser versions the ES2022 build needs.
- `ViewerState` carries a version (`v`); `setState` / `migrateState` migrate older states, so an upgrade keeps the user's layout.

### Input
- `appendLines` and `load` take line records `{ text, fields?, seq? }`: host fields work like parsed ones (columns, facets, queries), `seq` stays on the entry and its events. `dedupe: "seq"` drops the overlap of a reconnecting stream.
- `input.terminal`: ANSI escape sequences (also OSC 8 links) are removed, `\r` and backspace resolved like a terminal, control characters shown as `^G` – once, at ingest.
- `{ "hex": { from, pad, case, prefix } }` transform rewrites numbers as hex in the field value; `registerTransform(name, fn)` adds named transforms.

### Mappings
- `ranges` name numeric ranges (`0x300`–`0x3ff` → "Storage subsystem").
- `viewer.resolveValue(field, value)` names values from the host; `viewer.refreshMappings()` shows renamed values without parsing again.

### Viewer
- `viewer.onRemoveBefore(entry, count)` and `viewer.onClear(count)`: the host decides about removing lines and clearing the log (confirmation first, no Undo, errors shown); logs opened from files keep the local behaviour.
- Every visible text is in a typed string table (`viewer.strings`, `DEFAULT_STRINGS`), numbers and times follow `viewer.locale`, chrome icons can be replaced (`viewer.icons`, `DEFAULT_ICONS`).
- `viewer.features` switches parts off everywhere (menus, sidebar, shortcuts, help); `viewer.shortcuts` switches single shortcuts off; `SHORTCUTS` lists them for a host's help.
- A viewer (and `<logbuch-split>`) moved to another container keeps its live source, filters, selection and scroll position.
- Rows and the header follow the table font (browser zoom, `--logbuch-font-size`) or `--logbuch-row-height`.
- Every colour is a `--logbuch-*` variable (also per level, `--logbuch-level-<id>-bg/-fg`, and the mark palette); forced-colours mode uses system colours.
- Ctrl/⌘+F goes to the viewer used last when there are several.
- `export-name` attribute names exported files.
- `viewer.ui` (host confirmations and messages) and `viewer.storage` (where UI state and help boxes are kept).
- Stable test hooks: `part` names, `data-field` on cells, `viewer.whenIdle()`.

### Security
- Colours from configurations and saved state are validated before they reach the page; `esc()` also escapes `'`.
- Styles come from a constructed style sheet and the CSSOM: the viewer works under `style-src 'self'` without `'unsafe-inline'`.
- Tests with hostile lines (markup, `javascript:` names, OSC 8 links, an 8 MB line, lone surrogates, NUL, RTL overrides) and hostile configurations.
