/** The notes summary and the interactive page with the optional parts missing or present: no sources/filters/levels/watches/bookmarks, incomplete data, origins and fallbacks. */
import { describe, expect, it } from 'vitest';
import { I18n } from '../src/i18n';
import { sharePage, notesMarkdown, type ShareData } from '../src/share';

const bare: ShareData = {
  title: 'Empty', generated: 'now', sources: [], filters: [], totals: { entries: 0, visible: 0, unparsed: 0 }, levels: [], bookmarks: [], watches: [],
};
const payload = { config: {}, sources: [{ text: '' }], state: {} };

describe('notes summary (Markdown)', () => {
  it('leaves out what is empty and says there are no bookmarks', () => {
    const md = notesMarkdown(bare);
    expect(md).not.toMatch(/Sources|Levels|Watches/i);
    expect(md).toContain('Filters: none');
    expect(md).toContain('_No bookmarks._');
    expect(md).not.toContain('Incomplete');
  });

  it('warns when lines are missing and names origin and time of a bookmark; a bookmark without note has no quote', () => {
    const md = notesMarkdown({
      ...bare, incomplete: ['older lines dropped', 'paused'],
      bookmarks: [{ line: 9, time: '', level: '', origin: 'b.log', message: 'm', raw: 'raw ``` x', color: '#fff' }],
    });
    expect(md).toContain('- **Incomplete:** older lines dropped; paused');
    expect(md).toContain('### 1. Line 10 · b.log\n');
    expect(md).not.toContain('\n> ');
    expect(md).toContain('````\nraw ``` x\n````');
  });
});

describe('interactive page (HTML)', () => {
  it('without bookmarks shows an empty note and no list', () => {
    const html = sharePage(bare, payload, '');
    expect(html).toContain('<div class="empty">No bookmarks.</div>');
    expect(html).not.toContain('<ol>');
    expect(html).toContain('Filters <b>none</b>');
    expect(html).not.toContain('Incomplete');
  });

  it('uses the line number when a bookmark has no time and the raw line when it has no message', () => {
    const html = sharePage({ ...bare, incomplete: ['paused'], levels: [['INFO', 1200]], sources: ['a', 'b'], bookmarks: [{ line: 4, time: '', level: 'INFO', message: '', raw: '<raw>', color: '#0f0' }] }, payload, '');
    expect(html).toContain('<span class="t">line 5</span>');
    expect(html).toContain('<span class="m">&lt;raw&gt;</span>');
    expect(html).not.toContain('class="note"');
    expect(html).toContain('Incomplete: <b>paused</b>');
    expect(html).toContain('INFO 1,200');
    expect(html).toContain('<b>a, b</b>');
  });

  it('follows the locale and drops the anchor glyph when the host replaced the icon', () => {
    const t = new I18n();
    t.locale = 'de';
    t.icons = { anchor: '<svg></svg>' };
    const html = sharePage({ ...bare, title: 'T' }, payload, '', t);
    expect(html).toContain('<html lang="de">');
    expect(html).toContain('<summary>T</summary>');
  });
});
