// npm run dev [-- --no-open]
// Builds the web component in watch mode, serves the repository, mounts fake live sources
// and opens the app – everything on one port.
import { context } from 'esbuild';
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mountFakeSources } from './fake-sources.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const r = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const port = Number(process.env.PORT ?? 5173);
const shouldOpen = !process.argv.includes('--no-open') && !process.env.CI;

// ---------- live reload ----------
const clients = new Set();
const reload = () => { for (const res of clients) res.write('event: change\ndata: reload\n\n'); };

// ---------- build ----------
let firstBuild = true;
let lastError = null;
const ctx = await context({
  entryPoints: [r('packages/web/src/index.ts')],
  outfile: r('packages/web/dist/logbuch.iife.js'),
  bundle: true, format: 'iife', globalName: 'Logbuch', target: 'es2022', sourcemap: 'inline', logLevel: 'silent',
  alias: {
    '@logbuch/core': r('packages/core/src/index.ts'),
    '@logbuch/formats': r('packages/formats/src/index.ts'),
  },
  plugins: [{
    name: 'reload',
    setup(b) {
      b.onEnd((res) => {
        if (res.errors.length) {
          lastError = res.errors.map((e) => `${e.location?.file ?? ''}:${e.location?.line ?? ''} ${e.text}`).join('\n');
          console.error(`✗ build failed:\n${lastError}`);
        } else {
          lastError = null;
          if (!firstBuild) console.log(`✓ rebuilt ${new Date().toLocaleTimeString()} – pages reload`);
        }
        firstBuild = false;
        reload();
      });
    },
  }],
});
await ctx.watch();

// ---------- server ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.log': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.map': 'application/json',
};
// live only: example files have fixed (older) timestamps and would stretch the time axis over days
const START = '/examples/basic/?source=ws-lines&kind=gateway&rate=20';

const server = createServer();
const fake = mountFakeSources(server, '/fake');
const rootDir = root.endsWith(sep) ? root : root + sep;
server.on('request', (req, res) => {
  // pages ask for this header before using dev-only endpoints (/__reload, /fake …), so plain servers see no 404s
  res.setHeader('X-Logbuch-Dev', '1');
  if (fake(req, res)) return;
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/') { res.writeHead(302, { Location: START }); res.end(); return; }
  if (url.pathname === '/__reload') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(': hi\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (url.pathname === '/__build-error') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(lastError ?? '');
    return;
  }
  let file = normalize(join(root, decodeURIComponent(url.pathname)));
  if (!(file + sep).startsWith(rootDir)) { res.writeHead(403); res.end(); return; }
  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!url.pathname.endsWith('/')) { res.writeHead(301, { Location: `${url.pathname}/${url.search}` }); res.end(); return; }
    file = join(file, 'index.html');
  }
  if (!existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end(`Not found: ${url.pathname}`); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).pipe(res);
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`✗ Port ${port} is in use. Stop the other process or run: PORT=5180 npm run dev`);
  else console.error(e);
  process.exit(1);
});

server.listen(port, () => {
  const base = `http://localhost:${port}`;
  console.log(`
  ⚓ Logbuch dev server

  ▶ App with live fake data (gateway)   ${base}/

  More ready-made links
    Only the example log                    ${base}/examples/basic/?log=custom-format/gateway.log
    Two logs merged by time                 ${base}/examples/basic/?log=custom-format/merge/gw-01.log,merge/gw-02.log
    Two logs side by side, time in sync     ${base}/examples/split/
    Value charts, live (5 values, 2 hosts)  ${base}/examples/basic/?source=ws-lines&kind=gateway&rate=50
    Own binary format (example decoder)     ${base}/examples/basic/?log=archives/sensor-node.lrec
    Rotated log: app.log + .1 + .2.gz       ${base}/examples/basic/?log=archives/app.log.2.gz,app.log.1,app.log
    All built-in formats                    ${base}/examples/basic/?log=builtin-formats/mixed.log
    Live, all formats, 1,000 lines/s        ${base}/examples/basic/?source=ws-chunks&kind=mixed&rate=1000
    Stress test: 100,000 lines              ${base}/examples/basic/?big=100000
    Overview of examples                    ${base}/examples/
    Original prototype                      ${base}/docs/prototype.html

  Fake sources: ws://localhost:${port}/fake/ws · /fake/sse · /fake/stream  (?kind=…&rate=…&mode=lines|chunks)
  Edit packages/core, packages/formats or packages/web – pages reload on save. Ctrl+C stops.
`);
  if (shouldOpen) openBrowser(`${base}/`);
});

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch { /* no browser available – the link is printed above */ }
}
