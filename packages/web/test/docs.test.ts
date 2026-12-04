import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const at = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const readme = readFileSync(at('README.md'), 'utf8');
const sources = (readdirSync(at('packages/web/src'), { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(at(`packages/web/src/${f}`), 'utf8')).join('\n');

describe('README stays complete', () => {
  it('lists every event the web component dispatches', () => {
    const events = [...new Set([...sources.matchAll(/CustomEvent\('(logbuch:[a-z-]+)'/g)].map((m) => m[1]))];
    expect(events.length).toBeGreaterThan(10);
    for (const e of events) expect(readme, e).toContain(`| \`${e}\``);
  });

  it('lists every attribute the viewer reads', () => {
    const attrs = new Set([...sources.matchAll(/(?:get|has)Attribute\('([a-z-]+)'\)/g)].map((m) => m[1]));
    for (const a of ['layout', 'nosync']) attrs.delete(a); // <logbuch-split>, documented in docs/configuration.md
    for (const a of [...attrs]) if (a.startsWith('aria-') || a.startsWith('data-') || a === 'title') attrs.delete(a);
    expect(attrs.size).toBeGreaterThan(10);
    for (const a of attrs) expect(readme, a).toMatch(new RegExp(`\\| \`${a}[=\`]`));
  });

  it('lists every example workspace', () => {
    const dir = at('examples/workspaces');
    for (const ws of readdirSync(dir).filter((f) => statSync(`${dir}/${f}`).isDirectory())) expect(readme, ws).toContain(`| \`${ws}\` |`);
  });
});
