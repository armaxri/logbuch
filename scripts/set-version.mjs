// node scripts/set-version.mjs 1.2.0  (npm run version:set -- 1.2.0)
//
// Sets the version of @logbuch/core, @logbuch/formats, @logbuch/web and the VS Code extension.
// The repository stays at 99.99.99 (the development build); CI calls this with the version of a
// `release/x.y.z` tag before building (docs/releasing.md). Dependencies between the packages stay
// `workspace:*`; `pnpm pack` replaces them with the exact version.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const version = process.argv[2]?.replace(/^v/, '');
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('usage: node scripts/set-version.mjs <major.minor.patch>');
  process.exit(1);
}
for (const name of ['core', 'formats', 'web', 'vscode']) {
  const file = fileURLToPath(new URL(`../packages/${name}/package.json`, import.meta.url));
  const text = readFileSync(file, 'utf8');
  const pkg = JSON.parse(text);
  // replace only the version line, keeping the formatting of the file
  writeFileSync(file, text.replace(/("version":\s*)"[^"]*"/, `$1"${version}"`));
  console.log(`${pkg.name}: ${pkg.version} → ${version}`);
}
