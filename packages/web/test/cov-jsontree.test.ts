/** JSON tree leaves of every type, empty containers and the node budget for huge values. */
import { describe, expect, it } from 'vitest';
import { jsonTreeHtml } from '../src/jsontree';

describe('jsonTreeHtml', () => {
  it('renders booleans, numbers, null and other values as typed leaves', () => {
    const html = jsonTreeHtml({ t: true, f: false, u: undefined, big: 10n, s: 'x"y' });
    expect(html).toContain('<span class="jv jb">true</span>');
    expect(html).toContain('<span class="jv jb">false</span>');
    expect(html).toContain('<span class="jv">undefined</span>');
    expect(html).toContain('<span class="jv">10</span>');
    expect(html).toContain('<span class="jv js">"x&quot;y"</span>');
  });

  it('shows empty objects and arrays inline, counts keys and items, and starts below a given path', () => {
    const html = jsonTreeHtml({ o: {}, a: [], one: [1] }, { path: 'root' });
    expect(html).toContain('<span class="jv">{}</span>');
    expect(html).toContain('<span class="jv">[]</span>');
    expect(html).toContain('[1 item]');
    expect(html).toContain('{3 keys}');
    expect(html).toContain('data-jp="root.one.0"');
  });

  it('a plain value at the top is a single row', () => {
    expect(jsonTreeHtml(42)).toBe('<div class="jtree"><div class="jt-row" title="" data-jp=""><span class="jv jnum">42</span></div></div>');
  });

  it('stops after 2000 nodes with one “…” row', () => {
    const html = jsonTreeHtml(Array.from({ length: 3000 }, (_, i) => i));
    expect(html.match(/jt-more/g)).toHaveLength(1);
    expect(html.match(/class="jv jnum"/g)).toHaveLength(1999);
  });
});
