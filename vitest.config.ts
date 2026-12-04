import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@logbuch/core': fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)),
      vscode: fileURLToPath(new URL('./packages/vscode/test/vscode-mock.ts', import.meta.url)),
      '@logbuch/web': fileURLToPath(new URL('./packages/web/src/index.ts', import.meta.url)),
      '@logbuch/formats': fileURLToPath(new URL('./packages/formats/src/index.ts', import.meta.url)),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'app/test/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'app/src/**/*.ts'],
      exclude: ['**/*.d.ts', 'packages/core/src/types.ts'],
      reporter: ['text-summary', 'text', 'html'],
    },
  },
});
