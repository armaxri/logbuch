import { describe, expect, it } from 'vitest';
import { tailLines, needsDecoder } from '../src/files';
import { viewOf } from '../src/share';

describe('large files', () => {
  it('keeps the last lines of a file read as a stream', async () => {
    const text = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\r\n') + '\n';
    const { lines, skipped } = await tailLines(new Blob([text]), 10);
    expect(skipped).toBe(990);
    expect(lines).toEqual(Array.from({ length: 10 }, (_, i) => `line ${990 + i}`));
  });
  it('keeps everything when the file is short, also without a final newline', async () => {
    const { lines, skipped } = await tailLines(new Blob(['a\nb\nc']), 10);
    expect([lines, skipped]).toEqual([['a', 'b', 'c'], 0]);
  });
  it('sends archives and compressed files to the decoders', () => {
    expect(['a.gz', 'b.zip', 'c.tar', 'd.tgz'].every(needsDecoder)).toBe(true);
    expect(needsDecoder('app.log')).toBe(false);
  });
});

describe('shared view', () => {
  it('takes filters, search and time settings – not bookmarks, notes or empty values', () => {
    const v = viewOf({ query: 'nack', excluded: { level: ['DEBUG'] }, included: {}, bookmarks: [{ line: 3 }], timeFormat: 'iso', colWidths: { time: 100 } } as never);
    expect(v).toEqual({ query: 'nack', excluded: { level: ['DEBUG'] }, timeFormat: 'iso' });
  });
});
