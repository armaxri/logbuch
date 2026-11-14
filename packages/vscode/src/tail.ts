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
