// @vitest-environment happy-dom
// Second round of host feedback on 1.2.0 (G1–G5) and “Clear lines before this” in the line menu.
import { describe, expect, it } from 'vitest';
import { LOG, el, key, labels, menu, rightClick, row, sr, tick, toast, type, viewer } from './cov-viewer-helpers';

const LINES = [
  { seq: 1, text: '2026-01-01T00:00:00Z INFO one' },
  { seq: 2, text: '2026-01-01T00:00:01Z ERROR two' },
  { seq: 3, text: '2026-01-01T00:00:02Z INFO three' },
];
const FMT = { formats: [{ id: 't', patterns: ['^(?<time>\\S+) (?<level>\\w+) (?<msg>.*)$'] }] };

describe('Clear lines before this (line menu)', () => {
  it('is in the line menu next to Clear log, removes the older lines and can be undone', async () => {
    const v = await viewer();
    const n = v.store.entries.length;
    rightClick(row(v, 3));
    const ls = labels(v);
    expect(ls).toContain('Clear 3 lines before this');
    expect(ls.indexOf('Clear 3 lines before this')).toBe(ls.findIndex((l) => l.startsWith('Clear log')) - 1);
    // not hidden under More ▸ any more
    menu(v, row(v, 3), 'Clear 3 lines before this');
    await tick();
    expect(v.store.entries).toHaveLength(n - 3);
    expect(toast(v)).toMatch(/Undo/);
    sr(v).querySelector<HTMLElement>('[data-k="toast"] button')?.click();
    await tick();
    expect(v.store.entries).toHaveLength(n);
  });

  it('is disabled on the first line', async () => {
    const v = await viewer();
    rightClick(row(v, 0));
    const b = [...el(v, 'ctx').querySelectorAll<HTMLButtonElement>('.mi')].find((x) => x.textContent?.includes('Clear lines before this'));
    expect(b?.disabled).toBe(true);
  });

  it('works on a live stream and keeps the lines that come afterwards', async () => {
    const v = await viewer([], FMT);
    v.appendLines(LINES);
    await v.whenIdle();
    menu(v, row(v, 2), 'Clear 2 lines before this');
    v.appendLines([{ seq: 4, text: '2026-01-01T00:00:03Z INFO four' }]);
    await tick();
    expect(v.store.entries.map((e: any) => e.fields.msg)).toEqual(['three', 'four']);
  });
});

describe('G2 – longLines in the configuration', () => {
  it('sets how long lines start out; the user’s choice is kept and wins, also over a later config', async () => {
    const v = await viewer(LOG, { ...FMT, longLines: 'scroll' });
    expect(v.hscroll).toBe(true);
    expect(v.getState().hscroll).toBeUndefined();
    v.setLongLines('cut');
    expect(v.hscroll).toBe(false);
    expect(v.getState().longLines).toBe('cut');
    const st = v.getState();
    const w = await viewer(LOG, { ...FMT, longLines: 'wrap' });
    w.setState(st);
    expect(w.wrap).toBe(false);
    expect(w.hscroll).toBe(false);
    w.setConfig({ ...FMT, longLines: 'scroll' });
    expect(w.hscroll).toBe(false);
  });

  it('an old state without a choice follows the configuration; wrap/hscroll in old states still count', async () => {
    const v = await viewer(LOG, { ...FMT, longLines: 'wrap' });
    v.setState({ v: 1 } as any);
    expect(v.wrap).toBe(true);
    v.setState({ v: 1, hscroll: true } as any);
    expect(v.hscroll).toBe(true);
    expect(v.wrap).toBe(false);
  });
});

describe('G3 – no pause on a source that sends nothing', () => {
  it('closed / error: no pause glyph, the title is the state and detail only, clicking and P only explain', async () => {
    const v = await viewer([], FMT);
    v.setSourceStatus('open', 'COM3');
    v.appendLines([LINES[0]]);
    await tick();
    const pill = el(v, 'liveBtn');
    expect(pill.querySelector('.lv-act')).not.toBeNull();
    expect(pill.title).toMatch(/pause/);
    v.setSourceStatus('closed', 'port closed');
    expect(pill.querySelector('.lv-act')).toBeNull();
    expect(pill.title).toBe('Stopped – port closed');
    expect(pill.getAttribute('aria-disabled')).toBe('true');
    pill.click();
    expect(v.isPaused).toBe(false);
    expect(toast(v)).toMatch(/nothing to pause/);
    key(v, 'p');
    expect(v.isPaused).toBe(false);
    v.setSourceStatus('error', 'port lost');
    expect(pill.title).toBe('Connection error – port lost');
    v.setSourceStatus('open', 'COM3');
    expect(pill.querySelector('.lv-act')).not.toBeNull();
    expect(pill.hasAttribute('aria-disabled')).toBe(false);
    pill.click();
    expect(v.isPaused).toBe(true);
    // paused, then the source stops: resuming the held-back lines still works
    v.setSourceStatus('closed');
    pill.click();
    expect(v.isPaused).toBe(false);
  });
});

describe('G5 – stable hook for free-text matches', () => {
  it('rows matching the free text carry part="row match" and data-match', async () => {
    const v = await viewer();
    type(v, 'peer');
    await tick();
    const rows = [...sr(v).querySelectorAll<HTMLElement>('[part~="row"]')];
    const matched = rows.filter((r) => r.matches('[part~="match"]'));
    expect(matched.length).toBeGreaterThan(0);
    expect(matched.every((r) => r.hasAttribute('data-match') && /peer/.test(r.textContent ?? ''))).toBe(true);
    expect(rows.filter((r) => !r.matches('[part~="match"]')).every((r) => !r.hasAttribute('data-match'))).toBe(true);
    type(v, '');
    await tick();
    expect(sr(v).querySelector('[part~="match"]')).toBeNull();
  });
});
