import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LogStore } from '@logbuch/core';
import { BUILTIN_FORMATS, withDefaults } from '../src';

const ws = (p: string) => fileURLToPath(new URL(`../../../examples/workspaces/${p}`, import.meta.url));
const read = (p: string) => readFileSync(ws(p), 'utf8');

describe('example workspaces', () => {
  for (const f of BUILTIN_FORMATS) {
    it(`builtin-formats/${f.id}.log is parsed by ${f.id}`, () => {
      const s = new LogStore(withDefaults({ builtins: { generic: 'emoji' } }), { builtins: BUILTIN_FORMATS });
      s.load(read(`builtin-formats/${f.id}.log`));
      const bad = s.entries.filter((e) => e.format?.id !== f.id);
      expect(bad.map((e) => e.raw).slice(0, 3)).toEqual([]);
    });
  }

  it('custom-format/gateway.log parses completely with its config', () => {
    const config = JSON.parse(read('custom-format/logbuch.config.json'));
    const s = new LogStore(withDefaults(config), { builtins: BUILTIN_FORMATS });
    s.load(read('custom-format/gateway.log'));
    const unparsed = s.entries.filter((e) => e.unparsed).map((e) => e.raw);
    expect(unparsed).toEqual(['=== bootloader v2.4.1 ===', 'Mounting /data ............ ok']);
    expect(new Set(s.entries.filter((e) => !e.unparsed).map((e) => e.format?.id))).toEqual(new Set(['gateway']));
    const dumps = s.entries.filter((e) => e.raw.startsWith('DUMP BEGIN'));
    expect(dumps.length).toBeGreaterThan(0);
    expect(dumps[0].fields.msg).toContain('\n');
    const e = s.entries.find((x) => x.fields.app === '0x21')!;
    expect(s.display(e, 'app')).toBe('0x21 · 📡 mqtt');
    expect(s.defaultExcluded().level.has('DEBUG')).toBe(true);
  });
});
