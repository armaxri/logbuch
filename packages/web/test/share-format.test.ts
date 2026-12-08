import { describe, expect, it } from 'vitest';
import { sharePage, notesMarkdown, type ShareData } from '../src/share';

const data: ShareData = {
  title: 'Night run',
  generated: '2026-11-13 09:00:00 UTC',
  sources: ['gw-01.log'],
  filters: ['Level ≠ DEBUG'],
  totals: { entries: 10, visible: 8, unparsed: 1 },
  levels: [['INFO', 6], ['ERROR', 2]],
  bookmarks: [
    { line: 4, time: '09:12:31.400', level: 'ERROR', message: 'i2c | nack', raw: 'E x | i2c nack ```', note: 'first nack\nafter reboot', color: '#a855f7' },
  ],
  watches: [{ name: 'nack', count: 3 }],
};

describe('notes summary and interactive page', () => {
  it('writes markdown with a table, notes as quotes and raw lines in safe fences', () => {
    const md = notesMarkdown(data);
    expect(md).toContain('# Night run');
    expect(md).toContain('| 1 | 5 | 09:12:31.400 | ERROR | i2c \\| nack | first nack after reboot |');
    expect(md).toContain('> first nack\n> after reboot');
    expect(md).toContain('````\nE x | i2c nack ```\n````');
  });

  it('embeds bundle and data so that no </script> can end the script early', () => {
    const html = sharePage(data, { config: {}, sources: [{ text: 'a </script><script>alert(1)</script>' }], state: {} }, 'var x = "</script>";');
    expect(html.match(/<\/script>/g)?.length).toBe(3); // bundle, data, init
    const json = html.match(/<script type="application\/json" id="logbuch-page">(.*?)<\/script>/s)![1];
    expect(JSON.parse(json).sources[0].text).toBe('a </script><script>alert(1)</script>');
    expect(html).toContain('data-line="4"');
    expect(html).toContain('first nack');
  });
});
