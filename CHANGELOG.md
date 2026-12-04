# Changelog

All notable changes of `@logbuch/core`, `@logbuch/formats` and `@logbuch/web`. The packages share one version.

## [Unreleased]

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
