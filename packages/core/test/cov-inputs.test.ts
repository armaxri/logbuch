// Archive edge cases: tar ustar prefixes, GNU long names, non-file entries; damaged / unsupported ZIPs;
// environments without DecompressionStream; date-rotated names.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
// @ts-expect-error plain JS helper
import { zip } from '../../../scripts/archive.mjs';
import { decodeFile, decodeFiles, groupRotated, rotationOf } from '../src';

afterEach(() => vi.unstubAllGlobals());

/** One tar entry with full control over the header fields. */
function tarEntry(o: { name: string; data?: string; type?: string; prefix?: string; size?: string }): Buffer {
  const data = Buffer.from(o.data ?? '');
  const h = Buffer.alloc(512);
  h.write(o.name, 0, 100);
  h.write(o.size ?? data.length.toString(8).padStart(11, '0') + '\0', 124);
  if (o.type !== undefined) h.write(o.type, 156); // unset = NUL (old-style regular file)
  h.write('ustar\0', 257);
  if (o.prefix) h.write(o.prefix, 345, 155);
  return Buffer.concat([h, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}
const tarOf = (...e: Buffer[]) => Buffer.concat([...e, Buffer.alloc(1024)]);

describe('tar', () => {
  it('joins the ustar prefix with the name, reads NUL-typed files and skips directories and links', async () => {
    const t = tarOf(
      tarEntry({ name: 'dir/', type: '5' }),
      tarEntry({ name: 'app.log', prefix: 'var/log', data: 'A\n', type: '0' }),
      tarEntry({ name: 'old.log', data: 'O\n' }),
      tarEntry({ name: 'link.log', type: '2' }),
    );
    expect(await decodeFile('x.tar', t)).toEqual([{ name: 'var/log/app.log', text: 'A\n' }, { name: 'old.log', text: 'O\n' }]);
  });

  it('uses a GNU long name (type L) for the following entry only', async () => {
    const long = `${'very-long-directory-name/'.repeat(6)}service.log`;
    const t = tarOf(
      tarEntry({ name: '././@LongLink', type: 'L', data: `${long}\0` }),
      tarEntry({ name: long.slice(0, 99), data: 'L\n', type: '0' }),
      tarEntry({ name: 'next.log', data: 'N\n', type: '0' }),
    );
    expect((await decodeFile('x.tar', t)).map((l) => l.name)).toEqual([long, 'next.log']);
  });

  it('an empty size field reads as an empty file', async () => {
    const t = tarOf(tarEntry({ name: 'empty.log', size: '            ', type: '0' }), tarEntry({ name: 'b.log', data: 'B', type: '0' }));
    expect(await decodeFile('x.tar', t)).toEqual([{ name: 'empty.log', text: '' }, { name: 'b.log', text: 'B' }]);
  });
});

describe('zip errors', () => {
  const base = (): Buffer => zip([{ name: 'a.log', data: 'hello\n' }]);
  const dir = (z: Buffer) => z.readUInt32LE(z.length - 22 + 16);

  it('reads a valid archive', async () => {
    expect(await decodeFile('ok.zip', base())).toEqual([{ name: 'a.log', text: 'hello\n' }]);
  });

  it('refuses archives without an end record, ZIP64, a damaged directory, encryption and unknown methods', async () => {
    const noEnd = base().subarray(0, 40);
    const z64 = base(); z64.writeUInt32LE(0xffffffff, z64.length - 22 + 16);
    const damaged = base(); damaged.writeUInt32LE(0, dir(damaged));
    const enc = base(); enc.writeUInt16LE(1, dir(enc) + 8);
    const lzma = base(); lzma.writeUInt16LE(14, dir(lzma) + 10);
    const { logs, errors } = await decodeFiles([
      { name: 'noend.zip', data: noEnd }, { name: 'z64.zip', data: z64 }, { name: 'dmg.zip', data: damaged },
      { name: 'enc.zip', data: enc }, { name: 'lzma.zip', data: lzma }, { name: 'fine.log', data: 'ok' },
    ]);
    expect(logs).toEqual([{ name: 'fine.log', text: 'ok' }]);
    expect(errors).toEqual([
      'noend.zip: not a readable ZIP archive',
      'z64.zip: ZIP64 archives are not supported',
      'dmg.zip: damaged ZIP directory',
      'enc.zip: a.log is encrypted',
      'lzma.zip: a.log uses an unsupported compression method (14)',
    ]);
  });

  it('reads stored (uncompressed) entries and skips __MACOSX metadata', async () => {
    const stored = (name: string, text: string) => {
      const data = Buffer.from(text), n = Buffer.from(name);
      const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
      const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(n.length, 28);
      return { local: Buffer.concat([local, n, data]), central: Buffer.concat([central, n]) };
    };
    const a = stored('__MACOSX/._a.log', 'junk'), b = stored('b.log', 'plain\n');
    b.central.writeUInt32LE(a.local.length, 42);
    const cd = Buffer.concat([a.central, b.central]);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(2, 10); end.writeUInt32LE(a.local.length + b.local.length, 16);
    const z = Buffer.concat([a.local, b.local, cd, end]);
    expect(await decodeFile('s.zip', z)).toEqual([{ name: 'b.log', text: 'plain\n' }]);
  });
});

describe('gzip', () => {
  it('a bare ".gz" gets a name; without DecompressionStream the error says why', async () => {
    expect(await decodeFile('.gz', gzipSync('x\n'))).toEqual([{ name: '.gz.out', text: 'x\n' }]);
    vi.stubGlobal('DecompressionStream', undefined);
    await expect(decodeFile('a.log.gz', gzipSync('x'))).rejects.toThrow('gzip decompression is not available in this environment');
  });
});

describe('rotation by date', () => {
  it('dates with and without a time and extension order oldest first', () => {
    expect(rotationOf('logs/app-20261110').base).toBe('logs/app');
    expect(rotationOf('app_2026-11-10T0930.log').base).toBe('app.log');
    const g = groupRotated([
      { name: 'app-2026-11-12.log', text: 'c\n' },
      { name: 'app_2026-11-10T0930.log', text: 'a\n' },
      { name: 'app.2026-11-11-235959.log', text: 'b\n' },
    ]);
    expect(g).toEqual([{ name: 'app.log', text: 'a\nb\nc', parts: ['app_2026-11-10T0930.log', 'app.2026-11-11-235959.log', 'app-2026-11-12.log'] }]);
  });
});
