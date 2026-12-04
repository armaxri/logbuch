/**
 * Live sources that run in the extension host (the webview's content security policy blocks connections):
 * WebSocket, Server-Sent Events, a TCP socket and – in trusted workspaces – the output of a shell command.
 * Lines are reassembled from chunks, the status is reported, and network sources reconnect with a backoff.
 */
import * as net from 'node:net';
import { spawn } from 'node:child_process';
import WebSocketImpl from 'ws';
import { TailDecoder } from './tail';

export type LiveKind = 'ws' | 'sse' | 'tcp' | 'command';
export type LiveStatus = 'connecting' | 'open' | 'closed' | 'error';
export interface LiveTarget { kind: LiveKind; target: string }

/**
 * What the user typed: `ws://` / `wss://` → WebSocket, `http(s)://` → Server-Sent Events, `tcp://host:port` or
 * `host:port` → TCP, `$ command` (or `cmd:` / `command:`) → output of a shell command.
 */
export function parseLiveTarget(input: string): LiveTarget | string {
  const t = input.trim();
  if (!t) return 'Enter a URL, host:port or $ command';
  if (/^wss?:\/\//i.test(t)) return { kind: 'ws', target: t };
  if (/^https?:\/\//i.test(t)) return { kind: 'sse', target: t };
  let m = /^(?:\$|cmd:|command:)\s*(.+)$/i.exec(t);
  if (m) return { kind: 'command', target: m[1].trim() };
  m = /^(?:tcp:\/\/)?(\[[^\]]+\]|[\w.-]+):(\d{1,5})\/?$/i.exec(t);
  if (m && +m[2] > 0 && +m[2] < 65536) return { kind: 'tcp', target: `${m[1]}:${m[2]}` };
  return `“${t}” is no ws://, wss://, http(s)://, host:port or $ command`;
}

export const describeTarget = (t: LiveTarget) => (t.kind === 'command' ? `$ ${t.target}` : t.kind === 'tcp' ? `tcp://${t.target}` : t.target);

export interface LiveHandlers {
  lines(lines: string[]): void;
  status(status: LiveStatus, detail?: string): void;
}

export interface LiveOptions {
  /** Reconnect network sources after they closed or failed (default true). */
  reconnect?: boolean;
  /** First reconnect delay in ms (doubles up to `maxDelayMs`). */
  delayMs?: number;
  maxDelayMs?: number;
  /** Working directory of commands. */
  cwd?: string;
  /**
   * Start a shell command again when it ended (default false), with the same growing delay; the delay starts over
   * once a run lasted at least `stableMs`.
   */
  restartCommand?: boolean;
  /** A command run at least this long (ms) counts as healthy: the next restart waits `delayMs` again (default 10 s). */
  stableMs?: number;
}

/** Start a live source; returns a function that disconnects it for good. */
export function startLive(target: LiveTarget, h: LiveHandlers, options: LiveOptions = {}): () => void {
  let stopped = false;
  let stopCurrent: (() => void) | null = null;
  let timer: NodeJS.Timeout | undefined;
  let delay = options.delayMs ?? 1000;
  const maxDelay = options.maxDelayMs ?? 30_000;
  const command = target.kind === 'command';
  const reconnect = command ? !!options.restartCommand : options.reconnect !== false;
  const stableMs = options.stableMs ?? 10_000;

  const run = () => {
    if (stopped) return;
    h.status('connecting', describeTarget(target));
    let ended = false;
    let openedAt: number | null = null;
    const end = (status: 'closed' | 'error', detail?: string) => {
      if (ended || stopped) return;
      ended = true;
      stopCurrent = null;
      h.status(status, detail);
      if (reconnect) {
        // a command that keeps exiting right away must not be restarted every second
        if (command && openedAt !== null && Date.now() - openedAt >= stableMs) delay = options.delayMs ?? 1000;
        const secs = delay < 1000 ? `${delay} ms` : `${Math.round(delay / 1000)} s`;
        h.status('connecting', command ? `restarting in ${secs}` : `reconnecting in ${secs}`);
        timer = setTimeout(run, delay);
        delay = Math.min(delay * 2, maxDelay);
      }
    };
    const opened = () => {
      openedAt = Date.now();
      // network sources: a connection that opened resets the delay; commands only after a stable run (see `end`)
      if (!command) delay = options.delayMs ?? 1000;
      h.status('open', describeTarget(target));
    };
    try {
      stopCurrent = OPENERS[target.kind](target.target, { lines: h.lines, opened, end }, options);
    } catch (e) {
      end('error', (e as Error).message);
    }
  };
  run();
  return () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    stopCurrent?.();
    h.status('closed', 'disconnected');
  };
}

interface Conn { lines(l: string[]): void; opened(): void; end(s: 'closed' | 'error', detail?: string): void }
type Opener = (target: string, c: Conn, o: LiveOptions) => () => void;

/** Text messages may hold several lines (or end without a newline). */
const messageLines = (text: string) => { const l = text.replace(/\r/g, '').split('\n'); if (l.length > 1 && l[l.length - 1] === '') l.pop(); return l; };

const OPENERS: Record<LiveKind, Opener> = {
  ws(url, c) {
    const ws = new WebSocketImpl(url);
    ws.on('open', () => c.opened());
    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
      const text = Array.isArray(data) ? Buffer.concat(data).toString('utf8') : Buffer.from(data as ArrayBuffer).toString('utf8');
      c.lines(messageLines(text));
    });
    ws.on('error', (e: Error) => c.end('error', e.message));
    ws.on('close', () => c.end('closed'));
    return () => { ws.removeAllListeners(); ws.on('error', () => {}); ws.terminate(); };
  },

  sse(url, c) {
    const abort = new AbortController();
    (async () => {
      const res = await fetch(url, { headers: { Accept: 'text/event-stream' }, signal: abort.signal });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      c.opened();
      const dec = new TailDecoder();
      let data: string[] = [];
      const reader = res.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const out: string[] = [];
        for (const l of dec.push(value)) {
          if (l === '') { if (data.length) for (const x of messageLines(data.join('\n'))) out.push(x); data = []; continue; }
          if (l.startsWith(':')) continue; // comment / keep-alive
          const m = /^([^:]*)(?::\s?(.*))?$/.exec(l)!;
          if (m[1] === 'data') data.push(m[2] ?? '');
        }
        if (out.length) c.lines(out);
      }
      c.end('closed');
    })().catch((e: Error) => { if (!abort.signal.aborted) c.end('error', e.message); });
    return () => abort.abort();
  },

  tcp(target, c) {
    const i = target.lastIndexOf(':');
    const host = target.slice(0, i).replace(/^\[|\]$/g, ''), port = +target.slice(i + 1);
    const dec = new TailDecoder();
    const sock = net.connect({ host, port }, () => c.opened());
    sock.on('data', (b: Buffer) => { const l = dec.push(b); if (l.length) c.lines(l); });
    sock.on('error', (e) => c.end('error', e.message));
    sock.on('close', () => { if (dec.pending) c.lines([dec.pending]); c.end('closed'); });
    return () => { sock.removeAllListeners(); sock.on('error', () => {}); sock.destroy(); };
  },

  command(cmd, c, o) {
    const child = spawn(cmd, { shell: true, cwd: o.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = new TailDecoder(), err = new TailDecoder();
    child.stdout!.on('data', (b: Buffer) => { const l = out.push(b); if (l.length) c.lines(l); });
    child.stderr!.on('data', (b: Buffer) => { const l = err.push(b); if (l.length) c.lines(l); });
    child.on('spawn', () => c.opened());
    child.on('error', (e) => c.end('error', e.message));
    child.on('close', (code) => {
      const rest = [out.pending, err.pending].filter(Boolean);
      if (rest.length) c.lines(rest);
      c.end(code ? 'error' : 'closed', code ? `exit code ${code}` : 'process ended');
    });
    return () => { child.removeAllListeners(); child.kill(); };
  },
};

/** Recent targets, newest first, without duplicates. */
export function rememberTarget(list: string[], text: string, max = 10): string[] {
  return [text, ...list.filter((x) => x !== text)].slice(0, max);
}
