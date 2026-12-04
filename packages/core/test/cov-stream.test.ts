// Streaming transports: WebSocket (lines / chunks / binary frames / reconnect), Server-Sent Events,
// ReadableStream (lazy, errors, cancel) and connectSource batching with partial lines.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LineSplitter, connectSource, customSource, eventSourceSource, readableStreamSource, webSocketSource,
  type LogSink, type SourceStatus,
} from '../src';

type Listener = (ev: unknown) => void;
class FakeSocket {
  static all: FakeSocket[] = [];
  listeners: Record<string, Listener[]> = {};
  closed = 0;
  constructor(public url?: string | URL, public protocols?: string | string[]) { FakeSocket.all.push(this); }
  addEventListener(t: string, f: Listener) { (this.listeners[t] ??= []).push(f); }
  emit(t: string, ev: unknown = {}) { for (const f of this.listeners[t] ?? []) f(ev); }
  close() { this.closed++; }
}

function recorder() {
  const lines: string[] = [];
  const text: string[] = [];
  const states: [SourceStatus, unknown][] = [];
  const sink: LogSink = { lines: (l) => lines.push(...l), text: (c) => text.push(c), status: (s, d) => states.push([s, d]) };
  return { lines, text, states, sink, names: () => states.map((s) => s[0]) };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { FakeSocket.all = []; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('LineSplitter', () => {
  it('keeps an unfinished line across many chunks and joins it once', () => {
    const s = new LineSplitter();
    expect(s.push('ab')).toEqual([]);
    expect(s.push('')).toEqual([]);
    expect(s.push('cd')).toEqual([]);
    expect(s.pending).toBe('abcd');
    expect(s.push('e\r\nf\ng')).toEqual(['abcde', 'f']);
    expect(s.pending).toBe('g');
    expect(s.flush()).toEqual(['g']);
    expect(s.flush()).toEqual([]);
    expect(s.pending).toBe('');
  });
});

describe('webSocketSource', () => {
  it('opens the URL with the protocols and reports connecting / open / error / closed', () => {
    const r = recorder();
    const stop = webSocketSource('ws://h/logs', { WebSocketImpl: FakeSocket as never, protocols: ['v1'], reconnect: false }).start(r.sink);
    const ws = FakeSocket.all[0];
    expect(ws.url).toBe('ws://h/logs');
    expect(ws.protocols).toEqual(['v1']);
    ws.emit('open');
    const err = { type: 'error' };
    ws.emit('error', err);
    ws.emit('close');
    expect(r.names()).toEqual(['connecting', 'open', 'error', 'closed']);
    expect(r.states[2][1]).toBe(err);
    stop();
    expect(ws.closed).toBe(1);
  });

  it('lines mode: strips CR, drops the final empty line; string arrays from decode go through unchanged', async () => {
    const r = recorder();
    webSocketSource(new URL('ws://h/'), { WebSocketImpl: FakeSocket as never, reconnect: false }).start(r.sink);
    const ws = FakeSocket.all[0];
    ws.emit('message', { data: 'a\r\nb\n' });
    await tick();
    expect(r.lines).toEqual(['a', 'b']);

    const r2 = recorder();
    webSocketSource('ws://h/', { WebSocketImpl: FakeSocket as never, reconnect: false, decode: (d) => (d === 'skip' ? null : JSON.parse(String(d)) as string[]) }).start(r2.sink);
    FakeSocket.all[1].emit('message', { data: '["x","y\\r"]' });
    FakeSocket.all[1].emit('message', { data: 'skip' });
    await tick();
    expect(r2.lines).toEqual(['x', 'y\r']); // arrays are complete lines: no splitting or trimming
    expect(r2.text).toEqual([]);
  });

  it('chunks mode passes text on raw; binary frames (Blob, ArrayBuffer) are decoded, other data ignored', async () => {
    const r = recorder();
    webSocketSource('ws://h/', { WebSocketImpl: FakeSocket as never, mode: 'chunks', reconnect: false }).start(r.sink);
    const ws = FakeSocket.all[0];
    ws.emit('message', { data: 'part' });
    ws.emit('message', { data: new Blob(['blob ü']) });
    ws.emit('message', { data: new TextEncoder().encode('buf ✓').buffer });
    ws.emit('message', { data: 42 });
    await new Promise((res) => setTimeout(res, 20));
    expect(r.text.sort()).toEqual(['blob ü', 'buf ✓', 'part']);
    expect(r.lines).toEqual([]);
  });

  it('reconnects after the default 2 s; not after stop(), and never for a socket passed in', () => {
    vi.useFakeTimers();
    const r = recorder();
    const stop = webSocketSource('ws://h/', { WebSocketImpl: FakeSocket as never }).start(r.sink);
    FakeSocket.all[0].emit('close');
    vi.advanceTimersByTime(1999);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
    expect(r.names()).toEqual(['connecting', 'closed', 'connecting']);
    // a close that is already scheduled to reconnect is cancelled by stop()
    FakeSocket.all[1].emit('close');
    stop();
    vi.advanceTimersByTime(5000);
    expect(FakeSocket.all).toHaveLength(2);
    expect(FakeSocket.all[1].closed).toBe(1);

    const given = new FakeSocket();
    const r2 = recorder();
    const stop2 = webSocketSource(given as never, { reconnect: { delayMs: 10 } }).start(r2.sink);
    given.emit('close');
    vi.advanceTimersByTime(100);
    expect(FakeSocket.all).toHaveLength(3); // only `given`
    stop2();
    expect(given.closed).toBe(1);
  });

  it('reconnect: false keeps the source closed', () => {
    vi.useFakeTimers();
    const r = recorder();
    webSocketSource('ws://h/', { WebSocketImpl: FakeSocket as never, reconnect: false }).start(r.sink);
    FakeSocket.all[0].emit('close');
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('falls back to the global WebSocket', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    webSocketSource('ws://g/', { reconnect: false }).start(recorder().sink);
    expect(FakeSocket.all[0].url).toBe('ws://g/');
  });
});

describe('eventSourceSource', () => {
  class FakeES {
    static all: FakeES[] = [];
    onopen: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    listeners: Record<string, ((ev: { data: unknown }) => void)[]> = {};
    closed = false;
    constructor(public url: string | URL) { FakeES.all.push(this); }
    addEventListener(t: string, f: (ev: { data: unknown }) => void) { (this.listeners[t] ??= []).push(f); }
    emit(t: string, data: unknown) { for (const f of this.listeners[t] ?? []) f({ data }); }
    close() { this.closed = true; }
  }
  beforeEach(() => { FakeES.all = []; vi.stubGlobal('EventSource', FakeES); });

  it('delivers message events as lines and reports status; stopping closes the connection', () => {
    const r = recorder();
    const stop = eventSourceSource('http://h/sse').start(r.sink);
    const es = FakeES.all[0];
    expect(es.url).toBe('http://h/sse');
    es.onopen!();
    es.emit('message', 'one\ntwo\n');
    es.emit('message', 7);
    es.onerror!('boom');
    expect(r.lines).toEqual(['one', 'two', '7']);
    stop();
    expect(es.closed).toBe(true);
    expect(r.states).toEqual([['connecting', undefined], ['open', undefined], ['error', 'boom'], ['closed', undefined]]);
  });

  it('listens to a named event, decodes it, and in chunks mode reassembles lines', () => {
    const r = recorder();
    eventSourceSource('http://h/sse', { event: 'log', mode: 'chunks', decode: (d) => (JSON.parse(String(d)) as { t: string }).t }).start(r.sink);
    const es = FakeES.all[0];
    es.emit('message', '{"t":"ignored"}');
    es.emit('log', '{"t":"par"}');
    es.emit('log', '{"t":"tial\\n"}');
    expect(r.text).toEqual(['par', 'tial\n']);

    const got: string[] = [];
    const stop = connectSource(eventSourceSource('http://h/2', { event: 'log', mode: 'chunks', decode: (d) => String(d) }), (l) => got.push(...l), { intervalMs: 0 });
    FakeES.all[1].emit('log', 'ab');
    FakeES.all[1].emit('log', 'c\nd');
    stop();
    expect(got).toEqual(['abc', 'd']);
  });
});

describe('readableStreamSource', () => {
  const streamOf = (chunks: (string | Uint8Array)[]) => new ReadableStream<string | Uint8Array>({
    start(c) { for (const x of chunks) c.enqueue(x); c.close(); },
  });

  it('accepts a lazy stream factory and string chunks', async () => {
    const r = recorder();
    readableStreamSource(async () => streamOf(['a\n', 'b'])).start(r.sink);
    await new Promise((res) => setTimeout(res, 10));
    expect(r.text).toEqual(['a\n', 'b']);
    expect(r.names()).toEqual(['connecting', 'open', 'closed']);
  });

  it('reports a failing factory or read as error', async () => {
    const r = recorder();
    readableStreamSource(() => Promise.reject(new Error('404'))).start(r.sink);
    await tick();
    expect(r.names()).toEqual(['connecting', 'error']);
    expect((r.states[1][1] as Error).message).toBe('404');

    const r2 = recorder();
    readableStreamSource(new ReadableStream({ pull(c) { c.error(new Error('reset')); } })).start(r2.sink);
    await new Promise((res) => setTimeout(res, 10));
    expect(r2.names()).toEqual(['connecting', 'open', 'error']);
  });

  it('stop() cancels the reader; a stopped stream reports no error and no more text', async () => {
    let cancelled: unknown = 'no';
    let ctrl!: ReadableStreamDefaultController<string>;
    const rs = new ReadableStream<string>({ start(c) { ctrl = c; }, cancel(reason) { cancelled = reason; } });
    const r = recorder();
    const stop = readableStreamSource(rs).start(r.sink);
    await tick();
    ctrl.enqueue('first');
    await tick();
    stop();
    await tick();
    expect(cancelled).toBeUndefined();
    expect(r.text).toEqual(['first']);
    expect(r.names()).not.toContain('error');
  });
});

describe('connectSource', () => {
  it('a close flushes the unfinished line; complete lines flush it first; stop flushes the rest', () => {
    vi.useFakeTimers();
    let sink!: LogSink;
    const got: string[][] = [];
    const states: SourceStatus[] = [];
    const stopSrc = vi.fn();
    const stop = connectSource(customSource((s) => { sink = s; return stopSrc; }), (l) => got.push(l), { intervalMs: 50, onStatus: (s) => states.push(s) });
    sink.text('head');
    sink.lines(['full']);           // the partial "head" is a line of its own, before "full"
    sink.text('tail');
    sink.status!('closed');
    vi.advanceTimersByTime(50);
    expect(got).toEqual([['head', 'full', 'tail']]);
    expect(states).toEqual(['closed']);
    sink.text('late');
    stop();
    expect(stopSrc).toHaveBeenCalledOnce();
    expect(got).toEqual([['head', 'full', 'tail'], ['late']]);
    vi.advanceTimersByTime(100);
    expect(got).toHaveLength(2);
  });

  it('batches deliveries within the interval into one call and skips empty batches', () => {
    vi.useFakeTimers();
    let sink!: LogSink;
    const got: string[][] = [];
    const stop = connectSource(customSource((s) => { sink = s; }), (l) => got.push(l));
    sink.lines(['a']);
    sink.lines(['b', 'c']);
    vi.advanceTimersByTime(100);
    expect(got).toEqual([['a', 'b', 'c']]);
    sink.lines([]);
    vi.advanceTimersByTime(100);
    expect(got).toHaveLength(1);
    sink.text('no newline');
    stop();
    expect(got).toEqual([['a', 'b', 'c'], ['no newline']]);
  });
});
