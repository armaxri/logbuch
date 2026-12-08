// Standalone builds of @logbuch/web with @logbuch/core and @logbuch/formats inlined (run after tsup, see "build"):
//   dist/logbuch.bundle.js  – one native ES module, for hosts without a bundler (copy the file, `import` it)
//   dist/logbuch.iife.js    – a classic <script>, global `Logbuch`
// Both with an external source map. core and formats are taken from their sources (no need to build them first).
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const r = (p) => fileURLToPath(new URL(p, import.meta.url));

const common = {
  entryPoints: [r('src/index.ts')],
  bundle: true,
  target: 'es2022',
  minify: true,
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'warning',
  alias: {
    '@logbuch/core': r('../core/src/index.ts'),
    '@logbuch/formats': r('../formats/src/index.ts'),
  },
};

await Promise.all([
  // the module knows its own URL (the interactive page fetches it from there); the classic script finds itself
  build({ ...common, format: 'esm', define: { LOGBUCH_MODULE_URL: 'import.meta.url' }, outfile: r('dist/logbuch.bundle.js') }),
  build({ ...common, format: 'iife', define: { LOGBUCH_MODULE_URL: 'undefined' }, globalName: 'Logbuch', outfile: r('dist/logbuch.iife.js') }),
]);
