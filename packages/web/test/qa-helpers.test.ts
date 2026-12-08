/**
 * QA: pure helpers of the web package – formatting, go-to parsing, menus, JSON trees, notes summary and interactive page.
 */
import { describe, expect, it } from 'vitest';
import { addRecent, cleanMenu, esc, fmtMs, friendlyRegexError, hue, isIconText, menuHtml, nextIndex, parseGoTo, plural, short } from '../src/util';
import { embeddedJson, isNested, jsonTreeHtml } from '../src/jsontree';
import { sharePage, notesMarkdown, type ShareData } from '../src/share';

describe('QA util', () => {
  it('esc escapes HTML specials and stringifies null/undefined as empty', () => {
    expect(esc('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
    expect(esc(null)).toBe('');
    expect(esc(undefined)).toBe('');
    expect(esc(0)).toBe('0');
  });

  it('hue is deterministic and in range, also for emoji', () => {
    expect(hue('gw-01')).toBe(hue('gw-01'));
    for (const s of ['', 'a', '🚀🚀', 'x'.repeat(1000)]) { const h = hue(s); expect(h).toBeGreaterThanOrEqual(0); expect(h).toBeLessThan(360); }
  });

  it('plural uses thousands separators and singular only for exactly 1', () => {
    expect(plural(1, 'line')).toBe('1 line');
    expect(plural(0, 'line')).toBe('0 lines');
    expect(plural(12345, 'entry', 'entries')).toBe('12,345 entries');
  });

  it('short keeps short text and ends long text with an ellipsis at the limit', () => {
    expect(short('abc', 3)).toBe('abc');
    expect(short('abcd', 3)).toBe('ab…');
    expect(short('x'.repeat(40))).toHaveLength(32);
  });

  it('fmtMs: sub-second, seconds, minutes and hours', () => {
    expect(fmtMs(0)).toBe('0 ms');
    expect(fmtMs(1000)).toBe('1 s');
    expect(fmtMs(1500)).toBe('1.5 s');
    expect(fmtMs(60000)).toBe('1 min 0 s');
    expect(fmtMs(3_659_000)).toBe('1 h 1 min');
  });

  it('BUG QA-33: fmtMs shows "60 s" just below a minute and "1000 ms" just below a second', () => {
    expect(fmtMs(59_999)).toBe('1 min 0 s');
    expect(fmtMs(999.6)).toBe('1 s');
  });

  it('nextIndex: empty list, no match, out-of-range start', () => {
    expect(nextIndex([], 0, 1, () => true)).toBe(-1);
    expect(nextIndex([1, 2, 3], 0, 1, () => false)).toBe(-1);
    expect(nextIndex([1, 2, 3], 99, 1, (x) => x === 1)).toBe(0);
    expect(nextIndex([1, 2, 3], -1, -1, (x) => x > 0)).toBe(2);
    expect(nextIndex([5], 0, 1, () => true)).toBe(0);
  });

  it('parseGoTo: line forms, line 0, times with prefixes, junk', () => {
    expect(parseGoTo(' line 12 ')).toEqual({ line: 12 });
    expect(parseGoTo('#7')).toEqual({ line: 7 });
    expect(parseGoTo('0')).toBeNull();
    expect(parseGoTo('at 09:12')).toEqual({ time: '09:12' });
    expect(parseGoTo('time 2026-11-13T09:13')).toEqual({ time: '2026-11-13T09:13' });
    expect(parseGoTo('hello')).toBeNull();
  });

  it('cleanMenu drops leading, doubled and trailing separators', () => {
    expect(cleanMenu([{ sep: true }, { label: 'a' }, { sep: true }, { sep: true }, { label: 'b' }, { sep: true }])).toEqual([{ label: 'a' }, { sep: true }, { label: 'b' }]);
  });

  it('menuHtml escapes labels and marks submenus and disabled items', () => {
    const h = menuHtml([{ label: '<b>x</b>', disabled: true }, { label: 'sub', submenu: [] }, { heading: 'H&' }]);
    expect(h).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(h).toContain('disabled aria-disabled="true"');
    expect(h).toContain('aria-haspopup="menu"');
    expect(h).toContain('H&amp;');
  });

  it('friendlyRegexError for messages without the browser prefix', () => {
    expect(friendlyRegexError('Nothing to repeat')).toMatch(/must follow something/);
    expect(friendlyRegexError('Invalid regular expression: /a{2,1}/: numbers out of order in {} quantifier')).toMatch(/reversed/);
  });

  it('isIconText: symbols only vs. letters or digits', () => {
    expect(isIconText('✕')).toBe(true);
    expect(isIconText('🔔 ▸')).toBe(true);
    expect(isIconText('x')).toBe(false);
    expect(isIconText('Ä')).toBe(false);
    expect(isIconText('2')).toBe(false);
  });

  it('addRecent trims, ignores non-strings and keeps at most max', () => {
    expect(addRecent(['b', 'c'], [' a ', 3, '', 'b'], 3)).toEqual(['a', 'b', 'c']);
  });
});

describe('QA jsontree', () => {
  it('escapes keys and string values, renders numbers/booleans/null and empty containers', () => {
    const h = jsonTreeHtml({ '<k>': '<v>', n: 1, b: false, z: null, e: {}, a: [] });
    expect(h).toContain('&lt;k&gt;');
    expect(h).toContain('"&lt;v&gt;"');
    expect(h).toContain('<span class="jv jnum">1</span>');
    expect(h).toContain('<span class="jv jb">false</span>');
    expect(h).toContain('<span class="jv jn">null</span>');
    expect(h).toContain('<span class="jv">{}</span>');
    expect(h).toContain('<span class="jv">[]</span>');
  });

  it('uses singular/plural for keys and items and the dotted path with a prefix', () => {
    const h = jsonTreeHtml({ one: [1] }, { path: 'msg' });
    expect(h).toContain('{1 key}');
    expect(h).toContain('[1 item]');
    expect(h).toContain('data-jp="msg.one.0"');
  });

  it('stops after 2000 nodes with one "…" row', () => {
    const h = jsonTreeHtml(Array.from({ length: 3000 }, (_, i) => i));
    expect(h.match(/jt-more/g)).toHaveLength(1);
  });

  it('openDepth controls which levels start open', () => {
    const h = jsonTreeHtml({ a: { b: { c: 1 } } }, { openDepth: 1 });
    expect(h.match(/<details class="jt" open>/g)).toHaveLength(1);
  });

  it('embeddedJson: whole JSON, JSON after text, trailing spaces, plain values and mismatched brackets', () => {
    expect(embeddedJson('{"a":1}')).toEqual({ prefix: '', value: { a: 1 } });
    expect(embeddedJson('payload: [1,2]  ')).toEqual({ prefix: 'payload:', value: [1, 2] });
    expect(embeddedJson('"str"')).toBeNull();
    expect(embeddedJson('[x] {broken}')).toBeNull();
    expect(embeddedJson(undefined)).toBeNull();
    expect(embeddedJson('{')).toBeNull();
  });

  it('BUG QA-34: embeddedJson gives up after the first "{" that is not JSON, although its comment says it tries the next one', () => {
    expect(embeddedJson('job {id} received {"order":1}')).toEqual({ prefix: 'job {id} received', value: { order: 1 } });
  });

  it('isNested', () => {
    expect(isNested({ a: 1, b: 'x' })).toBe(false);
    expect(isNested({ a: [] })).toBe(true);
    expect(isNested({ a: null })).toBe(false);
    expect(isNested(null)).toBe(false);
  });
});

describe('QA notes summary and interactive page', () => {
  const data = (over: Partial<ShareData> = {}): ShareData => ({
    title: 'T <1>', generated: '2026-11-13', sources: [], filters: [], totals: { entries: 3, visible: 2, unparsed: 0 }, levels: [], bookmarks: [], watches: [], ...over,
  });

  it('markdown without bookmarks, sources, levels or watches', () => {
    const md = notesMarkdown(data());
    expect(md).toContain('_No bookmarks._');
    expect(md).toContain('- Filters: none');
    expect(md).not.toContain('Sources');
    expect(md).not.toContain('unparsed');
    expect(md.endsWith('\n')).toBe(true);
  });

  it('markdown escapes pipes and newlines in table cells and fences raw lines with backticks', () => {
    const md = notesMarkdown(data({ bookmarks: [{ line: 0, time: 't', level: 'E', message: 'a|b\r\nc', raw: 'x ```` y', note: 'n1\nn2', color: '#f00' }] }));
    expect(md).toContain('| a\\|b c |');
    expect(md).toContain('> n1\n> n2');
    expect(md).toContain('`````\nx ```` y\n`````');
  });

  it('the interactive page escapes title, notes and colours; JSON payload cannot break out of its script', () => {
    const h = sharePage(data({ bookmarks: [{ line: 4, time: '', level: 'E', message: '', raw: '<img src=x>', note: '"q"', color: 'red"><script>' }] }),
      { config: {}, sources: [{ text: '</script><script>alert(1)</script> ' }], state: {} as never }, 'console.log("</SCRIPT>")');
    expect(h).toContain('<title>T &lt;1&gt;</title>');
    expect(h).toContain('line 5');
    expect(h).toContain('&lt;img src=x&gt;');
    expect(h).toContain('red&quot;&gt;&lt;script&gt;');
    expect(h).not.toMatch(/<\/script><script>alert/);
    expect(h).toContain('console.log("<\\/SCRIPT>")');
    expect(h).not.toContain(' ');
  });
});
