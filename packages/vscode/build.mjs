import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const src = (p) => fileURLToPath(new URL(p, import.meta.url));
const alias = {
  '@logbuch/core': src('../core/src/index.ts'),
  '@logbuch/formats': src('../formats/src/index.ts'),
  '@logbuch/web': src('../web/src/index.ts'),
};

await Promise.all([
  build({
    entryPoints: [src('src/extension.ts')], outfile: src('dist/extension.js'),
    bundle: true, platform: 'node', format: 'cjs', target: 'node18', external: ['vscode'], sourcemap: true, alias,
  }),
  build({
    entryPoints: [src('src/webview.ts')], outfile: src('dist/webview.js'),
    bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: true, alias,
  }),
]);
console.log('logbuch-vscode built');
