import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Release metadata of the npm packages – reads only files in the repository, no build needed
// (scripts/check-package.mjs checks the packed tarballs after a build).
const at = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const pkg = (name: string) => JSON.parse(readFileSync(at(`packages/${name}/package.json`), 'utf8'));
const libs = ['core', 'formats', 'web'] as const;

describe('npm packages', () => {
  it('core, formats and web have the same version', () => {
    const versions = libs.map((n) => pkg(n).version);
    expect(versions[0]).toMatch(/^\d+\.\d+\.\d+/);
    expect(new Set(versions).size).toBe(1);
  });

  it('the VS Code extension has the same version (one release for all)', () => {
    expect(pkg('vscode').version).toBe(pkg('core').version);
  });

  it.each(libs)('%s ships LICENSE and CHANGELOG.md and is published publicly', (name) => {
    const p = pkg(name);
    expect(p.files).toEqual(expect.arrayContaining(['dist', 'LICENSE', 'CHANGELOG.md']));
    expect(p.scripts.prepack).toContain('LICENSE');
    expect(p.publishConfig?.access).toBe('public');
    expect(p.repository?.directory).toBe(`packages/${name}`);
    expect(readFileSync(at(`packages/${name}/CHANGELOG.md`), 'utf8')).toMatch(/^# /);
    for (const dep of Object.keys(p.dependencies ?? {})) expect(p.dependencies[dep], dep).toBe('workspace:*');
  });

  it('web exports the standalone bundle and the IIFE', () => {
    const p = pkg('web');
    expect(p.exports['./bundle']).toMatchObject({ types: './dist/index.d.ts', import: './dist/logbuch.bundle.js', default: './dist/logbuch.bundle.js' });
    expect(p.exports['./iife']).toBe('./dist/logbuch.iife.js');
    expect(p.exports['./package.json']).toBe('./package.json');
    // the index defines the custom elements – it must not be tree-shaken away
    expect(p.sideEffects).not.toBe(false);
  });

  it('the web build produces dist/logbuch.bundle.js and the IIFE with source maps', () => {
    const p = pkg('web');
    expect(p.scripts.build).toContain('build-bundle.mjs');
    const script = readFileSync(at('packages/web/build-bundle.mjs'), 'utf8');
    expect(script).toContain("outfile: r('dist/logbuch.bundle.js')");
    expect(script).toContain("outfile: r('dist/logbuch.iife.js')");
    expect(script).toMatch(/format: 'esm'/);
    expect(script).toMatch(/sourcemap: true/);
    expect(script).toMatch(/'@logbuch\/core': r\('\.\.\/core\/src\/index\.ts'\)/);
    expect(script).toMatch(/'@logbuch\/formats': r\('\.\.\/formats\/src\/index\.ts'\)/);
  });
});
