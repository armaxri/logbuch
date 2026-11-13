// Fake live log sources for development. Mounted by `npm run dev` under /fake, or standalone:
//   node scripts/fake-sources.mjs [port]
//
//   ws://localhost:5173/fake/ws?kind=mixed&rate=100&mode=lines     one or more complete lines per message
//   ws://localhost:5173/fake/ws?kind=gateway&mode=chunks           arbitrary chunks (tests line reassembly)
//   http://localhost:5173/fake/sse?kind=jsonl&rate=50              Server-Sent Events
//   http://localhost:5173/fake/stream?kind=mixed&rate=200          chunked HTTP text (ReadableStream)
//   http://localhost:5173/fake/kinds                               available kinds as JSON
//
//   kind: mixed | gateway | jsonl | logfmt | syslog5424 | syslog3164 | clf | jvm | python | rust | klog | logcat | generic
//   rate: lines per second (1 – 20000), default 50
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { createGenerator } from './samples.mjs';

export const KINDS = ['mixed', 'gateway', ...createGenerator().formats];

function params(url, prefix) {
  const u = new URL(url, 'http://x');
  const kind = KINDS.includes(u.searchParams.get('kind')) ? u.searchParams.get('kind') : 'mixed';
  const rate = Math.min(20000, Math.max(1, Number(u.searchParams.get('rate') ?? 50)));
  const mode = u.searchParams.get('mode') === 'chunks' ? 'chunks' : 'lines';
  const path = u.pathname.startsWith(prefix) ? u.pathname.slice(prefix.length) || '/' : null;
  return { path, kind, rate, mode };
}

/** Calls `emit(lines)` every 100 ms with roughly rate/10 lines (after a little history). Returns stop(). */
function produce({ kind, rate }, emit) {
  const g = createGenerator(Math.floor(Math.random() * 1e6), Date.now() - 20_000);
  const next = () => (kind === 'mixed' ? g.nextMixed(g.formats) : g.next(kind));
  const history = [];
  for (let i = 0; i < 200; i++) history.push(...next());
  emit(history);
  let carry = 0;
  const t = setInterval(() => {
    g.setNow(Date.now());
    carry += rate / 10;
    const n = Math.floor(carry);
    carry -= n;
    const lines = [];
    for (let i = 0; i < n; i++) lines.push(...next());
    if (lines.length) emit(lines);
  }, 100);
  return () => clearInterval(t);
}

/** Split text at random positions to simulate a transport that does not respect lines. */
function randomChunks(text) {
  const out = [];
  let i = 0;
  while (i < text.length) { const n = 1 + Math.floor(Math.random() * 120); out.push(text.slice(i, i + n)); i += n; }
  return out;
}

/**
 * Mount the fake sources on an existing HTTP server under `prefix`.
 * Returns a request handler that answers matching requests and returns true.
 */
export function mountFakeSources(server, prefix = '/fake') {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const p = params(req.url, prefix);
    if (p.path !== '/ws') return;
    wss.handleUpgrade(req, socket, head, (ws) => {
      const stop = produce(p, (lines) => {
        if (ws.readyState !== ws.OPEN) return;
        if (p.mode === 'chunks') for (const c of randomChunks(lines.join('\n') + '\n')) ws.send(c);
        else ws.send(lines.join('\n'));
      });
      ws.on('close', stop);
    });
  });
  return (req, res) => {
    const p = params(req.url, prefix);
    if (p.path === null) return false;
    if (p.path === '/kinds') {
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify(KINDS));
    } else if (p.path === '/sse') {
      res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      // multi-line data uses one data: field per line; the browser joins them with \n
      const stop = produce(p, (lines) => res.write(lines.map((l) => `data: ${l}`).join('\n') + '\n\n'));
      req.on('close', stop);
    } else if (p.path === '/stream') {
      res.writeHead(200, { ...cors, 'Content-Type': 'text/plain; charset=utf-8' });
      const stop = produce(p, (lines) => { for (const c of randomChunks(lines.join('\n') + '\n')) res.write(c); });
      req.on('close', stop);
    } else {
      res.writeHead(404, cors);
      res.end(`Use ${prefix}/ws, ${prefix}/sse, ${prefix}/stream or ${prefix}/kinds`);
    }
    return true;
  };
}

if (process.argv[1]?.endsWith('fake-sources.mjs')) {
  const port = Number(process.argv[2] ?? process.env.FAKE_PORT ?? 5174);
  const server = createServer();
  const handle = mountFakeSources(server, '/fake');
  server.on('request', (req, res) => { if (!handle(req, res)) { res.writeHead(404); res.end(); } });
  server.listen(port, () => console.log(`fake sources on ws://localhost:${port}/fake/ws, http://localhost:${port}/fake/sse, http://localhost:${port}/fake/stream`));
}
