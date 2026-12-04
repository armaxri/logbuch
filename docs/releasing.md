# Releasing the npm packages

`@logbuch/core`, `@logbuch/formats` and `@logbuch/web` are released together with one version. The VS Code extension (`packages/vscode`) is private and versioned on its own.

## Cut a release

1. Set the version of the three packages:

   ```sh
   pnpm version:set 0.3.0
   ```

   (`scripts/set-version.mjs` changes only the `version` line of `packages/{core,formats,web}/package.json`.)

2. Add a section for the version to the root `CHANGELOG.md`. Its heading must be `## [0.3.0] …` (or `## 0.3.0 …`); everything up to the next `## ` heading becomes the text of the GitHub release. The packages' own `CHANGELOG.md` files only point to the root one – leave them as they are.

3. Check locally:

   ```sh
   pnpm install && pnpm typecheck && pnpm test && pnpm build && pnpm check:package
   ```

   `check:package` runs `npm pack --dry-run` in each package and fails unless the tarball contains `LICENSE`, `CHANGELOG.md`, `README.md`, `package.json`, the build output (for `@logbuch/web` also `dist/logbuch.bundle.js`, `dist/logbuch.iife.js` and their source maps) and every file `exports` points at.

4. Commit, then tag and push the tag:

   ```sh
   git commit -am "Release 0.3.0"
   git tag v0.3.0
   git push origin main v0.3.0
   ```

## What the workflow does

Pushing a tag `vX.Y.Z` starts `.github/workflows/release.yml`:

1. installs with the locked dependencies (`pnpm install --frozen-lockfile`),
2. fails unless the tag equals the version of all three packages,
3. runs `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm check:package`,
4. extracts the `CHANGELOG.md` section of the version (fails when there is none),
5. publishes with `pnpm publish -r --access public --no-git-checks --provenance` – private packages (the monorepo root, the VS Code extension) are skipped, versions already on npm are skipped too, so a failed run can simply be re-run,
6. creates the GitHub release `vX.Y.Z` with the CHANGELOG section as notes.

The packages depend on each other with `workspace:*`. `pnpm publish` (and `pnpm pack`) replaces this with the exact version in the published `package.json` – `@logbuch/formats@0.3.0` depends on `@logbuch/core` `"0.3.0"`. Publish with pnpm, never with `npm publish`, which would publish `workspace:*` unchanged.

`LICENSE` is copied from the root into each package by its `prepack` script (the copies are ignored by git).

## Setup (once)

- Repository secret **`NPM_TOKEN`**: an npm *automation* (or granular, publish-allowed) token of an account that may publish to the `@logbuch` scope. *Settings → Secrets and variables → Actions → New repository secret.*
- Provenance needs `id-token: write` (set in the workflow) and the `repository.url` of each `package.json` to point at this GitHub repository (it does).
- The workflow needs `contents: write` to create the release (set in the workflow).

## Using the release without a bundler

`@logbuch/web` contains `dist/logbuch.bundle.js`, one self-contained ES module with core and formats inlined (`exports["./bundle"]`), and `dist/logbuch.iife.js` for a classic `<script>` (global `Logbuch`, `exports["./iife"]`). See [Using it without a bundler](embedding.md#using-it-without-a-bundler).
