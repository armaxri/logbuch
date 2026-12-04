import { describe, expect, it } from 'vitest';
import {
  LineSplitter, LogStore, connectSource, customSource, formatTimestamp, resolveTimestamp,
  type LogbuchConfig,
} from '../src';

const R = String.raw;

const custom: LogbuchConfig = {
  extraLevels: [{ id: 'SUCCESS', after: 'INFO', label: 'Success', color: '#46c37b', plain: 'OK', emoji: '✅' }],
  formats: [{
    id: 'demo', name: 'Demo', variant: 'emoji',
    patterns: [R`^(?<level>[EWISD]) (?<module>0x[0-9a-f]{2}) (?<time>\S+) (?<msg>.*)$`],
    transform: { level: { map: { E: 'ERROR', W: 'WARN', I: 'INFO', S: 'SUCCESS', D: 'DEBUG' } } },
    compose: { app: '{module}' },
    continuation: R`^\s+at `,
    mappings: {
      plain: { app: { mode: 'append', values: { '0x21': 'mqtt' } } },
      emoji: { app: { mode: 'append', values: { '0x21': '📡 mqtt' } }, msg: { patterns: [{ regex: 'retry (\\d+)', replace: '🔁 $1' }] } },
    },
  }],
  facets: [{ field: 'level' }, { field: 'app' }],
  defaultFilters: { level: { exclude: ['DEBUG'] } },
};

describe('matching and mapping', () => {
  it('parses, transforms, composes and maps', () => {
    const s = new LogStore(custom);
    s.load('S 0x21 2026-11-13T09:00:00.000Z retry 2');
    const e = s.entries[0];
    expect(e.fields.level).toBe('SUCCESS');
    expect(e.fields.app).toBe('0x21');
    expect(s.display(e, 'app')).toBe('0x21 · 📡 mqtt');
    expect(s.display(e, 'msg')).toBe('🔁 2');
    expect(s.meta(e, 'level')?.badge).toBe('✅');
  });

  it('switches variants and turns formats off', () => {
    const s = new LogStore(custom);
    s.load('W 0x21 2026-11-13T09:00:00.000Z hello');
    s.setVariant('demo', 'plain');
    expect(s.display(s.entries[0], 'app')).toBe('0x21 · mqtt');
    expect(s.meta(s.entries[0], 'level')?.badge).toBe('WRN');
    s.setVariant('demo', 'off');
    expect(s.entries[0].unparsed).toBe(true);
  });

  it('attaches continuation lines', () => {
    const s = new LogStore(custom);
    s.load(['E 0x21 2026-11-13T09:00:00.000Z boom', '    at foo()', '    at bar()', 'I 0x21 2026-11-13T09:00:01.000Z ok']);
    expect(s.entries).toHaveLength(2);
    expect(s.entries[0].extra).toHaveLength(2);
  });

  it('joins multi-line blocks before matching', () => {
    const s = new LogStore({
      formats: [{
        id: 'block', name: 'Block', block: { start: '^BEGIN', end: 'END$' },
        patterns: [R`^BEGIN (?<level>\w+)\n(?<msg>[\s\S]*?)\s*END$`],
        transform: { level: 'levelAlias' },
      }],
    });
    s.load(['BEGIN warn', 'first', 'second END', 'BEGIN info single END']);
    expect(s.entries).toHaveLength(2);
    expect(s.entries[0].fields.msg).toBe('first\nsecond');
    expect(s.entries[0].fields.level).toBe('WARN');
    expect(s.entries[1].unparsed).toBe(true); // single-line BEGIN…END does not match this pattern
  });

  it('first matching format wins, custom before built-in', () => {
    const builtin = { id: 'any', name: 'Any', patterns: ['^(?<msg>.*)$'] };
    const s = new LogStore(custom, { builtins: [builtin] });
    s.load(['I 0x21 2026-11-13T09:00:00.000Z x', 'whatever']);
    expect(s.entries.map((e) => e.format?.id)).toEqual(['demo', 'any']);
  });

  it('rejects invalid config with a clear message', () => {
    expect(() => new LogStore({ formats: [{ id: 'x', name: 'x', patterns: ['('] }] })).toThrow(/invalid regex/);
    expect(() => new LogStore({ formats: [{ id: 'x', name: 'x', patterns: ['a'], derive: ['nope'] }] })).toThrow(/derive/);
  });
});

describe('query', () => {
  const lines = ['I 0x21 2026-11-13T09:00:00.000Z a', 'D 0x21 2026-11-13T09:00:01.000Z b', 'E 0x10 2026-11-13T09:00:02.000Z c', 'garbage'];

  it('applies default filters and counts facets', () => {
    const s = new LogStore(custom);
    s.load(lines);
    const r = s.query({ excluded: s.defaultExcluded() });
    expect(r.view.map((e) => e.raw)).toEqual([lines[0], lines[2], lines[3]]);
    const level = r.facets.find((f) => f.field === 'level')!;
    expect(level.values.map((v) => [v.value, v.count, v.excluded])).toEqual([
      ['DEBUG', 1, true], ['INFO', 1, false], ['ERROR', 1, false],
    ]);
    expect(r.unparsed).toBe(1);
  });

  it('searches and filters by search', () => {
    const s = new LogStore(custom);
    s.load(lines);
    const r = s.query({ search: { query: '0x10' }, onlyMatches: true, showUnparsed: false });
    expect(r.view).toHaveLength(1);
    expect(r.matches).toEqual([0]);
    expect(s.query({ search: { query: '(', regex: true } }).searchError).toBeTruthy();
  });

  it('ring buffer drops oldest entries', () => {
    const s = new LogStore({ ...custom, maxLines: 100 });
    s.append(Array.from({ length: 200 }, (_, i) => `I 0x21 2026-11-13T09:00:00.000Z n${i}`));
    expect(s.entries.length).toBeLessThanOrEqual(110);
    expect(s.dropped).toBeGreaterThan(0);
    expect(s.entries.at(-1)!.fields.msg).toBe('n199');
  });
});

describe('time', () => {
  const opts = { zone: 'UTC', year: 2026 };
  it('resolves common timestamp styles', () => {
    const base = Date.UTC(2026, 10, 13, 11, 19, 18, 677);
    expect(resolveTimestamp({ time: '2026-11-13T11:19:18.677+00:00' }, opts)).toBe(base);
    expect(resolveTimestamp({ time: '2026-11-13T12:19:18.677+01:00' }, opts)).toBe(base);
    expect(resolveTimestamp({ time: '2026-11-13 11:19:18,677' }, opts)).toBe(base);
    expect(resolveTimestamp({ time: '13/Nov/2026:11:19:18 +0000' }, opts)).toBe(base - 677);
    expect(resolveTimestamp({ time: 'Nov 13 11:19:18' }, opts)).toBe(base - 677);
    expect(resolveTimestamp({ time: '11:19:18.677', date: '11-13' }, opts)).toBe(base);
    expect(resolveTimestamp({ time: '11:19:18.677123', date: '1113' }, opts)).toBe(base);
    expect(resolveTimestamp({ time: String(base) }, opts)).toBe(base);
  });
  it('honours the source time zone for zone-less stamps', () => {
    const t = resolveTimestamp({ time: '2026-11-13 12:19:18,677' }, { zone: 'Europe/Berlin', year: 2026 });
    expect(t).toBe(Date.UTC(2026, 10, 13, 11, 19, 18, 677));
  });
  it('formats in UTC and IANA zones', () => {
    const t = Date.UTC(2026, 10, 13, 11, 19, 18, 677);
    expect(formatTimestamp(t, 'utc')).toBe('2026-11-13 11:19:18.677Z');
    expect(formatTimestamp(t, 'Europe/Berlin')).toBe('2026-11-13 12:19:18.677');
    expect(formatTimestamp(t, 'America/New_York')).toBe('2026-11-13 06:19:18.677');
  });
});

describe('streaming', () => {
  it('reassembles partial lines', () => {
    const sp = new LineSplitter();
    expect(sp.push('a\nb')).toEqual(['a']);
    expect(sp.push('c\r\nd\n')).toEqual(['bc', 'd']);
    expect(sp.flush()).toEqual([]);
  });

  it('batches lines from a custom source', async () => {
    const got: string[][] = [];
    let push!: (s: string) => void;
    const src = customSource((sink) => { push = (s) => sink.text(s); });
    const stop = connectSource(src, (l) => got.push(l), { intervalMs: 10 });
    push('one\ntw'); push('o\nthree');
    await new Promise((r) => setTimeout(r, 30));
    expect(got.flat()).toEqual(['one', 'two']);
    stop();
    expect(got.flat()).toEqual(['one', 'two', 'three']);
  });
});

describe('editing and extra filters', () => {
  const lines = ['I 0x21 2026-11-13T09:00:00.000Z a', 'E 0x10 2026-11-13T09:00:01.000Z b', '    at x()', 'W 0x21 2026-11-13T09:00:02.000Z c', 'I 0x40 2026-11-13T09:00:03.000Z d'];

  it('removes entries before a line, also across reparse and appends', () => {
    const s = new LogStore(custom);
    s.load(lines);
    expect(s.removeBefore(s.entries[2])).toBe(2);
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['c', 'd']);
    s.setVariant('demo', 'plain'); // triggers reparse
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['c', 'd']);
    s.append(['I 0x21 2026-11-13T09:00:04.000Z e']);
    expect(s.removeBefore(s.entries[2])).toBe(2);
    s.reparse();
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['e']);
  });

  it('restores removed entries (undo of remove older lines and clear)', () => {
    const s = new LogStore(custom);
    s.load(lines);
    const removed = s.entries.slice(0, 2);
    s.removeBefore(s.entries[2]);
    s.restore(removed);
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['a', 'b', 'c', 'd']);
    expect(new Set(s.entries.map((e) => e.id)).size).toBe(4);
    // clear, new lines arrive, undo: the old lines come first, ids and line numbers stay unique
    const all = s.entries.slice();
    s.clear();
    s.append(['I 0x21 2026-11-13T09:00:04.000Z e']);
    s.restore(all);
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(new Set(s.entries.map((e) => e.id)).size).toBe(5);
    expect(s.entries[4].line).toBeGreaterThan(s.entries[3].line);
    s.reparse();
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('filters by id range, included values, any field and text', () => {
    const s = new LogStore(custom);
    s.load(lines);
    const ids = s.entries.map((e) => e.id);
    const msgs = (q: Parameters<LogStore['query']>[0]) => s.query(q).view.map((e) => e.fields.msg);
    expect(msgs({ fromId: ids[1], toId: ids[2] })).toEqual(['b', 'c']);
    expect(msgs({ included: { app: new Set(['0x21']) } })).toEqual(['a', 'c']);
    expect(msgs({ excluded: { module: new Set(['0x10']) } })).toEqual(['a', 'c', 'd']); // module is not a facet
    expect(msgs({ excludeText: ['0x40'] })).toEqual(['a', 'b', 'c']);
  });
});

describe('fields and formats present', () => {
  it('records the fields with a value and the matched formats, reset by load', () => {
    const s = new LogStore(custom);
    s.load(['E 0x21 09:00:00 boom', 'not a demo line']);
    expect([...s.formatsPresent]).toEqual(['demo']);
    expect(s.fieldsPresent.has('app')).toBe(true);
    expect(s.fieldsPresent.has('thread')).toBe(false);
    s.load(['only unparsed']);
    expect(s.formatsPresent.size).toBe(0);
    expect(s.fieldsPresent.size).toBe(0);
  });
});

describe('time formats', () => {
  const t = Date.UTC(2026, 10, 13, 9, 14, 2, 72);
  it('renders the common styles', async () => {
    const { formatTimeAs, formatElapsed } = await import('../src');
    expect(formatTimeAs(t, 'UTC', 'iso')).toBe('2026-11-13T09:14:02.072Z');
    expect(formatTimeAs(t, 'Europe/Berlin', 'iso')).toBe('2026-11-13T10:14:02.072+01:00');
    expect(formatTimeAs(t, 'UTC', 'datetime')).toBe('2026-11-13 09:14:02.072');
    expect(formatTimeAs(t, 'UTC', 'time')).toBe('09:14:02.072');
    expect(formatTimeAs(t, 'UTC', 'time-s')).toBe('09:14:02');
    expect(formatTimeAs(t, 'UTC', 'eu')).toBe('13.11.2026 09:14:02.072');
    expect(formatTimeAs(t, 'UTC', 'uk')).toBe('13/11/2026 09:14:02.072');
    expect(formatTimeAs(t, 'America/New_York', 'us')).toBe('11/13/2026 4:14:02.072 AM');
    expect(formatTimeAs(t, 'UTC', 'syslog')).toBe('Nov 13 09:14:02.072');
    expect(formatTimeAs(t, 'UTC', 'clf')).toBe('13/Nov/2026:09:14:02 +0000');
    expect(formatTimeAs(t, 'UTC', 'epoch')).toBe('1794561242.072');
    expect(formatTimeAs(t, 'UTC', 'epoch-ms')).toBe('1794561242072');
    expect(formatElapsed(12)).toBe('+0.012s');
    expect(formatElapsed(62345)).toBe('+1:02.345');
    expect(formatElapsed(3723456)).toBe('+1:02:03.456');
  });
  it('shows times relative to the first line and to the line before', () => {
    const s = new LogStore(custom);
    s.load(['E 0x21 09:00:00.000 a', 'I 0x21 09:00:01.500 b', 'garbage', 'I 0x21 09:01:03.000 c']);
    const [a, b, , c] = s.entries;
    expect(s.timeText(a, 'source', 'start')).toBe('+0.000s');
    expect(s.timeText(c, 'source', 'start')).toBe('+1:03.000');
    expect(s.timeText(c, 'source', 'previous')).toBe('+1:01.500');
    expect(s.timeText(b, 'source', 'time-s')).toBe('09:00:01');
    expect(s.timeText(b, 'source', 'logged')).toBe('09:00:01.500');
  });
});

describe('format detection', () => {
  it('builds a format from unknown lines: fields, level letters, columns', async () => {
    const { inferFormat } = await import('../src');
    const lines = [
      'I W gw-02 0x40 2026-11-13T09:13:56.704Z <uploader> src/sync/upload.c:52 | uploaded batch',
      'D I gw-01 0x11 2026-11-13T09:13:56.715Z <net-io> src/net/socket.c:30 | peer reset connection',
      'I E gw-02 0x21 2026-11-13T09:13:57.961Z <mqtt-client> src/mqtt/client.c:18 | subscribe',
      'I D gw-01 0x20 2026-11-13T09:13:57.970Z <poller> src/sensors/poll.c:5 | i2c nack',
      '  continuation without a format',
    ];
    const def = inferFormat(lines)!;
    const s = new LogStore({ formats: [def] });
    s.load(lines);
    const e = s.entries[0];
    expect(e.fields).toMatchObject({ level: 'WARN', flag: 'I', host: 'gw-02', app: '0x40', thread: 'uploader', file: 'src/sync/upload.c', line: '52', msg: 'uploaded batch' });
    expect(s.entries[2].fields.level).toBe('ERROR');
    expect(def.columns!.map((c) => c.label)).toEqual(['Time', 'Flag', 'Level', 'Host', 'Source', 'Thread', 'Location', 'Message']);
  });
  it('leaves free text alone', async () => {
    const { inferFormat } = await import('../src');
    expect(inferFormat(['# Readme', 'Some words here.', 'More text without times', 'and an end'])).toBeNull();
  });
});
