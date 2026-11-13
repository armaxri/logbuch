import { describe, expect, it } from 'vitest';
import { LogStore } from '@logbuch/core';
import { BUILTIN_FORMATS, DEFAULT_CONFIG, withDefaults } from '../src';

describe('built-in formats', () => {
  const store = new LogStore(withDefaults({ builtins: Object.fromEntries(BUILTIN_FORMATS.map((f) => [f.id, 'emoji'])) }), { builtins: BUILTIN_FORMATS });

  for (const f of BUILTIN_FORMATS) {
    it(`${f.id}: every sample is matched by its own format`, () => {
      expect(f.samples?.length).toBeGreaterThan(0);
      for (const line of f.samples!) {
        store.load(line);
        const e = store.entries[0];
        expect(e.unparsed, line).toBeFalsy();
        expect(e.format!.id, line).toBe(f.id);
        expect(e.fields.msg, line).toBeTruthy();
        if (e.fields.level) expect(store.compiled.levelOrder).toContain(e.fields.level);
      }
    });
  }

  it('ids are unique', () => {
    expect(new Set(BUILTIN_FORMATS.map((f) => f.id)).size).toBe(BUILTIN_FORMATS.length);
  });

  it('derives levels from syslog PRI and HTTP status', () => {
    store.load('<27>1 2026-11-13T09:12:05.100Z gw-01 app 1 - - broken');
    expect(store.entries[0].fields).toMatchObject({ level: 'ERROR', facility: 'daemon' });
    store.load('10.0.0.1 - - [13/Nov/2026:09:12:05 +0000] "GET / HTTP/1.1" 503 0 "-" "x"');
    expect(store.entries[0].fields.level).toBe('ERROR');
    expect(store.display(store.entries[0], 'msg')).toBe('📥 GET / → 🔥 503 · 0 B');
  });

  it('plain variant expands HTTP status without emoji', () => {
    const s = new LogStore(withDefaults({ builtins: { clf: 'plain' } }), { builtins: BUILTIN_FORMATS });
    s.load(BUILTIN_FORMATS.find((f) => f.id === 'clf')!.samples![0]);
    expect(s.display(s.entries[0], 'msg')).toBe('GET /api/items/42 → 404 Not Found · 512 B');
  });

  it('attaches stack traces and tracebacks', () => {
    store.load([
      '2026-11-13 09:12:05,131 [main] ERROR c.e.Shop - payment failed',
      'java.lang.IllegalStateException: card declined',
      '\tat com.example.Payment.charge(Payment.java:88)',
      '\t... 12 more',
      '2026-11-13 09:12:06,000 - app - ERROR - boom',
      'Traceback (most recent call last):',
      '  File "app.py", line 3, in <module>',
      'ZeroDivisionError: division by zero',
    ]);
    expect(store.entries).toHaveLength(2);
    expect(store.entries[0].extra).toHaveLength(3);
    expect(store.entries[1].extra).toHaveLength(3);
  });

  it('withDefaults merges builtins and keeps default columns', () => {
    const c = withDefaults({ builtins: { logcat: 'off' } });
    expect(c.builtins).toEqual({ generic: 'plain', logcat: 'off' });
    expect(c.columns).toEqual(DEFAULT_CONFIG.columns);
  });

  it('parses 100k lines quickly', () => {
    const lines = Array.from({ length: 100_000 }, (_, i) => BUILTIN_FORMATS[i % BUILTIN_FORMATS.length].samples![0]);
    const t0 = performance.now();
    store.load(lines);
    const ms = performance.now() - t0;
    expect(store.entries.length).toBe(100_000);
    expect(ms).toBeLessThan(3000);
  });
});
