# @logbuch/web

<logbuch-viewer> web component: a configurable log viewer for any web app.

See the [main README](../../README.md), [Embedding the viewer](../../docs/embedding.md) (attributes, events, API) and the [configuration reference](../../docs/configuration.md).

## Host API for live streams

| API | What |
| --- | --- |
| `viewer.connect(source)` | Status goes `connecting` → `open` (a source that never reports a state counts as open) → `closed` / `error` (`logbuch:status`). A lost connection that comes back leaves a marker row before the next line. |
| `viewer.paused` / `viewer.setPaused(on)` | Pause state; held-back lines are bounded by `maxLines` (the oldest go first). Event `logbuch:pause` `{ paused, held }`. |
| `viewer.live` | `true` while a source is connected or lines arrived through `appendLines`. |
| `viewer.showExportDialog()` / `viewer.showReportDialog()` | Export and report dialogs (also in the ⋯ menu, without pausing). The export dialog names dropped and held-back lines and offers scopes by time. |
| `viewer.export(kind, scope, options)` | `ExportDetail` carries `dropped`, `held`, `heldBack`, `from`, `to`, `snapshotAt`. |
| `viewer.showShortcuts()` | The keyboard shortcut list. |

The viewer shows its own live state (● Live pill, Pause, *↓ n new lines*, Export); a host does not need to duplicate them.
