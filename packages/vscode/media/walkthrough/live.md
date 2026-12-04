# Follow and record streams

- Files are **followed** while they grow (setting `logbuch.follow`).
- **Logbuch: Connect to Stream…** accepts `wss://…` (WebSocket), `https://…` (Server-Sent Events), `host:port` (TCP) or `$ command` (trusted workspaces only).
- Logbuch keeps the newest `maxLines` lines (default 200,000). **Record Stream to File…** (the record button in the editor title) writes every new line to a file, without that limit. Click the status bar entry to stop.
