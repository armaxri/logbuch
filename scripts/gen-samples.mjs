// Regenerates the example workspaces' log files: node scripts/gen-samples.mjs
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createGenerator, PREAMBLE } from './samples.mjs';
import { tar, zip } from './archive.mjs';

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
const g5 = createGenerator(5, undefined, { host: 'gw-01' }), g6 = createGenerator(6, Date.UTC(2026, 10, 13, 9, 12, 5, 500), { host: 'gw-02' });
write('custom-format', 'merge/gw-01.log', take(g5, 'gateway', 600), 'Custom: merge/gw-01.log');
write('custom-format', 'merge/gw-02.log', take(g6, 'gateway', 600), 'Custom: merge/gw-02.log');
manifest.push({ workspace: 'custom-format', files: ['merge/gw-01.log', 'merge/gw-02.log'], label: 'Custom: gw-01 + gw-02 merged by time' });

// archives: rotated files, compressed files, archives and a custom binary format (with an example decoder)
const bin = (ws, file, data, label, files) => {
  mkdirSync(join(root, ws, file, '..'), { recursive: true });
  writeFileSync(join(root, ws, file), data);
  if (label) manifest.push({ workspace: ws, ...(files ? { files } : { file }), label });
};
const g7 = createGenerator(7);
const [part2, part1, current] = [take(g7, 'python', 300), take(g7, 'python', 300), take(g7, 'python', 300)];
bin('archives', 'app.log.2.gz', gzipSync(part2.join('\n') + '\n'));
bin('archives', 'app.log.1', part1.join('\n') + '\n');
bin('archives', 'app.log', current.join('\n') + '\n', 'Archives: app.log with rotated parts .1 and .2.gz', ['app.log.2.gz', 'app.log.1', 'app.log']);
const g8 = createGenerator(8), g9 = createGenerator(9);
const web = (g) => take(g, 'clf', 400).join('\n') + '\n';
bin('archives', 'logs-bundle.zip', zip([{ name: 'web-01/access.log', data: web(g8) }, { name: 'web-02/access.log.gz', data: gzipSync(web(g9)) }]), 'Archives: logs-bundle.zip (two logs inside, one of them gzipped)');
const g10 = createGenerator(10);
bin('archives', 'service-logs.tar.gz', gzipSync(tar([{ name: 'api/jvm.log', data: take(g10, 'jvm', 300).join('\n') + '\n' }, { name: 'api/rust.log', data: take(g10, 'rust', 300).join('\n') + '\n' }])), 'Archives: service-logs.tar.gz (tar inside gzip)');

// custom binary format "LREC" – decoded by examples/workspaces/archives/decoders/lrec-decoder.mjs
{
  const host = Buffer.from('sensor-node-7');
  const parts = [Buffer.from('LREC'), Buffer.from([1, host.length]), host];
  let t = Date.UTC(2026, 10, 13, 9, 12, 5, 0);
  const msgs = ['reading ok', 'reading ok', 'reading ok', 'value above threshold', 'recalibrating sensor', 'bus timeout, retrying'];
  for (let i = 0; i < 600; i++) {
    t += 250 + ((i * 7919) % 500);
    const sensor = 1 + (i % 3);
    const value = 20 + 5 * sensor + 3 * Math.sin(i / 25 + sensor) + ((i * 104729) % 100) / 100;
    const high = value > 22.6 + 5 * sensor;
    const msg = Buffer.from(high ? msgs[3] : msgs[(i * 31) % msgs.length]);
    const level = high ? 2 : msg.toString().includes('timeout') ? 3 : i % 9 === 0 ? 0 : 1;
    const rec = Buffer.alloc(14);
    rec.writeUInt32LE(Math.floor(t / 1000), 0); rec.writeUInt16LE(t % 1000, 4); rec.writeUInt8(level, 6); rec.writeUInt8(sensor, 7);
    rec.writeFloatLE(value, 8); rec.writeUInt16LE(msg.length, 12);
    parts.push(rec, msg);
  }
  bin('archives', 'sensor-node.lrec', Buffer.concat(parts), 'Archives: sensor-node.lrec (own binary format, example decoder)');
}


// services: nested JSON from two services (api, worker) whose clocks differ – spans, repeats and heartbeats
{
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const api = [], worker = [];
  let t = Date.UTC(2026, 10, 13, 9, 12, 0, 0);
  const WORKER_SKEW = 1800; // the worker's clock runs 1.8 s ahead
  const iso = (ms) => new Date(ms).toISOString();
  const paths = ['/orders', '/orders/42', '/users/me', '/cart', '/search'];
  for (let i = 0; i < 700; i++) {
    t += 80 + Math.floor(rnd() * 400);
    if (i === 350) t += 40_000; // the api stops for 40 s: heartbeats are missing
    if (i % 10 === 0) api.push(JSON.stringify({ time: iso(t), level: 'debug', logger: 'health', msg: 'heartbeat ok', uptimeS: Math.round((t - Date.UTC(2026, 10, 13, 9)) / 1000) }));
    const reqId = `r-${1000 + i}`;
    const path = pick(paths), method = path === '/cart' ? 'POST' : 'GET';
    const user = { id: `u-${Math.floor(rnd() * 40)}`, roles: rnd() < 0.2 ? ['admin', 'user'] : ['user'] };
    api.push(JSON.stringify({ time: iso(t), level: 'info', logger: 'http', msg: 'request started', reqId, http: { method, path }, user }));
    // a run of identical cache lines now and then (collapse repeats)
    if (rnd() < 0.08) for (let k = 0, n = 3 + Math.floor(rnd() * 6); k < n; k++) api.push(JSON.stringify({ time: iso(t + k), level: 'debug', logger: 'cache', msg: `cache miss key=${path}:${k}` }));
    const dur = Math.round(20 + rnd() * rnd() * 1500);
    const status = rnd() < 0.06 ? 503 : rnd() < 0.08 ? 404 : method === 'POST' ? 201 : 200;
    if (path === '/cart') {
      const order = { order: { id: 5000 + i, items: [{ sku: 'A-1', qty: 1 + (i % 3) }, { sku: 'B-7', qty: 1 }], total: { amount: 19.9 + (i % 7), currency: 'EUR' } } };
      worker.push(JSON.stringify({ time: iso(t + 30 + WORKER_SKEW), level: 'info', logger: 'jobs', msg: `job received ${JSON.stringify(order)}`, reqId }));
      worker.push(JSON.stringify({ time: iso(t + 60 + Math.round(dur / 2) + WORKER_SKEW), level: 'info', logger: 'jobs', msg: 'job finished', reqId, job: { kind: 'checkout', attempts: 1 + (i % 2) } }));
    }
    if (i % 97 === 13) continue; // a request that never completes (open span)
    const done = { time: iso(t + dur), level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info', logger: 'http', msg: 'request completed', reqId, durationMs: dur, http: { method, path, status }, tags: status >= 500 ? ['upstream', 'retry'] : [] };
    if (status >= 500) done.err = { type: 'UpstreamTimeout', message: 'inventory did not answer in 1000 ms', stack: 'UpstreamTimeout: inventory did not answer\n    at fetchStock (stock.ts:88)\n    at handler (cart.ts:41)' };
    api.push(JSON.stringify(done));
  }
  const byTime = (a, b) => JSON.parse(a).time.localeCompare(JSON.parse(b).time);
  write('services', 'api.log', api.sort(byTime), 'Services: api.log (nested JSON, spans, repeats)');
  write('services', 'worker.log', worker.sort(byTime), 'Services: worker.log (clock 1.8 s ahead)');
  manifest.push({ workspace: 'services', files: ['api.log', 'worker.log'], label: 'Services: api + worker merged (time offset)' });
}

// live-tail/live.log is created and appended by `npm run vscode` (not committed).

// `config`: the workspace has a logbuch.config.json (the basic example loads it without probing for it)
for (const m of manifest) if (existsSync(join(root, m.workspace, 'logbuch.config.json'))) m.config = true;
writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`wrote ${manifest.length} sample files`);
