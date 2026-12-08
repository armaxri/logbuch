# @logbuch/web

**A complete log viewer in one HTML element.** Drop `<logbuch-viewer>` into any page or host tool and your users get a fast, filterable log table with facets, a query language, a timeline, charts, live streams and exports – no framework, no server, no upload.

[![npm](https://img.shields.io/npm/v/@logbuch/web.svg)](https://www.npmjs.com/package/@logbuch/web) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/armaxri/logbuch/blob/main/LICENSE) [![CI](https://github.com/armaxri/logbuch/actions/workflows/ci.yml/badge.svg)](https://github.com/armaxri/logbuch/actions/workflows/ci.yml)

### [▶ Try it in your browser](https://armaxri.github.io/logbuch/)

![Logbuch showing an IoT gateway log: filter sidebar with live counts, a timeline of errors and warnings, mapped module names and the details of the selected line](https://raw.githubusercontent.com/armaxri/logbuch/main/docs/images/hero.png)

## Install

```sh
npm install @logbuch/web
```

## Quick start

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

That's it: the format is recognised (11 built-in formats, and one detected from the lines for everything else), every line is split into fields, and the sidebar counts what is left after each filter.

## What your users get

- **Find the needle:** click a value to filter, or type a query – `level:>=warn -module:mqtt status:>=500 (timeout OR "queue full")`. Context lines, “matches only”, saved views.
- **See the story over time:** a timeline of errors and warnings, value charts pulled out of log lines, state machines with one lane per instance.
- **Live:** WebSocket, Server-Sent Events, `ReadableStream` or your own transport – 10,000 lines per second stay smooth, also with a full 200,000-line buffer.
- **Their own formats:** a format studio that builds a format from a few sample lines; names and emoji for cryptic IDs (`0x21` → `0x21 · 📡 mqtt`).
- **Files and archives:** `.gz`, `.zip`, `.tar`, rotated parts, several logs merged by time or side by side (`<logbuch-split>`).
- **Hand it on:** exports as `.log`, `.tsv` or JSON, a Markdown summary of notes, and the interactive page – one HTML file with viewer, log, filters and notes – optionally redacted.
- **Accessible and keyboard first:** an ARIA grid for screen readers, 4.5:1 contrast in both themes, high-contrast and reduced-motion support.

![The query “level:>=warn -module:mqtt (nack OR quota)”; the facets show the counts of the remaining lines](https://raw.githubusercontent.com/armaxri/logbuch/main/docs/images/query.png)

![Timeline, state machine lanes and a temperature chart above the table](https://raw.githubusercontent.com/armaxri/logbuch/main/docs/images/charts.png)

## Made for embedding

- **Framework-free:** a standard custom element; works with React, Vue, Svelte, Angular or plain HTML.
- **Your transport:** feed lines from anything with `customSource` or `appendLines` – also line records with host fields and sequence numbers that drop the overlap of a reconnecting stream.
- **Your look and words:** CSS custom properties and `::part`, every visible text in a typed string table, replaceable icons, a locale for numbers and times.
- **Your rules:** switch features and shortcuts off, decide yourself about removing lines, plug in transforms and decoders for your own storage formats.
- **Strict CSP:** no `eval`, no `unsafe-eval`, nothing fetched by itself.
- **No bundler needed:** `dist/logbuch.bundle.js` is one self-contained ES module, `dist/logbuch.iife.js` a classic `<script>` (global `Logbuch`).

```js
import { customSource } from '@logbuch/web';

viewer.connect(customSource((sink) => {
  const off = myBus.on('log', (text) => sink.text(text)); // partial lines are buffered
  return () => off();
}));
```

![A live stream with a watch notification and live rates](https://raw.githubusercontent.com/armaxri/logbuch/main/docs/images/live.png)

Browsers: Chrome / Edge 111+, Firefox 113+, Safari 16.4+ (ES2022).

## Documentation

- [Embedding the viewer](https://github.com/armaxri/logbuch/blob/main/docs/embedding.md) – attributes, events, methods, styling, host integration, using it without a bundler
- [Configuration reference](https://github.com/armaxri/logbuch/blob/main/docs/configuration.md) – formats, mappings, columns, the query language, watches, charts, state machines
- [Using the viewer](https://github.com/armaxri/logbuch/blob/main/docs/viewer.md) – the tour for your users

## Upgrading

**From 1.0 / 1.1 to 1.2** – reports are part of Export:

| 1.1 | 1.2 |
| --- | --- |
| `viewer.exportReport('html', options)` | `viewer.exportPage(options)` |
| `viewer.exportReport('md', options)` | `viewer.exportNotes(options)` |
| `viewer.showReportDialog()` | `viewer.showExportDialog('page')` or `('notes')` |
| attribute `report-bundle` | `page-bundle` |
| feature `report` | `share` |
| files `logbuch-report-*.html` / `.md` | `logbuch-page-*.html`, `logbuch-notes-*.md` |
| strings `report.*`, `toast.report*`, `bookmarks.report*`, `menu.export.report*` | `share.*`, `toast.pageSaved` / `toast.notesSaved` / `toast.pageNoBundle`, `bookmarks.export*`, `menu.export.page` / `menu.export.notes` |

`logbuch:export` now carries `format` (`raw`, `shown`, `json`, `page`, `notes`). The full list is in the [changelog](https://github.com/armaxri/logbuch/blob/main/CHANGELOG.md#120).

## Host API for live streams

| API | What |
| --- | --- |
| `viewer.connect(source)` | Status goes `connecting` → `open` (a source that never reports a state counts as open) → `closed` / `error` (`logbuch:status`). A lost connection that comes back leaves a marker row before the next line. |
| `viewer.paused` / `viewer.setPaused(on)` | Pause state; held-back lines are bounded by `maxLines` (the oldest go first). Event `logbuch:pause` `{ paused, held }`. |
| `viewer.live` | `true` while a source is connected or lines arrived through `appendLines`. |
| `viewer.showExportDialog(format?, scope?)` | The Export dialog (also in the ⋯ menu, without pausing): lines, the interactive page (`exportPage()`) or the notes summary (`exportNotes()`). It names dropped and held-back lines and offers scopes by time. |
| `viewer.export(kind, scope, options)` | `ExportDetail` carries `dropped`, `held`, `heldBack`, `from`, `to`, `snapshotAt`. |
| `viewer.showShortcuts()` | The keyboard shortcut list. |

The viewer shows its own live state (● Live pill, Pause, *↓ n new lines*, Export); a host does not need to duplicate them.

## The Logbuch family

| Package | What |
| --- | --- |
| [`@logbuch/web`](https://www.npmjs.com/package/@logbuch/web) | `<logbuch-viewer>`: the complete log viewer as a framework-free web component. |
| [`@logbuch/core`](https://www.npmjs.com/package/@logbuch/core) | The engine without UI: parsing, filtering, the query language, mappings, streams. |
| [`@logbuch/formats`](https://www.npmjs.com/package/@logbuch/formats) | Built-in formats and the default configuration. |
| [Web app](https://armaxri.github.io/logbuch/) | The viewer in your browser – open, drop or paste a log. |
| [VS Code extension](https://github.com/armaxri/logbuch/releases) | The viewer for `.log` files in VS Code. |

All packages share one version; see the [changelog](https://github.com/armaxri/logbuch/blob/main/CHANGELOG.md). MIT licensed.
