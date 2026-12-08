// @vitest-environment happy-dom
// "Interactive page to share": the export dialog offers it, and the page reopens with the sender's view.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG, LOG, q, row, tick, viewer, type V } from './cov-viewer-helpers';

afterEach(() => vi.unstubAllGlobals());

const payloadOf = (html: string) => JSON.parse(/<script type="application\/json" id="logbuch-report">([\s\S]*?)<\/script>/.exec(html)![1]);
const bundleStub = () => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => 'console.log("bundle")' })));

describe('interactive page to share', () => {
  it('the export dialog offers it; scope and header options give way to a note', async () => {
    const v = await viewer(LOG, CONFIG, { 'report-bundle': 'https://example.test/logbuch.js' });
    v.showExportDialog('page');
    const kind = q<HTMLSelectElement>(v, '.dialog select[data-x="kind"]');
    expect([...kind.options].map((o) => o.value)).toContain('page');
    expect(kind.value).toBe('page');
    expect(q(v, '.dialog [data-x="scope"]').closest('label')!.hidden).toBe(true);
    expect(q(v, '.dialog [data-x="pagenote"]').hidden).toBe(false);
    expect(q(v, '.dialog [data-x="headrow"]').hidden).toBe(true);
    kind.value = 'raw'; kind.dispatchEvent(new Event('change'));
    expect(q(v, '.dialog [data-x="scope"]').closest('label')!.hidden).toBe(false);
    expect(q(v, '.dialog [data-x="pagenote"]').hidden).toBe(true);
  });

  it('saving from the dialog writes the HTML page with filters, notes and the selected line', async () => {
    const v = await viewer(LOG, CONFIG, { 'report-bundle': 'https://example.test/logbuch.js' });
    bundleStub();
    v.setState({ ...v.getState(), query: 'level:error,warn', bookmarks: [{ line: 3, note: 'first failure' }] });
    await tick();
    v.revealLine(5);
    const got: any[] = [];
    v.addEventListener('logbuch:export', (e: CustomEvent) => got.push(e.detail));
    v.showExportDialog('page');
    const red = v.shadowRoot.querySelector('.dialog [data-red]') as HTMLInputElement | null;
    if (red?.checked) { red.checked = false; red.dispatchEvent(new Event('change')); }
    q(v, '.dialog [data-save]').click();
    await tick();
    expect(got).toHaveLength(1);
    expect(got[0].mime).toBe('text/html');
    const p = payloadOf(got[0].content);
    expect(p.state.query).toBe('level:error,warn');
    expect(p.state.bookmarks).toMatchObject([{ line: 3, note: 'first failure' }]);
    expect(p.focus).toBe(5);
    expect(p.sources.map((s: any) => s.text).join('\n')).toContain('peer reset connection');

    // the recipient's side: what the page's script does with the payload
    const w: V = document.createElement('logbuch-viewer');
    document.body.appendChild(w);
    w.setConfig(p.config);
    w.setState(p.state);
    await w.load(p.sources.map((s: any) => s.text).join('\n'));
    await tick();
    w.revealLine(p.focus);
    await tick();
    expect(w.getState().query).toBe('level:error,warn');
    expect(w.result.view.map((e: any) => e.line)).toEqual([2, 3, 5, 7]);
    expect(w.store.entries.find((e: any) => e.id === w.selected).line).toBe(5);
    expect(w.getState().bookmarks).toMatchObject([{ line: 3, note: 'first failure' }]);
    expect(row(w, 2).classList.contains('sel')).toBe(true);
  });
});
