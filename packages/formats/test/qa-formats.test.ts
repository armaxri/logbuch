/**
 * QA: built-in formats on real-world variants – which format wins, which fields come out, which times resolve.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LogStore, type LogEntry } from '@logbuch/core';
import { BUILTIN_FORMATS, DEFAULT_CONFIG, withDefaults } from '../src';

const store = () => new LogStore(withDefaults({ time: { year: 2026 } }), { builtins: BUILTIN_FORMATS });
const parse = (line: string): LogEntry => { const s = store(); s.load(line); return s.entries[0]; };
const fmtOf = (line: string) => parse(line).format?.id ?? null;
const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../../examples/workspaces/${p}`, import.meta.url)), 'utf8');

describe('QA jsonl', () => {
  it('bunyan: numeric level and ISO time', () => {
    const e = parse('{"name":"api","hostname":"h1","pid":7,"level":30,"msg":"hi","time":"2026-11-13T09:12:05.041Z","v":0}');
    expect(e.fields).toMatchObject({ level: 'INFO', app: 'api', host: 'h1', pid: '7' });
    expect(e.ts).toBe(Date.UTC(2026, 10, 13, 9, 12, 5, 41));
  });

  it('ECS / Elastic: @timestamp, log.level, message, nested service', () => {
    const e = parse('{"@timestamp":"2026-11-13T09:12:05.000Z","log":{"level":"warn"},"message":"disk","service":{"name":"svc"}}');
    expect(e.fields).toMatchObject({ level: 'WARN', msg: 'disk', 'service.name': 'svc' });
    expect(e.ts).toBe(Date.UTC(2026, 10, 13, 9, 12, 5));
  });

  it('structlog-style "event" message and "timestamp"', () => {
    const e = parse('{"event":"user logged in","level":"info","timestamp":"2026-11-13T09:12:05Z","user":"bob"}');
    expect(e.fields).toMatchObject({ msg: 'user logged in', level: 'INFO', user: 'bob' });
  });

  it('JSON without a message is still a JSON line (fields only)', () => {
    const e = parse('{"level":"error","code":42}');
    expect(e.format?.id).toBe('jsonl');
    expect(e.fields.msg).toBeUndefined();
  });

  it('BUG QA-27: zap/zerolog epoch seconds as JSON number ("ts":1794561125.041) are read as milliseconds → 1970', () => {
    const e = parse('{"level":"info","ts":1794561125.041,"caller":"main.go:12","msg":"started"}');
    expect(e.ts).toBe(1794561125041);
  });

  it('epoch seconds as a string work (contrast to QA-27)', () => {
    expect(parse('{"level":"info","ts":"1794561125.041","msg":"started"}').ts).toBe(1794561125041);
  });
});

describe('QA logfmt', () => {
  it('Go/Loki style with ts, caller and duration', () => {
    const e = parse('ts=2026-11-13T09:12:05.062Z caller=store.go:42 level=warn msg="compaction took 812 ms" duration=812ms');
    expect(e.fields).toMatchObject({ level: 'WARN', app: 'store.go:42', msg: 'compaction took 812 ms', duration: '812ms' });
    expect(e.ts).toBe(Date.UTC(2026, 10, 13, 9, 12, 5, 62));
  });

  it('Heroku router style (no level, but msg-less lines with at=) is not taken as logfmt', () => {
    expect(fmtOf('at=info method=GET path="/" host=x status=200')).toBeNull();
  });
});

describe('QA syslog', () => {
  it('RFC 3164 with and without PRI, app without pid, postfix/smtpd style app', () => {
    expect(parse('<86>Nov 13 09:12:05 gw-01 sshd[2210]: x').fields).toMatchObject({ level: 'INFO', facility: 'authpriv', pid: '2210', app: 'sshd' });
    expect(parse('Nov  3 09:12:05 gw-01 kernel: usb').fields).toMatchObject({ app: 'kernel', msg: 'usb' });
    expect(parse('Nov 13 09:12:05 mx postfix/smtpd[99]: connect').fields).toMatchObject({ app: 'postfix/smtpd', pid: '99' });
    expect(parse('Nov  3 09:12:05 gw-01 kernel: usb').ts).toBe(Date.UTC(2026, 10, 3, 9, 12, 5));
  });

  it('RFC 5424 with structured data and NILVALUE time', () => {
    const e = parse('<165>1 2026-11-13T09:12:05.003Z mymachine evntslog - ID47 [exampleSDID@32473 iut="3" eventSource="App"] An application event');
    expect(e.fields).toMatchObject({ level: 'NOTICE', host: 'mymachine', app: 'evntslog', msgid: 'ID47', msg: 'An application event' });
    expect(e.ts).toBe(Date.UTC(2026, 10, 13, 9, 12, 5, 3));
    const nil = parse('<14>1 - host app - - - no time');
    expect(nil.format?.id).toBe('syslog5424');
    expect(nil.ts).toBeNull();
  });

  it('BUG QA-28: rsyslog high-precision RFC 3339 lines (default /var/log/syslog on Ubuntu 24.04) match no built-in format', () => {
    expect(fmtOf('2026-11-13T09:12:05.123456+01:00 gw-01 systemd[1]: Started Daily apt download activities.')).not.toBeNull();
  });
});

describe('QA access log (clf)', () => {
  it('common log format without referer/agent, IPv6 client, bytes "-"', () => {
    const e = parse('2001:db8::1 - - [13/Nov/2026:09:12:05 +0100] "POST /api HTTP/2.0" 201 -');
    expect(e.fields).toMatchObject({ host: '2001:db8::1', method: 'POST', status: '201', bytes: '-', level: 'INFO', app: 'http' });
    expect(e.ts).toBe(Date.UTC(2026, 10, 13, 8, 12, 5));
  });

  it('plain variant explains status codes; emoji variant marks 5xx', () => {
    const s = new LogStore(withDefaults({ builtins: { clf: 'plain' } }), { builtins: BUILTIN_FORMATS });
    s.load('1.2.3.4 - - [13/Nov/2026:09:12:05 +0000] "GET / HTTP/1.1" 503 0');
    expect(s.display(s.entries[0], 'msg')).toBe('GET / → 503 Service Unavailable · 0 B');
    expect(s.entries[0].fields.level).toBe('ERROR');
    const t = store();
    t.load('1.2.3.4 - - [13/Nov/2026:09:12:05 +0000] "GET / HTTP/1.1" 503 0');
    expect(t.display(t.entries[0], 'msg')).toBe('📥 GET / → 🔥 503 · 0 B');
  });

  it('BUG QA-29: nginx lines for broken requests ("-" request line, status 400) are unparsed', () => {
    expect(fmtOf('10.0.0.1 - - [13/Nov/2026:09:12:05 +0000] "-" 400 0 "-" "-"')).toBe('clf');
  });
});

describe('QA JVM', () => {
  it('Logback without date has a time of day but no epoch; continuation attaches the stack trace', () => {
    const s = store();
    s.load('09:12:05.131 [main] ERROR c.e.App - boom\njava.lang.IllegalStateException: bad\n\tat c.e.App.run(App.java:10)\n\t... 3 more\nCaused by: java.io.IOException: x');
    expect(s.entries).toHaveLength(1);
    expect(s.entries[0].format?.id).toBe('jvm');
    expect(s.entries[0].ts).toBeNull();
    expect(s.entries[0].tod).toBe(((9 * 60 + 12) * 60 + 5) * 1000 + 131);
    expect(s.entries[0].extra).toHaveLength(4);
  });

  it('Spring Boot 3 with application name', () => {
    const e = parse('2026-11-13T09:12:05.200+01:00  INFO 4711 --- [shop] [           main] o.s.b.ShopApplication                    : Started');
    expect(e.fields).toMatchObject({ level: 'INFO', pid: '4711', thread: 'main', app: 'o.s.b.ShopApplication', msg: 'Started' });
    expect(e.ts).toBe(Date.UTC(2026, 10, 13, 8, 12, 5, 200));
  });

  it('BUG QA-30: Spring Boot 2.x lines (date and time separated by a space) are parsed by "generic" – no thread, logger or pid', () => {
    expect(fmtOf('2026-11-13 09:12:05.200  INFO 4711 --- [           main] o.s.b.App                    : Started App')).toBe('jvm');
  });

  it('BUG QA-31: a generic line "[WARN] GC overhead - 98%" is taken by the JVM format with thread=WARN, level=GC', () => {
    const e = parse('2026-11-13 09:12:05.100 [WARN] GC overhead - 98%');
    expect(e.fields.level).toBe('WARN');
  });
});

describe('QA python, rust, klog, logcat, generic', () => {
  it('python: traceback lines are attached, basicConfig format works with colons in the message', () => {
    const s = store();
    s.load('2026-11-13 09:12:05,144 - app.db - ERROR - query failed\nTraceback (most recent call last):\n  File "db.py", line 3, in q\n    raise ValueError("x")\nValueError: x\nWARNING:root:disk: 87%');
    expect(s.entries.map((e) => [e.format?.id, e.fields.level, e.extra?.length ?? 0])).toEqual([['python', 'ERROR', 4], ['python', 'WARN', 0]]);
    expect(s.entries[1].fields.msg).toBe('disk: 87%');
  });

  it('rust tracing with microseconds and env_logger brackets', () => {
    expect(parse('2026-11-13T09:12:05.160123Z ERROR hyper::proto::h1: bad').fields).toMatchObject({ level: 'ERROR', app: 'hyper::proto::h1' });
    expect(parse('[2026-11-13T09:12:05Z DEBUG my_app] x').fields).toMatchObject({ level: 'DEBUG', app: 'my_app' });
  });

  it('klog: all four level letters and the date without year', () => {
    const s = store();
    s.load(['I1113 09:12:05.169284      38 a.go:1] i', 'W1113 09:12:05.2 38 a.go:2] w', 'E0101 00:00:00.000001 1 b.go:3] e', 'F1231 23:59:59.999999 1 c.go:4] f']);
    expect(s.entries.map((e) => e.fields.level)).toEqual(['INFO', 'WARN', 'ERROR', 'FATAL']);
    // Nov 13 → Jan 1: the log crossed New Year (QA-4), so January is in the next year
    expect(s.entries[2].ts).toBe(Date.UTC(2027, 0, 1, 0, 0, 0, 0));
  });

  it('logcat: V/D/I/W/E/F/A levels, tags with spaces', () => {
    const s = store();
    s.load(['V', 'D', 'I', 'W', 'E', 'F', 'A'].map((l) => `11-13 09:12:05.119  1432  1450 ${l} Some Tag : m`));
    expect(s.entries.map((e) => e.fields.level)).toEqual(['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL', 'FATAL']);
    expect(s.entries[0].fields.app).toBe('Some Tag');
  });

  it('generic: bracketed, colon and dash separators, WARNING and ERR spellings, offsets', () => {
    expect(parse('2026-11-13 09:12:05 WARNING: low').fields).toMatchObject({ level: 'WARN', msg: 'low' });
    expect(parse('2026-11-13T09:12:05+02:00 ERR - boom').fields).toMatchObject({ level: 'ERROR', msg: 'boom' });
    expect(parse('2026-11-13T09:12:05+02:00 ERR - boom').ts).toBe(Date.UTC(2026, 10, 13, 7, 12, 5));
    expect(parse('2026/11/13 09:12:05.1 [CRITICAL] x').fields.level).toBe('FATAL');
  });

  it('BUG QA-32: generic does not accept lower-case levels ("2026-11-13 09:12:05 error disk full" is unparsed)', () => {
    expect(fmtOf('2026-11-13 09:12:05 error disk full')).toBe('generic');
  });
});

describe('QA catalogue order and examples', () => {
  it('every example file of a dated format resolves timestamps for every parsed entry', () => {
    for (const id of ['jsonl', 'logfmt', 'syslog5424', 'syslog3164', 'clf', 'klog', 'logcat', 'rust', 'generic']) {
      const s = store();
      s.load(read(`builtin-formats/${id}.log`));
      const missing = s.entries.filter((e) => !e.unparsed && e.ts == null).map((e) => e.raw);
      expect(missing.slice(0, 2), id).toEqual([]);
    }
  });

  it('mixed.log: several formats are recognised in one file', () => {
    const s = store();
    s.load(read('builtin-formats/mixed.log'));
    expect(s.formatsPresent.size).toBeGreaterThanOrEqual(3);
  });

  it('format ids are referenced by DEFAULT_CONFIG builtins and the generic one defaults to plain', () => {
    const ids = new Set(BUILTIN_FORMATS.map((f) => f.id));
    for (const id of Object.keys(DEFAULT_CONFIG.builtins ?? {})) expect(ids.has(id)).toBe(true);
    expect(store().compiled.formats.find((f) => f.id === 'generic')?.variant).toBe('plain');
  });

  it('every built-in regex compiles and every sample is matched only by its own format first', () => {
    for (const f of BUILTIN_FORMATS) for (const sample of f.samples ?? []) expect(fmtOf(sample), sample).toBe(f.id);
  });

  it('withDefaults: user mappings merge per variant, user time keeps default keys', () => {
    const c = withDefaults({ mappings: { emoji: { app: { values: { a: 'b' } } } }, time: { display: 'utc' } });
    expect(Object.keys(c.mappings!.emoji!)).toEqual(['msg', 'app']);
    expect(c.time).toMatchObject({ display: 'utc', sourceTimeZone: 'UTC', gapMs: 2000 });
    expect(c.mappings!['*']).toEqual(DEFAULT_CONFIG.mappings!['*']);
  });

  it('withDefaults: own columns get origin and duration inserted before the message', () => {
    const c = withDefaults({ columns: [{ field: 'time' }, { field: 'msg' }] });
    expect(c.columns!.map((x) => x.field)).toEqual(['time', 'origin', 'duration', 'msg']);
  });

  it('withDefaults does not mutate the defaults', () => {
    const before = JSON.stringify(DEFAULT_CONFIG);
    const c = withDefaults({ facets: [{ field: 'host' }] });
    c.columns!.push({ field: 'x' });
    expect(JSON.stringify(DEFAULT_CONFIG)).toBe(before);
  });
});
