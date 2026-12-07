// Transform and decoder edge cases: validation messages, defaults of the hex transform, value decoders.
import { describe, expect, it } from 'vitest';
import { DECODERS, LogStore, compileConfig, hexTransform, parseIntValue } from '../src';

const fmt = (transform: Record<string, unknown>) => ({
  formats: [{ id: 'f', name: 'F', patterns: ['^(?<level>\\w+) (?<code>\\S+) (?<msg>.*)$'], transform }],
}) as never;

describe('transforms', () => {
  it('reject an unknown transform shape and invalid hex options with the format and field named', () => {
    expect(() => compileConfig(fmt({ code: { nope: 1 } }))).toThrow('Format "f" transform of "code": a transform is a name, { "map": { … } }, { "hex": { … } }, { "pad": { … } }, { "template": "…" } or a list of them');
    expect(() => compileConfig(fmt({ code: { hex: { from: 'oct' } } }))).toThrow('Format "f" transform of "code": hex.from must be dec, hex or auto');
    expect(() => compileConfig(fmt({ code: { hex: { case: 'title' } } }))).toThrow('Format "f" transform of "code": hex.case must be lower or upper');
  });

  it('named upper / lower transforms change the field; an unknown name leaves it', () => {
    const s = new LogStore(fmt({ level: 'upper', code: 'lower', msg: 'no-such-transform' }));
    s.load(['warn AbC Mixed Case']);
    expect(s.entries[0].fields).toMatchObject({ level: 'WARN', code: 'abc', msg: 'Mixed Case' });
  });

  it('hex defaults: decimal input, no padding, lower case, 0x prefix; out-of-range pad is clamped', () => {
    expect(hexTransform({})('255', {} as never)).toBe('0xff');
    expect(hexTransform({ case: 'upper', prefix: '' })('255', {} as never)).toBe('FF');
    expect(hexTransform({ pad: -3 })('10', {} as never)).toBe('0xa');
    expect(hexTransform({ pad: 1000 })('1', {} as never)).toBe(`0x${'1'.padStart(64, '0')}`);
    expect(hexTransform({ from: 'hex' })('ff', {} as never)).toBe('0xff');
    expect(hexTransform({})('n/a', {} as never)).toBe('n/a');
  });

  it('parseIntValue reads hex with or without 0x when told so, decimal otherwise', () => {
    expect(parseIntValue('ff', 'hex')).toBe(255n);
    expect(parseIntValue('0x1F', 'hex')).toBe(31n);
    expect(parseIntValue('0x1F')).toBe(31n);
    expect(parseIntValue('1F')).toBeNull();
    expect(parseIntValue('xyz', 'hex')).toBeNull();
    expect(parseIntValue(' 42 ', 'dec')).toBe(42n);
  });
});

describe('value decoders', () => {
  it('bytes, durations and epochs read humanly; other text is not decoded', () => {
    expect(DECODERS.bytes('512')).toBe('512 B');
    expect(DECODERS.bytes('1536')).toBe('1.5 KB');
    expect(DECODERS.bytes(String(5 * 1024 ** 5))).toBe('5120.0 TB');
    expect(DECODERS.bytes('1k')).toBeNull();
    expect(DECODERS.durationMs('250')).toBe('250 ms');
    expect(DECODERS.durationMs('1500.4')).toBe('1.50 s');
    expect(DECODERS.durationMs('125000')).toBe('2 min 5 s');
    expect(DECODERS.durationMs('soon')).toBeNull();
    expect(DECODERS.epoch('1700000000')).toBe('2023-11-14T22:13:20.000Z');
    expect(DECODERS.epoch('1700000000123')).toBe('2023-11-14T22:13:20.123Z');
    expect(DECODERS.epoch('17')).toBeNull();
    expect(DECODERS.dec2hex('255')).toBe('0xFF');
    expect(DECODERS.hexAscii('0x41 42 07')).toBe('"AB."');
    expect(DECODERS.hexAscii('abc')).toBeNull();
  });

  it('an unknown decoder name is a configuration error', () => {
    expect(() => compileConfig({ ...(fmt({}) as object), mappings: { '*': { code: { decode: 'rot13' } } } } as never)).toThrow('Unknown decoder "rot13" for field "code".');
  });
});
