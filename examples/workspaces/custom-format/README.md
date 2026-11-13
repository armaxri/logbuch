# Custom format

`logbuch.config.json` defines a team-specific format:

- single-letter levels mapped to names, plus an extra `SUCCESS` level
- module IDs mapped to names (plain) or names with emoji
- a `verbosity` field that is parsed but hidden (column `visible: false`, toggle it in *Columns*)
- `DEBUG` hidden by default (`defaultFilters`)
- multi-line `DUMP BEGIN … DUMP END` blocks
- click a location such as `src/mqtt/client.c:42` to jump to the source in `src/`
