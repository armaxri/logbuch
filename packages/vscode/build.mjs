import { context } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { copyFileSync } from 'node:fs';

const src = (p) => fileURLToPath(new URL(p, import.meta.url));
const watch = process.argv.includes('--watch');
copyFileSync(src('../../LICENSE'), src('LICENSE'));
const alias = {
  '@logbuch/core': src('../core/src/index.ts'),
  '@logbuch/formats': src('../formats/src/index.ts'),
  '@logbuch/web': src('../web/src/index.ts'),
};
const log = {
  name: 'log',
  setup(b) {
    b.onEnd((r) => {
      const name = b.initialOptions.outfile.split(/[\\/]/).pop();
      if (r.errors.length) console.error(`✗ ${name}: ${r.errors.length} error(s)`);
      else if (watch) console.log(`✓ rebuilt ${name}`);
    });
  },
};

const ctxs = await Promise.all([
  context({
    entryPoints: [src('src/extension.ts')], outfile: src('dist/extension.js'),
    bundle: true, platform: 'node', format: 'cjs', target: 'node18', external: ['vscode', 'bufferutil', 'utf-8-validate'], sourcemap: true, alias, plugins: [log],
  }),
  // standalone viewer, embedded into the interactive page (Export)
  context({
    entryPoints: [src('../web/src/index.ts')], outfile: src('dist/logbuch.iife.js'),
    bundle: true, platform: 'browser', format: 'iife', globalName: 'Logbuch', target: 'es2022', minify: true, alias, plugins: [log],
  }),
  context({
    entryPoints: [src('src/webview.ts')], outfile: src('dist/webview.js'),
    bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: !watch, sourcemap: watch ? 'inline' : false, alias, plugins: [log],
  }),
]);

if (watch) {
  await Promise.all(ctxs.map((c) => c.watch()));
  console.log('logbuch-vscode: watching for changes');
} else {
  await Promise.all(ctxs.map((c) => c.rebuild()));
  await Promise.all(ctxs.map((c) => c.dispose()));
  console.log('logbuch-vscode built');
}
