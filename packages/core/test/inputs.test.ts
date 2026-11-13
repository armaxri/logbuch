import { describe, expect, it, afterEach } from 'vitest';
import { gzipSync } from 'node:zlib';
// @ts-expect-error plain JS helper
import { tar, zip } from '../../../scripts/archive.mjs';
import { decodeFile, decodeFiles, groupRotated, registerDecoder, rotationOf, unregisterDecoder, type InputDecoder } from '../src';

const A = 'line a1\nline a2\n';
const B = 'line b1\n';

describe('input decoders', () => {
  afterEach(() => unregisterDecoder('rec'));

  it('reads text, UTF-16 and gzip', async () => {
    expect(await decodeFile('a.log', A)).toEqual([{ name: 'a.log', text: A }]);
    const u16 = new Uint8Array([0xff, 0xfe, ...[...'hi\n'].flatMap((c) => [c.charCodeAt(0), 0])]);
    expect((await decodeFile('u.log', u16))[0].text).toBe('hi\n');
    expect(await decodeFile('a.log.gz', gzipSync(A))).toEqual([{ name: 'a.log', text: A }]);
  });

  it('reads zip and tar.gz archives with several logs', async () => {
    const z = await decodeFile('logs.zip', zip([{ name: 'x/a.log', data: A }, { name: 'x/', data: '' }, { name: 'b.log.gz', data: gzipSync(B) }]));
    expect(z).toEqual([{ name: 'x/a.log', text: A }, { name: 'b.log', text: B }]);
    const t = await decodeFile('logs.tgz', gzipSync(tar([{ name: 'a.log', data: A }, { name: 'b.log', data: B }])));
    expect(t.map((x) => x.name)).toEqual(['a.log', 'b.log']);
  });

  it('refuses unknown binary data but accepts registered decoders', async () => {
    const bin = new Uint8Array([0x52, 0x45, 0x43, 0x31, 0, 0, 0, 3, 0, 0, 1, 2]);
    await expect(decodeFile('x.rec', bin)).rejects.toThrow(/registerDecoder/);
    const rec: InputDecoder = { id: 'rec', name: 'REC', test: (_n, h) => String.fromCharCode(...h.slice(0, 4)) === 'REC1', decode: (name, d) => [{ name, text: `records: ${d[7]}` }] };
    registerDecoder(rec);
    expect(await decodeFile('x.rec', bin)).toEqual([{ name: 'x.rec', text: 'records: 3' }]);
    const { logs, errors } = await decodeFiles([{ name: 'x.rec', data: bin }, { name: 'bad.zip', data: new Uint8Array([0x50, 0x4b, 3, 4, 0]) }]);
    expect(logs).toHaveLength(1);
    expect(errors[0]).toMatch(/bad.zip/);
  });

  it('joins rotated files oldest first', () => {
    expect(rotationOf('logs/app.log.2')).toEqual({ base: 'logs/app.log', age: 2 });
    expect(rotationOf('app.1.log')).toEqual({ base: 'app.log', age: 1 });
    expect(rotationOf('gw-01.log')).toEqual({ base: 'gw-01.log', age: 0 });
    const g = groupRotated([
      { name: 'app.log', text: 'new\n' }, { name: 'app.log.2', text: 'oldest\n' }, { name: 'app.log.1', text: 'old\n' }, { name: 'other.log', text: 'x' },
      { name: 'svc-2026-11-13.log', text: 'd13' }, { name: 'svc-2026-11-12.log', text: 'd12' },
    ]);
    expect(g.map((x) => [x.name, x.text, x.parts.length])).toEqual([['app.log', 'oldest\nold\nnew', 3], ['other.log', 'x', 1], ['svc.log', 'd12\nd13', 2]]);
  });
});
