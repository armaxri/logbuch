import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const at = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
// the reference moved out of the README: attributes and events are in docs/embedding.md, workspaces in docs/development.md
const embedding = readFileSync(at('docs/embedding.md'), 'utf8');
const development = readFileSync(at('docs/development.md'), 'utf8');
const readme = readFileSync(at('README.md'), 'utf8');
const sources = (readdirSync(at('packages/web/src'), { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(at(`packages/web/src/${f}`), 'utf8')).join('\n');

describe('docs stay complete', () => {
  it('lists every event the web component dispatches', () => {
    const events = [...new Set([...sources.matchAll(/CustomEvent\('(logbuch:[a-z-]+)'/g)].map((m) => m[1]))];
    expect(events.length).toBeGreaterThan(10);
    for (const e of events) expect(embedding, e).toContain(`| \`${e}\``);
  });

  it('lists every attribute the viewer reads', () => {
    const attrs = new Set([...sources.matchAll(/(?:get|has)Attribute\('([a-z-]+)'\)/g)].map((m) => m[1]));
    for (const a of ['layout', 'nosync']) attrs.delete(a); // <logbuch-split>, documented in docs/configuration.md
    for (const a of [...attrs]) if (a.startsWith('aria-') || a.startsWith('data-') || a === 'title') attrs.delete(a);
    expect(attrs.size).toBeGreaterThan(10);
    for (const a of attrs) expect(embedding, a).toMatch(new RegExp(`\\| \`${a}[=\`]`));
  });

  it('README links the reference pages and its images exist', () => {
    for (const doc of ['docs/embedding.md', 'docs/viewer.md', 'docs/web-app.md', 'docs/vscode.md', 'docs/development.md', 'docs/configuration.md']) expect(readme, doc).toContain(`](${doc}`);
    for (const m of readme.matchAll(/\]\((docs\/images\/[^)\s]+)\)|src="(docs\/images\/[^"]+)"/g)) expect(statSync(at(m[1] ?? m[2])).isFile(), m[1] ?? m[2]).toBe(true);
  });

  it('lists every example workspace', () => {
    const dir = at('examples/workspaces');
    for (const ws of readdirSync(dir).filter((f) => statSync(`${dir}/${f}`).isDirectory())) expect(development, ws).toContain(`| \`${ws}\` |`);
  });
});
