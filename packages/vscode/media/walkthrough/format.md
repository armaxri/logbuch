# Add your own format

Logbuch recognises JSON Lines, logfmt, syslog, access logs, logcat and many more. For an unknown log it builds a format from the lines and offers to keep it.

Your own formats, columns, mappings, saved views, watches and charts live in `logbuch.config.json` in the workspace folder. The file has completion and hover help:

```json
{
  "formats": [
    { "id": "myapp", "name": "My app", "patterns": ["^(?<time>\\S+) (?<level>\\w+) (?<msg>.*)$"] }
  ]
}
```

In a log, **Format Studio…** builds a format from example lines.
