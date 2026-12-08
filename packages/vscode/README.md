# Logbuch – Log Viewer for VS Code

**Read logs the way you think about them: as a filterable table, on a timeline, live – right next to your code.**

Logbuch opens `.log` files as a fast table. It recognises the format, splits every line into fields and lets you question the log: click a value to filter, type a query, see errors over time, follow the file while it grows. Everything runs inside VS Code – nothing is uploaded.

![Logbuch showing an IoT gateway log: filter sidebar with live counts, a timeline of errors and warnings, mapped module names and the details of the selected line](https://raw.githubusercontent.com/armaxri/logbuch/main/docs/images/hero.png)

<sub>The screenshots show the same viewer in the [web app](https://armaxri.github.io/logbuch/); in VS Code it follows your colour theme.</sub>

## Get started in 10 seconds

1. Open a `.log` or `.txt` file and click **Toggle Log View** (list icon) in the editor title – or right-click a log in the Explorer → **Logbuch → Open in Log View**.
2. Click a value to filter by it, or type in the search box. Press `?` for all shortcuts.
3. Like it? Run **Logbuch: Use as Default Editor for .log Files**. **Reopen as Text** switches back at any time.

## Why Logbuch

|  |  |
| --- | --- |
| **🧭 It understands your log** | JSON Lines, logfmt, syslog, Apache/Nginx, JVM, Python, Rust, klog, logcat – and a format detected from the lines for everything else. |
| **🔎 Built for investigations** | Facets with live counts, a query language, context lines, a timeline, bookmarks, notes – and the whole investigation as one HTML page you can send to a colleague. |
| **📡 Live and large** | Follows growing files (also remote), connects to streams, opens `.gz`, `.zip`, `.tar` and rotated parts directly. |
| **👥 Shared with your team** | Formats, columns, names for cryptic IDs and saved views live in `logbuch.config.json` in your repository. |

## Find the needle

Click a value to filter by it, or type what you are looking for. Field filters, exclusions, wildcards, comparisons and `OR` – the facets count what is left.

```
level:>=warn -module:mqtt thread:worker-* status:>=500 (timeout OR "queue full")
```

![The query “level:>=warn -module:mqtt (nack OR quota)”; the facets show the counts of the remaining lines](https://raw.githubusercontent.com/armaxri/logbuch/main/docs/images/query.png)

## See the story over time

The timeline shows errors and warnings over time – click to jump, drag to filter a time range. **Value charts** pull numbers out of log lines; **state machines** draw one lane per instance and mark transitions that should not happen.

![Timeline, state machine lanes and a temperature chart above the table](https://raw.githubusercontent.com/armaxri/logbuch/main/docs/images/charts.png)

## Follow it live

Growing files are followed like `tail -f`. **Logbuch: Connect to Stream…** shows a WebSocket, Server-Sent Events, a TCP socket or the output of a command such as `$ journalctl -f` – the connection runs in the extension host, its status sits in the status bar. Watches mark, count and notify; **Record Stream to File…** keeps every line.

![A live stream with a watch notification and live rates](https://raw.githubusercontent.com/armaxri/logbuch/main/docs/images/live.png)

## Teach it your format

**Format Studio…** turns a few sample lines into a format: click the parts of a line to name them, check the regular expression against the samples, try a filter, save it to `logbuch.config.json`.

![The format studio with four sample lines and their fields marked](https://raw.githubusercontent.com/armaxri/logbuch/main/docs/images/studio.png)

## Several logs at once

Select several logs in the Explorer → **Logbuch → Open Logs Merged by Time** (each line tagged with its origin) or **Open Logs Side by Side** – select a line in one and the others jump to the same moment. `app.log`, `app.log.1`, `app.log.2.gz` open together with **Open with Rotated Parts**.

![Two gateway logs side by side with the time in sync](https://raw.githubusercontent.com/armaxri/logbuch/main/docs/images/split.png)

## And everything around it

- **Export and share:** visible, selected or all lines as raw text, `.tsv` or JSON; a Markdown summary of notes and bookmarks; or the interactive page – one HTML file with viewer, log, filters and notes that opens in any browser. Everything optionally redacted.
- **Keyboard first:** `F8` / `⇧F8` next/previous error, `Ctrl+G` go to line or time, `Ctrl/⌘+F` search.
- **Configuration with help:** completion and hover docs in `logbuch.config.json`; items you create in the viewer are saved there with one click.
- **Safe in untrusted folders:** in Restricted Mode logs are shown; workspace decoders and `$ command` streams wait until you trust the folder.

## Large logs and the line limit

Logbuch keeps the newest `maxLines` lines in memory (default 200,000; set `maxLines` in `logbuch.config.json`). Local files above 64 MB are read as a stream and only their last `maxLines` lines are loaded; a message says how many earlier lines were not read.

Exports contain only the lines Logbuch holds. When lines were dropped by the limit, the export notification says how many are missing.

To keep **every** line of a live stream, use **Logbuch: Record Stream to File…** (record button in the editor title of a stream). Recording writes each new line to a file, independent of `maxLines`, until you click the **REC** entry in the status bar or close the stream.

## Commands

Always available:

| Command | What it does |
| --- | --- |
| Logbuch: Open in Log View | Open the current file in Logbuch |
| Logbuch: Toggle Log View | Switch the active editor between text and Logbuch (any text file, also unsaved buffers) |
| Logbuch: Open Log Files… | Pick files (also archives); several files are merged by time |
| Logbuch: Connect to Stream… | `wss://…`, `https://…` (SSE), `host:port` (TCP) or `$ command` |
| Logbuch: Open Logs Merged by Time… / Side by Side… | Several logs in one view |
| Logbuch: Open Workspace Configuration | Create or open `logbuch.config.json` |
| Logbuch: Use as Default Editor for .log Files / Stop Using as Default Editor | Editor association for `*.log` and `*.log.*` |

While a log is open in Logbuch: **Export…**, **Export Visible Lines…**, **Share as Interactive Page…**, **Focus Search**, **Compare with File…**, **Next Error / Previous Error**, **Go to Line or Time…**, **Toggle Follow**, **Format Studio…**, **Reopen as Text**, **Open with Rotated Parts**, **Forget Remembered View State**. For streams: **Record Stream to File…** and **Stop Recording**.

## Keyboard

| Key | Action |
| --- | --- |
| `Ctrl+F` / `⌘F` | Focus search |
| `Ctrl+G` (also on macOS, like Go to Line) | Go to line or time |
| `F8` / `⇧F8` | Next / previous error |
| `?` | All shortcuts of the viewer |

The keys only act while a Logbuch editor has the focus.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `logbuch.details` | `panel` | Line details in the bottom panel, below the table (`editor`) or `off` |
| `logbuch.follow` | `true` | Follow growing files |
| `logbuch.timeZone` | (configuration) | `source`, `utc`, `local` or an IANA zone like `Europe/Berlin` |
| `logbuch.config` | `{}` | Configuration in the settings; `logbuch.config.json` is merged on top |
| `logbuch.streamReconnect` | `true` | Reconnect network streams with a growing delay |
| `logbuch.commandRestart` | `false` | Start a `$ command` stream again when it ended |
| `logbuch.notifyWatches` | `false` | Notify for every watch hit in live logs |
| `logbuch.pollInterval` | `2000` | Poll interval (ms) for files on remote or virtual file systems |

Settings that depend on the log (`config`, `follow`, `timeZone`, …) can be set per folder in multi-root workspaces.

## Configuration

`logbuch.config.json` in the workspace folder (or `.vscode/logbuch.json`) holds your formats, columns, mappings, watches, charts, state machines and views. **Save to logbuch.config.json** in the viewer writes items created in the UI there. See the [configuration reference](https://github.com/armaxri/logbuch/blob/main/docs/configuration.md) and the [example workspaces](https://github.com/armaxri/logbuch/tree/main/examples/workspaces).

Own storage formats plug in as decoders: `"decoders": ["tools/my-decoder.mjs"]` (paths relative to the workspace folder; only loaded in trusted workspaces and only from the configuration files, not from the setting).

## Restricted Mode and remote workspaces

In Restricted Mode (untrusted folders) Logbuch shows logs, but does not load decoders from the workspace and does not run `$ command` streams; when you trust the folder, decoders are loaded right away. In virtual workspaces logs are shown and polled; decoders and command streams need a local or remote file system.

## Links

- [Source and issues](https://github.com/armaxri/logbuch)
- [Web app](https://armaxri.github.io/logbuch/)
- [Changelog](https://github.com/armaxri/logbuch/blob/main/packages/vscode/CHANGELOG.md)
