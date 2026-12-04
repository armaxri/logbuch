# The web app

<https://armaxri.github.io/logbuch/> runs the viewer as a tool of its own, built from `main` by [`.github/workflows/pages.yml`](../.github/workflows/pages.yml). Everything happens in the browser – nothing is uploaded. The viewer inside it is described in [Using the viewer](viewer.md); this page covers what the app adds around it.

## Start page

One primary action – *Open log files* (or drop them anywhere: also `.gz`, `.zip`, `.tar`, rotated parts – several files are merged by time – and saved sessions) – and three more ways in: **paste** a log (Ctrl/⌘ V anywhere), load one **from a URL** (the server must allow cross-origin requests) or connect to a **live stream** (`ws://` / `wss://` WebSocket, `http(s)://` Server-Sent Events). Two examples are below. While a log is open in the background, *← Back to …* returns to it.

**Recent logs** are listed on the start page and reopen with their filters, bookmarks and notes. Files up to 30 MB are kept in the browser; larger ones are reopened through their file handle (Chromium browsers ask for permission once) or must be chosen again. At most 12 logs are listed: logs with bookmarks or notes are the last to leave the list, and their bookmarks and notes are kept even then.

## The bar shows what fits

On the start page only *Settings ⚙* and *Help ?*; with a log *Open ▾*, the title and *Share ▾*. Messages appear at the bottom of the page (also on the start page) or inside the open dialog, and are announced to screen readers.

## Unknown formats

When no format matches, one is built from the lines (time, level, host, source, thread, file:line, message); *Keep* saves it to the configuration, *Edit…* opens it in the format studio.

## Large files

Files above 64 MB are read as a stream and only the last `maxLines` lines are kept (default 200,000 – raise it in the configuration). Several files of more than 512 MB together are opened only after asking.

## Follow file

A file opened with the picker or dropped in a Chromium browser is followed while it grows (polled every 1.5 s; a file that shrank or was replaced is loaded again).

## Live streams

The viewer shows the live state, *Pause*, the new lines and an export dialog that says what a snapshot holds. The bar of the app adds what belongs to the connection: the stream's address as the title, *Stop* (then *Reconnect*), and a message when the connection is lost and how long the gap was. After 5 failed attempts in a row the app stops retrying and offers *Retry* / *Edit address*. A stream without lines yet says whether it is still connecting.

- *Share ▸ Save snapshot as session…* keeps the lines received so far (reopening it does not reconnect).
- *Share ▸ Record to a file…* (Chromium) writes every new line to a file until it is stopped – the only way to keep more than `maxLines` lines.

## Share ▾

*Copy link to this view* puts the search, filters, time range and time format into the URL fragment – the log itself is not in the link (except for logs opened from a URL or the examples, which the link opens as well); for a local file the link names the file, and the start page of the recipient says which file to open to apply the view.

*Save session file…* writes one `.logbuch.json` file with the log, its state (filters, bookmarks, notes, anchors) and the configuration; open it like a log.

## Settings ⚙

Edit the configuration as JSON (errors are shown in the dialog), load a `logbuch.config.json` (add to yours or replace it), download it, reset it – each with *Undo*. Formats from the format studio, saved views, and watches, charts and state machines saved with *Save to the browser configuration* are kept there. A stored configuration that cannot be read is kept as a backup to download. The format of the configuration is described in the [configuration reference](configuration.md).

## Help ?

Keyboard shortcuts (with a log open), how to open a log, the configuration reference and the documentation, and *Install as app* when the browser offers it.

## Install

Install it as an app (browser menu → *Install*): it then works offline (the examples too) and opens `.log`, `.txt`, archive, `.lrec` and session files from the file manager (Chromium).

## Building and hosting it yourself

`npm run site` builds it into `site/` – a static site for GitHub Pages or any web server; `npm run site -- --serve` rebuilds on changes and serves it on <http://localhost:5174/>. One-time setup of the repository: *Settings → Pages → Build and deployment → Source: GitHub Actions*.
