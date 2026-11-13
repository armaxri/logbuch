# ⚓ Logbuch

A configurable log viewer – as a TypeScript library, a framework-free web component and a VS Code extension.

- **Useful out of the box:** 11 built-in formats (JSON Lines, logfmt, syslog RFC 5424/3164, Apache/Nginx access logs, JVM, Python, Rust, klog, logcat, generic), each in a *plain* and an *emoji* variant, each can be switched off.
- **Your formats first:** add regex/JSON/logfmt formats in a JSON config. Custom formats are tried before the built-ins; the first match wins.
- **Mappings configured up front:** turn IDs into readable names or emoji (`0x21` → `0x21 · 📡 mqtt`), rewrite messages with regex, add your own levels.
- **Filters that scale:** facets with live counts, search with case / whole word / regex, “matches only”, time anchors with relative times, hidden-by-default values, ring buffer.
- **Live data:** WebSocket, Server-Sent Events, `ReadableStream` or your own transport; partial lines are reassembled; updates are batched (10,000 lines/s stays smooth).
- **Time zones:** shows times as logged, in UTC, local time or any IANA zone; understands ISO 8601, syslog, CLF, logcat, klog, epoch and more.

> Status: early (0.1). APIs may still change.

## Packages

| Package | What it is |
| --- | --- |
| [`@logbuch/core`](packages/core) | Engine without DOM: config, matching, transforms, store, query, time, streams. Works in browsers, workers and Node. |
| [`@logbuch/formats`](packages/formats) | Built-in format presets and default columns/facets. |
| [`@logbuch/web`](packages/web) | `<logbuch-viewer>` web component; also shipped as a single IIFE file. |
| [`logbuch-vscode`](packages/vscode) | VS Code custom editor for `*.log` files with tail and jump-to-source. |

## Quick start (web)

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

Bring your own transport:

```js
import { customSource } from '@logbuch/web';

viewer.connect(customSource((sink) => {
  const off = myBus.on('log', (text) => sink.text(text)); // partial lines are buffered
  return () => off();
}));
```

Events: `logbuch:select`, `logbuch:open-source` (`{ file, line }`), `logbuch:config-change`, `logbuch:status`.

## Quick start (VS Code)

Build the extension (`pnpm package:vscode`) and install the `.vsix`. Open a `.log` file with **Open With… → Logbuch**, or run **Logbuch: Use Logbuch as default editor for .log files**. Configuration comes from the `logbuch.config` setting plus `logbuch.config.json` (or `.vscode/logbuch.json`) in the workspace, with autocomplete from the bundled JSON schema.

## Configuration

See [docs/configuration.md](docs/configuration.md). A minimal custom format:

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

Keep organisation-specific configs in the projects that use them – not in this repository.

## Development

```bash
pnpm install
pnpm test          # vitest
pnpm typecheck
pnpm build
pnpm package:vscode
```

Then open `examples/basic/index.html`. `examples/python-websocket` contains a tiny tail-over-WebSocket server. `docs/prototype.html` is the original clickable prototype.

## License

[MIT](LICENSE)
