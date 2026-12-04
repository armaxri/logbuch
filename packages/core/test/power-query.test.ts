// Power-user audit: query semantics as users of Kibana (KQL/Lucene), Datadog, Loki and lnav expect them.
import { describe, expect, it } from 'vitest';
import { LogStore, comparePatterns, normalizePattern, parseQuery, queryEffect, querySearch, type LogbuchConfig } from '../src';

const config: LogbuchConfig = { formats: [{ id: 'j', name: 'J', kind: 'json', fields: { time: ['ts'], level: ['lvl'], msg: ['msg'], host: ['host'] } }] };
const rows = [
  { ts: '2026-11-13T09:12:00.000Z', lvl: 'info', host: 'gw-01', status: 200, msg: 'mqtt connected' },
  { ts: '2026-11-13T09:12:30.000Z', lvl: 'warn', host: 'gw-02', status: 404, msg: 'mqtt keepalive timeout' },
  { ts: '2026-11-13T09:12:45.000Z', lvl: 'error', host: 'gw-02', status: 503, msg: 'upstream timed out' },
  { ts: '2026-11-13T09:13:10.000Z', lvl: 'debug', host: 'gw-01', status: 500, msg: 'GET http://x.org/a failed' },
];
function setup() {
  const s = new LogStore(config);
  s.load(rows.map((r) => JSON.stringify(r)).join('\n'));
  const parse = (q: string) => parseQuery(q, s.fieldAliases(), { levels: s.compiled.levelOrder, timeZone: 'UTC' });
  const run = (q: string, onlyMatches = false) => {
    const pq = parse(q);
    return s.query({ terms: pq.errors.length ? undefined : pq.terms, search: querySearch(pq, { query: '' }), onlyMatches }).view.map((e) => e.fields.msg);
  };
  return { s, parse, run };
}

describe('query language – what works as expected', () => {
  it('uppercase OR, groups and negated groups', () => {
    const { run } = setup();
    expect(run('level:error OR level:warn')).toHaveLength(2);
    expect(run('-(level:error OR level:warn)')).toHaveLength(2);
  });
  it('AND is accepted as a no-op', () => {
    const { run } = setup();
    expect(run('level:warn AND host:gw-02')).toEqual(['mqtt keepalive timeout']);
  });
  it('wildcards and regex on fields', () => {
    const { run } = setup();
    expect(run('host:gw-0*')).toHaveLength(4);
    expect(run('msg:/time(d )?out/')).toHaveLength(2);
  });
  it('numeric ranges combine', () => {
    const { run } = setup();
    expect(run('status:>=400 status:<500')).toEqual(['mqtt keepalive timeout']);
  });
  it('-"text" hides lines with the text', () => {
    const { run } = setup();
    expect(run('-"timed out"')).toHaveLength(3);
  });
  it('free text inside OR filters', () => {
    const { run } = setup();
    expect(run('timeout OR refused')).toEqual(['mqtt keepalive timeout']);
  });
  it('queryEffect explains filter vs highlight', () => {
    const { parse } = setup();
    expect(queryEffect(parse('level:error timeout'))).toMatchObject({ filters: true, highlight: 'timeout' });
  });
  it('quoted values with spaces in a field', () => {
    const { run } = setup();
    expect(run('msg:"upstream timed out"')).toEqual(['upstream timed out']);
  });
});

describe('query language – habits from other tools (UX-BUG documents the surprise)', () => {
  it('NOT negates the next term or group (was: NOT was free text and the term applied positively)', () => {
    const { parse, run } = setup();
    const pq = parse('NOT level:debug');
    expect(pq.free).toBe('');
    expect(pq.terms[0]).toMatchObject({ field: 'level', negate: true });
    expect(pq.errors).toEqual([]);
    expect(run('NOT (level:debug OR level:error)')).toHaveLength(2);
    expect(run('NOT -level:debug')).toEqual(['GET http://x.org/a failed']);
    expect(run('NOT timeout')).toHaveLength(3);
    expect(parse('level:error NOT').errors[0]).toMatch(/NOT needs a term/);
  });  it('UX-BUG: “NOT level:debug” must exclude debug lines (KQL / Lucene / Datadog all support NOT)', () => {
    const { run } = setup();
    expect(run('NOT level:debug')).toHaveLength(3);
  });
  it('UX-BUG: lowercase “or” must work like OR (KQL is case-insensitive) or at least be reported', () => {
    const { parse, run } = setup();
    expect(run('level:error or level:warn').length > 0 || parse('level:error or level:warn').errors.length > 0).toBe(true);
  });
  it('UX-BUG: several free words should match lines that contain all of them (Kibana/Datadog/Loki), not only the exact phrase', () => {
    const { run } = setup();
    expect(run('mqtt timeout', true)).toEqual(['mqtt keepalive timeout']);
  });
  it('UX-BUG: a pasted URL is parsed as field “http” with a broken regex instead of free text', () => {
    const { parse, run } = setup();
    expect(parse('http://x.org/a').errors).toEqual([]);
    expect(run('http://x.org/a', true)).toEqual(['GET http://x.org/a failed']);
  });
  it('UX-BUG: Loki/LogQL style “|= "timeout"” is not understood (parsed as free text “|=”)', () => {
    const { run } = setup();
    expect(run('|= "timeout"')).toHaveLength(1);
  });
  it('status:5* wildcard on numbers works like Kibana', () => {
    const { run } = setup();
    expect(run('status:5*')).toHaveLength(2);
  });
});

describe('query language – words, NOT, or/and, pipes and hints', () => {
  it('several words: a line matches when it has all of them, in any order; each is highlighted', () => {
    const { s, parse, run } = setup();
    const pq = parse('timeout mqtt');
    expect(pq.words).toEqual(['timeout', 'mqtt']);
    expect(pq.free).toBe('timeout mqtt');
    expect(run('timeout mqtt', true)).toEqual(['mqtt keepalive timeout']);
    const r = s.query({ search: querySearch(pq, { query: '' }) });
    expect(r.view).toHaveLength(4); // highlight only: no line is hidden
    expect(r.matches).toEqual([1]);
    expect('mqtt keepalive timeout'.match(r.searchRegex!)).toEqual(['mqtt', 'timeout']);
  });
  it('a quoted phrase stays one word; phrase and word combine', () => {
    const { parse, run } = setup();
    expect(parse('"keepalive timeout" mqtt').words).toEqual(['keepalive timeout', 'mqtt']);
    expect(run('"timeout mqtt"', true)).toEqual([]);
    expect(run('"keepalive timeout" mqtt', true)).toEqual(['mqtt keepalive timeout']);
  });
  it('words honour whole word and match case', () => {
    const { s } = setup();
    const q = (search: object) => s.query({ search: { query: '', words: ['MQTT', 'time'], ...search }, onlyMatches: true }).view.length;
    expect(q({})).toBe(1);
    expect(q({ caseSensitive: true })).toBe(0);
    expect(q({ wholeWord: true })).toBe(0);
  });
  it('lowercase and/or work like AND/OR; at the edges they are words', () => {
    const { parse, run } = setup();
    expect(run('level:error or level:warn')).toHaveLength(2);
    expect(run('level:warn and host:gw-02')).toEqual(['mqtt keepalive timeout']);
    expect(parse('or').errors).toEqual([]);
    expect(parse('OR').errors[0]).toMatch(/OR needs a term/);
  });
  it('NOT before a group, a quoted text and a free word', () => {
    const { run } = setup();
    expect(run('NOT (host:gw-01 OR status:>=500)')).toEqual(['mqtt keepalive timeout']);
    expect(run('NOT "timed out"')).toHaveLength(3);
    expect(run('NOT NOT level:debug')).toEqual(['GET http://x.org/a failed']);
  });
  it('lowercase “not” is searched as a word, with a hint', () => {
    const { parse } = setup();
    const pq = parse('not found');
    expect(pq.words).toEqual(['not', 'found']);
    expect(pq.hints[0]).toMatch(/write NOT/);
  });
  it('Loki line filters |= != |~ !~ filter on the whole line', () => {
    const { parse, run } = setup();
    expect(run('|= "mqtt"')).toHaveLength(2);
    expect(run('!= "mqtt"')).toHaveLength(2);
    expect(run('|~ "time(d )?out"')).toHaveLength(2);
    expect(run('!~ "time(d )?out" host:gw-01')).toHaveLength(2);
    expect(parse('|=').errors[0]).toMatch(/needs a text/);
    expect(parse('|~ "("').errors).toHaveLength(1);
  });
  it('name:value with a dotted name no line has is text; an unknown plain name stays a field with a hint', () => {
    const { parse } = setup();
    const loc = parse('main.c:46');
    expect(loc.terms).toEqual([]);
    expect(loc.words).toEqual(['main.c:46']);
    expect(loc.hints[0]).toMatch(/searched as text/);
    const typo = parse('hots:gw-01');
    expect(typo.terms[0]).toMatchObject({ field: 'hots' });
    expect(typo.hints[0]).toMatch(/No line has a field “hots”/);
    expect(parse('-main.c:46').terms).toEqual([{ text: 'main.c:46', negate: true }]);
  });
  it('fields of the log are known to the query (any case); clock times and URLs are text', () => {
    const { s, parse } = setup();
    expect(s.fieldAliases().status).toBe('status');
    expect(parse('STATUS:>=500').terms[0]).toMatchObject({ field: 'status', op: '>=' });
    expect(parse('09:12:30 https://x.org/a?b=c').words).toEqual(['09:12:30', 'https://x.org/a?b=c']);
    expect(parse('09:12:30').hints).toEqual([]);
  });
  it('querySearch: errors search nothing, a /regex/ is the search', () => {
    const { parse } = setup();
    expect(querySearch(parse('a (b'), { query: 'a (b' })).toMatchObject({ query: '' });
    expect(querySearch(parse('/time.?out/'), { query: '' })).toMatchObject({ query: 'time.?out', regex: true, caseSensitive: false });
    expect(querySearch(parse('one'), { query: '' }).words).toBeUndefined();
  });
});

describe('patterns – grouping similar lines', () => {
  it('masks numbers, hex and ids', () => {
    expect(normalizePattern('retry 3/5 addr 0x77 took 291 ms')).toBe(normalizePattern('retry 1/5 addr 0x10 took 12 ms'));
  });
  it('compare shows new and gone patterns', () => {
    const a = new LogStore(config); a.load(JSON.stringify(rows[0]));
    const b = new LogStore(config); b.load([JSON.stringify(rows[0]), JSON.stringify(rows[2])].join('\n'));
    const d = comparePatterns(a.entries, b.entries);
    expect(d.find((x) => x.status === 'new')).toBeTruthy();
  });
});
