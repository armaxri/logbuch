import { describe, expect, it } from 'vitest';
import { embeddedJson, isNested, jsonTreeHtml } from '../src/jsontree';

describe('JSON tree', () => {
  it('renders nested values with dotted paths and collapsible nodes', () => {
    const html = jsonTreeHtml({ http: { status: 503 }, tags: ['a', 'b'], ok: true, n: null }, { openDepth: 1 });
    expect(html).toContain('title="http.status"');
    expect(html).toContain('title="tags.1"');
    expect(html).toContain('<span class="jv jnum">503</span>');
    expect(html.match(/<details/g)).toHaveLength(3);
    expect(html.match(/<details class="jt" open>/g)).toHaveLength(1);
    expect(jsonTreeHtml({ x: '<b>' })).toContain('&lt;b&gt;');
  });

  it('finds JSON inside a message', () => {
    expect(embeddedJson('payload {"a":{"b":1}}')).toEqual({ prefix: 'payload', value: { a: { b: 1 } } });
    expect(embeddedJson('[1,2]')).toEqual({ prefix: '', value: [1, 2] });
    expect(embeddedJson('state {broken}')).toBeNull();
    expect(embeddedJson('plain text')).toBeNull();
    expect(embeddedJson('a [b] {"c":1}')).toEqual({ prefix: 'a [b]', value: { c: 1 } });
  });

  it('tells nested from flat objects', () => {
    expect(isNested({ a: 1 })).toBe(false);
    expect(isNested({ a: [1] })).toBe(true);
  });
});
