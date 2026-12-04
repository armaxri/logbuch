// node scripts/set-version.mjs 0.3.0  (npm run version:set -- 0.3.0)
//
// Sets the version of the npm packages @logbuch/core, @logbuch/formats and @logbuch/web
// (the VS Code extension is versioned on its own). Dependencies between them stay `workspace:*`;
// pnpm publish replaces them with the exact version.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const version = process.argv[2]?.replace(/^v/, '');
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('usage: node scripts/set-version.mjs <major.minor.patch>');
  process.exit(1);
}
for (const name of ['core', 'formats', 'web']) {
  const file = fileURLToPath(new URL(`../packages/${name}/package.json`, import.meta.url));
  const text = readFileSync(file, 'utf8');
  const pkg = JSON.parse(text);
  // replace only the version line, keeping the formatting of the file
  writeFileSync(file, text.replace(/("version":\s*)"[^"]*"/, `$1"${version}"`));
  console.log(`${pkg.name}: ${pkg.version} → ${version}`);
}
