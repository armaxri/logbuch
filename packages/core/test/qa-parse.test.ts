/**
 * QA: the parsing pipeline of the store – line splitting, unicode, continuation, blocks, compose/transform/derive,
 * mappings, nested JSON, logfmt, config validation, ring buffer, merging and config regex flags.
 */
import { describe, expect, it } from 'vitest';
import {
  compileConfig, DECODERS, displayValue, fillTemplate, flattenJson, levelAlias, LogStore, mergeLevels, parseLogfmt,
  registerDerive, tryFormat, buildSearch, type LogbuchConfig,
} from '../src';

const line = (id = 'x', pattern = '^(?<level>\\w+) (?<msg>.*)$'): LogbuchConfig['formats'] => [{ id, name: id, patterns: [pattern] }];

describe('QA line splitting and encodings', () => {
  it('empty input gives no entries; a trailing newline adds no empty entry', () => {
    const s = new LogStore({ formats: line() });
    s.load('');
    expect(s.entries).toHaveLength(0);
    s.load('INFO a\n');
    expect(s.entries).toHaveLength(1);
    s.load([]);
    expect(s.entries).toHaveLength(0);
  });

  it('CRLF line endings are removed before matching', () => {
    const s = new LogStore({ formats: line() });
    s.load('INFO a\r\nWARN b\r\n');
    expect(s.entries.map((e) => [e.fields.level, e.fields.msg, e.raw])).toEqual([['INFO', 'a', 'INFO a'], ['WARN', 'b', 'WARN b']]);
  });

  it('blank lines in the middle become unparsed entries (kept, not merged)', () => {
    const s = new LogStore({ formats: line() });
    s.load('INFO a\n\nINFO b');
    expect(s.entries.map((e) => !!e.unparsed)).toEqual([false, true, false]);
  });

  it('unicode, emoji and combining characters survive parsing', () => {
    const s = new LogStore({ formats: line() });
    s.load('INFO größe 🚀 café ñ 日本語');
    expect(s.entries[0].fields.msg).toBe('größe 🚀 café ñ 日本語');
  });

  it('lines given as an array are taken verbatim (no splitting)', () => {
    const s = new LogStore({ formats: line() });
    s.load(['INFO a', 'INFO b']);
    expect(s.entries).toHaveLength(2);
  });

  it('BUG QA-7: a UTF-8 BOM at the start of the text makes the first JSON line unparsed', () => {
    const s = new LogStore({ formats: [{ id: 'j', name: 'j', kind: 'json', fields: { msg: ['msg'] } }] });
    s.load('\uFEFF{"msg":"first"}\n{"msg":"second"}');
    expect(s.entries[0].unparsed).toBeFalsy();
  });

  it('BUG QA-8: classic Mac CR-only line endings glue all lines into one entry', () => {
    const s = new LogStore({ formats: line() });
    s.load('INFO a\rINFO b\rINFO c');
    expect(s.entries).toHaveLength(3);
  });

  it('BUG QA-9: a U+2028 LINE SEPARATOR inside a message makes `.*` patterns fail – the whole line is unparsed', () => {
    const s = new LogStore({ formats: line() });
    s.load('INFO user wrote a\u2028b');
    expect(s.entries[0].unparsed).toBeFalsy();
  });
});

describe('QA continuation and blocks', () => {
  const jvmish: LogbuchConfig = { formats: [{ id: 'j', name: 'j', patterns: ['^(?<time>\\d\\d:\\d\\d:\\d\\d) (?<level>[A-Z]+) (?<msg>.*)$'], continuation: '^(\\s+at |Caused by: )' }] };

  it('continuation lines are attached to the previous parsed entry and change its pattern', () => {
    const s = new LogStore(jvmish);
    s.load('09:00:00 ERROR boom\n\tat a.b(C.java:1)\nCaused by: x\n09:00:01 INFO ok');
    expect(s.entries).toHaveLength(2);
    expect(s.entries[0].extra).toEqual(['\tat a.b(C.java:1)', 'Caused by: x']);
    expect(s.entries[0].raw.split('\n')).toHaveLength(3);
    expect(s.entries[1].line).toBe(3);
  });

  it('a continuation-like line after an unparsed line stays unparsed', () => {
    const s = new LogStore(jvmish);
    s.load('garbage\n\tat a.b(C.java:1)');
    expect(s.entries.map((e) => !!e.unparsed)).toEqual([true, true]);
  });

  it('continuation is tracked per origin when merging sources', () => {
    const s = new LogStore(jvmish);
    s.loadSources([
      { name: 'a', text: '09:00:00 ERROR a-boom\n\tat a(A.java:1)' },
      { name: 'b', text: '09:00:01 INFO b-ok\n\tat b(B.java:1)' },
    ]);
    expect(s.entries.map((e) => [e.fields.origin, e.extra?.length ?? 0])).toEqual([['a', 1], ['b', 1]]);
  });

  it('blocks are joined and parsed as one entry; loadSources and flush close an open block at the end', () => {
    const cfg: LogbuchConfig = { formats: [{ id: 'b', name: 'b', flags: 's', patterns: ['^BEGIN (?<app>\\w+)\\n(?<msg>.*)$'], block: { start: '^BEGIN', end: '^END' } }] };
    const text = 'BEGIN dump\na=1\nb=2\nEND\nBEGIN open\nc=3';
    const s = new LogStore(cfg);
    s.loadSources([{ name: 'a', text }]);
    expect(s.entries).toHaveLength(2);
    expect(s.entries[0].fields.app).toBe('dump');
    expect(s.entries[0].fields.msg).toBe('a=1\nb=2\nEND');
    expect(s.entries[1].fields.msg).toBe('c=3');
    s.load(text);
    s.flush();
    expect(s.entries).toHaveLength(2);
  });

  it('BUG QA-12: load() (used for files under 50k lines) drops a multi-line block that is still open at the end of the file', () => {
    const s = new LogStore({ formats: [{ id: 'b', name: 'b', flags: 's', patterns: ['^BEGIN (?<app>\\w+)\\n(?<msg>.*)$'], block: { start: '^BEGIN', end: '^END' } }] });
    s.load('BEGIN dump\na=1\nEND\nBEGIN open\nc=3');
    expect(s.entries).toHaveLength(2); // loadAsync / loadSources / reparse give 2, load() gives 1
  });

  it('loadAsync closes an open block at the end (unlike load)', async () => {
    const s = new LogStore({ formats: [{ id: 'b', name: 'b', flags: 's', patterns: ['^BEGIN (?<app>\\w+)\\n(?<msg>.*)$'], block: { start: '^BEGIN', end: '^END' } }] });
    await s.loadAsync('BEGIN dump\na=1\nEND\nBEGIN open\nc=3');
    expect(s.entries).toHaveLength(2);
  });

  it('a block is cut at maxLines', () => {
    const s = new LogStore({ formats: [{ id: 'b', name: 'b', flags: 's', patterns: ['^BEGIN(?<msg>.*)$'], block: { start: '^BEGIN', end: '^END', maxLines: 3 } }] });
    s.load('BEGIN\n1\n2\n3\n4');
    expect(s.entries.map((e) => e.raw)).toEqual(['BEGIN\n1\n2', '3', '4']);
  });

  it('a line that is both start and end of a block is a normal line', () => {
    const s = new LogStore({ formats: [{ id: 'b', name: 'b', patterns: ['^(?<msg>BEGIN.*)$'], block: { start: '^BEGIN', end: 'END$' } }] });
    s.load('BEGIN x END\nother');
    expect(s.entries[0].raw).toBe('BEGIN x END');
  });

  it('a custom join string is used for matching but the raw text keeps newlines', () => {
    const s = new LogStore({ formats: [{ id: 'b', name: 'b', patterns: ['^BEGIN \\| (?<msg>.*) \\| END$'], block: { start: '^BEGIN', end: '^END', join: ' | ' } }] });
    s.load('BEGIN\nhello\nEND');
    expect(s.entries[0].fields.msg).toBe('hello');
    expect(s.entries[0].raw).toBe('BEGIN\nhello\nEND');
  });
});

describe('QA compose, transform, derive', () => {
  it('fillTemplate fills present fields and returns empty when none is set', () => {
    expect(fillTemplate('{a}-{b}', { a: '1' })).toBe('1-');
    expect(fillTemplate('{a}-{b}', {})).toBe('');
    expect(fillTemplate('{a}', { a: '' })).toBe('');
    expect(fillTemplate('plain', {})).toBe('plain');
  });

  it('compose only fills empty fields; transform maps, trims and normalises levels', () => {
    const s = new LogStore({ formats: [{
      id: 'c', name: 'c', patterns: ['^(?<level>\\S+) (?<code>\\S+) (?<app>\\S*) ?(?<msg>.*)$'],
      compose: { app: 'svc-{code}', msg: 'never' }, transform: { level: 'levelAlias', code: { map: { E1: 'disk' } }, msg: 'trim' },
    }] });
    s.load('warning E1 - hello  \nW E2 named x');
    expect(s.entries[0].fields).toMatchObject({ level: 'WARN', code: 'disk', app: '-', msg: 'hello' });
    expect(s.entries[1].fields).toMatchObject({ level: 'WARN', code: 'E2', app: 'named', msg: 'x' });
  });

  it('BUG QA-14: compose does not fill a field that the regex captured as empty string (docs: "fills empty fields")', () => {
    const s = new LogStore({ formats: [{ id: 'c', name: 'c', patterns: ['^(?<code>\\S+) (?<app>\\S*) ?(?<msg>.*)$'], compose: { app: 'svc-{code}' } }] });
    s.load('E1  hello');
    expect(s.entries[0].fields.app).toBe('svc-E1');
  });

  it('unknown transform names leave the value as is', () => {
    const s = new LogStore({ formats: [{ id: 'c', name: 'c', patterns: ['^(?<msg>.*)$'], transform: { msg: 'shout' as 'upper' } }] });
    s.load('Hello');
    expect(s.entries[0].fields.msg).toBe('Hello');
  });

  it('syslogPri: severity and facility, also for PRI beyond the known facilities', () => {
    const s = new LogStore({ formats: [{ id: 's', name: 's', patterns: ['^<(?<pri>\\d+)>(?<msg>.*)$'], derive: ['syslogPri'] }] });
    s.load('<0>a\n<13>b\n<191>c\n<200>d');
    expect(s.entries.map((e) => [e.fields.level, e.fields.facility])).toEqual([['FATAL', 'kern'], ['NOTICE', 'user'], ['DEBUG', 'local7'], ['FATAL', '25']]);
  });

  it('httpStatusLevel: 2xx/3xx info, 4xx warn, 5xx error, non-number untouched', () => {
    const s = new LogStore({ formats: [{ id: 'h', name: 'h', patterns: ['^(?<status>\\S+) (?<msg>.*)$'], derive: ['httpStatusLevel'] }] });
    s.load('200 a\n304 b\n404 c\n599 d\n- e');
    expect(s.entries.map((e) => e.fields.level)).toEqual(['INFO', 'INFO', 'WARN', 'ERROR', undefined]);
  });

  it('registered derive rules can be used by formats', () => {
    registerDerive('qaUpper', (f) => { f.msg = f.msg?.toUpperCase(); });
    const s = new LogStore({ formats: [{ id: 'd', name: 'd', patterns: ['^(?<msg>.*)$'], derive: ['qaUpper'] }] });
    s.load('loud');
    expect(s.entries[0].fields.msg).toBe('LOUD');
  });

  it('levelAlias covers common spellings and leaves others upper-cased', () => {
    expect(['warning', 'W', 'err', 'severe', 'crit', 'emerg', 'panic', 'verbose', 'fine', 'information', '30', '60', 'A', 'F'].map(levelAlias))
      .toEqual(['WARN', 'WARN', 'ERROR', 'ERROR', 'FATAL', 'FATAL', 'FATAL', 'TRACE', 'DEBUG', 'INFO', 'INFO', 'FATAL', 'FATAL', 'FATAL']);
    expect(levelAlias('success')).toBe('SUCCESS');
  });

  it('mergeLevels inserts extra levels after a given one, overrides existing ones and appends unknown positions', () => {
    const l = mergeLevels([{ id: 'SUCCESS', after: 'INFO', label: 'S', color: '#0f0', plain: 'OK', emoji: '✅' }, { id: 'WARN', color: '#fff' } as never, { id: 'X', after: 'NOPE' } as never]);
    expect(l.map((x) => x.id)).toEqual(['TRACE', 'DEBUG', 'INFO', 'SUCCESS', 'NOTICE', 'WARN', 'ERROR', 'FATAL', 'X']);
    expect(l.find((x) => x.id === 'WARN')).toMatchObject({ color: '#fff', label: 'Warn' });
  });
});

describe('QA mappings and decoders', () => {
  it('decoders return null for values they cannot decode', () => {
    expect(DECODERS.hex2dec('0x1F')).toBe('31');
    expect(DECODERS.hex2dec('zz')).toBeNull();
    expect(DECODERS.dec2hex('255')).toBe('0xFF');
    expect(DECODERS.dec2hex('-1')).toBeNull();
    expect(DECODERS.hexAscii('48:69:00')).toBe('"Hi."');
    expect(DECODERS.hexAscii('486')).toBeNull();
    expect(DECODERS.bytes('1536')).toBe('1.5 KB');
    expect(DECODERS.bytes('0')).toBe('0 B');
    expect(DECODERS.durationMs('59999')).toBe('60.00 s');
    expect(DECODERS.durationMs('125000')).toBe('2 min 5 s');
    expect(DECODERS.epoch('1794561242')).toBe('2026-11-13T09:14:02.000Z');
    expect(DECODERS.epoch('179456124')).toBeNull();
  });

  it('unknown decoder names are rejected when compiling', () => {
    expect(() => compileConfig({ formats: line(), mappings: { '*': { x: { decode: 'rot13' as 'bytes' } } } })).toThrow(/Unknown decoder "rot13"/);
  });

  it('format mappings win over global ones; variant layer wins over "*"', () => {
    const s = new LogStore({
      formats: [{ id: 'm', name: 'm', patterns: ['^(?<app>\\S+) (?<msg>.*)$'], mappings: { '*': { app: { values: { a: 'from-format-star' } } }, emoji: { app: { values: { b: 'from-format-emoji' } } } } }],
      mappings: { emoji: { app: { values: { a: 'from-global', b: 'from-global', c: 'global-only' } } } },
    });
    s.load('a x\nb y\nc z');
    expect(s.entries.map((e) => s.display(e, 'app'))).toEqual(['a · from-format-star', 'b · from-format-emoji', 'c · global-only']);
  });

  it('patterns run after values and support $<name>', () => {
    const s = new LogStore({ formats: [{ id: 'm', name: 'm', patterns: ['^(?<msg>.*)$'], mappings: { '*': { msg: { patterns: [{ regex: 'user=(?<u>\\w+)', replace: 'user=<$<u>>' }] } } } }] });
    s.load('login user=bob');
    expect(s.display(s.entries[0], 'msg')).toBe('login user=<bob>');
  });

  it('display modes: raw, replace, prefix, append', () => {
    const s = new LogStore({ formats: [{ id: 'm', name: 'm', patterns: ['^(?<app>\\S+)$'], mappings: { '*': { app: { values: { '0x21': 'mqtt' } } } } }] });
    s.load('0x21');
    const e = s.entries[0];
    expect([undefined, 'raw', 'replace', 'prefix', 'append'].map((m) => displayValue(e, 'app', '0x21', m as never))).toEqual(['0x21 · mqtt', '0x21', 'mqtt', 'mqtt 0x21', '0x21 · mqtt']);
    expect(displayValue(e, 'app', undefined)).toBe('');
  });

  it('level badges come from the level layer; fmt shows the format name', () => {
    const s = new LogStore({ formats: [{ id: 'm', name: 'My format', variant: 'plain', patterns: ['^(?<level>\\w+) (?<msg>.*)$'] }] });
    s.load('ERROR x');
    expect(s.meta(s.entries[0], 'level')).toMatchObject({ text: 'Error', badge: 'ERR' });
    expect(s.display(s.entries[0], 'fmt')).toBe('My format');
  });
});

describe('QA nested JSON and logfmt', () => {
  const json = (fields: Record<string, string[]> = { msg: ['msg'], level: ['level', 'log.level'], time: ['time', 'ts'] }) => new LogStore({ formats: [{ id: 'j', name: 'j', kind: 'json', fields }] });

  it('stops at depth 8 and keeps the rest as JSON text', () => {
    let deep: unknown = 'leaf';
    for (let i = 0; i < 10; i++) deep = { k: deep };
    const out: Record<string, unknown> = {};
    flattenJson(out, 'r', deep);
    expect(Object.keys(out)).toEqual(['r.k.k.k.k.k.k.k.k']);
    expect(out['r.k.k.k.k.k.k.k.k']).toBe('{"k":{"k":"leaf"}}');
  });

  it('stops after 300 fields across several nested objects', () => {
    const obj = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`o${i}`, Object.fromEntries(Array.from({ length: 10 }, (_, j) => [`f${j}`, j]))]));
    const s = json();
    s.load(JSON.stringify({ msg: 'm', ...obj }));
    const n = Object.keys(s.entries[0].fields).filter((k) => k.startsWith('o')).length;
    expect(n).toBeLessThan(400);
    expect(s.entries[0].fields.o39).toMatch(/^\{"f0":0/);
  });

  it('BUG QA-13: one nested object with 400 keys is flattened completely (docs: at most 300 fields per line)', () => {
    const big = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`f${i}`, i]));
    const s = json();
    s.load(JSON.stringify({ msg: 'm', data: big }));
    expect(Object.keys(s.entries[0].fields).filter((k) => k.startsWith('data.')).length).toBeLessThanOrEqual(301);
  });

  it('empty containers, null, booleans and numbers become text', () => {
    const s = json();
    s.load('{"msg":"m","a":{},"b":[],"c":null,"d":true,"e":1.5}');
    expect(s.entries[0].fields).toMatchObject({ a: '{}', b: '[]', d: 'true', e: '1.5' });
    expect('c' in s.entries[0].fields).toBe(false);
  });

  it('pino numeric levels and ms epochs are normalised', () => {
    const s = new LogStore({ formats: [{ id: 'j', name: 'j', kind: 'json', fields: { msg: ['msg'], level: ['level'], time: ['time'] }, transform: { level: 'levelAlias' } }] });
    s.load('{"level":50,"time":1794561125041,"msg":"boom"}');
    expect(s.entries[0].fields.level).toBe('ERROR');
    expect(s.entries[0].ts).toBe(1794561125041);
    expect(s.entries[0].fields.time).toBe('2026-11-13T09:12:05.041Z');
  });

  it('non-object JSON, arrays, broken JSON and leading spaces are not JSON lines', () => {
    const s = json();
    s.load('[1,2]\n"str"\n{"msg":\n  {"msg":"indented"}');
    expect(s.entries.every((e) => e.unparsed)).toBe(true);
  });

  it('canonical candidates: the first non-object value wins, objects are skipped', () => {
    const s = json({ level: ['level', 'severity'], msg: ['msg'] });
    s.load('{"level":{"n":1},"severity":"warn","msg":"m"}');
    expect(s.entries[0].fields.level).toBe('warn');
  });

  it('logfmt: quoted values with escapes, empty values, dotted keys', () => {
    expect(parseLogfmt('a=1 msg="x \\"y\\" z" b= c="C:\\\\temp" http.status=503')).toEqual({ a: '1', msg: 'x "y" z', b: '', c: 'C:\\temp', 'http.status': '503' });
    expect(parseLogfmt('no pairs here')).toEqual({});
  });

  it('logfmt lines without msg and level are not logfmt', () => {
    const s = new LogStore({ formats: [{ id: 'l', name: 'l', kind: 'logfmt', fields: { msg: ['msg'], level: ['level'] } }] });
    s.load('user=bob logged in\nlevel=info');
    expect(s.entries.map((e) => !!e.unparsed)).toEqual([true, false]);
  });

  it('BUG QA-10: JSON numbers beyond 2^53 (trace ids) lose digits silently', () => {
    const s = json();
    s.load('{"msg":"m","traceId":12345678901234567891}');
    expect(s.entries[0].fields.traceId).toBe('12345678901234567891');
  });
});

describe('QA config validation', () => {
  it('reports missing ids, unknown kinds, missing patterns, bad variants and duplicate ids', () => {
    expect(() => compileConfig({ formats: [{ name: 'x', patterns: ['a'] } as never] })).toThrow(/needs an "id"/);
    expect(() => compileConfig({ formats: [{ id: 'x', name: 'x', kind: 'xml' as 'json' }] })).toThrow(/unknown kind "xml"/);
    expect(() => compileConfig({ formats: [{ id: 'x', name: 'x' }] })).toThrow(/"patterns" is required/);
    expect(() => compileConfig({ formats: [{ id: 'x', name: 'x', patterns: ['a'], variant: 'loud' as 'plain' }] })).toThrow(/variant must be/);
    expect(() => compileConfig({ formats: [{ id: 'x', name: 'x', patterns: ['a'] }, { id: 'x', name: 'y', patterns: ['b'] }] })).toThrow(/Duplicate format id "x"/);
  });

  it('names the format of an invalid regex, continuation or derive rule', () => {
    expect(() => compileConfig({ formats: [{ id: 'x', name: 'x', patterns: ['('] }] })).toThrow(/Format "x": invalid regex \(/);
    expect(() => compileConfig({ formats: [{ id: 'x', name: 'x', patterns: ['a'], continuation: '[' }] })).toThrow(/Format "x"/);
    expect(() => compileConfig({ formats: [{ id: 'x', name: 'x', patterns: ['a'], derive: ['nope'] }] })).toThrow(/unknown derive rule "nope"/);
  });

  it('availableFormats rejects unknown ids', () => {
    expect(() => compileConfig({ availableFormats: ['nope'] }, [])).toThrow(/unknown format id\(s\) nope/);
  });

  it('a custom format may shadow a built-in id (custom wins)', () => {
    const c = compileConfig({ formats: [{ id: 'b', name: 'mine', patterns: ['^(?<msg>mine.*)$'] }] }, [{ id: 'b', name: 'builtin', patterns: ['^(?<msg>.*)$'] }]);
    expect(c.formats.map((f) => f.name)).toEqual(['mine', 'builtin']);
  });

  it('spans, watches and offsets report bad values by name', () => {
    expect(() => new LogStore({ spans: [{ name: 'sp', start: { regex: '(' }, end: { regex: 'x' } }] })).toThrow(/span "sp" start/);
    expect(() => new LogStore({ watches: [{ name: 'w', regex: '[' }] })).toThrow(/watch "w"/);
    expect(() => new LogStore({ watches: [{ name: 'w', regex: 'x', absentFor: '0s' }] })).toThrow(/absentFor/);
  });

  it('tryFormat returns null for non-matching lines and sets fmt', () => {
    const c = compileConfig({ formats: line('t') });
    expect(tryFormat(c.formats[0], 'nomatch')).toBeNull();
    expect(tryFormat(c.formats[0], 'INFO hi')).toEqual({ level: 'INFO', msg: 'hi', fmt: 't' });
  });
});

describe('QA ring buffer and merging', () => {
  it('maxLines keeps the newest entries and counts the dropped ones', () => {
    const s = new LogStore({ formats: line(), maxLines: 10 });
    s.load(Array.from({ length: 30 }, (_, i) => `INFO ${i}`));
    expect(s.entries).toHaveLength(10);
    expect(s.entries[0].fields.msg).toBe('20');
    expect(s.dropped).toBe(20);
    expect(s.loadDropped).toBe(20);
  });

  it('live appends trim the oldest entries and are not counted as load drops', () => {
    const s = new LogStore({ formats: line(), maxLines: 10 });
    s.load(['INFO 0']);
    for (let i = 1; i <= 20; i++) s.append([`INFO ${i}`]);
    expect(s.entries.length).toBeLessThanOrEqual(11);
    expect(s.entries[s.entries.length - 1].fields.msg).toBe('20');
    expect(s.loadDropped).toBe(0);
    expect(s.dropped).toBeGreaterThan(0);
  });

  it('merging sources by time is stable for equal times and keeps untimed lines after their predecessor', () => {
    const fmt: LogbuchConfig = { formats: [{ id: 't', name: 't', patterns: ['^(?<time>\\S+) (?<msg>.*)$'] }] };
    const s = new LogStore(fmt);
    s.loadSources([
      { name: 'a', text: '2026-11-13T09:00:00Z a1\nuntimed-a\n2026-11-13T09:00:02Z a2' },
      { name: 'b', text: '2026-11-13T09:00:00Z b1\n2026-11-13T09:00:01Z b2' },
    ]);
    expect(s.entries.map((e) => e.fields.msg ?? e.raw)).toEqual(['a1', 'untimed-a', 'b1', 'b2', 'a2']);
  });

  it('offsets reorder merged sources', () => {
    const fmt: LogbuchConfig = { formats: [{ id: 't', name: 't', patterns: ['^(?<time>\\S+) (?<msg>.*)$'] }], time: { offsets: { b: '-2s' } } };
    const s = new LogStore(fmt);
    s.loadSources([{ name: 'a', text: '2026-11-13T09:00:01Z a' }, { name: 'b', text: '2026-11-13T09:00:02Z b' }]);
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['b', 'a']);
  });

  it('live lines of several origins are inserted by time', () => {
    const fmt: LogbuchConfig = { formats: [{ id: 't', name: 't', patterns: ['^(?<time>\\S+) (?<msg>.*)$'] }] };
    const s = new LogStore(fmt);
    s.append(['2026-11-13T09:00:05Z a'], 'a');
    s.append(['2026-11-13T09:00:03Z b'], 'b');
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['b', 'a']);
  });
});

describe('QA search', () => {
  it('buildSearch escapes text, supports whole words, case and reports regex errors', () => {
    expect(buildSearch({ search: { query: 'a.b' } }).re!.test('axb')).toBe(false);
    expect(buildSearch({ search: { query: 'err', wholeWord: true } }).re!.test('error')).toBe(false);
    expect(buildSearch({ search: { query: 'ERR', caseSensitive: true } }).re!.test('err')).toBe(false);
    expect(buildSearch({ search: { query: '(', regex: true } }).error).toMatch(/Unterminated group/);
    expect(buildSearch({}).re).toBeNull();
  });

  it('searching with only matches is not fooled by the global regex state', () => {
    const s = new LogStore({ formats: line() });
    s.load(['INFO hit', 'INFO hit', 'INFO hit', 'INFO miss']);
    const r = s.query({ search: { query: 'hit' }, onlyMatches: true });
    expect(r.view).toHaveLength(3);
    expect(r.matches).toEqual([0, 1, 2]);
  });
});

describe('QA regex flags in configuration', () => {
  it('BUG QA-11: a watch with flags "gi" counts only every other consecutive matching line', () => {
    const s = new LogStore({ formats: line(), watches: [{ name: 'w', regex: 'boom', flags: 'gi' }] });
    s.load(['E boom', 'E boom', 'E boom', 'E boom']);
    expect(s.watchStatus()[0].count).toBe(4);
  });

  it('BUG QA-11: a highlight with flag "g" colours only every other matching row', () => {
    const s = new LogStore({ formats: line(), highlights: [{ field: 'level', regex: 'ERROR', flags: 'g', background: 'red' }] });
    s.load(['ERROR a', 'ERROR b', 'ERROR c']);
    expect(s.entries.map((e) => s.rowBackground(e))).toEqual(['red', 'red', 'red']);
  });

  it('spans with a "g" flag are not affected (test() is reset by failing calls)', () => {
    const s = new LogStore({ formats: [{ id: 'x', name: 'x', patterns: ['^(?<time>\\d\\d:\\d\\d:\\d\\d) (?<msg>.*)$'] }], spans: [{ name: 's', start: { regex: 'begin', flags: 'g' }, end: { regex: 'end', flags: 'g' } }] as never });
    s.load(['10:00:00 begin', '10:00:01 end', '10:00:02 begin', '10:00:03 end']);
    expect(s.entries.map((e) => e.fields.duration)).toEqual([undefined, '1000', undefined, '1000']);
  });
});
