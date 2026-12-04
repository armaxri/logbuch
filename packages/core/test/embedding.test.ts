// Embedding in device tools: line records with seq, dedupe, terminal text, hex transform, ranges and resolvers.
import { afterEach, describe, expect, it } from 'vitest';
import {
  LogStore, cleanTerminal, isSafeColor, registerTransform, safeColor, splitText, unregisterTransform,
  type LogbuchConfig,
} from '@logbuch/core';

/** The controller log of the change request: three dialects that must end up as one module id. */
const CTL: LogbuchConfig = {
  maxLines: 200000,
  extraLevels: [{ id: 'SUCCESS', after: 'INFO', label: 'Success', plain: 'OK', emoji: '✅', color: '#46c37b' }],
  formats: [{
    id: 'ctl', name: 'Controller log',
    patterns: [
      '^(?:rtos> )*(?<state>[CDIU]) (?<level>[EISW]) (?<host>N\\d+) (?<module>0x[0-9a-f]+) (?<event>0x[0-9a-f]+) (?<d>\\d{2})\\.(?<mo>\\d{2})\\.(?<y>\\d{4}) (?<clock>[\\d:.]+) # (?<task>T\\d+) (?<thread>\\S+?)(?: (?<file>\\S+\\.(?:c|cpp|h)) Line (?<line>\\d+))?: (?<msg>.*)$',
      '^(?:rtos> )*~~~~\\d+\\|(?<moduleDec>\\d+)\\.(?<eventDec>\\d+)~(?<time>[^~]+)~~S(?<level>\\d) (?<host>N\\d+) C\\d+ (?<task>T\\d+) (?<thread>\\S+?)(?: (?<file>\\S+\\.(?:c|cpp|h)) Line (?<line>\\d+))?: (?<msg>.*?)~[0-9a-f]{64}$',
      '^(?:rtos> )*(?<moduleDec>\\d+)\\.(?<eventDec>\\d+)~(?<time>[^~]+)~(?<level>Success|Information|Warning|Error)~~S\\d (?<host>N\\d+) C\\d+ (?<task>T\\d+) (?<thread>\\S+?)(?: (?<file>\\S+\\.(?:c|cpp|h)) Line (?<line>\\d+))?: (?<msg>.*)$',
    ],
    compose: { time: '{y}-{mo}-{d}T{clock}', module: '{moduleDec}', event: '{eventDec}' },
    transform: {
      module: { hex: { from: 'auto', pad: 3, case: 'lower', prefix: '0x' } },
      event: { hex: { from: 'auto', pad: 5, case: 'lower', prefix: '0x' } },
      level: { map: { 0: 'SUCCESS', 1: 'INFO', 2: 'WARN', 3: 'ERROR', S: 'SUCCESS', I: 'INFO', W: 'WARN', E: 'ERROR', Success: 'SUCCESS', Information: 'INFO', Warning: 'WARN', Error: 'ERROR' } },
    },
  }],
  facets: [{ field: 'level' }, { field: 'module', label: 'Module', search: true }],
};
const HASH = '3f9a0c'.padEnd(64, '0');
const DIALECTS = [
  'rtos> I W N2 0x2a1 0x0004b 14.03.2026 09:12:30.125 # T07 net_worker socket.c Line 88: retry limit reached',
  `~~~~17|673.75~2026-03-14 09:12:30.125~~S2 N2 C4 T07 net_worker socket.c Line 88: retry limit reached~${HASH}`,
  '673.75~2026-03-14 09:12:30.125~Warning~~S2 N2 C4 T07 net_worker: retry limit reached',
];

describe('controller dialects (hex transform, compose, level map)', () => {
  it('all three dialects give the same module, event, level and message', () => {
    const s = new LogStore(CTL);
    s.load(DIALECTS);
    expect(s.entries.every((e) => !e.unparsed)).toBe(true);
    expect(s.entries.map((e) => e.fields.module)).toEqual(['0x2a1', '0x2a1', '0x2a1']);
    expect(s.entries.map((e) => e.fields.event)).toEqual(['0x0004b', '0x0004b', '0x0004b']);
    expect(s.entries.map((e) => e.fields.level)).toEqual(['WARN', 'WARN', 'WARN']);
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['retry limit reached', 'retry limit reached', 'retry limit reached']);
    // the trailing hash of dialect 2 is not part of the message
    expect(s.entries[1].fields.msg).not.toContain(HASH.slice(0, 6));
    // day-first date recomposed into ISO
    expect(s.entries[0].fields.time).toBe('2026-03-14T09:12:30.125');
    expect(s.entries[0].ts).toBe(s.entries[1].ts);
    // one facet entry covers all three
    const f = s.query({}).facets.find((x) => x.field === 'module')!;
    expect(f.values.map((v) => [v.value, v.count])).toEqual([['0x2a1', 3]]);
  });

  it('compose only fills fields that are still empty (the captured module of dialect 1 wins over {moduleDec})', () => {
    const s = new LogStore({ formats: [{ id: 'c', name: 'c', patterns: ['^(?<module>\\w+)?:(?<moduleDec>\\d+)?$'], compose: { module: 'dec-{moduleDec}' } }] });
    s.load(['abc:1', ':2', 'abc:', ':']);
    expect(s.entries.map((e) => e.fields.module)).toEqual(['abc', 'dec-2', 'abc', undefined]);
  });

  it('hex transform: dec, hex, auto, padding, case, prefix; non-numbers stay', () => {
    const s = new LogStore({ formats: [{ id: 'h', name: 'h', patterns: ['^(?<a>\\S+) (?<b>\\S+) (?<c>\\S+)$'], transform: {
      a: { hex: { from: 'dec', pad: 4, case: 'upper', prefix: '' } },
      b: { hex: { from: 'hex' } },
      c: { hex: { from: 'auto', pad: 3 } },
    } }] });
    s.load(['255 FF 0x00F', '18446744073709551615 0x1 12', 'x y z']);
    expect(s.entries.map((e) => [e.fields.a, e.fields.b, e.fields.c])).toEqual([
      ['00FF', '0xff', '0x00f'], ['FFFFFFFFFFFFFFFF', '0x1', '0x00c'], ['x', 'y', 'z'],
    ]);
  });

  it('rejects an invalid hex option with a clear message', () => {
    expect(() => new LogStore({ formats: [{ id: 'h', name: 'h', patterns: ['(?<a>.*)'], transform: { a: { hex: { from: 'oct' as never } } } }] })).toThrow(/hex.from/);
  });
});

describe('registerTransform', () => {
  afterEach(() => unregisterTransform('stripZeros'));
  it('adds a named transform, also after the configuration was applied, and sees the other fields', () => {
    const s = new LogStore({ formats: [{ id: 'z', name: 'z', patterns: ['^(?<n>\\d+) (?<u>\\w+)$'], transform: { n: 'stripZeros' } }] });
    s.load(['0042 ms']);
    expect(s.entries[0].fields.n).toBe('0042'); // unknown yet: unchanged
    registerTransform('stripZeros', (v, f) => `${v.replace(/^0+(?=.)/, '')}${f.u}`);
    s.reparse();
    expect(s.entries[0].fields.n).toBe('42ms');
  });
  it('needs a name and a function', () => {
    expect(() => registerTransform('', (v) => v)).toThrow();
  });
});

describe('line records (seq, host fields)', () => {
  const cfg: LogbuchConfig = { formats: [{ id: 'p', name: 'p', patterns: ['^(?<level>[A-Z]+) (?<msg>.*)$'] }], facets: [{ field: 'level' }, { field: 'bench' }] };

  it('keeps seq on the entry, offers it as a field, merges host fields under parsed ones', () => {
    const s = new LogStore(cfg);
    s.append([{ text: 'INFO hello', seq: 7, fields: { bench: 'A', level: 'HOST' } }, 'WARN plain', { text: 'garbage line', seq: 9 }]);
    const [a, b, c] = s.entries;
    expect(a.seq).toBe(7);
    expect(a.raw).toBe('INFO hello');
    expect(a.fields).toMatchObject({ seq: '7', bench: 'A', level: 'INFO', msg: 'hello' });
    expect(b.seq).toBeUndefined();
    expect(c.unparsed).toBe(true);
    expect(c.seq).toBe(9);
    expect(c.fields.seq).toBe('9');
    expect(s.query({}).facets.find((f) => f.field === 'bench')!.values.map((v) => v.value)).toEqual(['A']);
    // queries see host fields
    expect(s.query({ terms: [{ field: 'bench', values: ['A'], negate: false }] }).view).toEqual([a]);
  });

  it('seq and host fields survive re-parsing and the ring buffer', () => {
    const s = new LogStore({ ...cfg, maxLines: 10 });
    s.append(Array.from({ length: 30 }, (_, i) => ({ text: `INFO line ${i}`, seq: 100 + i, fields: { bench: `b${i % 2}` } })));
    s.setConfig({ ...cfg, maxLines: 10, columns: [] });
    expect(s.entries.length).toBeGreaterThanOrEqual(10);
    for (const e of s.entries) { expect(e.seq).toBe(100 + +e.fields.msg!.split(' ')[1]); expect(e.fields.bench).toBe(`b${e.seq! % 2}`); }
  });

  it('dedupe: "seq" drops records at or below the last seq; off by default', () => {
    const on = new LogStore({ ...cfg, dedupe: 'seq' });
    on.append([{ text: 'INFO a', seq: 1 }, { text: 'INFO b', seq: 2 }]);
    expect(on.append([{ text: 'INFO b', seq: 2 }, { text: 'INFO c', seq: 3 }, 'INFO no seq'])).toBe(2);
    expect(on.entries.map((e) => e.fields.msg)).toEqual(['a', 'b', 'c', 'no seq']);
    expect(on.lastSequence).toBe(3);
    on.clear();
    on.append([{ text: 'INFO after clear', seq: 1 }]);
    expect(on.entries.map((e) => e.fields.msg)).toEqual(['after clear']);
    const off = new LogStore(cfg);
    off.append([{ text: 'INFO a', seq: 1 }]); off.append([{ text: 'INFO a', seq: 1 }]);
    expect(off.entries).toHaveLength(2);
  });

  it('load accepts records too', () => {
    const s = new LogStore(cfg);
    s.load([{ text: 'INFO x', seq: 5 }, { text: 'continued', seq: 6 }]);
    expect(s.entries.map((e) => e.seq)).toEqual([5, 6]);
  });
});

describe('terminal text (input.terminal)', () => {
  it('strips CSI and OSC sequences, keeps OSC 8 link text', () => {
    expect(cleanTerminal('\x1b[1;31mERROR\x1b[0m boom')).toBe('ERROR boom');
    expect(cleanTerminal('see \x1b]8;;https://example.org\x1b\\the docs\x1b]8;;\x1b\\ now')).toBe('see the docs now');
    expect(cleanTerminal('title\x1b]0;window title\x07 done')).toBe('title done');
    expect(cleanTerminal('\x1b(Bcharset\x1b7')).toBe('charset');
  });
  it('resolves carriage returns, backspaces and erase-line like a terminal', () => {
    expect(cleanTerminal('progress 10%\rprogress 100%')).toBe('progress 100%');
    expect(cleanTerminal('downloading 99%\rdone')).toBe('doneloading 99%');
    expect(cleanTerminal('downloading 99%\r\x1b[Kdone')).toBe('done');
    expect(cleanTerminal('abc\b\bX')).toBe('aXc');
    expect(cleanTerminal('\b\bstart')).toBe('start');
  });
  it('writes other control characters in caret notation, keeps tabs and non-ASCII', () => {
    expect(cleanTerminal('bell\x07 nul\x00 del\x7f')).toBe('bell^G nul^@ del^?');
    expect(cleanTerminal('a\tb ä 😀 \x07')).toBe('a\tb ä 😀 ^G');
    expect(cleanTerminal('plain text')).toBe('plain text');
  });
  it('splits terminal text only at line feeds', () => {
    expect(splitText('a\r\nb\rc\nd\n', true)).toEqual(['a', 'b\rc', 'd']);
    expect(splitText('a\r\nb\rc\nd\n', false)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('is applied once at ingest: parsing, search and the raw text see the cleaned line', () => {
    const s = new LogStore({ input: { terminal: true }, formats: [{ id: 'p', name: 'p', patterns: ['^(?<level>[A-Z]+) (?<msg>.*)$'] }] });
    s.load('\x1b[33mWARN\x1b[0m almost\r\x1b[2KWARN done!\n');
    expect(s.entries[0].raw).toBe('WARN done!');
    expect(s.entries[0].fields.level).toBe('WARN');
    s.append(['\x1b[31mERROR\x1b[0m x\x07']);
    expect(s.entries[1].raw).toBe('ERROR x^G');
    expect(s.query({ search: { query: '\x1b' } }).matches).toEqual([]);
  });
  it('off by default: control characters stay', () => {
    const s = new LogStore({});
    s.append(['\x1b[31mred\x1b[0m']);
    expect(s.entries[0].raw).toBe('\x1b[31mred\x1b[0m');
  });
});

describe('mapping ranges and resolvers', () => {
  const cfg: LogbuchConfig = {
    formats: [{ id: 'm', name: 'm', patterns: ['^(?<module>0x[0-9a-f]+) (?<msg>.*)$'] }],
    mappings: { '*': { module: { values: { '0x2a1': 'Network worker' }, ranges: [{ from: '0x300', to: '0x3ff', text: 'Storage subsystem' }, { from: 1024, to: 2047, text: 'High', mode: 'replace' }] } } },
    facets: [{ field: 'module' }],
  };
  it('exact values win, then ranges (hex or decimal bounds); ids stay the identity', () => {
    const s = new LogStore(cfg);
    s.load(['0x2a1 a', '0x300 b', '0x3ff c', '0x400 d', '0x500 e']);
    expect(s.entries.map((e) => s.display(e, 'module'))).toEqual(['0x2a1 · Network worker', '0x300 · Storage subsystem', '0x3ff · Storage subsystem', 'High', 'High']);
    const f = s.query({}).facets[0];
    expect(f.values.map((v) => v.value).sort()).toEqual(['0x2a1', '0x300', '0x3ff', '0x400', '0x500']);
    // filters work on the id, `field:name` queries on the shown name
    expect(s.query({ excluded: { module: new Set(['0x300']) } }).view).toHaveLength(4);
    expect(s.query({ terms: [{ field: 'module', values: ['*storage*'], negate: false }] }).view).toHaveLength(2);
  });
  it('rejects ranges that are no numbers', () => {
    expect(() => new LogStore({ ...cfg, mappings: { '*': { module: { ranges: [{ from: 'abc', to: '0x10', text: 'x' }] } } } })).toThrow(/range/);
  });
  it('resolveValue names values the tables do not know; refreshMappings shows renames without re-parsing', () => {
    const s = new LogStore(cfg);
    s.load(['0x2a1 a', '0x111 b']);
    const names: Record<string, string> = { '0x111': 'Sensor bus' };
    s.resolveValue = (field, v) => (field === 'module' ? names[v] : undefined);
    expect(s.display(s.entries[1], 'module')).toBe('0x111 · Sensor bus');
    expect(s.display(s.entries[0], 'module')).toBe('0x2a1 · Network worker'); // the table wins
    expect(s.query({}).facets[0].values.find((v) => v.value === '0x111')!.label).toBe('0x111 · Sensor bus');
    names['0x111'] = 'I2C bus';
    const before = s.entries[1];
    let changed = 0;
    s.onChange(() => changed++);
    s.refreshMappings();
    expect(changed).toBe(1);
    expect(s.entries[1]).toBe(before); // not parsed again
    expect(s.display(s.entries[1], 'module')).toBe('0x111 · I2C bus');
    expect(s.query({}).facets[0].values.find((v) => v.value === '0x111')!.label).toBe('0x111 · I2C bus');
  });
});

describe('colour validation', () => {
  it('accepts hex, named, var() and numeric rgb/hsl colours only', () => {
    for (const c of ['#fff', '#ffff', '#a1b2c3', '#a1b2c3d4', 'red', 'transparent', 'var(--brand)', 'var(--brand, #fff)', 'rgb(1, 2, 3)', 'hsl(120deg 50% 50% / .5)']) expect(isSafeColor(c), c).toBe(true);
    for (const c of ['red;background-image:url(x)', 'url(x)', 'var(--a);x:y', '#ggg', 'rgb(1,2,3);color:red', 'expression(alert(1))', 'rgb(var(--x))', '', ' ', 'javascript:alert(1)', 'calc(1px)']) expect(isSafeColor(c), c).toBe(false);
    expect(safeColor('red;x', '#000')).toBe('#000');
  });
});
