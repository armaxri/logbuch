// @vitest-environment happy-dom
// Untrusted input: log lines are text, never markup; configuration colours are checked before they reach the page.
import { afterEach, describe, expect, it } from 'vitest';
import '@logbuch/web';
import { esc } from '../src/util';

{ const d = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement')!; Object.defineProperty(ShadowRoot.prototype, 'activeElement', { configurable: true, get() { try { return d.get!.call(this); } catch { return null; } } }); }
type V = any;
afterEach(async () => { await tick(100); for (const x of [...document.querySelectorAll('logbuch-viewer')]) x.remove(); });
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const HOSTILE = [
  'ERROR <img src=x onerror=alert(1)> boom',
  'WARN "><svg onload=alert(2)><script>alert(3)</script>',
  "INFO ' onmouseover='alert(4)' x='",
  'INFO file=javascript:alert(5) see javascript:alert(6)',
  'INFO \x1b]8;;javascript:alert(7)\x1b\\click me\x1b]8;;\x1b\\ done',
  'INFO \x1b[31mred\x1b[0m bell\x07 nul\x00 del\x7f',
  'INFO lone \ud800 surrogate \udfff and RTL ‮override‬ end',
  'INFO <style>*{background:url(https://evil.example/x)}</style>',
  'INFO {{constructor.constructor("alert(8)")()}} ${alert(9)}',
];
const CONFIG = {
  formats: [{ id: 'h', name: 'Hostile', patterns: ['^(?<level>[A-Z]+) (?<msg>.*)$'] }],
  facets: [{ field: 'level', label: 'Level' }, { field: 'file', label: 'File' }],
  columns: [{ field: 'level', label: 'Level', render: 'badge' }, { field: 'file', label: 'File', render: 'location', template: '{file}:{line}' }, { field: 'msg', label: 'Message', width: '1fr' }],
};

/** Elements and attributes the viewer itself renders; anything else in the shadow tree came from input. */
const ALLOWED_TAGS = new Set(['DIV', 'SPAN', 'BUTTON', 'INPUT', 'LABEL', 'ASIDE', 'MAIN', 'DETAILS', 'SUMMARY', 'UL', 'LI', 'B', 'I', 'MARK', 'CODE', 'KBD', 'H3', 'H4', 'P', 'TABLE', 'TR', 'TD', 'TBODY', 'SELECT', 'OPTION', 'TEXTAREA', 'CANVAS', 'S', 'BR', 'STYLE', 'SMALL', 'STRONG', 'EM', 'SVG', 'PATH', 'G', 'LINE', 'RECT', 'CIRCLE', 'POLYLINE', 'TITLE', 'THEAD', 'TH', 'NAV', 'HEADER', 'SECTION', 'FIELDSET', 'LEGEND', 'A']);
function audit(root: ShadowRoot): string[] {
  const bad: string[] = [];
  for (const el of root.querySelectorAll('*')) {
    if (!ALLOWED_TAGS.has(el.tagName.toUpperCase())) bad.push(`<${el.tagName}>`);
    if (el.tagName === 'STYLE' && el.textContent!.includes('evil')) bad.push('injected <style>');
    if (el.tagName.toUpperCase() === 'SCRIPT') bad.push('<script>');
    for (const a of el.attributes) {
      if (/^on/i.test(a.name)) bad.push(`${el.tagName}[${a.name}]`);
      if (/^(href|src|xlink:href|action|formaction)$/i.test(a.name)) bad.push(`${el.tagName}[${a.name}=${a.value}]`);
      if (a.name === 'style' && /url\(|expression|javascript|@import/i.test(a.value)) bad.push(`${el.tagName}[style=${a.value}]`);
      if (/^data-css$/.test(a.name) && /url\(|expression|javascript|@import|;\s*[a-z-]+\s*:\s*[^;]*\(/i.test(a.value.replace(/(?:color-mix|var|hsl|rgb)\([^)]*\)/g, ''))) bad.push(`${el.tagName}[data-css=${a.value}]`);
    }
  }
  return bad;
}
async function viewer(config: object = CONFIG): Promise<V> {
  const v = document.createElement('logbuch-viewer') as V;
  document.body.appendChild(v);
  v.addEventListener('logbuch:export', (e: Event) => e.preventDefault());
  v.config = config;
  await tick();
  return v;
}
/** Render as much as possible: rows, details, facets, menus, chips, notices, dialogs. */
async function exercise(v: V) {
  v.refresh();
  for (let i = 0; i < v.result.view.length; i++) { v.selectEntry(v.result.view[i]); v.renderDetail(v.result.view[i]); }
  v.setSearch('alert');
  v.openMenu(v.rowMenu(v.result.view[0], v.columns()[2]), { x: 1, y: 1 });
  v.closeMenu();
  v.setFilter('level', ['DEBUG']);
  await tick();
}

describe('hostile log lines stay text', () => {
  it('no element, event handler, link or style from the lines appears – in the table, details, facets and menus', async () => {
    const v = await viewer();
    await v.load(HOSTILE);
    v.appendLines(HOSTILE.map((t, i) => ({ text: t, seq: i, fields: { file: 'javascript:alert(10)', line: '"><img src=x onerror=alert(11)>' } })));
    await exercise(v);
    expect(audit(v.shadowRoot)).toEqual([]);
    // the text itself is shown as written
    expect(v.shadowRoot.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('with input.terminal, ANSI and OSC 8 links are stripped and control characters shown in caret notation', async () => {
    const v = await viewer({ ...CONFIG, input: { terminal: true } });
    await v.load(HOSTILE.join('\n'));
    v.refresh();
    const raws = v.store.entries.map((e: any) => e.raw);
    expect(raws).toContain('INFO click me done');
    expect(raws).toContain('INFO red bell^G nul^@ del^?');
    expect(raws.join('')).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
    await exercise(v);
    expect(audit(v.shadowRoot)).toEqual([]);
  });

  it('an 8 MB single line loads, renders and exports without breaking', async () => {
    const v = await viewer();
    const big = `ERROR ${'x<'.repeat(4 * 1024 * 1024)}`;
    await v.load([big, 'INFO after']);
    v.refresh();
    expect(v.store.entries).toHaveLength(2);
    expect(v.export('raw', 'all').content.length).toBe(big.length + 'INFO after'.length + 2);
    expect(audit(v.shadowRoot)).toEqual([]);
  }, 30_000);
});

describe('hostile configurations', () => {
  const evil = 'red;background-image:url(https://config-evil.example/c)';
  it('colours from the configuration and the UI state are checked before they reach the page', async () => {
    const v = await viewer({
      ...CONFIG,
      extraLevels: [{ id: 'ERROR', color: evil }],
      watches: [{ name: 'w', regex: 'alert', color: evil }],
      highlights: [{ field: 'level', regex: 'WARN', background: evil }],
      columns: [{ field: 'level', label: 'Level', render: 'badge' }, { field: 'msg', label: 'Message', width: '1fr', color: evil, align: 'left;background:url(x)' }],
      mappings: { '*': { level: { values: { INFO: { text: 'Info', badge: 'I', color: evil } } } } },
    });
    await v.load(HOSTILE);
    v.setState({ bookmarks: [{ line: 0, color: evil }], marks: [{ value: 'alert', color: evil }] });
    await v.load(HOSTILE);
    await exercise(v);
    v.setFilter('level', []);
    v.refresh();
    const html = v.shadowRoot.innerHTML;
    const at = html.indexOf('config-evil');
    expect(at < 0 ? '' : html.slice(Math.max(0, at - 300), at + 40)).toBe('');
    for (const el of v.shadowRoot.querySelectorAll<HTMLElement>('*')) expect(el.style?.cssText ?? '').not.toContain('config-evil');
    expect(audit(v.shadowRoot)).toEqual([]);
  });

  it('names from the configuration (formats, facets, columns, watches) are escaped', async () => {
    const v = await viewer({
      ...CONFIG,
      formats: [{ id: '"><img src=x onerror=alert(1)>', name: '<img src=x onerror=alert(2)>', patterns: ['^(?<level>[A-Z]+) (?<msg>.*)$'] }, { id: 'b', name: 'B', patterns: ['^nothing$'] }],
      facets: [{ field: 'level', label: '<svg onload=alert(3)>' }],
      columns: [{ field: 'msg', label: '<img src=x onerror=alert(4)>' }],
      watches: [{ name: '<img src=x onerror=alert(5)>', regex: 'alert' }],
    });
    await v.load(HOSTILE);
    await exercise(v);
    v.editWatch(v.store.watchStatus()[0]);
    await tick();
    expect(audit(v.shadowRoot)).toEqual([]);
  });
});

describe('esc()', () => {
  it('escapes & < > " and \'', () => {
    expect(esc(`<a href="x" title='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  });
});
