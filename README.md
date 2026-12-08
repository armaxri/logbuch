<div align="center">

# ⚓ Logbuch

**A log viewer that reads your logs the way you do – as a filterable table, on a timeline, live.**

[![CI](https://github.com/armaxri/logbuch/actions/workflows/ci.yml/badge.svg)](https://github.com/armaxri/logbuch/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

### [▶ Try it in your browser](https://armaxri.github.io/logbuch/)

Open, drop or paste a log – nothing is uploaded.<br>
[Web app](docs/web-app.md) · [Web component](docs/embedding.md) · [VS Code](docs/vscode.md) · [Configuration](docs/configuration.md)

</div>

![Logbuch showing an IoT gateway log: filter sidebar with live counts, a timeline of errors and warnings, mapped module names with emoji, and the details of the selected line](docs/images/hero.png)

Logbuch turns a text log into a table you can question. It recognises the format, splits every line into fields, and gives you facets with live counts, a query language, a timeline, value charts and state machines – for a 200,000-line file as well as for a stream of 10,000 lines per second.

It comes as a **web app** you can use right now, as a **framework-free web component** (`<logbuch-viewer>`) for your own tools, and as a **VS Code extension**. Same viewer, same configuration, everywhere.

## Why Logbuch

|  |  |
| --- | --- |
| **🧭 It understands your log** | 11 built-in formats, a format detected from the lines for everything else, and your own formats in a small JSON file – with readable names and emoji for cryptic IDs. |
| **🔎 Built for investigations** | Facets, a query language, context lines, a timeline, bookmarks, notes, time anchors. |
| **🤝 Hand it over** | Save the log as **one HTML file** – viewer, filters and notes included – and send it to a colleague. It opens in any browser, exactly as you saw it, and stays fully interactive. |
| **📡 Live and large** | WebSocket, Server-Sent Events or your own transport; archives and rotated files open directly; big files load with progress. |
| **🔒 Yours** | Runs entirely in the browser or in VS Code. No server, no upload, no framework, no `unsafe-eval` – embeddable under a strict Content Security Policy. |

## Features

### Find the needle

Click a value to filter by it, or type what you are looking for. The search box understands a small query language – field filters, exclusions, wildcards, regular expressions, comparisons and `OR` – and the facets in the sidebar count what is left.

```
level:>=warn -module:mqtt thread:worker-* status:>=500 time:>09:12:30 (timeout OR "queue full")
```

![Search box with the query “level:>=warn -module:mqtt (nack OR quota)”; the facets show the counts of the remaining lines, the timeline only the matching errors and warnings](docs/images/query.png)

Context lines around every hit (±N, like `grep -C`), “matches only”, saved views and filters that are hidden by default round it off. → [Query language](docs/configuration.md#query-language)

### See the story over time

The timeline shows errors and warnings over time: click to jump, drag to filter a time range. **Value charts** pull numbers out of log lines – temperatures, durations, queue depths – for several values and hosts on the same time axis. **State machines** draw one lane per instance and mark transitions that should not happen.

![Timeline, two state machines with one lane per module and per gateway, and a temperature chart for two hosts above the table](docs/images/charts.png)

Also on board: **spans** with a p50/p95/max analysis of the slowest and still-open ones, **message patterns** that group similar lines and collapse repeats (× n), **comparing two logs** by pattern (new / gone / more / fewer), and **watches** that mark, count and notify – also when an expected heartbeat stops arriving. → [Analysis](docs/viewer.md#analysis)

### Watch it live

Connect to a WebSocket, Server-Sent Events, a `ReadableStream` or your own transport. Partial lines are reassembled, updates are batched and filtered incrementally – 10,000 lines per second stay smooth, also with a full 200,000-line buffer. Pause holds new lines back, Follow keeps the newest in view, and a dropped connection leaves a marker where lines may be missing.

![A live WebSocket stream in the web app: Stop button, the Live indicator, Follow, a watch notification card and live rates in the status bar](docs/images/live.png)

In the web app, *Record to a file* keeps every line of a stream; in VS Code a stream can also be a TCP socket or a shell command such as `$ journalctl -f`. → [Live data](docs/viewer.md#live-data)

### Teach it your format

Paste a few sample lines into the **format studio**, click the parts of a line to name them, check the generated regular expression against all samples and try a filter before you save. Logs in no known format get one detected from their lines – keep it, or refine it in the studio.

![The format studio: four sample lines, their fields marked as time, level, thread and msg, the generated regular expression and a filter tried on the samples](docs/images/studio.png)

Formats live in a JSON configuration next to mappings that turn IDs into names (`0x21` → `0x21 · 📡 mqtt`), extra levels, colours, columns, watches, charts and views. → [Format studio](docs/configuration.md#format-studio)

### Nested JSON, flattened

JSON lines become dotted fields – `http.status`, `err.type`, `tags.0` – that work in facets, columns, queries and charts. The line details show the full structure as a collapsible tree, also for JSON inside a message.

![A JSON Lines log of an API filtered by http.status:>=500, with facets for HTTP status, path and error type, durations per request and the details of a failed request](docs/images/json.png)

### Several logs at once

Load or stream several logs **merged by time**, each line tagged with its origin; clocks that run off are corrected per source. Or put them **side by side**: select a line in one log and the others jump to the same moment.

![Two gateway logs side by side; selecting a line in the left one moved the right one to the same time](docs/images/split.png)

### Send your investigation, not just the log

*Export… → Interactive page to share* (or *⋯ › Export / save › Share as interactive page*) writes **a single HTML file** with the viewer and the whole log inside. Your colleague double-clicks it – no installation, no upload, no server, also offline – and sees what you saw at that moment: the same filters and search, bookmarks with your notes listed on top, colour marks, watches, time anchors, the time range and the line you had selected. From there they can keep digging: change filters, search, open charts and state machines. Sensitive data (IP and e-mail addresses, tokens, your own patterns) can be redacted on the way out. Works the same in the web app, in VS Code and in your own page.

![A shared HTML page opened in a browser: the sender's note on top, the search “level:error,warn” and the Debug filter still active, the note on its line and the sender's selected line in view](docs/images/share.png)

→ [Notes and reports](docs/configuration.md#notes-and-reports)

### And everything you need around it

- **Files and archives:** `.gz`, `.zip`, `.tar`/`.tgz`, UTF-16 and rotated parts (`app.log`, `app.log.1`, `app.log.2.gz`) open directly, also by drag and drop; your own binary formats plug in as decoders.
- **Notes, exports and reports:** notes on lines, exports as `.log`, `.tsv` or JSON, Markdown reports for tickets and the interactive HTML page above – optionally with IP addresses, e-mails, tokens and your own patterns redacted.
- **Time:** times as logged, in UTC, local time or any IANA zone, in the time format you like; time anchors show durations relative to a line.
- **Keyboard first:** `E`/`W` jump to the next error or warning, `M` bookmarks, `Ctrl/⌘ G` goes to a line or time, `?` lists the rest. Every area has its own right-click menu.
- **Accessible:** an ARIA grid that screen readers follow, announced status changes, visible focus everywhere, 4.5:1 text contrast in both themes, high-contrast and *reduce motion* support – checked in headless Chrome.
- **Comfortable:** light, dark or automatic theme, resizable and reorderable columns, wrap mode, colour marks, saved views and remembered filters, columns and bookmarks per log.

The complete tour is in **[Using the viewer](docs/viewer.md)**.

## Get started

### In your browser

Go to **<https://armaxri.github.io/logbuch/>** and open, drop or paste a log – or try one of the two examples on the start page. Install it as an app from the browser menu and it works offline – and, in Chromium browsers, opens log files from your file manager. → [The web app](docs/web-app.md)

### In your own web page

```sh
npm install @logbuch/web
```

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

No bundler? `@logbuch/web` also ships one self-contained ES module and a classic `<script>` file that fetch nothing by themselves. Host tools can feed line records with sequence numbers, replace every text and icon, switch features and shortcuts off, and decide themselves about removing lines. → [Embedding the viewer](docs/embedding.md) (attributes, events, API, styling, browser support)

### In VS Code

Download the `.vsix` from the [releases](https://github.com/armaxri/logbuch/releases) and install it with *Extensions: Install from VSIX…* (or build it yourself with `pnpm package:vscode`). Then open a `.log` file with **Open With… → Logbuch** or click **Toggle Log View** in the editor title. Logs follow while they grow, several logs can be merged or shown side by side, streams connect from the extension host, and items you create in the UI can be saved to `logbuch.config.json` for your team. → [The VS Code extension](docs/vscode.md)

## Configuration

A configuration is one JSON object – `viewer.config`, a `logbuch.config.json` in a VS Code workspace, or *Settings ⚙* in the web app. A minimal custom format:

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

Custom formats are tried before the built-ins; the first match wins. Formats, mappings, columns, facets, watches, charts, state machines, spans, views and redaction are all described in the **[configuration reference](docs/configuration.md)**. Keep organisation-specific configs in the projects that use them – not in this repository.

## Packages

| Package | What it is |
| --- | --- |
| [`@logbuch/core`](packages/core) | Engine without DOM: config, matching, transforms, store, query, time, streams. Works in browsers, workers and Node. |
| [`@logbuch/formats`](packages/formats) | Built-in format presets and default columns/facets. |
| [`@logbuch/web`](packages/web) | `<logbuch-viewer>` web component; also shipped as a self-contained ES module and a single IIFE file. |
| [`app`](app) | The web app on GitHub Pages: a page around the viewer for logs on your computer (`npm run site`). |
| [`logbuch-vscode`](packages/vscode) | VS Code custom editor for `*.log`, `*.txt` and archived logs with tail, live streams and jump-to-source. |

## Documentation

| | |
| --- | --- |
| [Using the viewer](docs/viewer.md) | Every feature, the toolbar, keyboard shortcuts, menus, accessibility. |
| [The web app](docs/web-app.md) | Start page, recent logs, large files, live streams, sharing, settings, installing. |
| [Embedding the viewer](docs/embedding.md) | Attributes, events, API, styling, host integration, use without a bundler, browser support. |
| [The VS Code extension](docs/vscode.md) | Opening logs, commands, streams, remote file systems. |
| [Configuration reference](docs/configuration.md) | Formats, mappings, columns, query language, charts, state machines and more. |
| [Development](docs/development.md) | Dev server, example workspaces, checks, screenshots. [Releasing](docs/releasing.md). |
| [Changelog](CHANGELOG.md) | What changed. |

## Development

```bash
pnpm install     # once
npm run dev      # web: watch build + live reload + fake live sources on http://localhost:5173
npm run vscode   # VS Code: Extension Development Host with the example workspaces
npm test         # vitest
```

Example workspaces in [`examples/workspaces`](examples/workspaces) cover a team-specific format, every built-in format, a growing log, archives and nested JSON from two services. More commands, URL parameters and the checks are in **[Development](docs/development.md)**.

> **Status:** 1.x – released on npm and as a VS Code extension. Changes are listed in the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE)
