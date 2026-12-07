/**
 * QA: query language edge cases – lexing, quoting, regex, comparisons, OR/groups, error messages and how the store
 * applies the parsed terms. Bugs are documented with `it.fails('BUG: …')`.
 */
import { describe, expect, it } from 'vitest';
import { compare, flattenTerms, LogStore, parseQuery, parseQueryTime, queryEffect, querySearch, termMatches, type LogbuchConfig } from '../src';

const config: LogbuchConfig = {
  formats: [{ id: 'j', name: 'J', kind: 'json', fields: { time: ['ts'], level: ['lvl'], msg: ['msg'], host: ['host'], file: ['file'], line: ['line'] } }],
  facets: [{ field: 'level', label: 'Level' }, { field: 'host', label: 'Host name' }],
};
const rows = [
  { ts: '2026-11-13T09:12:00.000Z', lvl: 'info', host: 'gw-01', file: 'client.c', line: 46, msg: 'connect() ok at 09:12:00', thread: 'worker-1' },
  { ts: '2026-11-13T09:12:30.000Z', lvl: 'warn', host: 'gw-02', file: 'net.c', line: 12, msg: 'queue full, dropping', thread: 'worker-2' },
  { ts: '2026-11-13T09:12:45.000Z', lvl: 'error', host: 'gw-02', file: 'client.c', line: 90, msg: 'GET http://example.com failed', thread: 'io' },
  { ts: '2026-11-14T01:00:00.000Z', lvl: 'debug', host: 'gw-03', file: 'main.c', line: 1, msg: 'tick a,b', status: '503ms', thread: 'main' },
];
const text = rows.map((r) => JSON.stringify(r)).join('\n');

function setup() {
  const s = new LogStore(config);
  s.load(text);
  const opts = { levels: s.compiled.levelOrder, timeZone: 'UTC' };
  const view = (q: string) => {
    const pq = parseQuery(q, s.fieldAliases(), opts);
    expect(pq.errors, q).toEqual([]);
    return s.query({ terms: pq.terms, timeZone: 'utc' }).view.map((e) => e.fields.host);
  };
  return { s, view, opts };
}

describe('QA query lexer', () => {
  it('empty and whitespace-only input yields nothing and no error', () => {
    for (const q of ['', '   ', '\t\n']) {
      const pq = parseQuery(q);
      expect(pq).toMatchObject({ terms: [], free: '', freeRegex: null, errors: [] });
    }
  });

  it('AND is ignored as a keyword, a lone OR is an error', () => {
    expect(parseQuery('a AND b').free).toBe('a b');
    expect(parseQuery('OR').errors).toContain('OR needs a term on both sides');
    expect(parseQuery('a OR').errors).toContain('OR needs a term on both sides');
    expect(parseQuery('OR a').errors).toContain('OR needs a term on both sides');
  });

  it('lower-case "or" is an operator like OR (KQL), with a hint; at the edges it is a word (was: always plain text)', () => {
    const pq = parseQuery('a or b');
    expect(pq.terms).toEqual([{ any: [[{ text: 'a', negate: false }], [{ text: 'b', negate: false }]], negate: false }]);
    expect(pq.hints[0]).toMatch(/“or” is read as OR/);
    expect(parseQuery('or else').words).toEqual(['or', 'else']);
    expect(parseQuery('read or').words).toEqual(['read', 'or']);
    expect(parseQuery('"or"').words).toEqual(['or']);
    expect(parseQuery('a and b').words).toEqual(['a', 'b']);
  });

  it('quoted "OR" and "AND" are searchable text', () => {
    expect(parseQuery('"OR"').free).toBe('OR');
    expect(parseQuery('"AND"').free).toBe('AND');
  });

  it('unquotes escaped quotes inside quoted values', () => {
    expect(parseQuery('msg:"say \\"hi\\""').terms).toEqual([{ field: 'msg', values: ['say "hi"'], negate: false }]);
    expect(parseQuery('"a \\"b\\""').free).toBe('a "b"');
  });

  it('reports an unclosed quote with the text after it', () => {
    expect(parseQuery('level:error "queue').errors[0]).toMatch(/Missing closing quote after "queue/);
  });

  it('reports a dangling field comparison without a value', () => {
    expect(parseQuery('status:>').errors[0]).toMatch(/a value must follow the comparison/);
  });

  it('a field without any value after commas is an error', () => {
    expect(parseQuery('level:,').errors).toEqual(['level: needs a value']);
  });

  it('ignores empty list items', () => {
    expect(parseQuery('level:error,,warn,').terms[0].values).toEqual(['error', 'warn']);
  });

  it('keeps balanced parentheses inside words and strips the closing one of a group', () => {
    expect(parseQuery('msg:connect()').terms[0].values).toEqual(['connect()']);
    const pq = parseQuery('(msg:connect() OR level:error)');
    expect(pq.errors).toEqual([]);
    expect(pq.terms[0].any).toEqual([[{ field: 'msg', values: ['connect()'], negate: false }], [{ field: 'level', values: ['error'], negate: false }]]);
  });

  it('reports a stray closing parenthesis', () => {
    expect(parseQuery('a )').errors).toContain('Unexpected ")" – no group is open');
    expect(parseQuery('a)').errors).toContain('Unexpected ")" – no group is open');
  });

  it('reports an unclosed group and an empty group', () => {
    expect(parseQuery('(a OR b').errors).toContain('Missing ")" – a group is not closed');
    expect(parseQuery('()').errors).toContain('Empty group "()"');
  });

  it('nested groups and negated groups', () => {
    const pq = parseQuery('-(level:debug OR (host:gw-03 thread:main))');
    expect(pq.errors).toEqual([]);
    expect(pq.terms).toHaveLength(1);
    expect(pq.terms[0].negate).toBe(true);
    expect(pq.terms[0].any).toHaveLength(2);
  });

  it('a single-branch group without negation flattens into the outer terms', () => {
    const pq = parseQuery('(level:error host:gw-02)');
    expect(pq.terms).toEqual([{ field: 'level', values: ['error'], negate: false }, { field: 'host', values: ['gw-02'], negate: false }]);
  });

  it('a negated single-branch group stays a group (all of it must fail)', () => {
    const pq = parseQuery('-(level:error host:gw-02)');
    expect(pq.terms[0]).toMatchObject({ negate: true, any: [[{ field: 'level' }, { field: 'host' }]] });
  });

  it('comparison operator without field is free text', () => {
    const pq = parseQuery('>=500');
    expect(pq.terms).toEqual([]);
    expect(pq.free).toBe('>=500');
  });

  it('negative numbers as comparison thresholds', () => {
    expect(parseQuery('temp:<-5').terms).toEqual([{ field: 'temp', op: '<', num: -5, negate: false }]);
    expect(parseQuery('temp:>=-0.5').terms[0].num).toBe(-0.5);
  });

  it('rejects non-numeric comparison values with a clear message', () => {
    expect(parseQuery('status:>abc').errors[0]).toBe('status:>abc – expected a number');
    expect(parseQuery('status:>"5 0"').errors[0]).toMatch(/expected a number/);
  });

  it('rejects a regex as comparison value', () => {
    expect(parseQuery('status:>/5\\d\\d/').errors[0]).toMatch(/needs a value, not a regex/);
  });

  it('reports broken regexes (free and per field) instead of filtering', () => {
    expect(parseQuery('/(/').errors[0]).toMatch(/^\/\(\/: /);
    expect(parseQuery('file:/[a/').errors[0]).toMatch(/^\/\[a\/: /);
  });

  it('regex flags: default i, g is dropped, explicit flags replace the default', () => {
    expect(parseQuery('/abc/').freeRegex!.flags).toBe('i');
    expect(parseQuery('/abc/g').freeRegex!.flags).toBe('i');
    expect(parseQuery('/abc/gi').freeRegex!.flags).toBe('i');
    expect(parseQuery('/abc/s').freeRegex!.flags).toBe('s');
  });

  it('regex may contain spaces, quotes and escaped slashes', () => {
    expect(parseQuery('/say "hi" now/').freeRegex!.source).toBe('say "hi" now');
    expect(parseQuery('path:/a\\/b/').terms[0].regex!.source).toBe('a\\/b');
  });

  it('"//" is not an (empty) regex but text', () => {
    const pq = parseQuery('//');
    expect(pq.freeRegex).toBeNull();
    expect(pq.free).toBe('//');
  });

  it('negated regex hides matching lines', () => {
    expect(parseQuery('-/time.?out/').terms).toEqual([{ regex: /time.?out/i, negate: true }]);
  });

  it('field names may contain dots, @ and dashes', () => {
    expect(parseQuery('http.status:>=500').terms[0]).toMatchObject({ field: 'http.status', op: '>=' });
    expect(parseQuery('@timestamp:x').terms[0].field).toBe('@timestamp');
    expect(parseQuery('x-request-id:abc').terms[0].field).toBe('x-request-id');
  });

  it('labels map to fields, case-insensitively, labels without spaces', () => {
    const { s } = setup();
    expect(parseQuery('HostName:gw-01', s.fieldAliases()).terms[0].field).toBe('host');
    expect(parseQuery('severity:error', s.fieldAliases()).terms[0].field).toBe('level');
    expect(parseQuery('message:x', s.fieldAliases()).terms[0].field).toBe('msg');
  });

  it('unknown level in a comparison lists the known levels', () => {
    const { opts } = setup();
    expect(parseQuery('level:>=loud', {}, opts).errors[0]).toMatch(/unknown level \(known: trace, debug, info, notice, warn, error, fatal\)/);
  });

  it('level aliases in comparisons (pino numbers, letters)', () => {
    const { opts } = setup();
    expect(parseQuery('level:>=40', {}, opts).terms[0].level).toBe('WARN');
    expect(parseQuery('level:>e', {}, opts).terms[0].level).toBe('ERROR');
  });

  it('several errors are all collected', () => {
    const pq = parseQuery('status:>x level:, /(/');
    expect(pq.errors.length).toBe(3);
  });
});

describe('QA query times', () => {
  it('rejects out-of-range clock times and dates', () => {
    for (const t of ['24:00', '12:60', '12:00:60', '2026-13-01', '2026-01-32', '2026-01-01T25:00']) expect(parseQueryTime(t), t).toBeNull();
  });

  it('accepts one-digit hours and fractions with comma', () => {
    expect(parseQueryTime('9:05')).toEqual({ tod: (9 * 60 + 5) * 60000 });
    expect(parseQueryTime('09:05:01,5')).toEqual({ tod: ((9 * 60 + 5) * 60 + 1) * 1000 + 500 });
    expect(parseQueryTime('09:05:01.25')).toEqual({ tod: ((9 * 60 + 5) * 60 + 1) * 1000 + 250 });
  });

  it('explicit offsets win over the zone', () => {
    expect(parseQueryTime('2026-11-13T10:00+01:00', 'America/New_York')).toEqual({ time: Date.UTC(2026, 10, 13, 9) });
    expect(parseQueryTime('2026-11-13T10:00-0130')).toEqual({ time: Date.UTC(2026, 10, 13, 11, 30) });
    expect(parseQueryTime('2026-11-13 10:00z')).toEqual({ time: Date.UTC(2026, 10, 13, 10) });
  });

  it('a date alone means midnight in the zone', () => {
    expect(parseQueryTime('2026-11-13', 'Europe/Berlin')).toEqual({ time: Date.UTC(2026, 10, 12, 23) });
  });

  it('reads times in a DST zone on both sides of the switch', () => {
    // Europe/Berlin: CEST (+2) until 2026-10-25 03:00, then CET (+1)
    expect(parseQueryTime('2026-10-24T12:00', 'Europe/Berlin')).toEqual({ time: Date.UTC(2026, 9, 24, 10) });
    expect(parseQueryTime('2026-10-26T12:00', 'Europe/Berlin')).toEqual({ time: Date.UTC(2026, 9, 26, 11) });
  });

  it('time without op is a plain field filter (no time semantics)', () => {
    expect(parseQuery('time:09:12').terms).toEqual([{ field: 'time', values: ['09:12'], negate: false }]);
  });

  it('resolves clock times to the given day and reports them', () => {
    const pq = parseQuery('time:>09:12 time:<10:00', {}, { day: '2026-11-14', timeZone: 'UTC' });
    expect(pq.terms.map((t) => t.time)).toEqual([Date.UTC(2026, 10, 14, 9, 12), Date.UTC(2026, 10, 14, 10)]);
    expect(pq.resolvedTimes.map((r) => r.text)).toEqual(['time:>09:12', 'time:<10:00']);
  });

  it('ignores a malformed day option and compares the time of day', () => {
    const pq = parseQuery('time:>09:12', {}, { day: '14.11.2026' });
    expect(pq.terms[0].tod).toBe((9 * 60 + 12) * 60000);
    expect(pq.resolvedTimes).toEqual([]);
  });

  it('BUG QA-3: impossible calendar dates (Feb 30) are accepted and roll over to March', () => {
    expect(parseQueryTime('2026-02-30')).toBeNull();
  });

  it('BUG QA-3: month 00 is accepted and silently means December of the previous year', () => {
    expect(parseQueryTime('2026-00-10')).toBeNull();
  });
});

describe('QA query semantics in the store', () => {
  it('field values are case-insensitive', () => {
    const { view } = setup();
    expect(view('host:GW-02')).toEqual(['gw-02', 'gw-02']);
  });

  it('wildcards anchor at both ends and escape regex characters', () => {
    const { view } = setup();
    expect(view('thread:worker-*')).toEqual(['gw-01', 'gw-02']);
    expect(view('thread:*-1')).toEqual(['gw-01']);
    expect(view('file:client.*')).toEqual(['gw-01', 'gw-02']);
    expect(view('file:client?c')).toEqual([]); // ? is no wildcard
    expect(view('file:*')).toHaveLength(4);
  });

  it('an excluded field keeps lines that do not have the field', () => {
    const { view } = setup();
    expect(view('-status:503ms')).toEqual(['gw-01', 'gw-02', 'gw-02']);
    expect(view('status:*')).toEqual(['gw-03']);
  });

  it('numeric comparison uses the leading number of a value with unit', () => {
    const { view } = setup();
    expect(view('status:>500')).toEqual(['gw-03']);
    expect(view('line:>=46')).toEqual(['gw-01', 'gw-02']);
  });

  it('OR of a field term and free text filters by the text', () => {
    const { view } = setup();
    expect(view('host:gw-03 OR "queue full"')).toEqual(['gw-02', 'gw-03']);
  });

  it('a negated group excludes lines that match all of a branch', () => {
    const { view } = setup();
    expect(view('-(host:gw-02 level:error)')).toEqual(['gw-01', 'gw-02', 'gw-03']);
  });

  it('negative free text is case-insensitive', () => {
    const { view } = setup();
    expect(view('-"QUEUE FULL"')).toEqual(['gw-01', 'gw-02', 'gw-03']);
  });

  it('time:> uses the date for multi-day logs', () => {
    const { view } = setup();
    expect(view('time:>=2026-11-14T00:00Z')).toEqual(['gw-03']);
  });

  it('comma inside a quoted value of a field is kept literally in free text', () => {
    expect(parseQuery('"tick a,b"').free).toBe('tick a,b');
  });

  it('BUG QA-2: a quoted field value with a comma is still split into alternatives (docs: quote values that contain commas)', () => {
    expect(parseQuery('msg:"tick a,b"').terms[0].values).toEqual(['tick a,b']);
  });

  it('BUG QA-1: free text with a colon (a clock time) becomes a filter on a field named "09" and hides every line', () => {
    const { s } = setup();
    const pq = parseQuery('09:12:00', s.fieldAliases());
    expect(pq.terms).toEqual([]);
    expect(pq.free).toBe('09:12:00');
  });

  it('BUG QA-1: searching a file:line location ("client.c:46") filters on a field "client.c" and shows nothing', () => {
    const { s } = setup();
    const pq = parseQuery('client.c:46', s.fieldAliases());
    expect(s.query({ terms: pq.terms }).view.length).toBeGreaterThan(0);
  });

  it('BUG QA-1: searching a URL ("http://example.com") becomes a filter on field "http"', () => {
    const { s } = setup();
    const pq = parseQuery('http://example.com', s.fieldAliases());
    expect(pq.terms).toEqual([]);
    expect(s.query({ terms: pq.terms, search: querySearch(pq, { query: '' }), onlyMatches: true }).view.map((e) => e.fields.host)).toEqual(['gw-02']);
  });
});

describe('QA query helpers', () => {
  it('compare covers all four operators and equality edges', () => {
    expect([compare('>', 2, 2), compare('>=', 2, 2), compare('<', 2, 2), compare('<=', 2, 2)]).toEqual([false, true, false, true]);
    expect(compare('<', -1, 0)).toBe(true);
  });

  it('termMatches: undefined raw never matches; mapped text matches word by word', () => {
    expect(termMatches({ values: ['x'], negate: false }, undefined, 'x')).toBe(false);
    expect(termMatches({ values: ['mqtt'], negate: false }, '0x21', '0x21 · 📡 mqtt')).toBe(true);
    // the name alone (with its badge) matches as well (host feedback B1)
    expect(termMatches({ values: ['📡 mqtt'], negate: false }, '0x21', '0x21 · 📡 mqtt')).toBe(true);
    expect(termMatches({ values: ['📡 mq'], negate: false }, '0x21', '0x21 · 📡 mqtt')).toBe(false);
    expect(termMatches({ values: ['0x2*'], negate: false }, '0x21', undefined)).toBe(true);
  });

  it('termMatches with a global regex is not stateful', () => {
    const t = { regex: /a/g, negate: false };
    expect([termMatches(t, 'a', undefined), termMatches(t, 'a', undefined), termMatches(t, 'a', undefined)]).toEqual([true, true, true]);
  });

  it('flattenTerms walks nested OR groups', () => {
    const pq = parseQuery('(a:1 OR (b:2 OR c:3)) d:4');
    expect(flattenTerms(pq.terms).map((t) => t.field)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('queryEffect: negative text filters without highlighting, free regex highlights', () => {
    expect(queryEffect(parseQuery('-noise'))).toEqual({ filters: true, highlight: '', textFilters: [] });
    expect(queryEffect(parseQuery('/time.?out/'))).toEqual({ filters: false, highlight: '/time.?out/', textFilters: [] });
    expect(queryEffect(parseQuery('(/a+/ OR b) level:x'))).toEqual({ filters: true, highlight: '', textFilters: ['/a+/', 'b'] });
  });
});
