/**
 * QA: decoding (encodings, gzip/zip/tar, nesting, binary detection), rotated files, external mapping tables and
 * streaming sources.
 */
import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
// @ts-expect-error plain JS helper
import { tar, zip } from '../../../scripts/archive.mjs';
import {
  bytesToText, connectSource, customSource, decodeFile, groupRotated, LineSplitter, looksBinary, needsDecoder,
  parseCsvTable, readableStreamSource, resolveExternalMappings, rotationOf, webSocketSource,
} from '../src';

const u16le = (s: string) => new Uint8Array([0xff, 0xfe, ...[...s].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);

describe('QA text decoding', () => {
  it('UTF-8 BOM is removed, UTF-16 LE/BE with BOM are decoded, non-ASCII kept', () => {
    expect(bytesToText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toBe('hi');
    expect(bytesToText(u16le('größe\r\n'))).toBe('größe\r\n');
    expect(bytesToText(new Uint8Array([0xfe, 0xff, 0, 0x68, 0, 0xe4]))).toBe('hä');
    expect(bytesToText(new TextEncoder().encode('日本 🚀'))).toBe('日本 🚀');
  });

  it('invalid UTF-8 becomes replacement characters instead of throwing', () => {
    expect(bytesToText(new Uint8Array([0x61, 0xff, 0x62]))).toBe('a�b');
  });

  it('binary detection: NUL-heavy data is binary, text with tabs, ESC colours and UTF-8 is not', () => {
    expect(looksBinary(new Uint8Array([0, 1, 2, 3, 0, 0, 0, 0]))).toBe(true);
    expect(looksBinary(new TextEncoder().encode('\x1b[31mred\x1b[0m\tcol\r\n'))).toBe(false);
    expect(looksBinary(new TextEncoder().encode('größe'))).toBe(false);
    expect(looksBinary(new Uint8Array([]))).toBe(false);
    expect(looksBinary(u16le('hello'))).toBe(false);
  });

  it('UTF-16 without a BOM is refused as binary (documented: UTF-16 needs a BOM)', async () => {
    const noBom = u16le('hello world').subarray(2);
    await expect(decodeFile('u.log', noBom)).rejects.toThrow(/binary data/);
  });

  it('an empty file is an empty log', async () => {
    expect(await decodeFile('e.log', new Uint8Array())).toEqual([{ name: 'e.log', text: '' }]);
  });

  it('accepts ArrayBuffer input', async () => {
    const buf = new TextEncoder().encode('x\n').buffer;
    expect(await decodeFile('a.log', buf)).toEqual([{ name: 'a.log', text: 'x\n' }]);
  });
});

describe('QA archives', () => {
  it('gzip: concatenated members are read completely', async () => {
    const cat = new Uint8Array([...gzipSync('a\n'), ...gzipSync('b\n')]);
    expect(await decodeFile('x.log.gz', cat)).toEqual([{ name: 'x.log', text: 'a\nb\n' }]);
  });

  it('gzip: UTF-16 inside gzip is decoded; a .gz name without base keeps its name', async () => {
    expect(await decodeFile('w.log.gz', gzipSync(u16le('hi')))).toEqual([{ name: 'w.log', text: 'hi' }]);
    expect((await decodeFile('.gz', gzipSync('z')))[0].name).toBe('.gz.out');
  });

  it('gzip detection is by magic bytes, not by name', async () => {
    expect(await decodeFile('rotated.1', gzipSync('x'))).toEqual([{ name: 'rotated.1', text: 'x' }]);
    expect(needsDecoder('plain.gz', new TextEncoder().encode('plain'))).toBe(false);
  });

  it('zip: hidden files, __MACOSX and directories are skipped; nested zip inside zip works', async () => {
    const inner = zip([{ name: 'in.log', data: 'inner\n' }]);
    const z = zip([{ name: '.DS_Store', data: 'x' }, { name: '__MACOSX/._a.log', data: 'x' }, { name: 'dir/', data: '' }, { name: 'a.log', data: 'A' }, { name: 'n.zip', data: inner }]);
    expect(await decodeFile('all.zip', z)).toEqual([{ name: 'a.log', text: 'A' }, { name: 'in.log', text: 'inner\n' }]);
  });

  it('zip: a truncated archive gives a clear error', async () => {
    const z: Uint8Array = zip([{ name: 'a.log', data: 'A' }]);
    await expect(decodeFile('t.zip', z.subarray(0, z.length - 30))).rejects.toThrow(/not a readable ZIP|damaged/);
  });

  it('tar: plain .tar, dotfiles skipped, entries in order', async () => {
    const t = tar([{ name: '.hidden', data: 'h' }, { name: 'a.log', data: 'A\n' }, { name: 'sub/b.log', data: 'B\n' }]);
    expect(await decodeFile('x.tar', t)).toEqual([{ name: 'a.log', text: 'A\n' }, { name: 'sub/b.log', text: 'B\n' }]);
  });

  it('tar: a file of exactly 512 bytes and an empty file', async () => {
    const t = tar([{ name: 'full.log', data: 'x'.repeat(512) }, { name: 'empty.log', data: '' }, { name: 'after.log', data: 'ok' }]);
    const out = await decodeFile('x.tar', t);
    expect(out.map((o: { name: string; text: string }) => [o.name, o.text.length])).toEqual([['full.log', 512], ['empty.log', 0], ['after.log', 2]]);
  });

  it('deep nesting is cut off with a message', async () => {
    let data: Uint8Array = new TextEncoder().encode('x');
    for (let i = 0; i < 11; i++) data = gzipSync(data);
    await expect(decodeFile('deep.gz', data)).rejects.toThrow(/nested too deeply/);
  });
});

describe('QA rotated files', () => {
  it('numbered, dated and timestamped rotations', () => {
    expect(rotationOf('app.log.12')).toEqual({ base: 'app.log', age: 12 });
    expect(rotationOf('dir\\app.log.1')).toEqual({ base: 'dir\\app.log', age: 1 });
    expect(rotationOf('app_20261112.log').base).toBe('app.log');
    expect(rotationOf('app-2026-11-12T0930.log').base).toBe('app.log');
    expect(rotationOf('2026.log')).toEqual({ base: '2026.log', age: 0 });
  });

  it('newer dated parts come later, hours break ties within a day', () => {
    const g = groupRotated([{ name: 'a-2026-11-12-10.log', text: '10' }, { name: 'a-2026-11-12-09.log', text: '09' }, { name: 'a-2026-11-11.log', text: '11th' }]);
    expect(g[0].text).toBe('11th\n09\n10');
  });

  it('trailing newline of each part is not doubled, CRLF parts keep their CR', () => {
    const g = groupRotated([{ name: 'x.log', text: 'b\r\n' }, { name: 'x.log.1', text: 'a\r\n' }]);
    expect(g[0].text).toBe('a\r\nb\r');
  });

  it('BUG QA-20: logs named by IP address (10.0.0.1.log, 10.0.0.2.log) are taken for rotations and joined into one log', () => {
    const g = groupRotated([{ name: '10.0.0.1.log', text: 'host one' }, { name: '10.0.0.2.log', text: 'host two' }]);
    expect(g).toHaveLength(2);
  });

  it('app.1.log style names are rotations by design (documented in inputs.test)', () => {
    expect(rotationOf('worker.2.log')).toEqual({ base: 'worker.log', age: 2 });
  });
});

describe('QA external mapping tables', () => {
  it('CSV: quotes, doubled quotes, comments, header, tabs, CRLF and a UTF-8 BOM', () => {
    expect(parseCsvTable('﻿key,value\r\n# c\r\n0x21,"mqtt, broker"\r\n"a""b",x\r\n0x10\tstorage\r\nlonely\r\n')).toEqual({ '0x21': 'mqtt, broker', 'a"b': 'x', '0x10': 'storage' });
  });

  it('BUG QA-21: a semicolon inside an unquoted value is treated as a separator and becomes ", "', () => {
    expect(parseCsvTable('k,a;b')).toEqual({ k: 'a;b' });
  });

  it('resolveExternalMappings merges files, inline values win, errors are collected', async () => {
    const cfg = {
      mappings: { '*': { app: { valuesFrom: 'apps.csv', values: { a: 'inline' } } } },
      formats: [{ id: 'f', name: 'f', patterns: ['x'], mappings: { emoji: { code: { valuesFrom: 'codes.json' } } } }, { id: 'g', name: 'g', patterns: ['y'], mappings: { plain: { x: { valuesFrom: 'missing.csv' } } } }],
    };
    const files: Record<string, string> = { 'apps.csv': 'a,file\nb,file-b', 'codes.json': ' {"1":"one"}' };
    const { config, errors } = await resolveExternalMappings(cfg, async (p) => { if (!(p in files)) throw new Error('not found'); return files[p]; });
    expect(config.mappings!['*']!.app.values).toEqual({ a: 'inline', b: 'file-b' });
    expect(config.formats![0].mappings!.emoji!.code.values).toEqual({ 1: 'one' });
    expect(errors).toEqual(['missing.csv: not found']);
    expect(cfg.mappings['*'].app.values).toEqual({ a: 'inline' }); // input not mutated
  });

  it('broken JSON tables are reported', async () => {
    const { errors } = await resolveExternalMappings({ mappings: { '*': { a: { valuesFrom: 'x.json' } } } }, async () => '{broken');
    expect(errors[0]).toMatch(/^x\.json: /);
  });
});

describe('QA streams', () => {
  it('LineSplitter: CRLF split across chunks, empty lines, flush and pending', () => {
    const s = new LineSplitter();
    expect(s.push('a\r')).toEqual([]);
    expect(s.pending).toBe('a\r');
    expect(s.push('\n\nb')).toEqual(['a', '']);
    expect(s.flush()).toEqual(['b']);
    expect(s.flush()).toEqual([]);
  });

  it('readableStreamSource reassembles multi-byte characters split between chunks', async () => {
    const enc = new TextEncoder().encode('ä€\n🚀\n');
    const rs = new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < enc.length; i++) c.enqueue(enc.subarray(i, i + 1)); c.close(); } });
    const got: string[] = [];
    await new Promise<void>((res) => {
      connectSource(readableStreamSource(rs), (l) => got.push(...l), { intervalMs: 1, onStatus: (st) => { if (st === 'closed') setTimeout(res, 20); } });
    });
    expect(got).toEqual(['ä€', '🚀']);
  });

  it('connectSource: partial text is flushed before complete lines and on stop', () => {
    const got: string[][] = [];
    let sink!: Parameters<Parameters<typeof customSource>[0]>[0];
    const stop = connectSource(customSource((s) => { sink = s; }), (l) => got.push(l), { intervalMs: 10_000 });
    sink.text('par');
    sink.lines(['full']);
    sink.text('tail');
    stop();
    expect(got).toEqual([['par', 'full', 'tail']]);
  });

  it('connectSource reports status changes and flushes on close', () => {
    const states: string[] = [];
    const got: string[] = [];
    let sink!: Parameters<Parameters<typeof customSource>[0]>[0];
    const stop = connectSource(customSource((s) => { sink = s; }), (l) => got.push(...l), { intervalMs: 10_000, onStatus: (s) => states.push(s) });
    sink.status!('open');
    sink.text('x');
    sink.status!('closed');
    stop();
    expect(states).toEqual(['open', 'closed']);
    expect(got).toEqual(['x']);
  });

  it('webSocketSource: lines mode splits messages, decode unwraps envelopes, closing reconnects unless stopped', async () => {
    const sockets: FakeWS[] = [];
    class FakeWS {
      listeners: Record<string, ((ev: unknown) => void)[]> = {};
      closed = false;
      constructor(public url: string) { sockets.push(this); }
      addEventListener(t: string, f: (ev: unknown) => void) { (this.listeners[t] ??= []).push(f); }
      emit(t: string, ev: unknown = {}) { for (const f of this.listeners[t] ?? []) f(ev); }
      close() { this.closed = true; }
    }
    const lines: string[] = [];
    const states: string[] = [];
    const stop = webSocketSource('ws://x', { WebSocketImpl: FakeWS as never, reconnect: { delayMs: 1 }, decode: (d) => (JSON.parse(String(d)) as { line: string }).line })
      .start({ lines: (l) => lines.push(...l), text: () => {}, status: (s) => states.push(s) });
    sockets[0].emit('open');
    sockets[0].emit('message', { data: '{"line":"a\\r\\nb\\n"}' });
    await new Promise((r) => setTimeout(r, 0));
    expect(lines).toEqual(['a', 'b']);
    sockets[0].emit('close');
    await new Promise((r) => setTimeout(r, 10));
    expect(sockets).toHaveLength(2);
    stop();
    sockets[1].emit('close');
    await new Promise((r) => setTimeout(r, 10));
    expect(sockets).toHaveLength(2);
    expect(states.slice(0, 3)).toEqual(['connecting', 'open', 'closed']);
  });
});
