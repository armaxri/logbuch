// node scripts/check-package.mjs  (npm run check:package) – after `pnpm build`
//
// Packs @logbuch/core, @logbuch/formats and @logbuch/web with `npm pack --dry-run` (runs prepack, writes nothing)
// and fails unless each tarball contains what a release needs, and every file `exports` points at is in it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const r = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const common = ['LICENSE', 'CHANGELOG.md', 'README.md', 'package.json'];
const packages = {
  core: ['dist/index.js', 'dist/index.cjs', 'dist/index.d.ts'],
  formats: ['dist/index.js', 'dist/index.cjs', 'dist/index.d.ts'],
  web: ['dist/index.js', 'dist/index.d.ts', 'dist/logbuch.bundle.js', 'dist/logbuch.bundle.js.map', 'dist/logbuch.iife.js', 'dist/logbuch.iife.js.map'],
};

/** All file paths an `exports` entry points at. */
const targets = (e) => typeof e === 'string' ? [e] : e && typeof e === 'object' ? Object.values(e).flatMap(targets) : [];

const problems = [];
const versions = new Set();
for (const [name, required] of Object.entries(packages)) {
  const dir = r(`packages/${name}`);
  const pkg = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
  versions.add(pkg.version);
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--silent'], { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' });
  const files = new Set(JSON.parse(out.slice(out.indexOf('[')))[0].files.map((f) => f.path.replace(/\\/g, '/')));
  const fail = (msg) => problems.push(`${pkg.name}: ${msg}`);
  for (const f of [...common, ...required]) if (!files.has(f)) fail(`${f} is missing from the tarball`);
  for (const t of new Set(targets(pkg.exports).map((t) => t.replace(/^\.\//, '')))) {
    if (!existsSync(`${dir}/${t}`)) fail(`exports points at ${t}, which does not exist (built?)`);
    else if (!files.has(t)) fail(`exports points at ${t}, which is not in the tarball`);
  }
  if (name === 'web' && !pkg.exports?.['./bundle']) fail('exports["./bundle"] is missing');
  if (name === 'web' && existsSync(`${dir}/dist/logbuch.bundle.js`)) {
    const bundle = readFileSync(`${dir}/dist/logbuch.bundle.js`, 'utf8');
    if (bundle.includes('@logbuch/')) fail('dist/logbuch.bundle.js still imports @logbuch/* – it must be self-contained');
  }
  console.log(`${pkg.name}@${pkg.version}: ${files.size} files`);
}
if (versions.size !== 1) problems.push(`the packages have different versions: ${[...versions].join(', ')}`);

if (problems.length) {
  console.error(`\n${problems.map((p) => `✖ ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('packages ok');
