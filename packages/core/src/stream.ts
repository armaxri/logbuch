/**
 * Streaming input.
 *
 * A `LogSource` pushes data into a `LogSink`. Sources can deliver complete lines
 * (`sink.lines`) or arbitrary text chunks (`sink.text`), which are buffered until a
 * newline arrives. Implement `LogSource` yourself for any other transport.
 */

export type SourceStatus = 'connecting' | 'open' | 'closed' | 'error';

export interface LogSink {
  /** Complete lines. */
  lines(lines: string[]): void;
  /** Raw text; partial lines are kept until the next newline. */
  text(chunk: string): void;
  status?(status: SourceStatus, detail?: unknown): void;
}

export interface LogSource {
  /** Start delivering data. Returns a function that stops the source. */
  start(sink: LogSink): () => void;
}

/** Splits text chunks into lines, keeping an unfinished line until more data arrives. */
export class LineSplitter {
  /** Pieces of the unfinished line; joined only once its newline arrives (linear for long lines). */
  private parts: string[] = [];

  push(chunk: string): string[] {
    if (chunk.indexOf('\n') < 0) {
      if (chunk) this.parts.push(chunk);
      return [];
    }
    const text = this.parts.length ? this.parts.join('') + chunk : chunk;
    const lines = text.split(/\r?\n/);
    const rest = lines.pop() ?? '';
    this.parts = rest ? [rest] : [];
    return lines;
  }

  /** Return any unfinished line and clear the buffer. */
  flush(): string[] {
    const rest = this.pending;
    this.parts = [];
    return rest ? [rest] : [];
  }

  get pending(): string {
    if (this.parts.length > 1) this.parts = [this.parts.join('')];
    return this.parts[0] ?? '';
  }
}

export interface WebSocketSourceOptions {
  protocols?: string | string[];
  /**
   * `lines` (default): every message holds one or more complete lines.
   * `chunks`: messages are arbitrary pieces of text; lines are reassembled.
   */
  mode?: 'lines' | 'chunks';
  /** Convert a message to text or lines, e.g. to unwrap JSON envelopes. */
  decode?: (data: unknown) => string | string[] | null;
  /** Reconnect after the socket closes. Default: true, 2000 ms. */
  reconnect?: boolean | { delayMs: number };
  /** Inject a WebSocket implementation (tests, Node). */
  WebSocketImpl?: typeof WebSocket;
}

function deliver(sink: LogSink, mode: 'lines' | 'chunks', value: string | string[] | null) {
  if (value == null) return;
  if (Array.isArray(value)) { sink.lines(value); return; }
  if (mode === 'chunks') { sink.text(value); return; }
  const lines = value.replace(/\r/g, '').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  sink.lines(lines);
}

async function toText(data: unknown): Promise<string | null> {
  if (typeof data === 'string') return data;
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data.text();
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  return null;
}

/** Stream from a WebSocket URL or an existing socket. */
export function webSocketSource(target: string | URL | WebSocket, options: WebSocketSourceOptions = {}): LogSource {
  const mode = options.mode ?? 'lines';
  const reconnect = options.reconnect ?? true;
  const delay = typeof reconnect === 'object' ? reconnect.delayMs : 2000;
  return {
    start(sink) {
      let stopped = false;
      let socket: WebSocket | null = null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const open = () => {
        const Impl = options.WebSocketImpl ?? WebSocket;
        socket = typeof target === 'string' || target instanceof URL ? new Impl(target, options.protocols) : target;
        sink.status?.('connecting');
        socket.addEventListener('open', () => sink.status?.('open'));
        socket.addEventListener('message', async (ev: MessageEvent) => {
          const decoded = options.decode ? options.decode(ev.data) : await toText(ev.data);
          deliver(sink, mode, decoded);
        });
        socket.addEventListener('error', (ev) => sink.status?.('error', ev));
        socket.addEventListener('close', () => {
          sink.status?.('closed');
          if (!stopped && reconnect && (typeof target === 'string' || target instanceof URL)) timer = setTimeout(open, delay);
        });
      };
      open();
      return () => { stopped = true; clearTimeout(timer); socket?.close(); };
    },
  };
}

/** Stream from Server-Sent Events. Each event's data is treated like a WebSocket message. */
export function eventSourceSource(url: string | URL, options: Pick<WebSocketSourceOptions, 'mode' | 'decode'> & { event?: string } = {}): LogSource {
  const mode = options.mode ?? 'lines';
  return {
    start(sink) {
      const es = new EventSource(url);
      sink.status?.('connecting');
      es.onopen = () => sink.status?.('open');
      es.onerror = (e) => sink.status?.('error', e);
      const handler = (ev: MessageEvent) => deliver(sink, mode, options.decode ? options.decode(ev.data) : String(ev.data));
      es.addEventListener(options.event ?? 'message', handler as EventListener);
      return () => { es.close(); sink.status?.('closed'); };
    },
  };
}

/** Stream from a `ReadableStream` (e.g. `fetch(url).then(r => r.body)`). Always chunk mode. */
export function readableStreamSource(stream: ReadableStream<Uint8Array | string> | (() => Promise<ReadableStream<Uint8Array | string>>)): LogSource {
  return {
    start(sink) {
      let cancelled = false;
      let reader: ReadableStreamDefaultReader<Uint8Array | string> | undefined;
      (async () => {
        try {
          sink.status?.('connecting');
          const s = typeof stream === 'function' ? await stream() : stream;
          reader = s.getReader();
          sink.status?.('open');
          const dec = new TextDecoder();
          while (!cancelled) {
            const { value, done } = await reader.read();
            if (done) break;
            sink.text(typeof value === 'string' ? value : dec.decode(value, { stream: true }));
          }
          sink.status?.('closed');
        } catch (e) {
          if (!cancelled) sink.status?.('error', e);
        }
      })();
      return () => { cancelled = true; reader?.cancel().catch(() => {}); };
    },
  };
}

/** Build a source from a plain function – the simplest way to plug in your own transport. */
export function customSource(start: (sink: LogSink) => (() => void) | void): LogSource {
  return { start: (sink) => start(sink) ?? (() => {}) };
}

/**
 * Connect a source to a consumer with batching. Lines are collected and delivered at most
 * every `intervalMs`, which keeps high-rate streams (10k lines/s and more) cheap to render.
 */
export function connectSource(
  source: LogSource,
  onLines: (lines: string[]) => void,
  options: { intervalMs?: number; onStatus?: (s: SourceStatus, detail?: unknown) => void } = {},
): () => void {
  const splitter = new LineSplitter();
  let batch: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const interval = options.intervalMs ?? 100;
  // Never spread unbounded arrays into push(): V8 throws RangeError above ~120k arguments.
  const add = (lines: string[]) => {
    if (!lines.length) return;
    if (!batch.length) { batch = lines.slice(); return; }
    for (let i = 0; i < lines.length; i++) batch.push(lines[i]);
  };
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => { timer = undefined; const b = batch; batch = []; if (b.length) onLines(b); }, interval);
  };
  const stop = source.start({
    lines(lines) {
      add(splitter.flush());
      add(lines);
      schedule();
    },
    text(chunk) { add(splitter.push(chunk)); schedule(); },
    status(s, d) {
      if (s === 'closed') { add(splitter.flush()); schedule(); }
      options.onStatus?.(s, d);
    },
  });
  return () => { stop(); clearTimeout(timer); add(splitter.flush()); const b = batch; batch = []; if (b.length) onLines(b); };
}
