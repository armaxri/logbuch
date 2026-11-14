/**
 * Decoding of bytes appended to a followed file. A chunk may end in the middle of a multi-byte character
 * (UTF-8) or of a code unit (UTF-16), so a streaming `TextDecoder` keeps the incomplete bytes for the next
 * chunk; an unfinished last line is kept as well.
 */

export type TailEncoding = 'utf-8' | 'utf-16le' | 'utf-16be';

/** Encoding of a file from its first bytes (BOM); UTF-8 without one. */
export function encodingOf(head: Uint8Array): TailEncoding {
  if (head[0] === 0xff && head[1] === 0xfe) return 'utf-16le';
  if (head[0] === 0xfe && head[1] === 0xff) return 'utf-16be';
  return 'utf-8';
}

export class TailDecoder {
  private decoder: TextDecoder;
  private partial = '';

  constructor(readonly encoding: TailEncoding = 'utf-8') {
    // ignoreBOM: a BOM is only at the start of the file, which was read already
    this.decoder = new TextDecoder(encoding, { ignoreBOM: true });
  }

  /** Feed appended bytes; returns the lines completed by them (without line endings). */
  push(bytes: Uint8Array): string[] {
    const text = this.partial + this.decoder.decode(bytes, { stream: true });
    const lines = text.replace(/\r/g, '').split('\n');
    this.partial = lines.pop() ?? '';
    return lines;
  }

  /** The unfinished last line (e.g. when the file is closed). */
  get pending(): string { return this.partial; }
}

/** The part of a file system a polled (remote or virtual) file needs. `readRange` is used when a file system has one. */
export interface PollFileSystem<U> {
  stat(uri: U): PromiseLike<{ size: number; mtime: number }>;
  readFile(uri: U): PromiseLike<Uint8Array>;
  readRange?(uri: U, offset: number, length: number): PromiseLike<Uint8Array>;
}

/** What is known about a polled file: bytes read so far, modification time and its first bytes. */
export interface PollState { offset: number; mtime?: number; head?: Uint8Array }

/** Bytes kept from the start of a file to notice that it was replaced (not only appended to). */
export const HEAD_BYTES = 64;

export const headOf = (bytes: Uint8Array) => bytes.slice(0, HEAD_BYTES);

const sameHead = (a: Uint8Array | undefined, all: Uint8Array) => {
  if (!a) return true;
  if (all.length < a.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== all[i]) return false;
  return true;
};

/**
 * One poll of a followed file on a file system without change events. `stat` first: nothing is read while the size
 * stays the same (and the modification time, when it is known). When it grew, only the new bytes are read where the
 * file system can read a range; otherwise the file is read once and only the new bytes are returned (and decoded by
 * the caller). A smaller file, or one whose first bytes changed, was truncated or replaced: `reset`.
 */
export async function pollAppended<U>(fs: PollFileSystem<U>, uri: U, st: PollState): Promise<{ kind: 'none' } | { kind: 'reset' } | { kind: 'append'; bytes: Uint8Array }> {
  const stat = await fs.stat(uri);
  if (stat.size < st.offset) return { kind: 'reset' };
  if (stat.size === st.offset) {
    if (st.mtime === undefined || stat.mtime === st.mtime) return { kind: 'none' };
    // same size but written again: replaced by another file of the same length?
    const all = await fs.readFile(uri);
    if (!sameHead(st.head, all)) return { kind: 'reset' };
    st.mtime = stat.mtime;
    return { kind: 'none' };
  }
  if (fs.readRange) {
    const bytes = await fs.readRange(uri, st.offset, stat.size - st.offset);
    st.offset += bytes.length;
    st.mtime = stat.mtime;
    return { kind: 'append', bytes };
  }
  const all = await fs.readFile(uri);
  if (all.length < st.offset || !sameHead(st.head, all)) return { kind: 'reset' };
  const bytes = all.subarray(st.offset);
  st.offset = all.length;
  st.mtime = stat.mtime;
  return { kind: 'append', bytes };
}
