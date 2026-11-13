# Configuration reference

A configuration is a JSON object. In the web component set `viewer.config`; in VS Code use the `logbuch.config` setting or a `logbuch.config.json` in the workspace. User values are merged over the defaults from `@logbuch/formats` (arrays replace, `builtins`, `time` and `mappings` merge).

## Processing pipeline

For every line:

1. **Block** – if a format defines `block`, lines from `start` to `end` are joined first.
2. **Continuation** – a line matching the previous entry's `continuation` regex is attached to it (stack traces).
3. **Match** – formats are tried in order: custom `formats` (config order), then built-ins (catalogue order). The first match wins. Formats switched `off` are skipped.
4. **compose** → **transform** → **derive** build the final fields.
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
| `builtins` | `{ [id]: "off" \| "plain" \| "emoji" }` | Variant per built-in format. |
| `defaultVariant` | `"off" \| "plain" \| "emoji"` | Variant for formats without an explicit one. Default `emoji`. |
| `extraLevels` | `Level[]` | Additional levels, e.g. `{ "id": "SUCCESS", "after": "INFO", "label": "Success", "color": "#46c37b", "plain": "OK", "emoji": "✅" }`. |
| `mappings` | `{ "*", "plain", "emoji" }` | Global mappings; format mappings win. |
| `defaultFilters` | `{ [field]: { "exclude": string[] } }` | Parsed, but hidden until the user enables them. |
| `facets` | `{ field, label?, search? }[]` | Filter lists in the sidebar. |
| `columns` | `Column[]` | Table columns (see below). |
| `highlights` | `{ field, regex, flags?, background }[]` | Row background when a field matches. |
| `maxLines` | number | Ring buffer size (default 200,000). |
| `time` | `{ display?, sourceTimeZone?, year? }` | `display`: `source`, `utc`, `local` or an IANA zone. `sourceTimeZone`: zone for timestamps without offset (default `UTC`). |

## Format

| Key | Description |
| --- | --- |
| `id`, `name` | Required. |
| `kind` | `regex` (default), `json` or `logfmt`. |
| `patterns` | Regex sources with named groups (regex kind). Several patterns = alternatives. |
| `flags` | Regex flags, e.g. `s` so `.` also matches newlines in blocks. |
| `fields` | json/logfmt: `{ canonical: [candidate keys] }`. |
| `compose` | `{ field: "template {other}" }` – fills empty fields. |
| `transform` | `{ field: "upper" \| "lower" \| "trim" \| "levelAlias" \| { "map": {…} } }`. |
| `derive` | `["syslogPri"]`, `["httpStatusLevel"]`; register more with `registerDerive`. |
| `continuation` | Regex for lines that belong to the previous entry. |
| `block` | `{ start, end, maxLines?, join? }` for multi-line entries with explicit markers. |
| `timeZone` | Zone for zone-less timestamps of this format. |
| `variant` | `off`, `plain` or `emoji` (custom formats). |
| `mappings` | `{ "*", "plain", "emoji" }` mapping sets. |
| `samples` | Example lines (docs, tests). |

## Mapping

```json
{ "app": {
    "mode": "append",
    "values": { "0x21": "📡 mqtt", "0x10": { "text": "💾 storage", "mode": "replace" } },
    "patterns": [{ "regex": "^\\[mqtt\\]\\s*", "replace": "📡 " }]
} }
```

- `append`: `0x21 · 📡 mqtt` · `replace`: `📡 mqtt` · `prefix`: `📡 mqtt 0x21`
- `patterns` run after `values`, in order; `$1`, `$<name>` and `$&` work.
- Order of precedence: format/variant → format/`*` → global/variant → global/`*`.

## Column

| Key | Description |
| --- | --- |
| `field` | Field to show. |
| `template` | Instead of `field`, e.g. `"{file}:{line}"`. |
| `render` | `text` (default), `badge` (levels), `tag` (format id), `time` (anchors, zones), `location` (clickable → jump to source). |
| `width` | Pixels or CSS track size (`"1fr"`). |
| `mapped` | `false` shows the raw value. |
| `visible` | `false` hides the column initially (still parsed; toggle in the Columns menu). |
| `color`, `align`, `label` | Presentation. |
