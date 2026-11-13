// Regenerates the example workspaces' log files: node scripts/gen-samples.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createGenerator, PREAMBLE } from './samples.mjs';

const root = fileURLToPath(new URL('../examples/workspaces/', import.meta.url));
const manifest = [];
const write = (ws, file, lines, label) => {
  mkdirSync(join(root, ws, file, '..'), { recursive: true });
  writeFileSync(join(root, ws, file), lines.join('\n') + '\n');
  manifest.push({ workspace: ws, file, label: label ?? `${ws}/${file}` });
};
const take = (g, kind, n) => { const out = []; while (out.length < n) out.push(...g.next(kind)); return out; };

// builtin-formats: one file per format plus a mixed one
const g1 = createGenerator(1);
for (const kind of g1.formats) write('builtin-formats', `${kind}.log`, take(g1, kind, 400), `Built-in: ${kind}`);
const mixed = [...PREAMBLE];
while (mixed.length < 3000) mixed.push(...g1.nextMixed(g1.formats));
write('builtin-formats', 'mixed.log', mixed, 'Built-in: all formats mixed');

// custom-format: a team-specific format with mappings, hidden verbosity column, blocks
const g2 = createGenerator(2);
write('custom-format', 'gateway.log', [...PREAMBLE.slice(0, 2), ...take(g2, 'gateway', 2500)], 'Custom: gateway.log');

// a previous run for "Compare with another log…" and two nodes for merging
const g4 = createGenerator(4);
// the previous run had no i2c errors and no HTTP 503 – "Compare with another log…" shows them as new
write('custom-format', 'gateway-previous.log', take(g4, 'gateway', 2400).filter((l) => !/nack|HTTP 503/.test(l)), 'Custom: gateway-previous.log (compare)');
const g5 = createGenerator(5), g6 = createGenerator(6, Date.UTC(2026, 10, 13, 9, 12, 5, 500));
const node = (g, host, n) => take(g, 'gateway', n).map((l) => l.replace(/^([DI] [EWISD]) gw-0\d /, `$1 ${host} `));
write('custom-format', 'merge/gw-01.log', node(g5, 'gw-01', 600), 'Custom: merge/gw-01.log');
write('custom-format', 'merge/gw-02.log', node(g6, 'gw-02', 600), 'Custom: merge/gw-02.log');
manifest.push({ workspace: 'custom-format', files: ['merge/gw-01.log', 'merge/gw-02.log'], label: 'Custom: gw-01 + gw-02 merged by time' });

// live-tail/live.log is created and appended by `npm run vscode` (not committed).

writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`wrote ${manifest.length} sample files`);
