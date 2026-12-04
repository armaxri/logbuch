// node scripts/release-notes.mjs [x.y.z]
//
// Prints the release notes of a version: the `## [x.y.z]` section of CHANGELOG.md, followed by that of
// packages/vscode/CHANGELOG.md under "VS Code extension" (its headings one level down). Without a
// version, the newest `## [x.y.z]` section of CHANGELOG.md is used (what the next release would get once
// `## [Unreleased]` is renamed). Fails when CHANGELOG.md has no non-empty section for the version.
// Used by the release and release-test jobs in .github/workflows/ci.yml (docs/releasing.md).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (path) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');

/** The lines between `## [version]` and the next `## ` heading, trimmed; '' when there is none. */
export function section(text, version) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start < 0) return '';
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
}

/** The version of the first `## [x.y.z]` heading. */
export function newestVersion(text) {
  return text.match(/^## \[(\d+\.\d+\.\d+)\]/m)?.[1];
}

export function releaseNotes(version, changelog, vscodeChangelog) {
  const notes = section(changelog, version);
  if (!notes) return undefined;
  const vscode = section(vscodeChangelog, version);
  return vscode ? `${notes}\n\n## VS Code extension\n\n${vscode.replace(/^### /gm, '#### ')}\n` : `${notes}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const changelog = read('CHANGELOG.md');
  const version = process.argv[2]?.replace(/^v/, '') ?? newestVersion(changelog);
  const notes = version && releaseNotes(version, changelog, read('packages/vscode/CHANGELOG.md'));
  if (!notes) {
    console.error(`CHANGELOG.md has no section ## [${version ?? 'x.y.z'}]`);
    process.exit(1);
  }
  console.error(`Release notes for ${version}:`);
  process.stdout.write(notes);
}
