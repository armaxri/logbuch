import { describe, expect, it } from 'vitest';
import { LogStore, flattenJson, parseQuery } from '../src';
import { BUILTIN_FORMATS } from '../../formats/src';

const line = JSON.stringify({
  time: '2026-11-13T09:12:05.041Z', level: 'error', msg: 'upload failed',
  http: { status: 503, method: 'PUT', headers: { 'x-id': 'a1' } }, tags: ['edge', 'retry'],
  err: { type: 'Timeout', stack: 'at a\nat b' }, empty: {}, none: [],
});

describe('nested JSON', () => {
  it('flattens objects to dotted fields and arrays by index', () => {
    const out: Record<string, unknown> = {};
    flattenJson(out, 'a', { b: { c: 1 }, d: [true, { e: 'x' }], f: [] });
    expect(out).toEqual({ 'a.b.c': 1, 'a.d.0': true, 'a.d.1.e': 'x', 'a.f': '[]' });
  });

  it('keeps the json format mapping and adds the nested fields', () => {
    const s = new LogStore({}, { builtins: BUILTIN_FORMATS });
    s.load(line);
    const f = s.entries[0].fields;
    expect(f.fmt).toBe('jsonl');
    expect(f.level).toBe('ERROR');
    expect(f.msg).toBe('upload failed');
    expect(f['http.status']).toBe('503');
    expect(f['http.headers.x-id']).toBe('a1');
    expect(f['tags.1']).toBe('retry');
    expect(f['err.stack']).toBe('at a\nat b');
    expect(f.empty).toBe('{}');
    expect(f.none).toBe('[]');
  });

  it('finds canonical fields by dotted path (ECS style) and queries nested fields', () => {
    const s = new LogStore({}, { builtins: BUILTIN_FORMATS });
    s.load([
      JSON.stringify({ '@timestamp': '2026-11-13T09:00:00Z', log: { level: 'warn' }, message: 'a', http: { status: 404 } }),
      JSON.stringify({ '@timestamp': '2026-11-13T09:00:01Z', log: { level: 'error' }, message: 'b', http: { status: 503 } }),
    ]);
    expect(s.entries.map((e) => e.fields.level)).toEqual(['WARN', 'ERROR']);
    const pq = parseQuery('http.status:>=500');
    expect(pq.errors).toEqual([]);
    expect(s.query({ terms: pq.terms }).view.map((e) => e.fields.msg)).toEqual(['b']);
  });

  it('keeps an object message as JSON text', () => {
    const s = new LogStore({}, { builtins: BUILTIN_FORMATS });
    s.load(JSON.stringify({ time: '2026-11-13T09:00:00Z', level: 'info', msg: { event: 'login', user: 'u1' } }));
    expect(JSON.parse(s.entries[0].fields.msg)).toEqual({ event: 'login', user: 'u1' });
    expect(s.entries[0].fields['msg.user']).toBe('u1');
  });
});
