# The VS Code extension

`logbuch-vscode` ([`packages/vscode`](../packages/vscode)) opens logs in VS Code as a Logbuch custom editor for `*.log`, `*.txt` and archived logs – with tail, live streams and jump-to-source. The extension's own [README](../packages/vscode/README.md) lists its commands, keys and settings; this page collects the details. The viewer itself is described in [Using the viewer](viewer.md).

## Install

Build the extension (`pnpm package:vscode`) and install the `.vsix` (*Extensions → ⋯ → Install from VSIX…*). For working on the extension, `npm run vscode` opens an Extension Development Host with the example workspaces (see [Development](development.md#npm-run-vscode)).

## Opening logs

- Open a `.log` file with **Open With… → Logbuch**, or run **Logbuch: Use as Default Editor for .log Files**.
- **Logbuch: Toggle Log View** switches the active text editor to Logbuch and back – any text file, also unsaved (untitled) buffers; the tab is replaced unless it has unsaved changes.
- Select several `.log` files in the explorer and choose **Open Logs Merged by Time…** to view them interleaved. **Open Logs Side by Side…** shows them next to each other instead, with the time in sync.
- Filters, columns and bookmarks are remembered per file (**Logbuch: Forget Remembered View State** resets them).

## Working with a log

- Logbuch follows the VS Code colour theme.
- Line details appear in the **Logbuch → Line details** view in the bottom panel next to the terminal (setting `logbuch.details`: `panel`, `editor` or `off`).
- Exports open a save dialog.
- While a Logbuch editor is active (context key `logbuch.active`), the command palette offers **Export Visible Lines**, **Share as Interactive Page**, **Focus Search** (`Ctrl/⌘ F`), **Compare with File…**, **Next / Previous Error** (`F8` / `⇧F8`), **Go to Line or Time…** (`Ctrl/⌘ G`, also with a line or time as argument), **Toggle Follow** and **Format Studio…**; they act on the active panel (in side-by-side panels on the pane that had the focus).
- Watches with `"notify": true` show notifications.

## Sharing items with the team

Saved views, formats, charts, watches and state machines created or edited in the UI can be written to `logbuch.config.json` for the team (**Save to logbuch.config.json** in their editor or the right-click menu of the sidebar item; deleting a format offers to remove it from the file as well).

Configuration comes from the `logbuch.config` setting plus `logbuch.config.json` (or `.vscode/logbuch.json`) in the workspace, with autocomplete from the bundled JSON schema. See the [configuration reference](configuration.md).

## Live streams

**Logbuch: Connect to Stream…** opens a live log from a WebSocket (`ws://`, `wss://`), Server-Sent Events (`http(s)://`), a TCP socket (`host:port`) or – in trusted workspaces – the output of a shell command (`$ journalctl -f`). The connection runs in the extension host (the webview may not open connections), shows its status in the status bar, reconnects with a growing delay (`logbuch.streamReconnect`) and ends when the panel is closed; recent streams are offered again (`logbuch.recentStreams`). Shell command streams end with the command; `logbuch.commandRestart` starts them again with a growing delay.

## Remote and virtual file systems

Followed files on remote or virtual file systems are polled (`logbuch.pollInterval`): a poll only asks for the size and modification time, and when the file grew only the new bytes are decoded (VS Code's file system API cannot read a byte range, so the file is read once per change); a file that shrank or whose beginning changed is loaded again.
