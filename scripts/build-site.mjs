// npm run site [-- --serve] [-- --out <dir>] [-- --preview <n> --label "PR #n · title" --url <pr url>]
//
// Builds the Logbuch web app (app/) into site/ – a static site for GitHub Pages or any web server:
// index.html, app.js (app + viewer, one bundle), app.css, manifest, service worker, icons and two example logs.
//   --serve   rebuild on changes and serve site/ on http://localhost:5174 (PORT=… to change)
//   --preview the build of a pull request for …/pr/<n>/ (see .github/workflows/pages.yml): a bar says so, its own
//             browser storage, no service worker
import { build, context } from 'esbuild';
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const r = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const args = process.argv.slice(2);
const serve = args.includes('--serve');
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : r('site');
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const previewId = arg('--preview');
if (previewId !== undefined && !/^\d+$/.test(previewId)) { console.error('--preview takes the pull request number'); process.exit(1); }
const preview = previewId ? { id: previewId, label: arg('--label') ?? `PR #${previewId}`, ...(arg('--url') ? { url: arg('--url') } : {}) } : undefined;

let version = 'dev';
try { version = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* not a git checkout */ }
if (serve) version = `dev-${Date.now()}`;

const options = {
  entryPoints: [r('app/src/main.ts')],
  outfile: join(out, 'app.js'),
  bundle: true, format: 'iife', target: 'es2022', minify: !serve, sourcemap: serve ? 'inline' : false, logLevel: 'warning',
  alias: {
    '@logbuch/web': r('packages/web/src/index.ts'),
    '@logbuch/core': r('packages/core/src/index.ts'),
    '@logbuch/formats': r('packages/formats/src/index.ts'),
  },
  define: { 'process.env.NODE_ENV': '"production"', LOGBUCH_PREVIEW: preview ? JSON.stringify(preview) : 'undefined' },
};

/** Static files, the service worker with this version, and the examples. */
async function copyStatic() {
  mkdirSync(join(out, 'examples'), { recursive: true });
  for (const f of ['index.html', 'app.css', 'manifest.webmanifest', 'icon.svg', 'icon-maskable.svg']) cpSync(r(`app/${f}`), join(out, f));
  writeFileSync(join(out, 'sw.js'), readFileSync(r('app/sw.js'), 'utf8').replace('__VERSION__', version));
  writeFileSync(join(out, '.nojekyll'), '');
  // examples: the gateway log with its configuration (CSV mappings resolved here, the browser cannot read them)
  const ws = r('examples/workspaces');
  cpSync(join(ws, 'custom-format/gateway.log'), join(out, 'examples/gateway.log'));
  cpSync(join(ws, 'builtin-formats/mixed.log'), join(out, 'examples/mixed.log'));
  const { resolveExternalMappings } = await import(new URL('../packages/core/dist/index.js', import.meta.url).href);
  const raw = JSON.parse(readFileSync(join(ws, 'custom-format/logbuch.config.json'), 'utf8'));
  delete raw.decoders;
  const { config, errors } = await resolveExternalMappings(raw, async (p) => readFileSync(join(ws, 'custom-format', p), 'utf8'));
  if (errors.length) console.warn(`example config: ${errors.join('; ')}`);
  writeFileSync(join(out, 'examples/gateway.config.json'), JSON.stringify(config));
}

if (!existsSync(r('packages/core/dist/index.js'))) { console.error('Build the packages first: pnpm build'); process.exit(1); }
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

if (!serve) {
  await build(options);
  await copyStatic();
  console.log(`✓ site built in ${out} (version ${version})`);
} else {
  const ctx = await context({ ...options, plugins: [{ name: 'static', setup(b) { b.onEnd(async (res) => { if (!res.errors.length) { await copyStatic(); console.log(`✓ rebuilt ${new Date().toLocaleTimeString()}`); } }); } }] });
  await ctx.watch();
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.log': 'text/plain' };
  const port = Number(process.env.PORT ?? 5174);
  createServer((req, res) => {
    let file = normalize(join(out, decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)));
    if (!file.startsWith(normalize(out) + sep) && file !== normalize(out)) { res.writeHead(403).end(); return; }
    try { if (statSync(file).isDirectory()) file = join(file, 'index.html'); res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(readFileSync(file)); }
    catch { res.writeHead(404).end(); }
  }).listen(port, () => console.log(`⚓ Logbuch web app on http://localhost:${port}/ (rebuilds on changes, Ctrl+C to stop)`));
}
