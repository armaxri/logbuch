// Feedback from a host application (a device tool without a bundler): mapped names in queries and free text,
// an input filter for every path, load summaries, padding/template transforms, helper groups
// and date / time-of-day fields.
import { afterEach, describe, expect, it } from 'vitest';
import {
  LogStore, parseQuery, registerInputFilter, unregisterInputFilter, patternRegexes, topLevelAlternatives,
  type LogbuchConfig, type QueryState,
} from '@logbuch/core';

const APP: LogbuchConfig = {
  formats: [{ id: 'a', name: 'A', patterns: ['^(?<time>\\S+) (?<app>0x[0-9a-f]+) (?<level>[A-Z]+) (?<msg>.*)$'] }],
  facets: [{ field: 'level' }, { field: 'app' }],
  columns: [{ field: 'time', render: 'time' }, { field: 'app' }, { field: 'msg' }],
};
const LINES = [
  '2026-11-13T09:00:00.000Z 0x310 INFO started',
  '2026-11-13T09:00:01.000Z 0x21 WARN queue full',
  '2026-11-13T09:00:02.000Z 0x310 ERROR write failed',
];
const q = (s: LogStore, text: string, extra: QueryState = {}) => {
  const pq = parseQuery(text, s.fieldAliases());
  return s.query({ terms: pq.terms, ...extra }).view.map((e) => e.fields.msg);
};

describe('B1 – field terms match a mapped or resolved name on its own', () => {
  const store = () => {
    const s = new LogStore(APP);
    s.resolveValue = (f, v) => (f === 'app' && v === '0x310' ? 'Storage / Cache' : undefined);
    s.load(LINES);
    return s;
  };
  it('raw value, name alone (exact, quoted, wildcard) and the combined text all match', () => {
    const s = store();
    expect(s.display(s.entries[0], 'app')).toBe('0x310 · Storage / Cache');
    for (const t of ['app:Storage*', 'app:"Storage / Cache"', 'app:*Stor*', 'app:0x310', 'app:"0x310 · Storage / Cache"', 'app:storage', 'app:/^Storage/']) {
      expect(q(s, t), t).toEqual(['started', 'write failed']);
    }
    expect(q(s, 'app:Cache*')).toEqual([]);
    expect(q(s, '-app:Storage*')).toEqual(['queue full']);
  });
  it('the same rule for mapping tables (append, prefix, replace, emoji badge)', () => {
    for (const mode of ['append', 'prefix', 'replace'] as const) {
      const s = new LogStore({ ...APP, mappings: { '*': { app: { mode, values: { '0x21': '📡 Network stack' } } } } });
      s.load(LINES);
      for (const t of ['app:Network*', 'app:"Network stack"', 'app:"📡 Network stack"', 'app:0x21']) expect(q(s, t), `${mode} ${t}`).toEqual(['queue full']);
    }
  });
  it('ranges and decoders as well', () => {
    const s = new LogStore({ ...APP, mappings: { '*': { app: { ranges: [{ from: '0x300', to: '0x3ff', text: 'Storage subsystem' }] } } } });
    s.load(LINES);
    expect(q(s, 'app:Storage*')).toEqual(['started', 'write failed']);
    const d = new LogStore({ ...APP, mappings: { '*': { app: { decode: 'hex2dec' } } } });
    d.load(LINES);
    expect(q(d, 'app:784')).toEqual(['started', 'write failed']);
  });
});

describe('B2 – free text finds mapped and resolved names', () => {
  it('a search for the shown name matches; mappedText: false searches the raw line only', () => {
    const s = new LogStore(APP);
    s.resolveValue = (f, v) => (f === 'app' && v === '0x310' ? 'StorageCommon' : undefined);
    s.load(LINES);
    const hits = (st: LogStore, query: string) => st.query({ search: { query }, onlyMatches: true }).view.map((e) => e.fields.msg);
    expect(hits(s, 'StorageCommon')).toEqual(['started', 'write failed']);
    expect(s.query({ search: { query: 'storagecommon' } }).matches).toEqual([0, 2]);
    // free text in a group filters as well
    expect(q(s, '(StorageCommon OR queue)')).toEqual(['started', 'queue full', 'write failed']);
    const raw = new LogStore({ ...APP, search: { mappedText: false } });
    raw.resolveValue = s.resolveValue;
    raw.load(LINES);
    expect(hits(raw, 'StorageCommon')).toEqual([]);
  });
  it('a renamed value is found after refreshMappings (cached passes are dropped)', () => {
    const s = new LogStore(APP);
    let name = 'Alpha';
    s.resolveValue = (f, v) => (f === 'app' && v === '0x21' ? name : undefined);
    s.load(LINES);
    const state = { search: { query: 'Beta' }, onlyMatches: true };
    expect(s.query(state).view).toHaveLength(0);
    name = 'Beta';
    s.refreshMappings();
    expect(s.query(state).view.map((e) => e.fields.msg)).toEqual(['queue full']);
  });
});

describe('F1 – an input filter for every input path', () => {
  afterEach(() => unregisterInputFilter('caret'));
  it('runs on load, loadSources, loadAsync and append, before input.terminal; null drops the line', async () => {
    const s = new LogStore(APP);
    const seen: (string | undefined)[] = [];
    s.inputFilter = (line, { origin }) => { seen.push(origin); return line.includes('drop') ? null : line.replace(/\x07/g, '<BEL>'); };
    s.load('2026-11-13T09:00:00.000Z 0x21 INFO a\x07\n2026-11-13T09:00:01.000Z 0x21 INFO drop me\n');
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['a<BEL>']);
    expect(s.loadSummary()).toMatchObject({ lines: 1, filtered: 1, unparsed: 0, formats: { a: 1 } });
    s.loadSources([{ name: 'x', text: '2026-11-13T09:00:00.000Z 0x21 INFO b\x07' }, { name: 'y', text: 'drop' }]);
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['b<BEL>']);
    expect(seen.slice(-2)).toEqual(['x', 'y']);
    await s.loadAsync(['2026-11-13T09:00:00.000Z 0x21 INFO c\x07']);
    expect(s.entries[0].fields.msg).toBe('c<BEL>');
    s.append([{ text: '2026-11-13T09:00:05.000Z 0x21 INFO d\x07', seq: 4 }, 'drop', '2026-11-13T09:00:06.000Z 0x21 INFO e'], 'live');
    expect(s.entries.map((e) => e.fields.msg)).toEqual(['c<BEL>', 'd<BEL>', 'e']);
    expect(s.entries[1].seq).toBe(4);
  });
  it('runs before the terminal cleaning and sees the bare carriage returns', () => {
    const s = new LogStore({ ...APP, input: { terminal: true } });
    const got: string[] = [];
    s.inputFilter = (line) => { got.push(line); return line; };
    s.load('progress 10%\r2026-11-13T09:00:00.000Z 0x21 INFO 100%\n');
    expect(got[0]).toContain('\r');
    expect(s.entries[0].fields.msg).toBe('100%');
  });
  it('input.filter names a registered filter; an unknown name is a configuration error', () => {
    registerInputFilter('caret', (l) => l.replace(/\^G/g, ''));
    const s = new LogStore({ ...APP, input: { filter: 'caret' } });
    s.load(['2026-11-13T09:00:00.000Z 0x21 INFO beep^G']);
    expect(s.entries[0].fields.msg).toBe('beep');
    expect(() => new LogStore({ ...APP, input: { filter: 'nope' } })).toThrow('unknown input filter "nope"');
  });
});

describe('F2 – load summary', () => {
  it('lines, unparsed, per format, dropped by the limit', () => {
    const s = new LogStore({ ...APP, maxLines: 1000 });
    s.load([...LINES, 'garbage']);
    expect(s.loadSummary()).toMatchObject({ lines: 4, unparsed: 1, formats: { a: 3 }, dropped: 0, filtered: 0 });
    s.load(Array.from({ length: 1500 }, (_, i) => `2026-11-13T09:00:00.000Z 0x21 INFO n${i}`));
    expect(s.loadSummary()).toMatchObject({ lines: 1000, dropped: 500 });
  });
});

describe('F4 – pad, template, lists and composeAfter', () => {
  const FMT: LogbuchConfig = {
    formats: [{
      id: 'p', name: 'P', patterns: ['^(?<proc>\\d+)/(?<pr>\\d+)(?: (?<opt>\\S+))? (?<msg>.*)$'],
      transform: {
        proc: { template: 'P{value}' },
        pr: [{ pad: { length: 2, with: '0' } }, { template: 'PR{value}' }],
        procpr: { template: '{proc} · {pr}' },
        opt: { pad: { length: 4, with: '.', side: 'end' } },
        none: { template: '{missing}' },
      },
      composeAfter: { combo: '{proc}/{pr}' },
    }],
  };
  it('turns 1 and 1 into P1, PR01 and "P1 · PR01"', () => {
    const s = new LogStore(FMT);
    s.load(['1/1 x hello', '12/7 go']);
    expect(s.entries[0].fields).toMatchObject({ proc: 'P1', pr: 'PR01', procpr: 'P1 · PR01', combo: 'P1/PR01', opt: 'x...' });
    expect(s.entries[1].fields).toMatchObject({ proc: 'P12', pr: 'PR07', procpr: 'P12 · PR07' });
    expect(s.entries[1].fields.opt).toBeUndefined();
    expect(s.entries[0].fields.none).toBeUndefined(); // a template with only empty placeholders sets nothing
  });
  it('rejects bad pad options with the format and field named', () => {
    const bad = (t: unknown) => () => new LogStore({ formats: [{ id: 'f', name: 'F', patterns: ['(?<x>.)'], transform: { x: t as never } }] });
    expect(bad({ pad: { length: -1 } })).toThrow('Format "f" transform of "x": pad.length');
    expect(bad({ pad: { length: 2, with: '' } })).toThrow('pad.with must not be empty');
    expect(bad({ pad: { length: 2, side: 'middle' } })).toThrow('pad.side must be start or end');
    expect(bad([{ pad: { length: 2 } }, { nope: 1 }])).toThrow('transform of "x" [1]');
  });
});

describe('F5 – helper groups and reused group names', () => {
  it('groups starting with _ feed compose but are not stored; JSON keys starting with _ stay', () => {
    const s = new LogStore({
      formats: [
        { id: 'r', name: 'R', patterns: ['^\\[(?<thread>\\w+)\\] (?<msg>.*)$', '^(?<_fn>\\w+)\\(\\): (?<msg>.*)$'], compose: { thread: '{_fn}' } },
        { id: 'j', name: 'J', kind: 'json', fields: { msg: ['msg'] } },
      ],
    });
    s.load(['[io] a', 'worker(): b', '{"msg":"c","_id":"7"}']);
    expect(s.entries[1].fields.thread).toBe('worker');
    expect('_fn' in s.entries[1].fields).toBe(false);
    expect([...s.fieldsPresent]).not.toContain('_fn');
    expect(s.entries[2].fields._id).toBe('7');
  });
  it('top-level alternatives may reuse a group name', () => {
    expect(topLevelAlternatives('a(b|c)|[|]d|e\\|f')).toEqual(['a(b|c)', '[|]d', 'e\\|f']);
    const src = '^\\[(?<thread>\\w+)\\] (?<msg>.*)$|^(?<thread>\\w+)\\(\\): (?<msg>.*)$';
    expect(patternRegexes(src, '').length).toBeGreaterThanOrEqual(1);
    const s = new LogStore({ formats: [{ id: 'r', name: 'R', patterns: [src] }] });
    s.load(['[io] a', 'worker(): b']);
    expect(s.entries.map((e) => [e.fields.thread, e.fields.msg])).toEqual([['io', 'a'], ['worker', 'b']]);
  });
});

describe('F7 – time.date and time.clock', () => {
  it('follow the display zone and format; usable in queries and facets', () => {
    const s = new LogStore({ ...APP, facets: [{ field: 'time.date' }] });
    s.load(['2026-11-13T23:30:00.000Z 0x21 INFO late', '2026-11-14T08:00:00.000Z 0x21 INFO next']);
    const e = s.entries[0];
    expect([s.value(e, 'time.date'), s.value(e, 'time.clock')]).toEqual(['2026-11-13', '23:30:00.000']);
    s.setTimeDisplay('Europe/Berlin', 'eu');
    expect([s.value(e, 'time.date'), s.value(e, 'time.clock')]).toEqual(['14.11.2026', '00:30:00.000']);
    expect(s.query({}).facets[0].values.map((v) => v.value)).toEqual(['14.11.2026']);
    s.setTimeDisplay('UTC', 'time-s');
    expect([s.value(e, 'time.date'), s.value(e, 'time.clock')]).toEqual(['2026-11-13', '23:30:00']);
    expect(q(s, 'time.date:2026-11-14')).toEqual(['next']);
    expect(s.query({}).facets[0].values.map((v) => v.value).sort()).toEqual(['2026-11-13', '2026-11-14']);
    s.setTimeDisplay('UTC', 'us');
    expect([s.value(e, 'time.date'), s.value(e, 'time.clock')]).toEqual(['11/13/2026', '11:30:00.000 PM']);
  });
});
