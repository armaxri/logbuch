# Using the viewer

Everything the Logbuch viewer does, in one place. It is the same viewer in the [web app](web-app.md), in VS Code ([extension](vscode.md)) and wherever `<logbuch-viewer>` is [embedded](embedding.md). Configuration keys mentioned here are described in the [configuration reference](configuration.md).

- [The first screen](#the-first-screen)
- [Formats](#formats)
- [Filters and search](#filters-and-search)
- [Keyboard](#keyboard)
- [Right-click menus](#right-click-menus)
- [Analysis](#analysis)
- [Live data](#live-data)
- [Several logs](#several-logs)
- [Files and archives](#files-and-archives)
- [Notes, exports and sharing](#notes-exports-and-sharing)
- [Comfort](#comfort)
- [Time](#time)
- [Accessibility](#accessibility)

## The first screen

The table gets the room; the toolbar holds only what matters during an investigation:

```
☰ Filters | Search or filter (level:error …)  3/42 | ✖ 313 ⚠ 310 ▾ | ● Live ⏸ | Follow | View ▾ | ⋯
```

- **✖ errors ⚠ warnings ▾** – counts in the current view (hidden when there are none); a click jumps to the next error (**E**), ▾ / right-click: previous/next error or warning, *Only errors and warnings* (`level:>=warn`).
- **● Live** (only while lines arrive): the connection state in words – *Connecting…*, *Live*, *Reconnecting…*, *Stopped* – and *Paused · 55 new* while paused; a click (or **P**) pauses and resumes. **Follow** appears with live input as well; scrolling up turns it off, scrolling back to the end turns it on again; when it is off, **↓ n new lines** floats above the status bar (click: follow again). While Follow is off the line you read stays in place even when the line limit drops older lines. A lost and regained connection leaves a marker row (*⟳ connection lost for 4 s – lines may be missing*).
- **View ▾** – everything about *how* the log is shown: time zone, time format, *Go to line or time…*, columns (also move and resize them from the keyboard), context lines (±N), saved views, *Long lines* (cut off with … – the default –, wrapped to three lines, or scrolled horizontally: the message column becomes as wide as the longest line), collapse repeats, *Row colours ▸* (rows coloured by rules – by default errors in red: a switch for all of them, then your own rules and the configuration's `highlights`, each with its colour, what it matches and how many lines it colours, each switchable on its own – the next matching rule then colours the row; **New rule…** adds your own – a name, a field or the whole line, a pattern, a colour –, *Edit your rules ▸* changes or removes them; *Colour rows with this value (rule)…* in a value's menu starts one; hover a coloured row to see which rule coloured it; all remembered per log), *Mark pauses between lines* (the ⏸ markers between lines far apart in time; off is remembered per log), display of mapped values, panels (timeline, charts and state lanes, line details, sidebar) and the theme.
- **⋯** – *Pause* (while live), **Export…** at the top (no pause needed; lines, the interactive page and the notes summary), *Copy & quick export ▸*, *Go to ▸*, *Search & filters ▸*, *Analyse ▸* (watch, chart, state machine, span analysis when the log has spans, compare, format studio), *View ▸*, *Remove lines ▸*, keyboard shortcuts. *Clear bookmarks / time anchors / colour marks* appear only when there are some.
- Search options **Aa \b .\*** show while the search box is used (or switched on); notes of the query parser (*“or” is read as OR*, *No line has a field …*) appear muted below the box, errors in red.
- The sidebar lists bookmarks and filters; **Watches**, **Charts** and **State machines** appear once there is one – *＋ Watch, chart or state machine…* at the end adds one. *Show unparsed lines* appears when the log has unparsed lines.
- More than two configured charts and state lanes start **folded into one line** (*▸ 📈 5 charts · 🚦 2 state machines ⚠ 3 unexpected*); a click shows them, the choice is saved (`panelsFolded`).
- Below 760 px the table starts with time, level, message and origin (**View ▾ → Columns** brings the others back), and columns with a configured width shrink.
- The line details panel below the table stays folded until a line is selected (▴ Expand opens it anyway).

## Formats

- **Useful out of the box:** 11 built-in formats (JSON Lines, logfmt, syslog RFC 5424/3164, Apache/Nginx access logs, JVM, Python, Rust, klog, logcat, generic), each in a *plain* and an *emoji* variant, each can be switched off.
- **Unknown logs** get a format of their own: when most lines match no format, one is built from the lines (time, level, host, source, thread, file:line, message). A banner offers **Edit…** (format studio), **Keep** and **Don’t use** – see `detectFormat` in the [configuration reference](configuration.md#top-level-keys).
- **Your formats first:** add regex/JSON/logfmt formats in a JSON config. Custom formats are tried before the built-ins; the first match wins.
- **Format studio:** paste sample lines, click the parts of a line to name fields, check the generated regex against all samples and try filters before saving the format (VS Code writes it to `logbuch.config.json`). See [Format studio](configuration.md#format-studio).
- **Nested JSON:** nested objects and arrays become dotted fields (`http.status`, `err.stack`, `tags.0`) for facets, columns, query and charts; the line details show the structure as a collapsible tree – also for JSON inside a message. See [Nested JSON](configuration.md#nested-json).
- **Mappings configured up front:** turn IDs into readable names or emoji (`0x21` → `0x21 · 📡 mqtt`), rewrite messages with regex, add your own levels. Value decoders (`hex2dec`, `hexAscii`, `bytes`, …) and lookup tables from CSV/JSON (`valuesFrom`). See [Mapping](configuration.md#mapping).

## Filters and search

- **Filters that scale:** facets with live counts (*None* and then checking values shows only those – also when new values appear later), search with case / whole word / regex, “matches only”, time anchors with relative times, hidden-by-default values (`defaultFilters`), ring buffer (`maxLines`).
- **Query language in the search box:** `level:error,warn -module:mqtt thread:worker-* -"queue full" file:/client\.c$/ timeout` – field filters, exclusions (`-x` or `NOT x`), wildcards, regex; comparisons `status:>=500`, `level:>=warn`, `time:>09:12:30`; `OR` / `or` and `( … )`; Loki-style `|= "text"` / `!= "text"`. Free text is highlighted – several words find lines that contain all of them (`mqtt timeout`), quotes an exact phrase; clock times, URLs and `file.c:46` are text. Invalid syntax is shown in red below the box, and a hint says when a part was read differently than it may look. The full grammar is in [Query language](configuration.md#query-language).
- **Alt+click** a value filters by it.
- **Time ranges:** drag across the timeline to filter a time range; lines outside are dimmed or hidden (`timeMode`). See [Time range, empty results and value suggestions](configuration.md#time-range-empty-results-and-value-suggestions).
- **Saved views** (from the configuration or the UI) bring back a query, filters, columns, time zone and context in one click.

## Keyboard

Press `?` in the viewer for this list. Hosts can switch single shortcuts off (see [Embedding → Keyboard](embedding.md#keyboard)).

| Keys | Action |
| --- | --- |
| `Ctrl/⌘ F` | Search · `level:error -module:mqtt -"text" /re/` |
| `Enter` / `⇧ Enter` | Next / previous match |
| `↑ ↓ PgUp PgDn` | Move the selection (⇧ extends) |
| `Ctrl/⌘ click`, `⇧ click` | Multi-select |
| `Ctrl/⌘ C` | Copy selected lines |
| `Ctrl/⌘ A` | Select all visible lines |
| `Ctrl/⌘ Z` | Undo the last removal (when the message offers Undo) |
| `Alt click` | Filter by that value |
| `A` | Set or remove a time anchor (other times show the difference: later ones green, earlier ones red) |
| Double-click a location | Open the source |
| `M` | Bookmark |
| `N` · `⇧ M` | Note on the line (`N`: with a search active, next match) |
| `/` | Search (less, vim) |
| `n` / `⇧ N` | Next / previous match when searching |
| `g` / `⇧ G` | Top / end and follow |
| `F2` / `⇧ F2` | Next / previous bookmark |
| `E` / `⇧ E` | Next / previous error |
| `W` / `⇧ W` | Next / previous warning |
| `H` / `⇧ H` | Next / previous hit of the current watch (last used in the Watches list) |
| `Ctrl/⌘ G` | Go to line number or time (also `+30s`, `-5m` from the selected line) |
| `P` | Pause / resume live input |
| `Home` / `End` | Top (selects the first line) / end and follow |
| `Esc` | Close menu, panel or selection |
| `Shift+F10` / menu key | Context menu of the focused element – in the table: of the selected line |
| `?` | All shortcuts |

The time anchor can also be set with the **⚓** that appears next to a time on hover; the time format is switchable (ISO 8601, date and time, time only, European, US, syslog, Apache, Unix epoch, since the first line, since the line before).

## Right-click menus

Every area has its own context menu – the browser's never opens, also not in VS Code. Text fields get Cut / Copy / Paste / Select all; watches, charts, state machines and bookmarks can be added, edited, hidden or removed from their menus.

On lines: filter by / exclude a value, hide lines containing a text selection, hide lines before/after a line, **clear the lines before this one** (on a live stream: start over from here), show in context, copy line / as shown / as JSON, bookmarks, time anchors, export (.log, .tsv, JSON) of visible, selected or all lines, pause live input, clear filters or log (removing lines and clearing bookmarks can be undone).

The full list per area is in [Context menus](configuration.md#context-menus).

## Analysis

- **Context lines** around every hit (±N, like `grep -C`).
- **Timeline** of errors/warnings over time: click to jump, drag to filter a time range. Pause markers between lines show gaps.
- **Spans:** durations between start/end lines (`spans`) with a span analysis (p50/p95/max, slowest and open spans).
- **Message patterns** group similar lines (numbers, ids, addresses masked); **collapse repeats** folds repeated lines into one row (× n).
- **Compare** two logs by pattern (new / gone / more / fewer).
- **Watches** mark, count and notify – also when an expected line (heartbeat) stops arriving.
- **Value charts:** numbers from log lines over time (temperature, durations, queue depth …), several values and hosts in parallel on the time axis of the timeline; from the configuration or with a right-click on a line. See [Metrics](configuration.md#metrics-value-charts).
- **State machines:** several separate machines, each with one lane per instance (e.g. per host), read from log lines; transitions that are not allowed are marked and can be stepped through. See [State machines](configuration.md#state-machines).

## Live data

WebSocket, Server-Sent Events, `ReadableStream` or your own transport; partial lines are reassembled; updates are batched and filtered incrementally (10,000 lines/s stays smooth, also with a full 200,000-line buffer). Pause holds new lines back (bounded by `maxLines`), exports work during a stream, and a lost connection leaves a marker row when it comes back. The web app and VS Code add their own connection handling – see [Web app](web-app.md#live-streams) and [VS Code](vscode.md#live-streams).

## Several logs

- **Merged:** load or stream several logs merged by timestamp, each line tagged with its `origin`; clocks that are off are corrected per source (`time.offsets`, or right-click → *Align this source here*). See [Clock offsets](configuration.md#clock-offsets).
- **Side by side:** `<logbuch-split>` shows several logs as tabs, columns or stacked; selecting a line in one log jumps to the same time in the others. See [Several logs side by side](configuration.md#several-logs-side-by-side).

## Files and archives

`.gz`, `.zip`, `.tar`/`.tgz`, UTF-16 and rotated parts (`app.log`, `app.log.1`, `app.log.2.gz`) open directly, also by drag and drop. Your own storage formats plug in as decoders (`registerDecoder`, or `"decoders"` in the VS Code config) – see the `archives` example workspace and [Files, archives and own storage formats](configuration.md#files-archives-and-own-storage-formats).

Very large files are loaded time-sliced with progress; only the lines the line limit keeps are parsed. Beyond the line limit a banner offers **Load all n lines** instead of dropping silently.

## Notes, exports and sharing

Attach notes to lines (**N**). **Export…** saves lines (`.log`, `.tsv`, JSON), a **notes & bookmarks summary** in Markdown for tickets, or **shares the investigation as one interactive HTML page**: it contains the viewer and the whole log and opens in any browser with your filters, search, notes, marks, watches, time range and selected line – the recipient can keep filtering. Every export can redact IP and e-mail addresses, tokens and your own patterns (`redact`). See [Notes and sharing](configuration.md#notes-and-sharing) and [Redaction](configuration.md#redaction).

## Comfort

Saved views (config or UI), colour marks for values, resizable and reorderable columns, wrap mode, light/dark/automatic theme, remembered UI state (filters, columns, bookmarks), value decoders (`hex2dec`, `hexAscii`, `bytes`, …) and lookup tables from CSV/JSON (`valuesFrom`), time-sliced loading with progress for very large files.

## Time

Shows times as logged, in UTC, local time or any IANA zone; understands ISO 8601, syslog, CLF, logcat, klog, epoch and more. The time column can show any of the time formats listed under `time.format` in the [configuration reference](configuration.md#top-level-keys); a time anchor (**A**, the ⚓ on hover, or right-click on a time) makes the other times show the difference to it – later ones in green, earlier ones in red. Right-click on a time also offers the time format and time zone.

## Accessibility

The table is an ARIA grid whose selected line (or cell, with ← / →) is the active descendant, so screen readers follow the arrow keys, E/W, F2 and Ctrl+G; rows describe their bookmarks, notes and matches. Toggles expose their state (`aria-pressed` / `aria-expanded`), sidebar sections fold from the keyboard, menus use menu roles and return the focus to their button, dialogs are modal (focus trap, the background is `inert`). Status changes, toasts, watch notifications and the match count are announced through polite live regions without chatter during live streams. The timeline is a keyboard slider (← → move, Enter jumps, Shift+← → selects a time range), charts and state lanes have text alternatives. Every control shows a focus ring; text colours reach 4.5:1 in both themes, high-contrast themes (VS Code) get contrast borders, and animations stop with *reduce motion*. `npm run check:a11y` checks this in headless Chrome (see [Development](development.md#npm-run-checka11y)).
