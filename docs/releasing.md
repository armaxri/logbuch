# Releasing

`@logbuch/core`, `@logbuch/formats`, `@logbuch/web` and the VS Code extension are released together with one version. Versions work as in LeuchtturmUpdater: every `package.json` in the repository says **99.99.99** (the development build), and CI (`.github/workflows/ci.yml`) sets the real version while building, with `scripts/set-version.mjs`.

Every CI run checks and builds, then keeps two artifacts: `npm` (the three tarballs, packed with `pnpm pack`) and `vsix` (the extension). Only when all checks pass are they used:

- **push to `main`**: the artifacts are the development build (version 99.99.99). CI deletes the artifacts of older `main` builds, so only the newest exists. No tag, no release, nothing on npm.
- **lightweight tag `release/x.y.z`**: exactly those tarballs are published to npm, and a GitHub release `release/x.y.z` gets the `.vsix` and the tarballs.

## Cut a release

1. In `CHANGELOG.md` rename `## [Unreleased]` to `## [x.y.z]` and add a new, empty `## [Unreleased]` above it. Do the same in `packages/vscode/CHANGELOG.md` (it may stay empty). The release notes are the `## [x.y.z]` section of `CHANGELOG.md` (the release fails without one), followed by that of the extension under "VS Code extension". The packages' own `CHANGELOG.md` files only point to the root one – leave them as they are.
2. Commit and push to `main`; wait for CI to pass.
3. Tag (lightweight: no `-a`, no message) and push the tag:

   ```sh
   git tag release/1.2.0
   git push origin release/1.2.0
   ```

Do not change the versions in the `package.json` files – they stay 99.99.99.

## What the release job does

1. The build job takes the version from the tag (it fails unless the tag is `release/x.y.z`), sets it with `node scripts/set-version.mjs x.y.z`, then runs `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm check:package`, `pnpm site`, packs the tarballs and the `.vsix`.
2. The release job extracts the release notes (see above).
3. It publishes the tested tarballs with `npm publish <tarball> --access public --provenance`. A version that is already on npm is skipped, so a failed run can simply be re-run.
4. It creates the GitHub release with the `.vsix` and the tarballs, marked as latest.

The packages depend on each other with `workspace:*`. `pnpm pack` replaces this with the exact version in the packed `package.json` – `@logbuch/formats@1.2.0` depends on `@logbuch/core` `"1.2.0"`. Never run `npm publish` in a package directory: it would publish `workspace:*` unchanged.

`LICENSE` is copied from the root into each package by its `prepack` script (the copies are ignored by git). `check:package` runs `npm pack --dry-run` in each package and fails unless the tarball contains `LICENSE`, `CHANGELOG.md`, `README.md`, `package.json`, the build output (for `@logbuch/web` also `dist/logbuch.bundle.js`, `dist/logbuch.iife.js` and their source maps) and every file `exports` points at.

## npm setup

The packages live in the npm scope `@logbuch`, which belongs to the npm organization **logbuch**.

**First release** (the packages do not exist on npm yet, so trusted publishing cannot be set up yet):

1. On npmjs.com: *Add Organization* → `logbuch` (free, public packages).
2. Create a *granular access token*: packages and scopes *Read and write*, scope `@logbuch`, *Bypass two-factor authentication* on, short expiry (a few days is enough).
3. Store it as repository secret **`NPM_TOKEN`** (*Settings → Secrets and variables → Actions*, or `gh secret set NPM_TOKEN`).

**After the first release** switch to trusted publishing (no token in GitHub at all):

1. For each of `@logbuch/core`, `@logbuch/formats`, `@logbuch/web` on npmjs.com: *Settings → Trusted publishing → GitHub Actions*, organization/user `armaxri`, repository `logbuch`, workflow `ci.yml` (no environment).
2. Optionally, on the same page: *Require two-factor authentication and disallow tokens*.
3. Delete the `NPM_TOKEN` secret (`gh secret delete NPM_TOKEN`) and revoke the token on npmjs.com.

The release job tries trusted publishing (OIDC, `id-token: write`) first and falls back to `NPM_TOKEN`; it installs npm ≥ 11.5.1, which trusted publishing needs. Provenance needs `repository.url` of each `package.json` to point at this GitHub repository (it does).

## Using the release without a bundler

`@logbuch/web` contains `dist/logbuch.bundle.js`, one self-contained ES module with core and formats inlined (`exports["./bundle"]`), and `dist/logbuch.iife.js` for a classic `<script>` (global `Logbuch`, `exports["./iife"]`). See [Using it without a bundler](embedding.md#using-it-without-a-bundler).
