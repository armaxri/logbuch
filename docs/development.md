# Development

```bash
pnpm install            # once (npm works for the run commands below)

npm run dev             # web: watch build + live reload + fake live sources
npm run vscode          # VS Code: Extension Development Host with the example workspaces
npm test                # vitest
npm run typecheck
npm run check:a11y      # accessibility check in headless Chrome (after a build)
npm run site            # the web app (GitHub Pages) into site/; -- --serve: rebuild and serve on :5174
npm run screenshots     # README screenshots into docs/images/ (after a build and npm run site)
npm run build
npm run package:vscode  # .vsix in packages/vscode
```

Releases are described in [releasing.md](releasing.md).

## Pull request previews

Every open pull request from this repository (not from forks) is built next to the web app on GitHub Pages: **https://armaxri.github.io/logbuch/pr/<number>/**, all of them listed at [/logbuch/pr/](https://armaxri.github.io/logbuch/pr/). The workflow `.github/workflows/pages.yml` runs on every push to `main`, and on `main` whenever a pull request is opened, pushed to, reopened or closed (`.github/workflows/pr-preview.yml` starts it; the `github-pages` environment only takes runs of `main`); it builds `main` and the ten most recently updated open pull requests (`scripts/pr-previews.mjs`) and deploys them together, then comments the link on the pull request (one comment, updated on each push). A pull request that does not build gets a page saying so. Previews disappear with the next deployment after the pull request is closed or merged.

A preview (`npm run site -- --preview <n> --label "…" --url <pr>`) shows a bar with the pull request and commit, marks its tab title with `PR #n`, keeps its own browser storage – recent logs (IndexedDB `logbuch-app-pr-<n>`), settings and the viewer's remembered state (`logbuch:pr-<n>:…`) – and registers no service worker, so testing a pull request never changes the data of the app itself. (Pull requests branched before this existed build without the bar and share the app's storage.)

The build job runs pull request code with read-only permissions and without the actions cache; deploying and commenting are separate jobs that run no pull request code.

## `npm run dev`

Builds `@logbuch/web` in watch mode, serves everything on <http://localhost:5173> and **opens the app in your browser** with the custom example log and a live fake stream already running (`--no-open` to skip). Pages reload on every change; build errors and runtime errors are shown on the page.

The console lists more ready-made links, e.g. two logs merged by time, all built-in formats, 1,000 lines/s live, or a 100,000-line stress test. The basic example understands these URL parameters:

| Parameter | Example |
| --- | --- |
| `log` | `custom-format/gateway.log`, several merged: `custom-format/merge/gw-01.log,merge/gw-02.log` |
| `source` | `ws-lines`, `ws-chunks` (random chunking), `sse`, `stream`, `sim` |
| `kind`, `rate` | `gateway` / `mixed` / any built-in format id; lines per second |
| `big` | number of generated lines |

Fake sources on the same port: `ws://localhost:5173/fake/ws?kind=mixed&rate=100&mode=lines|chunks`, `/fake/sse`, `/fake/stream`, `/fake/kinds`. `PORT=5180 npm run dev` changes the port.

## `npm run vscode`

Builds the extension in watch mode and opens an Extension Development Host:

```bash
npm run vscode                    # all example workspaces (multi-root)
npm run vscode -- custom-format   # one workspace, or any folder path
npm run vscode -- --no-live       # without the live writer
VSCODE_BIN=code-insiders npm run vscode
```

While it runs, `examples/workspaces/live-tail/live.log` grows by about ten lines per second, so you can watch the tail. After code changes run **Developer: Reload Window** in the host. Alternatively press **F5** in this repository (“Run Logbuch extension”).

## Example workspaces

| Workspace | Shows |
| --- | --- |
| `custom-format` | Team-specific format: mapped module IDs, extra `SUCCESS` level, hidden verbosity column, `DEBUG` hidden by default, multi-line `DUMP` blocks, jump to source into `src/`. |
| `builtin-formats` | One log per built-in format plus `mixed.log`; no configuration. |
| `live-tail` | A file that grows while `npm run vscode` runs; times shown in local time. |
| `archives` | Compressed and archived logs: rotated `app.log`, `app.log.1`, `app.log.2.gz`, a `.zip` with logs of two hosts, a `.tar.gz`, and an own binary storage format (`*.lrec`) read by a decoder from `decoders/` with a value chart. |
| `services` | Nested JSON from an api and a worker: dotted fields, JSON in messages, spans with open requests, repeated lines, a missing heartbeat, and a worker clock that runs 1.8 s ahead. |

`npm run samples` regenerates the prepared logs (deterministic). `docs/prototype.html` is the original clickable prototype.

## `npm run check:a11y`

Vitest runs without a DOM, so accessibility is checked by `scripts/check-a11y.mjs` in a real browser – without Playwright or a DOM library: it serves the repository on a free port, starts Chrome/Chromium headless through the DevTools protocol (Node 22's built-in `WebSocket`) and checks the example pages inside every shadow root: names of buttons (icon-only buttons need an `aria-label`), labels of form fields, the ARIA grid of the table (one `aria-selected` row after a click), menu roles of the ⋯ menu and of nested submenus (`aria-haspopup`, `aria-expanded`, labelled submenus), modal dialogs with a title and the focus, unique ids and an empty console. Run `npm run build` first. The browser is found as `google-chrome`, `chromium` or `chromium-browser` on the `PATH`, or set `CHROME=/path/to/chrome` (or pass `--chrome`). Exit code 0: no problems, 1: problems (listed), 2: the check could not run.

## `npm run screenshots`

`scripts/screenshots.mjs` takes the images of the README from the real web app and examples, the same way: it serves the repository with the fake live sources, starts Chrome headless through the DevTools protocol, sets up each scene (example log, query, unfolded charts, live stream, format studio, split view, nested JSON) and writes `docs/images/<scene>.png`. Run `pnpm build && npm run site` first; `-- --only hero,live` takes some scenes only. Chrome is found like for `check:a11y`, and also in Playwright's browser cache.
