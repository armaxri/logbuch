# Configuration reference

A configuration is a JSON object. In the web component set `viewer.config`; in VS Code use the `logbuch.config` setting or a `logbuch.config.json` in the workspace. User values are merged over the defaults from `@logbuch/formats` (arrays replace, `builtins`, `time` and `mappings` merge).

## Processing pipeline

For every line:

0. **Input** – a host's line filter runs first (`input.filter`, `viewer.inputFilter`), then with `"input": { "terminal": true }` terminal text is cleaned (see below); line records from the host (`{ text, fields, seq }`) are taken apart.
1. **Block** – if a format defines `block`, lines from `start` to `end` are joined first.
2. **Continuation** – a line matching the previous entry's `continuation` regex is attached to it (stack traces).
3. **Match** – formats are tried in order: custom `formats` (config order), then built-ins (catalogue order). The first match wins. Formats switched `off` are skipped.
4. **compose** → **transform** → **composeAfter** → **derive** build the final fields; helper groups (`_name`) are dropped.
5. **Time** is resolved to epoch ms where possible.

Mappings are applied at render time and cached, so switching between `plain` and `emoji` is cheap.

## Canonical fields

Use these names in your regex groups so columns and facets work across formats:

| Field | Meaning |
| --- | --- |
| `time`, `date` | Timestamp (`date` only when the time has no date, e.g. logcat) |
| `level` | TRACE, DEBUG, INFO, NOTICE, WARN, ERROR, FATAL (+ `extraLevels`) |
| `host` | Host, node or CPU |
| `app` | Source: logger, module, component, tag |
| `pid`, `thread` | Process and thread |
| `file`, `line` | Source location – enables jump-to-source |
| `msg` | Message |

Any other group becomes an extra field (shown in the detail panel, usable in facets and columns). `fmt` is set automatically to the format id.

## Top-level keys

| Key | Type | Description |
| --- | --- | --- |
| `formats` | `Format[]` | Custom formats, tried first. |
| `input` | `{ "terminal": true }` | Terminal output (serial consoles, CI logs): ANSI escape sequences are removed (colours, cursor moves, OSC titles; the text of OSC 8 hyperlinks stays), `\r` and backspace are resolved the way a terminal shows them (a progress bar `10%\r100%` becomes `100%`; `ESC [ K` erases), other control characters appear in caret notation (`^G`, `^@`, `^?`). Applied once when lines arrive, so parsing, search, export and copy see the same text; with it, text ends lines only at `\n`. `"filter": "name"` runs a line filter registered with `registerInputFilter(name, (line, { origin }) => text \| null)` on every line before that – wherever it enters: `load`, `appendLines`, opened, dropped and pasted files (also `.gz`, archives, rotated parts). Return the text to keep or `null` to drop the line. A filter set in code (`viewer.inputFilter`) takes precedence; carriage returns reach a filter instead of being dropped. |
| `dedupe` | `"seq"` | For line records with a `seq` (`appendLines([{ seq, text }])`): a record whose `seq` is not greater than the last appended one is ignored – the backlog overlap after a reconnect. Off by default; `clear()` starts again. |
| `builtins` | `{ [id]: "off" \| "plain" \| "emoji" }` | Variant per built-in format. |
| `detectFormat` | boolean | When most lines of a log match no format, one is built from the lines and used at once (default `true`): time, level (also one-letter levels such as `I`/`W`/`E`, mapped to the levels), host, source, thread, file:line and message, with its own columns. It is named after the log (“Detected – gateway.log”, from the `log-name` attribute or the origin; otherwise after its fields, “Detected – time · level · host”), with a number when the name is taken. A banner offers **Edit…** (format studio), **Keep** (save it like a studio format) and **Don’t use**. Also for live streams, once 50 lines are there. Off per viewer with the `no-detect` attribute. In code: `inferFormat(lines)` from `@logbuch/core`. |
| `defaultVariant` | `"off" \| "plain" \| "emoji"` | Variant for formats without an explicit one. Default `emoji`; engineering tools usually read better with `plain` (text badges). |
| `longLines` | `"cut" \| "wrap" \| "scroll"` | How long lines start out: cut off with … (default), wrapped, or scrolled horizontally. The user's choice in *View ▾ › Long lines* is kept in the state and wins. |
| `search` | `{ "mappedText": false }` | Free text also finds the names shown for mapped values – mapping tables, ranges, decoders and `resolveValue` (`Storage` finds the line whose cell reads `0x310 · Storage`), and highlights them in the cell. Default on; `false` searches the raw line only. |
| `extraLevels` | `Level[]` | Additional levels, e.g. `{ "id": "SUCCESS", "after": "INFO", "label": "Success", "color": "#46c37b", "plain": "OK", "emoji": "✅" }`. |
| `mappings` | `{ "*", "plain", "emoji" }` | Global mappings; format mappings win. |
| `defaultFilters` | `{ [field]: { "exclude": string[] } }` | Parsed, but hidden until the user enables them. |
| `facets` | `{ field, label?, search?, hidden? }[]` | Filter lists in the sidebar. An explicit list is **not** exclusive: the generic extras *Origin*, *Span* and *Message patterns* (`origin`, `span`, `pattern`; each shows only when the log has values) are appended to it unless hidden – `{ "field": "pattern", "hidden": true }` leaves one out. |
| `columns` | `Column[]` | Table columns (see below). The table follows the log: columns whose fields no line has (e.g. thread and file:line for Python logging) are left out, and *Format* only shows when the log has more than one format. A column shown through the Columns menu or *Show column* stays (state `shownColumns`). |
| `highlights` | `{ name?, field?, regex, flags?, background }[]` | Row colours: background when a field – or, without `field`, the whole line – matches (first rule wins). Default: `level` `ERROR`/`FATAL` in a faint red. `[]` turns all tints off; *View ▾ › Row colours ▸* lists the rules with their colour and line count and switches them off for one log – all at once (`rowColors: false` in the state) or one by one (`hiddenHighlights: ['field=regex' | 'own:name']`). *New rule…* there adds rules of your own (state `highlights`, tried before the configuration's); like watches they can be copied as JSON or saved to the team configuration. Hovering a row coloured by a rule with a `name` shows that name (*Row colour: Watchdog resets*); unnamed rules – like the built-in one for errors – put no tooltip on their rows, the colour speaks for itself. Selected and marked rows always show the selection colour. |
| `maxLines` | number | Ring buffer size (default 200,000). A file with more lines is not cut silently: a banner says how many lines the log has and how many older ones were dropped, and **Load all n lines** loads it again with a limit large enough for all of them (for this load only; `viewer.loadAllLines()` in code). Live input keeps the ring buffer: the oldest lines are removed and the status bar shows **⚠ dropped n oldest · limit m**; exports say so (`ExportDetail.dropped`, an *Incomplete* line in the notes summary and the page, an optional `#` header line in `.log` exports). While paused, at most `maxLines` held-back lines are kept (the oldest go first, counted in the status bar). |
| `availableFormats` | `string[]` | Only these format ids exist; all others are hidden completely (also via the `formats` attribute). |
| `showFormatSelector` | boolean | Show the format selector in the sidebar (default `true`). |
| `spans` | `{ name, start: {field?, regex}, end: {field?, regex}, key? }[]` | Duration between a start and an end line; the end line gets `span` and `duration` fields. **Span analysis** (⋯ → *Span analysis…*, ⏱ in the *Span* facet, right-click a span value or the Duration column) shows per span count, p50/p95/max/mean, the slowest instances and spans that started without an end line; click one to jump to it (lines hidden by filters are shown in context). By default it uses the **visible lines** – a span counts when its end line (an open span: its start line) passes the filters, the search with *Only matches* and the time range; **All lines** uses every loaded line. The dialog says which lines it used. In code: `viewer.showSpans(name?)`, `store.spanStats({ name?, slowest?, within? })` (`within`: the lines to use, e.g. `store.query(state).view`). |
| `watches` | `{ name, regex, field?, flags?, color?, notify?, threshold?, absentFor? }[]` | Mark, count and report matching lines. `absentFor` (`"30s"`, `"2m"` or ms) turns a watch into a **heartbeat**: during live input it notifies when no matching line arrived for that long (once per silence; the bell controls it, on by default, and hits themselves do not notify), the list shows **⏱** and then **⚠ n s** while it is missing, and the next matching line is marked with a red line *no “heartbeat” for 42 s*. In loaded logs (files, and again after a re-parse such as a configuration change) the times of the lines are used: a matching line more than `absentFor` after the previous matching line gets the same mark, without a notification; silences measured during live input are kept across a re-parse. `logbuch:watch` is dispatched with `absent: true, silentMs`. `notify`: `true` (in the app / VS Code) or `"system"` (also an OS notification); `threshold`: only notify at ≥ n matches per minute. Shown in the sidebar with count, rate per minute, bell, previous/next hit, show-only and edit. Notification cards repeat as ×n; ✕ on a card closes it and snoozes new cards of that watch for 5 minutes (shown in the watch's tooltip), 🔕 turns its notifications off. |
| `views` | `{ name, query?, exclude?, include?, excludeText?, hiddenColumns?, timeZone?, context? }[]` | Saved views shown in **View ▾ → Saved views** (and ⋯ → *Search & filters ▸ Saved views*). |
| `redact` | `{ regex, replace?, flags?, name? }[]` | Redaction for exports, see [Redaction](#redaction). |
| `time` | `{ display?, format?, sourceTimeZone?, year?, gapMs?, offsets? }` | `display`: `source`, `utc`, `local` or an IANA zone. `format`: style of the time column – `logged` (default, as written), `iso` (2026-11-13T09:14:02.072Z), `datetime` (2026-11-13 09:14:02.072), `time` (09:14:02.072), `time-s` (09:14:02), `eu` (13.11.2026 …), `uk` (13/11/2026 …), `us` (11/13/2026 9:14:02.072 AM), `syslog` (Nov 13 …), `clf` (13/Nov/2026:09:14:02 +0000), `epoch`, `epoch-ms`, `start` (since the first line), `previous` (since the line before); switchable in **View ▾ → Time format** and the menu of the time column, saved per log (`timeFormat`); the time zone is in **View ▾ → Time zone**. Right-click a time for the time format, the time zone, the time window and anchors. Press **A** on a line, click the **⚓** that appears at the right edge of a time on hover, or right-click the time and choose *Set time anchor*: the other times show the difference to it – later ones in green (`+2.000s`), earlier ones in red (`-2.000s`; with several anchors a line relates to the anchor before it, lines before the first one to the first) – and a chip *Δ from …* says so (click the anchor number or ✕ on the chip to remove it). A plain click on a time only selects the line. `sourceTimeZone`: zone for timestamps without offset (default `UTC`); an unknown zone name is a configuration error. `year`: year for stamps without one (syslog, klog, logcat; default the current year) – when such a log jumps back by more than half a year (Dec 31 → Jan 1), the following lines get the next year. `offsets`: clock correction per source, see [Clock offsets](#clock-offsets). `gapMs`: lines at least this far apart get a pause marker (⏸ 4.2 s) – default 2000, `0` switches the markers off for everyone; each user can also switch them off in **View ▾ → Mark pauses between lines**. |

### Sharing items from the UI

The sidebar sections **Watches**, **Charts** and **State machines** only appear once there is one (from the configuration or added in the UI) – *＋ Watch, chart or state machine…* at the end of the sidebar adds one – and start folded (their headers show the count) so the filters get the room; click a header to unfold it. Folded sections are saved with the state (`collapsed`). *Show unparsed lines* appears when the log has unparsed lines, and the *Format* list when the log has more than one format. More than two charts and state lanes above the table start folded into one line (*▸ 📈 5 charts · 🚦 2 state machines ⚠ 3 unexpected*); a click shows them, and the choice is saved (`panelsFolded`).

Watches, charts (`metrics`) and state machines created or edited in the UI live in the UI state. To share them, use **Copy as JSON** in their editor or in the right-click menu of the item in the sidebar and paste the definition into the matching list of a configuration. With the attribute `config-save="<file name>"` the viewer also offers **Save to <file name>** and dispatches `logbuch:save-config` with `{ kind, item }` (`kind` is the configuration key: `watches`, `metrics` or `stateMachines`); VS Code sets it and writes the item to `logbuch.config.json` after asking. Views (`logbuch:save-view`) and formats (`logbuch:save-format`, `format: null` with `deleted: id` when a format was deleted) work the same way.

## Format

| Key | Description |
| --- | --- |
| `id`, `name` | Required. |
| `kind` | `regex` (default), `json` or `logfmt`. |
| `patterns` | Regex sources with named groups (regex kind). Several patterns = alternatives. A group whose name starts with `_` is a helper: usable in `compose` and `transform`, never stored as a field (not in the details, not offered in queries) – e.g. `(?<_fn>…)` for a second spelling and `"compose": { "thread": "{_fn}" }`. Top-level alternatives of one pattern may reuse a group name (`(?<thread>\\w+):…\|…\[(?<thread>\\w+)\]`): where the engine does not support that yet, the pattern is split into its alternatives, tried in order. |
| `flags` | Regex flags, e.g. `s` so `.` also matches newlines in blocks. |
| `fields` | json/logfmt: `{ canonical: [candidate keys] }`. |
| `compose` | `{ field: "template {other}" }` – fills only fields that are still missing or empty after matching, so one format with several `patterns` can compose a field for the dialects that do not capture it directly (e.g. `"module": "{moduleDec}"` only where no pattern captured `module`). A template whose placeholders are all empty sets nothing. |
| `composeAfter` | Like `compose`, after `transform`: the templates see the transformed values, e.g. `{ "procpr": "{proc} · {pr}" }` after `proc` and `pr` were padded. |
| `transform` | `{ field: "upper" \| "lower" \| "trim" \| "levelAlias" \| "<registered>" \| { "map": {…} } \| { "hex": {…} } }`, applied in order after `compose`. `hex` rewrites the value itself (so facets, mappings and filters see one form): `{ "hex": { "from": "dec" \| "hex" \| "auto", "pad": 3, "case": "lower" \| "upper", "prefix": "0x" } }` turns `673` into `0x2a1`; `auto` reads values starting with `0x` as hex and others as decimal; values that are no number stay. `{ "pad": { "length": 2, "with": "0", "side": "start" } }` pads (`1` → `01`); `{ "template": "P{value}" }` builds the value from a template – `{value}` is the field's value, `{other}` any other field (already transformed when it comes earlier in `transform`) – and also fills a field the line does not have (`"procpr": { "template": "{proc} · {pr}" }`; nothing is set when all placeholders are empty). A list applies several in order: `"pr": [{ "pad": { "length": 2 } }, { "template": "PR{value}" }]` turns `1` into `PR01`. Add named transforms with `registerTransform(name, (value, fields) => newValue)` (also after the configuration was applied); an unknown name leaves the value as it is. |
| `derive` | `["syslogPri"]`, `["httpStatusLevel"]`; register more with `registerDerive`. |
| `continuation` | Regex for lines that belong to the previous entry. |
| `block` | `{ start, end, maxLines?, join? }` for multi-line entries with explicit markers. |
| `timeZone` | Zone for zone-less timestamps of this format. |
| `variant` | `off`, `plain` or `emoji` (custom formats). |
| `mappings` | `{ "*", "plain", "emoji" }` mapping sets. |
| `samples` | Example lines (docs, tests). |
| `columns` | Own columns for this format (same shape as the global `columns`); used instead of the global ones while it is the only format in the log. |

## Mapping

```json
{ "app": {
    "mode": "append",
    "values": { "0x21": "📡 mqtt", "0x10": { "text": "💾 storage", "mode": "replace" } },
    "patterns": [{ "regex": "^\\[mqtt\\]\\s*", "replace": "📡 " }]
} }
```

- `append`: `0x21 · 📡 mqtt` · `replace`: `📡 mqtt` · `prefix`: `📡 mqtt 0x21`
- Users can override this at runtime: right-click a value, column header or filter entry → **Display** → *Original · alias*, *Alias only*, *Alias + original*, *Original only* (or *As configured*); the ⋯ menu changes it for all columns. The choice is remembered with the UI state (`displayModes`, `displayAll`).
- `patterns` run after `values`, in order; `$1`, `$<name>` and `$&` work.
- `decode`: `hex2dec`, `dec2hex`, `hexAscii`, `bytes`, `durationMs`, `epoch` – used when no `values` entry matches, combined like a value (`0x1F · 31`).
- `valuesFrom`: a CSV (`key,value`) or JSON object file, relative to the config file; inline `values` win.
- `ranges`: names for numeric ranges, used when no `values` entry matches: `[{ "from": "0x300", "to": "0x3ff", "text": "Storage subsystem" }]` (bounds decimal or `0x` hex, inclusive; `mode`, `badge`, `color` as for values).
- A host can name values at runtime with `viewer.resolveValue = (field, value) => name` (asked when the tables have no name) and show renamed values with `viewer.refreshMappings()` – no re-parse.
- Mapped names are for display and search; facets, filters and exports keep the value. A field term matches the raw value, the name alone or the text shown in the cell: for `0x310 · Storage subsystem`, `module:0x310`, `module:Storage*`, `module:"Storage subsystem"` and `module:*subsystem*` all match – the same for tables, ranges, decoders and `resolveValue`. Free text finds the names too (`search.mappedText`).
- Order of precedence: format/variant → format/`*` → global/variant → global/`*`.

## Column

| Key | Description |
| --- | --- |
| `field` | Field to show; also the virtual `time.date` and `time.clock` (see [Virtual fields](#virtual-fields)). |
| `template` | Instead of `field`, e.g. `"{file}:{line}"`. |
| `render` | `text` (default), `badge` (levels), `tag` (format id), `time` (anchors, zones), `location` (clickable → jump to source). |
| `width` | Pixels or CSS track size (`"1fr"`). |
| `mapped` | `false` shows the raw value. |
| `visible` | `false` hides the column initially (still parsed; toggle in the Columns menu). |
| `color`, `align`, `label` | Presentation. |

## Query language

Type into the search box (press **/** or Ctrl/⌘ F; query syntax can be switched off in ⋯ → *Search & filters*). Notes of the parser – *“or” is read as OR*, *No line has a field …* – appear muted below the box, errors in red. The options **Aa** (case), **\b** (whole word) and **.\*** (regex) show while the box is used or when they are on:

| Input | Meaning |
| --- | --- |
| `level:error` | field equals (case-insensitive; mapped text works too: the raw value, the name alone or the whole cell, e.g. `module:mqtt` or `module:"📡 mqtt"` for `0x21 · 📡 mqtt`) |
| `level:error,warn` | any of the values (`msg:"a,b"` in quotes is one value with a comma) |
| `thread:worker-*` | wildcard |
| `file:/client\.c$/` | regex on a field |
| `-module:net`, `NOT module:net` | exclude |
| `-"queue full"`, `NOT "queue full"` | hide lines containing the text |
| `timeout`, `"two words"` | free text – highlighted; **⏷ Only matches** in the search box hides the other lines. Free text that no visible line contains turns the box red (“no match”) |
| `mqtt timeout` | several words: a line matches when it contains **all** of them, in any order (`mqtt keepalive timeout`); each word is highlighted. Quote an exact phrase: `"mqtt timeout"` |
| `09:12:30`, `client.c:46`, `https://x.org/a` | text, not a field: a clock time, a URL and a dotted name that no line has as a field are searched as text |
| `\|= "text"`, `!= "text"`, `\|~ "re"`, `!~ "re"` | Loki-style line filters: keep / hide lines that contain the text or match the regex (always a filter, also outside groups) |
| `/time(out|d out)/` | free regex |
| `durationMs:>200`, `status:>=500`, `value:<0.5` | numeric comparison (`>`, `>=`, `<`, `<=`); lines without a number in the field do not match |
| `level:>=warn` | ordered by the level list (TRACE < DEBUG < INFO < NOTICE < WARN < ERROR < FATAL, plus `extraLevels` where you put them) |
| `time:>09:12:30`, `time:<2026-11-13T09:13` | clock time (in the display time zone; *as logged* compares the written time) or date and time (read in the display zone; `Z` or `+01:00` work too). In a log over several days a clock time means that time on one day – see below |
| `level:error OR status:>=500` | alternatives – terms side by side must all hold, `OR` needs only one side. `or` works too (as in Kibana's KQL); `AND` / `and` may be written but changes nothing |
| `(level:error OR status:>=500) -host:gw-02` | groups; `-( … )` and `NOT ( … )` exclude a whole group |

**Operators and words:** `NOT` (upper case) negates the next term or group, like `-`; `NOT -x` is `x`. Lower-case `or` and `and` are operators between two terms (a hint below the box says so – write `"or"` to search the word); at the start or end of the query they are words. Lower-case `not` is searched as a word, with a hint to write `NOT`. Field names are the fields of the log (in any case: `Status:500`), labels of facets and columns and the aliases `lvl`, `severity`, `message`, `format`, `source`, `module`. `name:value` with a name no line has stays a field filter (with the hint “No line has a field …”), except a dotted name (`client.c:46`, `Main.java:12`), which is searched as text. Hints never stop the query; in code they are in `ParsedQuery.hints`, the separate words in `ParsedQuery.words`, and `querySearch(parsed, searchOptions)` gives the search options for `store.query` (`SearchOptions.words`).

**Filter or highlight?** Free text on its own (`timeout`, `"queue full"`, `/time.?out/`) only highlights – the lines stay, ⏷ *Only matches* hides the others; field terms, `-text` and comparisons filter. Free text inside a group or next to `OR` is part of that condition, so it filters (`timeout OR refused` keeps lines that contain one of them) and is not highlighted. A badge in the search box says what the query does – *highlight*, *filter* or *filter + highlight* – and while the box has the focus a hint below it explains it, naming the free text that acts as a filter.

**Times without a date in logs over several days:** `time:>09:12` then means 09:12 on one day, not every day's 09:12: the day of the selected line, else the start of the time range (zoom), else the first day of the log – taken when the query text is typed, so selecting another line later does not change the filter. The hint below the search box shows the resolved date and time (`time:>09:12 → 2026-11-14 09:12:00`); write a date (`time:>2026-11-13T09:12`) to choose another day. Logs of a single day (or with clock times only) compare the time of day as before. **Ctrl/⌘ G** with a clock time works the same way. In code: `parseQuery(text, fields, { day: '2026-11-14' })`, `ParsedQuery.resolvedTimes`; `queryEffect(parsed)` tells whether a query filters or highlights.

 Quote values that contain spaces, commas or a closing parenthesis (`msg:"f(x)"`). Invalid syntax – an unclosed `(` or quote, `OR` without a term on one side, `NOT` or `|=` without a term after it, `status:>abc`, an unknown level, an impossible date (`time:>2026-02-30`), a broken regex – turns the search box red with the reason below it, and the query is not applied (the table is not silently emptied). Typing `field:>` lists the numbers of that field from smallest to largest, `level:>` the levels in order. **Recent searches** (the last 15, newest first) are kept with the UI state (`recentSearches`), follow you to other logs and are offered below the box: ↓ in the box (or a click into an empty box) lists them, typing filters them by their beginning; the search box menu has them too, with *Forget recent searches*.

Field names are the facet/column field names or their labels without spaces (`module`, `level`, `thread`, `file`, `origin`, `pattern`, …).

## Nested JSON

JSON lines with nested objects or arrays are flattened into **dotted fields**: `{"http":{"status":503},"tags":["a","b"],"err":{"stack":"…"}}` gives `http.status`, `tags.0`, `tags.1` and `err.stack`. Arrays use the index as a path segment (`tags.0`, not `tags[0]`), so every field name works unquoted in the query (`http.status:>=500`, `tags.0:upstream`), in `facets`, `columns`, `metrics` (`"field": "durationMs"`), watches and state machines. Empty objects and arrays become `{}` / `[]`; beyond a depth of 8 or 300 fields per line the rest stays JSON text.

The json format's `fields` mapping works as before and also accepts dotted paths: `"level": ["level", "log.level"]` finds `{"log":{"level":"warn"}}` (ECS) as well as a literal key `"log.level"`. A nested object is no value for a canonical field (the next candidate is tried) – except the message: an object `msg` keeps its JSON text in `msg` and is flattened to `msg.…` too.

The line details show the original structure as a collapsible tree (▸/▾; hover a key for its field name). A message – or any other field – that contains a JSON object or array, alone or after some text (`job received {"order":{…}}`), gets the same tree. In VS Code the **Line details** view shows it too; `logbuch:detail` carries it as `structures: [{ label, value }]`. The `services` example workspace has such logs.

## Virtual fields

| Field | Meaning |
| --- | --- |
| `fmt` | id of the format that matched |
| `origin` | source name when several logs are merged |
| `pattern` | the message with numbers, ids, addresses and times masked – groups similar lines |
| `span`, `duration` | set on the end line of a span |
| `time.date`, `time.clock` | the date (`2026-11-13`; `13.11.2026` with the European time format, `11/13/2026` US …) and the time of day (`09:14:02.072`; `09:14:02` with *Time, seconds*) of the timestamp, in the display time zone – for separate *Date* and *Time* columns (`{ "field": "time.date", "label": "Date" }`), so the date can be hidden for a log of one day. Usable in queries and facets (`time.date:2026-11-13`). |

## Clock offsets

Logs from machines with unsynchronised clocks do not line up when merged. `time.offsets` adds a correction per source (`origin` – the file name for merged files, the pane name in `<logbuch-split>`):

```json
"time": { "offsets": { "worker.log": "-1.8s", "gw-02.log": 250 } }
```

A duration (`-1.8s`, `+250ms`, `2m`, `1h`) or a number of milliseconds. The offset moves the lines of that source in the merged order, the timeline, charts, state lanes, spans and time filters (`time:>…`), and the time column shows the corrected time with a **⇄** marker (the tooltip and the details show the time as logged).

**In the UI:** select a line of one source, then right-click the line of another source that happened at the same moment → **Clock of this source ▸ Align ‹origin› here (−1.8 s)**. In a split view the line selected in another pane is the reference. **Set time offset of ‹origin›…** takes a value, **Reset offset** goes back to the configuration; the status bar lists every offset (click to change it). Offsets set in the UI can be undone and are saved in the state (`timeOffsets`). In code: `viewer.store.setTimeOffset(origin, ms | null)`.

## Redaction

Exports (⋯ → **Export…**: format – lines, the interactive page or the notes summary; lines – visible, selected, whole log, visible lines in the time range, the last *n* minutes of the log, from the selected line on; a header line saying what is missing) can replace sensitive parts before the file is written: tick **Redact IPs, e-mail addresses, tokens** in the Export dialog. Built-in patterns cover IPv4 and IPv6 addresses, e-mail addresses, `Bearer`/`Basic` tokens, JSON web tokens, well-known API keys (`ghp_…`, `AKIA…`, `sk-…`, …) values of keys such as `password=`, `token:` or `api_key=` – also with a prefix (`DB_PASSWORD=`, `refresh_token=`, `AWS_SECRET_ACCESS_KEY=`), quoted with spaces (`password="a b c"`) and `Authorization: Token …` – and passwords in URLs (`postgres://user:secret@db/app`). Times (`09:12:30`) and version numbers are left alone.

```json
"redact": [
  { "regex": "customer=(\\w+)", "replace": "customer=[id]" },
  { "regex": "serial [A-Z0-9]{10}", "flags": "i" }
]
```

Configured rules are added to the built-ins, and with a `redact` list redaction is on by default. In the dialog, *Patterns and preview* shows every rule as `regular expression ⇒ replacement` (editable for this session, *Reset* restores them) and a preview of changed lines. Redaction applies to the exported lines (`.log`, `.tsv`, every string in `.json`), to the notes summary, and to the interactive page – its embedded log, bookmarks, notes, filters and search. In code: `viewer.export(kind, scope, { redact: true | false | rules })`, `viewer.exportPage({ redact })`, `viewer.exportNotes({ redact })`; `@logbuch/core` exports `BUILTIN_REDACTIONS`, `redactText` and `compileRedactions`. `logbuch:export` carries `redacted: true` then.

## Several logs side by side

`<logbuch-split>` holds one `<logbuch-viewer>` per log. Each pane has its own filters and state; time is kept in sync.

```html
<logbuch-split layout="columns"></logbuch-split>
<script>
  const split = document.querySelector('logbuch-split');
  split.addPane('gw-01.log', { text: log1, config });
  split.addPane('live', { source: 'wss://host/stream', config });
</script>
```

| Attribute / method | Meaning |
| --- | --- |
| `layout` | `tabs`, `columns` (default) or `rows` |
| `nosync` | do not move the other panes when a line is selected |
| `theme` | `light` or `dark`, passed on to every pane |
| `addPane(name, { text, source, config, attributes })` | adds a viewer and returns it |
| `removePane(name)`, `names`, `viewer(name)` | manage panes |
| `logbuch:sync` event | `{ time, from }` after the panes were synchronised |

Closing a pane with ✕ in its tab can be undone for ten seconds (**Undo** next to the tabs); `removePane` removes it at once. Viewers and panes whose table is narrower than 760 px start with a compact set of columns – time, level, message and origin – so the message stays readable; choosing columns in **View ▾ → Columns** (or a wider window) shows the others again.

A single viewer offers the same jump through `viewer.revealTime(epochMs)`.

## Notes and sharing

Press **N** (with an active search **n** steps to the next match, so use **⇧ M** or the context menu then) to attach a note to a line; the line is bookmarked as well. Bookmarks and notes are listed in the sidebar and saved with the state (`bookmarks: [{ line, color?, note? }]`). Time anchors are kept the same way by line number (`anchors: [12, 80]`), and so is the time range of timeline, charts and table (`timeRange: { from, to }`, epoch ms).

The UI state (`viewer.getState()`, event `logbuch:state`) is remembered in `localStorage` under `persist-key`; VS Code keeps it per file. Changing `persist-key` (e.g. when another log is opened) saves the state under the old key and restores the one of the new key – or starts without the filters, search and marks of the previous log.

**Export…** offers two formats for handing an investigation on (feature `share`):

- **Interactive page to share (.html)** – `viewer.exportPage({ title?, redact?, bundle? })`. One file with the viewer, the whole log, the configuration and the state (filters, search, bookmarks and notes, marks, watches, charts, time anchors and range, columns). It opens offline in any browser with the line that was selected when it was saved selected and in view; filters, search and the timeline keep working, and the notes listed on top jump to their lines.
- **Notes & bookmarks summary (.md)** – `viewer.exportNotes({ title?, redact? })`. A table plus every bookmarked line with its note, the active filters and the level and watch counts – for tickets, chats and wikis.

Both dispatch `logbuch:export` like `export()` (`format: 'page'` / `'notes'`, `lines` = number of bookmarks) and download unless the event is cancelled. `viewer.showExportDialog('page' | 'notes')` opens the dialog with that format chosen; the *Export…* button of the Bookmarks section opens it with the summary.

The page embeds the Logbuch script. When the viewer is loaded from `logbuch.iife.js` or `logbuch.bundle.js` this happens automatically; with a bundler, set `page-bundle="/path/to/logbuch.iife.js"` (a URL) or pass `{ bundle: scriptText }`.

## Metrics (value charts)

`metrics` turns numbers in log lines into charts on the time axis of the timeline. Every metric gets its own chart; with `by`, one line per value of that field is drawn (e.g. per host), so several values run in parallel.

```json
"metrics": [
  { "name": "temperature", "regex": "temperature=(-?\\d+(?:\\.\\d+)?)", "unit": "°C", "by": "host" },
  { "name": "upload time", "regex": "took (\\d+) ms", "unit": "ms", "by": "host" },
  { "name": "queue depth", "regex": "queue=(\\d+)" },
  { "name": "HTTP 503", "regex": "HTTP 503", "by": "host" }
]
```

| Key | Meaning |
| --- | --- |
| `regex` | The first capture group (or a group named `value`) is the number. Without a group, matching lines are counted per interval. |
| `field` | Field to search, default `msg`; `raw` searches the whole line. |
| `by` | One series per value of this field, e.g. `host` or `origin`. |
| `unit` | Shown in the legend. |
| `chart` | Metrics with the same `chart` name share one chart. |

**One time range for everything:** dragging across the timeline, a chart or a state lane, Ctrl/⌘ + wheel and ＋/－ all set the same range. The timeline zooms in (a small bar at its top shows where the range lies in the whole log), so you can narrow down step by step; charts and lanes show the same range, and the table dims (or hides) the lines outside. Double-click the timeline or a chart, **✕ Show all** or the ✕ of the time chip shows everything again.

**Size and zoom:** charts and state lanes share one area (state lanes first). Automatically it takes at most 30 % of the height and scrolls; a hint at its bottom tells how many charts or lanes are below. Drag its bottom edge to make it larger or smaller (charts grow with it, the table keeps at least 35 % of the height), double-click the edge for the automatic size. Zoom the time axis with Ctrl/⌘ + mouse wheel (pinch on a trackpad), by dragging across a chart or lane, or with ＋/－ in the zoom bar; swipe sideways or Shift + wheel pans, double-click resets. The y-axis scales to the values in view. Zooming does not filter the table – **Filter table to this range** does. In code: `viewer.setZoom({ from, to } | null)`; the area height is kept in the state (`panelsHeight`).

Charts follow the active filters. Hover shows the values of all series at that time, click jumps to the nearest line, and the selected line is marked in every chart. Right-click a line → **Chart a number over time** suggests a chart for each number in the message; a numeric cell offers **Chart … over time**. Charts added in the UI are saved in the state (`metrics`); configured charts can be hidden. In code: `viewer.addMetric(def)`, `viewer.removeMetric(name)`, `viewer.metrics()`.

## Format studio

Open it from **⋯ → Analyse ▸ Format studio…**, from **＋ New format** in the Formats box, with a right-click on an unparsed line (**Create a format from this line…**) or on a line of a custom format (**Edit format … in the studio**). When most lines of a log are not recognised, a hint above the toolbar says how many and offers **Create a format…** (✕ hides it for this log). In code: `viewer.formatStudio(sampleLines?, formatToEdit?)`.

Right-click a custom format in the Formats box for **Edit in studio…** and **Delete format** (the toast offers Undo; `logbuch:save-format` is dispatched with `{ format: null, formats, deleted }`). In VS Code, deleting only affects the open viewer – remove the format from `logbuch.config.json` to delete it for good.

1. Paste sample lines (the studio starts with the selected, unparsed or visible lines).
2. The first line is split into parts; timestamps, levels, `file:line`, bracketed threads and the message are guessed. Click a part to choose a field, **other field** for your own name, **exact text** for fixed text, or **anything**. **msg** takes the rest of the line. ‹ › switches the line used for this.
3. The regular expression is generated and can be edited by hand.
4. The table shows every sample line: fields of lines this format parses, lines taken by other formats (first match wins), and unparsed lines in red. A filter in the query language (`level:error host:gw-02 "text"`) dims the lines it would hide.
5. **Save format** needs a name and a valid regular expression (otherwise it says what is missing) and adds it to the configuration (new formats are tried first) and dispatches `logbuch:save-format` with `{ format, formats }`. VS Code asks whether to write it to `logbuch.config.json`. **Copy JSON** copies the definition.

Formats from the studio normalise levels (`E`, `warning`, `err` …) with `transform: { "level": "levelAlias" }`.

## Files, archives and own storage formats

`viewer.loadFiles(files)` (also used for drag and drop and the example's *Open files*) reads `File` objects or `{ name, data }` with bytes:

- **Compressed and archived:** `.gz`, `.zip` (stored or deflated), `.tar`, `.tar.gz`/`.tgz` – also nested, e.g. a `.gz` inside a `.zip`.
- **Text encodings:** UTF-8 (with or without BOM) and UTF-16 with BOM.
- **Rotated parts** are joined oldest first: `app.log.2.gz`, `app.log.1`, `app.log` → one `app.log`; also `app-2026-11-12.log` style dates. Pass `{ rotated: false }` to keep them apart.
- Several different logs are merged by time, each with its `origin`.

### Own storage formats

A decoder turns bytes into log text. Register it before loading:

```js
import { registerDecoder } from '@logbuch/core'; // or Logbuch.registerDecoder with the IIFE build

registerDecoder({
  id: 'lrec',
  name: 'LREC sensor records',
  test: (name, head) => String.fromCharCode(...head.subarray(0, 4)) === 'LREC', // or by name
  decode: (name, data, ctx) => [{ name: name.replace(/\.lrec$/, '.log'), text: toLines(data).join('\n') }],
});
```

`decode` may return several logs (archives) and may call `ctx.decode(name, bytes)` for nested content, `ctx.inflate(bytes, 'gzip' | 'deflate' | 'deflate-raw')` and `ctx.text(bytes)`. A decoder can emit any format Logbuch parses – JSON lines are the easiest. The complete example is `examples/workspaces/archives/decoders/lrec-decoder.mjs`.

**VS Code:** list decoder modules (ES modules with the decoder as default export) in `logbuch.config.json`; they are loaded in trusted workspaces only, and reloaded when the file changes:

```json
{ "decoders": ["decoders/lrec-decoder.mjs"] }
```

VS Code opens `.log`, `.log.*`, `.gz`, `.zip`, `.tgz` and `.tar` with Logbuch on request (*Open With…*). **Logbuch: Open file(s)…** opens any file, e.g. your own `.lrec`. **Open with rotated parts** (explorer context menu on a `.log`) joins `app.log` with its rotated siblings and follows the current file.

## State machines

`stateMachines` turns log lines into states over time. Every machine is shown as a block of lanes on the time axis of the timeline – one lane per instance (`key`), so several separate machines and several instances of each never mix.

```json
"stateMachines": [
  { "name": "service state", "regex": "state=(\\w+)", "key": "app",
    "transitions": ["RUNNING->DEGRADED", "DEGRADED->RUNNING"] },
  { "name": "uplink", "key": "host",
    "events": [
      { "match": "connected to broker|sync complete", "state": "ONLINE" },
      { "match": "HTTP 503", "state": "DEGRADED" },
      { "match": "peer reset connection", "state": "RECONNECTING" },
      { "match": "timed out", "state": "OFFLINE" }
    ],
    "states": ["ONLINE", "DEGRADED", "RECONNECTING", "OFFLINE"],
    "transitions": ["ONLINE->DEGRADED", "DEGRADED->ONLINE", "ONLINE->RECONNECTING", "RECONNECTING->ONLINE", "RECONNECTING->OFFLINE", "OFFLINE->RECONNECTING"] }
]
```

| Key | Meaning |
| --- | --- |
| `regex` | Group `state` (or the first group) is the new state; a group `key` names the instance. |
| `events` | Alternatively: lines matching `match` switch to `state` (first match wins). |
| `field` | Field to search, default `msg`; `raw` = the whole line. |
| `key` | One instance (lane) per value of this field, e.g. `host`. |
| `states` | Order of the legend; other states are added as they appear. |
| `transitions` | Allowed changes (`A->B`, `*` = any). Others are marked red and counted (**⚠ n unexpected** jumps through them). |
| `colors` | Colour per state; otherwise chosen by name (RUNNING/ONLINE green, DEGRADED amber, RECONNECTING violet, OFFLINE/ERROR red …). |

**In the UI:** right-click a line → **Track as a state** offers “Track ‹key› as a state” when the line contains something like `state=RUNNING`, “New state machine: this line sets a state …” (a rule from this line, you type the state name), or “Add this line to ‹machine›”. **＋ State machine** in the chart bar, **⋯ → Analyse ▸ Add state machine…** and *＋ Watch, chart or state machine…* in the sidebar open the same editor, with a live preview of lanes, states and transitions. ✎ edits (a configured machine is saved as your own copy), ✕ removes (or hides a configured one; **View ▾ → Charts and state lanes ▸ Show hidden state machines** brings it back). Machines made in the UI are saved in the state (`stateMachines`).

Repeating the current state is not a transition. Lanes follow the filters; hover shows state, start, end and duration; click jumps to the line that started the state (or to a nearby transition). **View ▾ → Charts and state lanes** hides or folds the lanes.

## Time range, empty results and value suggestions

- A time range (drag on the timeline, or **Focus table on this range** in the zoom bar) keeps all lines in the table: lines outside are **dimmed**, the edges of the range are marked, and when you scroll away a button leads back: **▼ To the start of the time range** from above, **▲ To the end of the time range** from below. The time chip switches between *others dimmed* and *others hidden*. Charts and state lanes zoom to the range.
- When filters leave no line, the table says why: what hides the lines, and for field filters without an exact match (e.g. `thread:io`) the values that contain the text, a one-click `thread:*io*`, **Clear search** and **Clear all filters**. Timeline, charts and state lanes keep their place (dimmed) so the layout does not jump.
- Filter chips above the table say what is shown when that is clearer: **Origin = a.log** after *Show only this* (also when the field has just two values), **Level ≠ DEBUG** when one value of many is hidden.
- Typing `field:` in the search box lists the values of that field with counts (↑ ↓ Enter or click); the list closes after a choice, on Enter and on Escape.

## Collapse repeats

**View ▾ → Collapse repeated lines (× n)** folds consecutive visible lines with the same message pattern (the `pattern` field: numbers, ids, addresses and times masked) and the same level into their first line, which shows **▸ × n**. Click it to show the run (**▾ × n** folds it again). It works on the filtered view, so hiding other lines can join runs. A folded run that hides lines matching the search shows how many (**▸ × 6 `2 🔍`**), its first line is marked as a match and the search counter adds *+n folded*; Enter in the search box (next match) unfolds the run and selects its first hidden match (⇧ Enter: the last). With **Only matches** every visible line is a hit, so nothing is folded then. The setting is saved in the state (`collapseRepeats`); in code `viewer.setCollapseRepeats(true)`, in the core `store.query({ collapseRepeats: true, expanded })` with `result.repeats`.

## Context menus

Logbuch shows its own context menu everywhere inside `<logbuch-viewer>` and `<logbuch-split>`; the browser's menu (and VS Code's webview menu) never opens. **Shift+F10** or the menu key opens the menu of the focused element (in the table: of the selected line), long press does the same on touch screens. Menus stay open while live lines arrive, removals end in their own section at the bottom and show **Undo**.

| Area | Menu |
| --- | --- |
| Text fields (search box, facet filter, dialog fields) | Cut, Copy, Paste (disabled where the browser does not let pages read the clipboard – use Ctrl/⌘ V), Select all. The search box adds Clear search, Recent searches, Only matches, Match case, Whole word, Regular expression, Query syntax on/off and **Query syntax help…**; a facet filter adds *Clear this filter field*. |
| Toolbar | ☰: sidebar (show, side, width, unparsed lines, collapse sections); ✖ errors ⚠ warnings: next/previous error or warning, *Only errors and warnings*; ● Live: pause/resume; Follow: follow, top, pause; View ▾: the same menu as the button; elsewhere: the ⋯ menu. |
| Filter chips | Remove this filter, *Edit in the sidebar* and Invert (facet values), dimmed/hidden and zoom (time range), context lines, *Search for this text instead* (hidden text); Clear filters, Reset to defaults, Save as view. |
| Timeline | Jump to the first line here, Focus this time slice, Zoom in here / out, Show everything, dim or hide lines outside the time range, Show timeline. |
| Charts (header and canvas) | Jump to the nearest line, zoom, Edit, Copy as JSON, Save to file, Add chart, Show hidden charts, Show charts, Remove / Hide. |
| State lanes | Jump to where this state began, Next unexpected transition, zoom, Edit, Copy as JSON, Add, Show hidden, Remove / Hide. |
| Zoom bar, charts area, its resize handle | Zoom, add or show charts and state machines, show timeline, automatic height. |
| Table | A line: the clicked value (Filter by / Exclude, *More for this value* ▸), the message (show only / hide similar messages), selected text (copy, search, *More* ▸), a time (time anchor, time format, time zone, time window), the line (Copy, *Copy as* ▸, *Export N selected lines…*, Bookmark, note, Hide lines before / after this, *More for this line* ▸: charts, states, time anchor, clock) and always *Log*: Show this line in context, Clear filters, *Export / save* ▸ (dialog, whole log, visible lines, selected lines, interactive page, notes summary), **Clear n lines before this** (undo – e.g. to start over on a live stream), Clear log (undo); header: columns; blank area and *No line matches*: Open log files…, clear search or filters, go to end, select all, and the ⋯ menu as the submenu *More actions (⋯)*. |
| Watches (sidebar and status bar) | Next / previous hit, Show only these lines, Notifications on/off, Edit, Copy as JSON, Save to file, Add watch, Show hidden watches, Remove / Hide. Hidden watches: Show again. Section header: Add watch, Show hidden watches, all notifications off, collapse. |
| Charts and state machines (sidebar) | Show again (hidden), Edit, Copy as JSON, Save to file, Add, Show hidden, show/hide all, Remove / Hide. |
| Bookmarks | Go to line, Add/Edit note, Colour, Copy line / note, Export notes and bookmarks…, Remove note, Remove bookmark, Clear bookmarks and notes. Header: next / previous, export, collapse, clear. |
| Facets | Value: Show only this, Exclude, Search, Copy value / name, Display, Watch this value, Chart (numbers), Include all / none, Invert, Collapse section, Clear all filters. Header: Include all / none, Invert, Display, collapse. |
| Formats | Variant (off, plain, emoji), only / exclude this format, edit in studio, delete (custom formats); the box: New format, Create a format from unparsed lines. |
| Line details | Field: the value actions of a cell plus *Copy field name* and *Show column*; JSON tree: Copy path, Copy subtree as JSON / Copy value, filter by the field, Expand all below, Collapse; note: Edit, Copy, Remove; header and raw text: copy raw line or JSON, Show in the table, note, bookmark, open source, collapse, default height, hide. Selected text adds search / hide / watch / mark it. |
| Status bar | Watch: its watch menu; clock offset: Set / Reset offset; elsewhere: pause, follow, details panel, clear anchors, copy status text. |
| Banners, notification cards, toast | Their buttons as items (Create a format, Load all lines, Hide this hint), Copy text; card: Show this line, Show only these lines, Edit watch, Turn notifications off, Close; toast: Undo, Dismiss. |
| Dialogs | Only text fields (cut, copy, paste) and – in compare and span results – Open and Copy row; nothing acts behind the dialog. |
| Split view | Tab or pane header: Show, Move left / right (up / down when stacked), Close pane (Undo), layout, Sync time; bar: layout, Sync time, undo close. Inside a pane the viewer's menus apply. |

Hosts without file inputs cancel `logbuch:pick-files` (*Open log files…*) and open files themselves, as VS Code does.

## Undo, dialogs and keyboard

- **Undo instead of surprises:** removing lines (**Clear n lines before this** and **Clear log** in the line menu's *Log* group, **Remove lines ▸** in the ⋯ menu), removing or hiding a watch, chart or state machine, **Clear bookmarks and notes**, **Clear filters** / **Reset filters to defaults**, **M** on a line with a note (which removes the note), **Time window around this line** and **Show in context** (which clears filters and names the filter that hid the line) show a message with **Undo** for ten seconds (also Ctrl/⌘+Z). Removed lines come back with their bookmarks and notes; lines that arrived in the meantime stay after them.
- **Dialogs keep your input:** a click next to a dialog closes it only when nothing was changed; otherwise it stays open and says so. Esc asks for a second press when there are changes; **Cancel** and ✕ always close. Enter in a single-line field saves (charts, state machines, watches). After a dialog the keyboard works on the table again.
- **Menus by keyboard:** **Shift+F10** or the menu key opens the context menu of the focused element (search box, sidebar button, bookmark, tab of the split view …; in the table the selected line); while a menu is open, ↑ ↓ move inside it, → opens a submenu (submenus can contain submenus, e.g. *More actions (⋯) ▸ Remove lines ▸*), ← goes back one level, Enter or Space runs the item and Esc closes it. The ⋯ menu is grouped: *Pause* (live), **Export…**, *Copy & quick export ▸*, *Go to ▸*, *Search & filters ▸*, *Analyse ▸*, *View ▸*, *Remove lines ▸*, *Keyboard shortcuts*; *Clear bookmarks / time anchors / colour marks* appear only while there are some, and *Span analysis…* only when the log has spans. Buttons and checkboxes in the sidebar work with Enter and Space and keep the keyboard focus while live lines update the lists; bookmarks can be focused with Tab and opened with Enter.
- **Separators:** drag to resize, double-click for the default size – sidebar width, details height, charts area (automatic) and column edges in the header. From the keyboard: Tab to a separator, ← → / ↑ ↓ resize (⇧: larger steps), Home restores the default; columns move and resize with the column menu (*Move and size ▸ Move left / right, Wider, Narrower, Width…*), also from **View ▾ → Columns ▸ Move and size**.
- **Comparing logs:** **⋯ → Analyse ▸ Compare with another log…** reads the file like opening one (`.gz`, `.zip`, `.tar`, UTF-16, rotated parts). The result groups lines into patterns and counts them A → B: *new* / *gone* occur in only one log, *more* / *fewer* at least twice / at most half as often in B, *same* less than a factor of 2 apart. **⋯ → Analyse ▸ Compare results** opens the last comparison again.
- **Jumping:** **E** / **⇧E** selects the next / previous visible error (ERROR and worse), **W** / **⇧W** the next / previous warning, **H** / **⇧H** the next / previous hit of the current watch (the one whose ‹ › or row you used last in the Watches list – underlined –, otherwise the watch of the selected line). **Ctrl/⌘ G** (**View ▾ → Go to line or time…**) takes a line number (`1200`), a jump from the selected line (`+30s`, `-5m`, `+1h`) or a time – `09:12:30` (first line at or after that clock time; in a log over several days on the day of the selected line) or `2026-11-13T09:13` – in the display time zone; a line hidden by filters is shown in context (undoable). **Home** / **g** go to the top and select the first line, **End** / **⇧ G** to the end (follow), **/** focuses the search, **n** / **⇧ N** step through matches while searching, and Enter in the search box continues from the selected line. The **✖ ⚠** button in the toolbar shows the errors and warnings in view and jumps to them. All keys are listed under **?**. In code: `viewer.goTo(text)`, `viewer.jumpLevel('error' | 'warn', 1 | -1)`.
- **Ctrl/⌘ F** focuses the search box also when nothing in the page has the focus yet (e.g. right after loading).
- **Live data and the mouse:** while the mouse button is held in the table or text is selected there, new lines do not scroll the table, so clicks, double-clicks and copying text work while lines arrive. Clicking a line stops following (**Follow**, End or **↓ n new lines** resumes). While Follow is off, the line at the top of the table stays in place when the line limit (`maxLines`) drops older lines.

## Badge look

Level (and other `badge`/`tag`) cells can be shown with or without a coloured background:

| `badgeStyle` | Look |
| --- | --- |
| `auto` (default) | an emoji alone, without box; a text badge such as `ERR` in its coloured box |
| `plain` | only the emoji or text (text in the level colour), never a background |
| `outline` | coloured border |
| `filled` | coloured box |

Set it for everything with the top-level `"badgeStyle"`, per column with `"badgeStyle"` in a column definition, or in the UI: right-click the column header → **Badge background** (saved per column in the state).

## One format for a whole log

A log usually has one format, even if some lines carry fewer fields or span several lines. Put all variants into the same format: `patterns` are tried in order, fields a line does not have stay empty, and a `block` (start/end markers) turns multi-line records such as state dumps into one entry that the same `patterns` parse. Lines no pattern matches are shown as unparsed. The `custom-format` example uses one format `gateway` for normal lines and `DUMP BEGIN … DUMP END` blocks.

Watches, charts and state machines can come from the configuration file or be added in the UI. ✕ removes your own ones; ones from the configuration are hidden (they stay in the file), stay listed crossed out and come back with 👁 or **View ▾ → Charts and state lanes ▸ Show hidden …** (watches: the menu of the Watches section).

Live example data (dev server, in-page simulation, VS Code live writer) always uses the current time, so the time axis is not stretched by older example files; the start link of `npm run dev` therefore shows live data only.

## Example: controller logs in three dialects

One format for three dialects of an embedded controller log: an optional shell prompt, the module id in hex (`0x2a1`) or as `major.minor` in decimal (`673.75`, `673` = `0x2a1`), severity as a letter, a number or a word, day-first or ISO dates, and a trailing hash. `compose` fills `module` / `event` / `time` only for the dialects that did not capture them; `hex` brings every module id to one form (lower case, three digits), so one facet entry, mapping key and filter covers all three.

```json
{
  "maxLines": 200000,
  "extraLevels": [{ "id": "SUCCESS", "after": "INFO", "label": "Success", "plain": "OK" }],
  "formats": [{
    "id": "ctl", "name": "Controller log",
    "patterns": [
      "^(?:rtos> )*(?<state>[CDIU]) (?<level>[EISW]) (?<host>N\\d+) (?<module>0x[0-9a-f]+) (?<event>0x[0-9a-f]+) (?<d>\\d{2})\\.(?<mo>\\d{2})\\.(?<y>\\d{4}) (?<clock>[\\d:.]+) # (?<task>T\\d+) (?<thread>\\S+?)(?: (?<file>\\S+\\.(?:c|cpp|h)) Line (?<line>\\d+))?: (?<msg>.*)$",
      "^(?:rtos> )*~~~~\\d+\\|(?<moduleDec>\\d+)\\.(?<eventDec>\\d+)~(?<time>[^~]+)~~S(?<level>\\d) (?<host>N\\d+) C\\d+ (?<task>T\\d+) (?<thread>\\S+?)(?: (?<file>\\S+\\.(?:c|cpp|h)) Line (?<line>\\d+))?: (?<msg>.*?)~[0-9a-f]{64}$",
      "^(?:rtos> )*(?<moduleDec>\\d+)\\.(?<eventDec>\\d+)~(?<time>[^~]+)~(?<level>Success|Information|Warning|Error)~~S\\d (?<host>N\\d+) C\\d+ (?<task>T\\d+) (?<thread>\\S+?)(?: (?<file>\\S+\\.(?:c|cpp|h)) Line (?<line>\\d+))?: (?<msg>.*)$"
    ],
    "compose": { "time": "{y}-{mo}-{d}T{clock}", "module": "{moduleDec}", "event": "{eventDec}" },
    "transform": {
      "module": { "hex": { "from": "auto", "pad": 3, "case": "lower", "prefix": "0x" } },
      "event": { "hex": { "from": "auto", "pad": 5, "case": "lower", "prefix": "0x" } },
      "level": { "map": { "0": "SUCCESS", "1": "INFO", "2": "WARN", "3": "ERROR", "S": "SUCCESS", "I": "INFO", "W": "WARN", "E": "ERROR",
                          "Success": "SUCCESS", "Information": "INFO", "Warning": "WARN", "Error": "ERROR" } }
    }
  }],
  "input": { "terminal": true },
  "dedupe": "seq",
  "mappings": { "*": { "module": { "values": { "0x2a1": "Network worker" }, "ranges": [{ "from": "0x300", "to": "0x3ff", "text": "Storage subsystem" }] } } },
  "facets": [{ "field": "level" }, { "field": "host", "label": "CPU" }, { "field": "task" }, { "field": "module", "label": "Module", "search": true }],
  "columns": [{ "field": "level", "render": "badge" }, { "field": "module" }, { "field": "time", "render": "time" }, { "field": "seq", "align": "right" }, { "field": "msg", "width": "1fr" }]
}
```

The [core tests](../packages/core/test/embedding.test.ts) parse all three dialects with this format.
