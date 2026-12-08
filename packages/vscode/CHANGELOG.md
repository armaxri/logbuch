# Changelog

## [Unreleased]

## [1.3.0]

- **Clear lines before this** in the line menu – start over on a live log without clearing everything.
- Coloured rows show a tooltip only for named rules, never a regular expression; a stopped stream no longer offers to pause.

## [1.2.0]

- **Logbuch: Share as Interactive Page…** replaces **Create Report…**: it opens the Export dialog with the interactive page chosen – one HTML file with viewer, log, filters and notes for a colleague. The Markdown summary of notes and bookmarks is a format of **Export…** as well. The save dialog names the page and the summary by what they are, also with a custom export name.
- Marked rows stay visible on coloured (e.g. error) rows; *View ▾ › Row colours ▸* lists the rules that colour rows, with colour and line count, switches them off – all or one by one – and adds your own (**New rule…**), which *Save to logbuch.config.json* shares with the team.

## [1.1.0]

- The viewer of 1.1.0: **View ▾ → Long lines** (cut off, wrap or scroll horizontally), **Mark pauses between lines** can be switched off, filter lists keep only the checked values after *None*, and free text finds mapped names.
- Right-click on a time for anchor, time format and time zone; anchors show earlier times in red and later ones in green; several selected lines can be exported on their own.
- Scrolling back to the end of a live log follows again; *Hide lines before / after this* are directly in the line menu; Shift+click selects lines without selecting their text.
- The log view is the page's main landmark; its section titles are labels, and the resizers report their size to screen readers.

## [1.0.1]

- README with screenshots and an overview of what the extension does.

## [1.0.0]


- Side by side: the lines not read from a large file are reported only by the pane of that file (its export and its message), not by every pane.
- Works in Restricted Mode (untrusted folders) and virtual workspaces: logs are shown; decoders and `$ command` streams stay disabled until the folder is trusted. Trusting the folder loads decoders right away.
- **Record Stream to File…** writes every line of a live stream to a file, beyond the line limit; a status bar entry shows the stream and the recording.
- **Export…** asks which lines (visible, selected, all) and in which form (raw, as shown, JSON, optionally redacted). Exports start in the workspace folder for streams, say when the export was redacted, when lines were dropped by the line limit, and report write errors.
- Large local files (above 64 MB) are read as a stream; only the last `maxLines` lines are loaded.
- Merged, side-by-side, rotated, file and stream panels come back after a reload (streams reconnect only after asking).
- Calmer UI: shorter command titles, an Explorer submenu **Logbuch**, Toggle Log View and Reopen as Text in the editor title, commands that need a log hidden without one, settings in a useful order, the Line details view only when `logbuch.details` is `panel`, one notification per configuration error, and watch notifications with **Show** and **Mute**.
- Keybindings only act while a Logbuch editor has the focus; Go to Line or Time is `Ctrl+G` on macOS too (like VS Code's Go to Line).
- Settings that depend on the log can be set per folder; recent streams are only kept in the user settings.
- Use as Default Editor also covers rotated parts (`*.log.*`); decoder paths in `.vscode/logbuch.json` are relative to the workspace folder.
- High-contrast themes: active toggles and selection follow the contrast colours.
- JSON schema: descriptions for all keys; unknown top-level keys are flagged.
- Marketplace: icon, README, this changelog.

## [0.1.0]

- First version: custom editor for `*.log`, `*.txt` and archives, follow, merged and side-by-side logs, live streams, exports and reports, `logbuch.config.json` with JSON schema.
