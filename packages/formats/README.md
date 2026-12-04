# @logbuch/formats

**Ready-made log formats for [Logbuch](https://github.com/armaxri/logbuch).** Recognises the logs you actually have – JSON Lines (pino, bunyan, zap, …), logfmt (Go, Loki, Heroku), syslog (RFC 5424 and 3164), Apache/Nginx access logs, JVM (Log4j, Logback, Spring Boot), Python `logging`, Rust (`tracing`, `env_logger`), Kubernetes klog and Android logcat – and maps all of them onto the same fields: `time`, `level`, `host`, `app`, `pid`, `thread`, `file`, `line`, `msg`.

[![npm](https://img.shields.io/npm/v/@logbuch/formats.svg)](https://www.npmjs.com/package/@logbuch/formats) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/armaxri/logbuch/blob/main/LICENSE) [![CI](https://github.com/armaxri/logbuch/actions/workflows/ci.yml/badge.svg)](https://github.com/armaxri/logbuch/actions/workflows/ci.yml)

So one query works across all of them: `level:>=warn app:api` finds the same thing in a JSON log and in syslog.

## Install

```sh
npm install @logbuch/core @logbuch/formats
```

(`@logbuch/web` already contains both.)

## Use

```js
import { LogStore } from '@logbuch/core';
import { BUILTIN_FORMATS, DEFAULT_CONFIG, withDefaults } from '@logbuch/formats';

const store = new LogStore(withDefaults(myConfig), { builtins: BUILTIN_FORMATS });
store.load(text);
```

| Export | What |
| --- | --- |
| `BUILTIN_FORMATS` | The format definitions in matching order (after your own formats), each with sample lines. |
| `DEFAULT_CONFIG` | Default facets, columns, highlights, time settings and readable mappings (`took 812 ms` → `took ⏱️ 812 ms`). |
| `withDefaults(config)` | Your configuration merged over the defaults: arrays (formats, columns, facets) replace them, objects (builtins, mappings, time) are merged. |

Switch single formats off or choose their look in the configuration: `{ "builtins": { "logcat": "off", "generic": "plain" } }`. Lines in no known format get a format detected from the lines.

The definitions are plain JSON objects – read them as examples for your own formats in the [configuration reference](https://github.com/armaxri/logbuch/blob/main/docs/configuration.md#format).

## The Logbuch family

| Package | What |
| --- | --- |
| [`@logbuch/web`](https://www.npmjs.com/package/@logbuch/web) | `<logbuch-viewer>`: the complete log viewer as a framework-free web component. |
| [`@logbuch/core`](https://www.npmjs.com/package/@logbuch/core) | The engine without UI: parsing, filtering, the query language, mappings, streams. |
| [`@logbuch/formats`](https://www.npmjs.com/package/@logbuch/formats) | Built-in formats and the default configuration. |
| [Web app](https://armaxri.github.io/logbuch/) | The viewer in your browser – open, drop or paste a log. |
| [VS Code extension](https://github.com/armaxri/logbuch/releases) | The viewer for `.log` files in VS Code. |

All packages share one version; see the [changelog](https://github.com/armaxri/logbuch/blob/main/CHANGELOG.md). MIT licensed.
