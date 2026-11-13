// npm run dev – builds the web component in watch mode, serves the repo and live-reloads the examples.
import { context } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { startFakeSources } from './fake-sources.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const r = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const port = Number(process.env.PORT ?? 5173);

const ctx = await context({
  entryPoints: [r('packages/web/src/index.ts')],
  outfile: r('packages/web/dist/logbuch.iife.js'),
  bundle: true, format: 'iife', globalName: 'Logbuch', target: 'es2022', sourcemap: 'inline',
  alias: {
    '@logbuch/core': r('packages/core/src/index.ts'),
    '@logbuch/formats': r('packages/formats/src/index.ts'),
  },
  plugins: [{
    name: 'log',
    setup(b) {
      let first = true;
      b.onEnd((res) => {
        if (res.errors.length) console.error(`✗ build failed (${res.errors.length} errors)`);
        else if (!first) console.log(`✓ rebuilt ${new Date().toLocaleTimeString()} – pages reload automatically`);
        first = false;
      });
    },
  }],
});

await ctx.watch();
const { port: actual } = await ctx.serve({ servedir: root, port });
const base = `http://localhost:${actual}`;
const fake = await startFakeSources(Number(process.env.FAKE_PORT ?? actual + 1));
console.log(`
  ⚓ Logbuch dev server

  Examples   ${base}/examples/
  Basic      ${base}/examples/basic/
  Prototype  ${base}/docs/prototype.html

  Fake live sources (any kind/rate, see scripts/fake-sources.mjs)
  WebSocket  ws://localhost:${fake.port}/ws?kind=mixed&rate=100&mode=lines|chunks
  SSE        http://localhost:${fake.port}/sse?kind=gateway&rate=50
  Stream     http://localhost:${fake.port}/stream?kind=jsonl&rate=200

  Edit files in packages/core, packages/formats or packages/web – pages reload on save.
  Press Ctrl+C to stop.
`);
