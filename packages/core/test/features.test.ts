import { describe, expect, it } from 'vitest';
import {
  LogStore, comparePatterns, normalizePattern, parseCsvTable, parseQuery, resolveExternalMappings, type LogbuchConfig,
} from '../src';

const R = String.raw;
const base: LogbuchConfig = {
  formats: [{
    id: 'd', name: 'D', patterns: [R`^(?<level>[EWID]) (?<app>\S+) (?<time>\S+) (?<msg>.*)$`],
    transform: { level: { map: { E: 'ERROR', W: 'WARN', I: 'INFO', D: 'DEBUG' } } },
    mappings: { '*': { app: { values: { '0x21': 'mqtt' } } } },
  }],
  facets: [{ field: 'level', label: 'Level' }, { field: 'app', label: 'Module' }, { field: 'pattern', label: 'Patterns' }],
};
const t = (s: number) => `2026-11-13T09:00:${String(s).padStart(2, '0')}.000Z`;
const lines = [
  `I 0x21 ${t(0)} connected to 10.0.0.1 port 1883`,
  `W 0x21 ${t(1)} retry 1/5 after 200ms`,
  `E 0x10 ${t(2)} disk full on /dev/sda1`,
  `I 0x10 ${t(3)} retry 2/5 after 400ms`,
  `D 0x21 ${t(4)} tick 1`,
  `I 0x21 ${t(5)} connected to 10.0.0.2 port 1883`,
];

describe('query language', () => {
  it('parses fields, negation, lists, regex and free text', () => {
    const q = parseQuery('level:error,warn -module:mqtt file:/c$/ -"queue full" timeout "two words"', { module: 'app' });
    expect(q.terms).toHaveLength(4);
    expect(q.terms[0]).toMatchObject({ field: 'level', values: ['error', 'warn'], negate: false });
    expect(q.terms[1]).toMatchObject({ field: 'app', negate: true });
    expect(q.terms[2].regex).toBeInstanceOf(RegExp);
    expect(q.terms[3]).toMatchObject({ text: 'queue full', negate: true });
    expect(q.free).toBe('timeout two words');
  });

  it('filters with terms, mapped text, level aliases and wildcards', () => {
    const s = new LogStore(base);
    s.load(lines);
    const msgs = (query: string) => s.query({ terms: parseQuery(query, s.fieldAliases()).terms }).view.map((e) => e.fields.msg.split(' ')[0]);
    expect(msgs('level:warning,err')).toEqual(['retry', 'disk']);
    expect(msgs('module:mqtt')).toEqual(['connected', 'retry', 'tick', 'connected']);
    expect(msgs('-app:0x21 -"disk"')).toEqual(['retry']);
    expect(msgs('app:0x*')).toHaveLength(6);
  });
});

describe('context lines', () => {
  it('adds lines around kept entries like grep -C', () => {
    const s = new LogStore(base);
    s.load(lines);
    const r = s.query({ excluded: { level: new Set(['INFO', 'WARN', 'DEBUG']) }, context: 1 });
    expect(r.view.map((e) => e.fields.msg.split(' ')[0])).toEqual(['retry', 'disk', 'retry']);
    expect(r.contextIds.size).toBe(2);
  });
});

describe('time range', () => {
  it('keeps entries inside the time window', () => {
    const s = new LogStore(base);
    s.load(lines);
    const from = Date.parse(t(2)), to = Date.parse(t(3));
    expect(s.query({ fromTime: from, toTime: to }).view).toHaveLength(2);
  });
});

describe('patterns and diff', () => {
  it('normalises numbers, ips and hex', () => {
    expect(normalizePattern('retry 2/5 after 400ms from 10.0.0.1:80 id 0xFF')).toBe('retry <n>/<n> after <n> from <ip> id <hex>');
  });
  it('acts as a virtual facet field', () => {
    const s = new LogStore(base);
    s.load(lines);
    const pf = s.query().facets.find((f) => f.field === 'pattern')!;
    expect(pf.values[0]).toMatchObject({ count: 2 });
    expect(s.query({ included: { pattern: new Set([pf.values[0].value]) } }).view).toHaveLength(2);
  });
  it('compares two logs', () => {
    const a = new LogStore(base); a.load(lines.slice(0, 3));
    const b = new LogStore(base); b.load([...lines.slice(1), `E 0x10 ${t(9)} watchdog reset`]);
    const d = comparePatterns(a.entries, b.entries);
    expect(d.find((x) => x.pattern.startsWith('watchdog'))?.status).toBe('new');
    expect(d.find((x) => x.pattern.startsWith('tick'))?.status).toBe('new');
  });
});

describe('spans, watches, merge', () => {
  it('measures spans between start and end lines', () => {
    const s = new LogStore({ ...base, spans: [{ name: 'connect', start: { regex: '^retry' }, end: { regex: '^connected' } }] });
    s.load(lines);
    const end = s.entries[5];
    expect(end.fields).toMatchObject({ span: 'connect', duration: '2000' });
  });

  it('counts watches and reports live hits', () => {
    const s = new LogStore({ ...base, watches: [{ name: 'disk', regex: 'disk full', color: '#f00' }] });
    s.load(lines);
    expect(s.watchStatus()[0].count).toBe(1);
    const hits: string[] = [];
    s.onWatch((w, e) => hits.push(`${w.name}:${e.fields.msg}`));
    s.append([`E 0x10 ${t(9)} disk full again`]);
    expect(hits).toEqual(['disk:disk full again']);
    s.addWatch({ name: 'retry', regex: 'retry' });
    expect(s.watchStatus().map((w) => w.count)).toEqual([2, 2]);
  });

  it('merges several sources by time and tags the origin', () => {
    const s = new LogStore(base);
    s.loadSources([
      { name: 'cpu1', text: [lines[0], lines[2], lines[4]] },
      { name: 'cpu2', text: [lines[1], lines[3], lines[5]] },
    ]);
    expect(s.entries.map((e) => e.fields.origin)).toEqual(['cpu1', 'cpu2', 'cpu1', 'cpu2', 'cpu1', 'cpu2']);
    s.append([`I 0x21 2026-11-13T09:00:02.500Z late line`], 'cpu2');
    expect(s.entries[3].fields.msg).toBe('late line');
  });
});

describe('decoders and external mappings', () => {
  it('decodes values', () => {
    const s = new LogStore({ ...base, mappings: { '*': { code: { decode: 'hex2dec' }, size: { decode: 'bytes', mode: 'replace' } } },
      formats: [{ id: 'k', name: 'K', patterns: [R`^code=(?<code>\S+) size=(?<size>\d+) (?<msg>.*)$`] }] });
    s.load(['code=0x1F size=2048 hello']);
    expect(s.display(s.entries[0], 'code')).toBe('0x1F · 31');
    expect(s.display(s.entries[0], 'size')).toBe('2.0 KB');
  });

  it('loads valuesFrom CSV and JSON', async () => {
    expect(parseCsvTable('key,value\n0x01,"Core, main"\n# c\n0x02;Net')).toEqual({ '0x01': 'Core, main', '0x02': 'Net' });
    const cfg: LogbuchConfig = { mappings: { '*': { app: { valuesFrom: 'a.csv', values: { '0x02': 'inline' } } } } };
    const { config, errors } = await resolveExternalMappings(cfg, async (p) => (p === 'a.csv' ? '0x01,Core\n0x02,Net' : ''));
    expect(errors).toEqual([]);
    expect(config.mappings!['*']!.app.values).toEqual({ '0x01': 'Core', '0x02': 'inline' });
  });

  it('loads asynchronously in slices', async () => {
    const s = new LogStore(base);
    const progress: number[] = [];
    await s.loadAsync(Array.from({ length: 50000 }, (_, i) => `I 0x21 ${t(i % 60)} n${i}`), { sliceMs: 5, onProgress: (d) => progress.push(d) });
    expect(s.entries).toHaveLength(50000);
    expect(progress.length).toBeGreaterThan(1);
  });
});

describe('availableFormats', () => {
  it('hides all other formats completely', () => {
    const s = new LogStore({ ...base, availableFormats: ['d'] }, { builtins: [{ id: 'x', name: 'X', patterns: ['^(?<msg>.*)$'] }] });
    expect(s.compiled.slots.map((x) => x.def.id)).toEqual(['d']);
    expect(() => new LogStore({ availableFormats: ['nope'] })).toThrow(/unknown format/);
  });
});

describe('display modes', () => {
  it('overrides how alias and original are combined', () => {
    const s = new LogStore(base);
    s.load(lines);
    const e = s.entries[0];
    expect(s.display(e, 'app')).toBe('0x21 · mqtt');
    expect(s.display(e, 'app', undefined, 'replace')).toBe('mqtt');
    expect(s.display(e, 'app', undefined, 'prefix')).toBe('mqtt 0x21');
    expect(s.display(e, 'app', undefined, 'raw')).toBe('0x21');
    const f = s.query({ displayModes: { app: 'replace' } }).facets.find((x) => x.field === 'app')!;
    expect(f.values.map((v) => v.label)).toEqual(['0x10', 'mqtt']);
  });
});

describe('watch editing', () => {
  it('updates runtime watches and keeps config watches', () => {
    const s = new LogStore({ ...base, watches: [{ name: 'disk', regex: 'disk' }] });
    s.load(lines);
    s.addWatch({ name: 'retry', regex: 'retry' });
    s.updateWatch('retry', { regex: 'retry 2', color: '#f00' });
    expect(s.watchStatus().find((w) => w.name === 'retry')).toMatchObject({ count: 1, color: '#f00' });
    expect(s.isConfigWatch('disk')).toBe(true);
    expect(s.isConfigWatch('retry')).toBe(false);
  });
});
