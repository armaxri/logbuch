// @vitest-environment happy-dom
// Host strings, locale and icons of <logbuch-viewer>: overrides take effect at once, every key used exists.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { TIME_FORMATS } from '@logbuch/core';
import '@logbuch/web';
import { DEFAULT_STRINGS } from '../src/strings';

// happy-dom 21 throws in ShadowRoot.activeElement when the focused node was re-rendered away – shim for the tests only
{ const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!; Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } }); }
type V = any;
afterEach(async () => { await new Promise((r) => setTimeout(r, 150)); for (const x of [...document.querySelectorAll('logbuch-viewer')]) { (x.shadowRoot!.activeElement as HTMLElement | null)?.blur?.(); x.remove(); } });
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const LINES = Array.from({ length: 8 }, (_, i) => `2026-11-13T09:12:0${i}.000Z INFO line ${i}`);
async function viewer(lines: string[] = LINES): Promise<V> {
  const v = document.createElement('logbuch-viewer') as V;
  document.body.appendChild(v);
  await v.load(lines);
  await tick();
  return v;
}
const el = (v: V, k: string) => (v.shadowRoot as ShadowRoot).querySelector(`[data-k="${k}"]`) as HTMLElement;

describe('strings, locale and icons', () => {
  it('a string override changes the Follow button at once', async () => {
    const v = await viewer();
    expect(el(v, 'followBtn').textContent).toBe('Follow');
    v.strings = { 'toolbar.follow': 'Mitlaufen' };
    expect(el(v, 'followBtn').textContent).toBe('Mitlaufen');
    v.strings = {};
    expect(el(v, 'followBtn').textContent).toBe('Follow');
  });

  it('a function override gets the count and the number helper', async () => {
    const v = await viewer();
    expect(el(v, 'status').textContent).toContain('8 lines');
    v.strings = { 'status.lines': ({ count }: { count: number }, h: { n(x: number): string }) => `${h.n(count)} Zeilen` };
    expect(el(v, 'status').textContent).toContain('8 Zeilen');
    expect(el(v, 'status').textContent).not.toContain('8 lines');
  });

  it('a string override with placeholders gets the values', async () => {
    const v = await viewer();
    v.strings = { 'status.lines': '{count} Zeilen' };
    expect(el(v, 'status').textContent).toContain('8 Zeilen');
  });

  it('numbers follow the locale', async () => {
    const v = await viewer(Array.from({ length: 1234 }, (_, i) => `line ${i}`));
    expect(el(v, 'status').textContent).toContain('1,234');
    v.locale = 'de-DE';
    expect(el(v, 'status').textContent).toContain('1.234');
    expect(el(v, 'status').textContent).not.toContain('1,234');
  });

  it('a host icon replaces the glyph of the sidebar’s hide button', async () => {
    const v = await viewer();
    const hide = el(v, 'sideHide');
    expect(hide.textContent).toBe('✕ Hide');
    v.icons = { close: '<svg data-x="1"></svg>' };
    expect(hide.querySelector('svg[data-x="1"]')).not.toBeNull();
    expect(hide.textContent).toBe(' Hide');
  });

  it('every key viewer.ts uses exists in DEFAULT_STRINGS', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/viewer.ts'), 'utf8');
    const keys = new Set<string>();
    for (const m of src.matchAll(/\.(?:t|html)\(\s*'([^']+)'/g)) keys.add(m[1]);
    for (const m of src.matchAll(/data-(?:s|st|sa|sp)="([^"$]+)"/g)) keys.add(m[1]);
    expect(keys.size).toBeGreaterThan(400);
    const missing = [...keys].filter((k) => !(k in DEFAULT_STRINGS));
    expect(missing).toEqual([]);
  });

  it('keys built at run time exist for every value', () => {
    const families: [string, readonly string[]][] = [
      ['timeFormat', TIME_FORMATS.map((f) => f.id)],
      ['colour', ['yellow', 'orange', 'red', 'pink', 'purple', 'indigo', 'blue', 'cyan', 'teal', 'green', 'lime', 'brown', 'gray']],
      ['formats.variant', ['off', 'plain', 'emoji']],
      ['compare.tip', ['new', 'gone', 'more', 'fewer', 'same', 'all']],
      ['compare.status', ['new', 'gone', 'more', 'fewer', 'same', 'all']],
      ['live', ['reconnecting', 'connecting', 'error', 'stopped', 'live']],
      ['status.source', ['connecting', 'open', 'closed', 'error']],
      ['menu.theme.hint', ['auto', 'light', 'dark']],
    ];
    const missing = families.flatMap(([p, ids]) => ids.map((id) => `${p}.${id}`)).filter((k) => !(k in DEFAULT_STRINGS));
    expect(missing).toEqual([]);
    for (const f of TIME_FORMATS) expect((DEFAULT_STRINGS as Record<string, unknown>)[`timeFormat.${f.id}`]).toBe(f.label);
  });
});
