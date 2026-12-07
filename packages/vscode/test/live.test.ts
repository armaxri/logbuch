import { afterEach, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import * as net from 'node:net';
import { WebSocketServer } from 'ws';
import { parseLiveTarget, rememberTarget, startLive, type LiveStatus } from '../src/live';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 3000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timeout'); await wait(20); } }

const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach((f) => f()); });

function collect() {
  const lines: string[] = [], status: [LiveStatus, string?][] = [];
  return { lines, status, h: { lines: (l: string[]) => lines.push(...l), status: (s: LiveStatus, d?: string) => status.push([s, d]) } };
}
const port = (s: net.Server | http.Server) => (s.address() as net.AddressInfo).port;

describe('parseLiveTarget', () => {
  it('recognises every kind', () => {
    expect(parseLiveTarget('wss://h/x')).toEqual({ kind: 'ws', target: 'wss://h/x' });
    expect(parseLiveTarget('https://h/events')).toEqual({ kind: 'sse', target: 'https://h/events' });
    expect(parseLiveTarget('tcp://localhost:5170')).toEqual({ kind: 'tcp', target: 'localhost:5170' });
    expect(parseLiveTarget('10.0.0.2:514')).toEqual({ kind: 'tcp', target: '10.0.0.2:514' });
    expect(parseLiveTarget('$ journalctl -f')).toEqual({ kind: 'command', target: 'journalctl -f' });
    expect(parseLiveTarget('ftp://x')).toMatch(/is no/);
  });
  it('remembers recent targets', () => {
    expect(rememberTarget(['a', 'b', 'c'], 'b', 2)).toEqual(['b', 'a']);
  });
});

describe('startLive', () => {
  it('WebSocket: messages with several lines, reconnect after the server closed', async () => {
    const wss = new WebSocketServer({ port: 0 });
    await new Promise((r) => wss.on('listening', r));
    let n = 0;
    wss.on('connection', (s) => { n++; s.send(`hello ${n}\nsecond ${n}\n`); if (n === 1) setTimeout(() => s.close(), 50); });
    cleanup.push(() => wss.close());
    const c = collect();
    const stop = startLive({ kind: 'ws', target: `ws://127.0.0.1:${(wss.address() as net.AddressInfo).port}` }, c.h, { delayMs: 50 });
    cleanup.push(stop);
    await until(() => c.lines.length >= 4);
    expect(c.lines).toEqual(['hello 1', 'second 1', 'hello 2', 'second 2']);
    expect(c.status.map((s) => s[0])).toEqual(expect.arrayContaining(['connecting', 'open', 'closed']));
    stop();
    expect(c.status.at(-1)![0]).toBe('closed');
  });

  it('Server-Sent Events: data fields, multi-line data, comments', async () => {
    const srv = http.createServer((_q, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': keep-alive\n\ndata: one\n\ndata: two\ndata: thr');
      setTimeout(() => res.write('ee\n\n'), 30);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    cleanup.push(() => srv.close());
    const c = collect();
    cleanup.push(startLive({ kind: 'sse', target: `http://127.0.0.1:${port(srv)}/` }, c.h, { reconnect: false }));
    await until(() => c.lines.length >= 3);
    expect(c.lines).toEqual(['one', 'two', 'three']);
  });

  it('TCP: chunks split inside lines and characters', async () => {
    const srv = net.createServer((s) => { const b = Buffer.from('a ü\nb'); s.write(b.subarray(0, 3)); setTimeout(() => { s.write(b.subarray(3)); s.end('c\n'); }, 30); });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    cleanup.push(() => srv.close());
    const c = collect();
    cleanup.push(startLive({ kind: 'tcp', target: `127.0.0.1:${port(srv)}` }, c.h, { reconnect: false }));
    await until(() => c.lines.length >= 2);
    expect(c.lines).toEqual(['a ü', 'bc']);
  });

  it('command: stdout and stderr, exit code, no restart', async () => {
    const c = collect();
    cleanup.push(startLive({ kind: 'command', target: 'echo out; echo err 1>&2; exit 3' }, c.h));
    await until(() => c.status.some((s) => s[0] === 'error'));
    expect(c.lines.sort()).toEqual(['err', 'out']);
    expect(c.status.at(-1)).toEqual(['error', 'exit code 3']);
  });

  it('command: optional restart with a growing delay', async () => {
    const c = collect();
    cleanup.push(startLive({ kind: 'command', target: 'echo run' }, c.h, { restartCommand: true, delayMs: 40, maxDelayMs: 200 }));
    const waits = () => c.status.filter((s) => /^restarting in/.test(s[1] ?? '')).map((s) => s[1]);
    // the third wait is announced when the third run has exited – after its line arrived, so wait for the waits
    await until(() => c.lines.length >= 3 && waits().length >= 3);
    expect(c.lines.slice(0, 3)).toEqual(['run', 'run', 'run']);
    expect(waits().slice(0, 3)).toEqual(['restarting in 40 ms', 'restarting in 80 ms', 'restarting in 160 ms']);
  });

  it('reports errors and retries', async () => {
    const c = collect();
    const srv = net.createServer(); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const p = port(srv); srv.close();
    const stop = startLive({ kind: 'tcp', target: `127.0.0.1:${p}` }, c.h, { delayMs: 30 });
    cleanup.push(stop);
    await until(() => c.status.filter((s) => s[0] === 'error').length >= 2);
    expect(c.status.some((s) => /reconnecting/.test(s[1] ?? ''))).toBe(true);
  });
});
