# @logbuch/core

**The log engine behind Logbuch – without any UI.** Parse log lines in many formats into fields, filter them with a real query language, count facets, name cryptic values and follow live streams. Framework-free TypeScript for the browser and Node.js; ESM and CommonJS, fully typed.

[![npm](https://img.shields.io/npm/v/@logbuch/core.svg)](https://www.npmjs.com/package/@logbuch/core) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/armaxri/logbuch/blob/main/LICENSE) [![CI](https://github.com/armaxri/logbuch/actions/workflows/ci.yml/badge.svg)](https://github.com/armaxri/logbuch/actions/workflows/ci.yml)

Want the complete viewer? That's [`@logbuch/web`](https://www.npmjs.com/package/@logbuch/web) – this package is what it is built on. See it working in the [web app](https://armaxri.github.io/logbuch/).

## Install

```sh
npm install @logbuch/core @logbuch/formats
```

`@logbuch/formats` brings the built-in formats and the default configuration; `@logbuch/core` also works with only your own formats.

## Quick start

```js
import { LogStore, parseQuery } from '@logbuch/core';
import { BUILTIN_FORMATS, withDefaults } from '@logbuch/formats';

const store = new LogStore(withDefaults(), { builtins: BUILTIN_FORMATS });
store.load(text); // JSON Lines, logfmt, syslog, … – mixed in one file is fine

const { view, facets } = store.query({ terms: parseQuery('level:>=warn').terms });
for (const e of view) console.log(e.fields.time, e.fields.level, e.fields.app, e.fields.msg);
// 2026-11-13T09:12:05.062Z WARN store compaction took 812 ms
// 2026-11-13T09:12:06.001Z ERROR api upstream timeout

facets.find((f) => f.field === 'level').values; // [{ value: 'WARN', count: 1, … }, { value: 'ERROR', count: 1, … }, …]
```

## Your own format in a few lines

```js
const store = new LogStore(withDefaults({
  formats: [{
    id: 'pump', name: 'Pump controller', kind: 'regex',
    patterns: [String.raw`^(?<time>\S+ \S+) (?<host>\S+) (?<level>[A-Z]+) \[(?<app>[^\]]+)\] (?<msg>.*)$`],
  }],
  mappings: { '*': { host: { values: { 'pump-3': 'Pump 3 (north)' } } } },
}), { builtins: BUILTIN_FORMATS });

store.load('2026-11-13 09:12:05.045 pump-3 WARN [hydraulics] pressure 4.2 bar above limit');
const [e] = store.query({ terms: parseQuery('host:pump-3').terms }).view;
store.display(e, 'host'); // 'pump-3 · Pump 3 (north)'
```

The configuration is plain JSON – the same file works in the web component, the web app and the VS Code extension.

## What's inside

| | |
| --- | --- |
| **`LogStore`** | Parsing, multi-line entries, a bounded ring buffer for live data (`append`), incremental filtering, facets with counts, context lines, time ranges, collapsed repeats. |
| **Query language** | `parseQuery`: field filters, exclusions, wildcards, regular expressions, comparisons (`status:>=500`, `level:>=warn`, `time:>09:12:30`) and `OR` groups. |
| **Formats** | Regex, JSON (nested objects become dotted fields like `http.status`) and logfmt; `inferFormat` builds a format from unknown lines. |
| **Mappings** | Names, emoji, ranges (`0x300`–`0x3ff` → “Storage”), CSV value tables, transforms such as hex; `registerTransform` adds your own. |
| **Streams** | `webSocketSource`, `eventSourceSource`, `readableStreamSource`, `customSource`, `connectSource`; `LineSplitter` reassembles partial lines. |
| **Analysis** | Message patterns and log comparison, spans with p50/p95, watches (also “expected line missing”), value series (`collectMetrics`), state machines. |
| **Files** | `.gz`, `.zip`, `.tar` decoders, rotated parts (`groupRotated`), `registerDecoder` for your own binary formats. |
| **Time and privacy** | Time zones and formats, clock offsets per source; redaction of IP and e-mail addresses, tokens and your own patterns. |

Everything is exported from the package root with its types.

## Documentation

- [Configuration reference](https://github.com/armaxri/logbuch/blob/main/docs/configuration.md) – formats, mappings, columns, the query language, watches, metrics, state machines
- [Embedding the viewer](https://github.com/armaxri/logbuch/blob/main/docs/embedding.md) – if you want the UI after all

## The Logbuch family

| Package | What |
| --- | --- |
| [`@logbuch/web`](https://www.npmjs.com/package/@logbuch/web) | `<logbuch-viewer>`: the complete log viewer as a framework-free web component. |
| [`@logbuch/core`](https://www.npmjs.com/package/@logbuch/core) | The engine without UI: parsing, filtering, the query language, mappings, streams. |
| [`@logbuch/formats`](https://www.npmjs.com/package/@logbuch/formats) | Built-in formats and the default configuration. |
| [Web app](https://armaxri.github.io/logbuch/) | The viewer in your browser – open, drop or paste a log. |
| [VS Code extension](https://github.com/armaxri/logbuch/releases) | The viewer for `.log` files in VS Code. |

All packages share one version; see the [changelog](https://github.com/armaxri/logbuch/blob/main/CHANGELOG.md). MIT licensed.
