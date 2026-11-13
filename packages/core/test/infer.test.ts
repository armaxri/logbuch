import { describe, expect, it } from 'vitest';
import { buildPattern, suggestFields, tokenizeLine } from '../src';

const pick = (line: string) => {
  const t = tokenizeLine(line);
  const a = suggestFields(t);
  const re = new RegExp(buildPattern(t, a));
  return { t, a, re, m: re.exec(line)?.groups };
};

describe('format inference', () => {
  it('tokenizes timestamps, brackets and file:line', () => {
    const t = tokenizeLine('I E gw-01 0x10 2026-11-13T09:12:05.512Z <io-worker> src/storage/cache.c:31 | cache warmed');
    expect(t.map((x) => `${x.kind}:${x.text}`)).toEqual([
      'word:I', 'word:E', 'word:gw-01', 'word:0x10', 'time:2026-11-13T09:12:05.512Z', 'bracketed:<io-worker>',
      'word:src/storage/cache.c', 'punct::', 'number:31', 'punct:|', 'word:cache', 'word:warmed',
    ]);
    expect(t[7].spaceBefore).toBe(false);
  });

  it('suggests fields and builds a pattern that matches similar lines', () => {
    const { a, re, m } = pick('I E gw-01 0x10 2026-11-13T09:12:05.512Z <io-worker> src/storage/cache.c:31 | cache warmed: 1532 entries');
    expect(Object.values(a)).toEqual(expect.arrayContaining(['time', 'level', 'thread', 'file', 'line', 'msg']));
    expect(m).toMatchObject({ time: '2026-11-13T09:12:05.512Z', thread: 'io-worker', file: 'src/storage/cache.c', line: '31', msg: 'cache warmed: 1532 entries' });
    expect(re.exec('D W gw-02 0x21 2026-11-13T09:12:06.001Z <mqtt-client> src/mqtt/client.c:7 | [mqtt] connected')?.groups?.thread).toBe('mqtt-client');
  });

  it('handles timestamps with spaces and bracketed levels', () => {
    const { m } = pick('2026-11-13 09:12:05,123 [main] INFO  c.e.shop.OrderService - order 4711 stored');
    expect(m).toMatchObject({ time: '2026-11-13 09:12:05,123', thread: 'main', level: 'INFO', msg: 'order 4711 stored' });
    const py = pick('2026-11-13 09:12:05,123 - app.api - WARNING - request took 23 ms');
    expect(py.m).toMatchObject({ level: 'WARNING', msg: 'request took 23 ms' });
  });

  it('lets the user merge tokens and keep literals', () => {
    const t = tokenizeLine('Nov 13 09:12:05 host1 sshd[42]: accepted key');
    const a = { 0: 'time', 1: 'host', 2: 'app', 4: 'msg' } as Record<number, string>;
    const re = new RegExp(buildPattern(t, a, new Set([3])));
    expect(t[0].text).toBe('Nov 13 09:12:05');
    expect(re.exec('Nov  3 10:00:00 db sshd[1]: closed')?.groups).toMatchObject({ host: 'db', app: 'sshd[1]', msg: 'closed' });
  });
});

import { LogStore, parseQuery } from '../src';
describe('level queries', () => {
  it('match raw level values and their aliases', () => {
    const s = new LogStore({ formats: [{ id: 'x', name: 'x', patterns: ['^(?<level>\\w) (?<msg>.*)$'] }] });
    s.load(['E boom', 'W careful', 'I fine']);
    const n = (q: string) => s.query({ terms: parseQuery(q, s.fieldAliases()).terms }).view.length;
    expect(n('level:E')).toBe(1);
    expect(n('level:E,W')).toBe(2);
  });
});
