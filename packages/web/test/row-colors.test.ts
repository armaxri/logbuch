// @vitest-environment happy-dom
// Row tints from `highlights`: they never hide the (multi-)selection, name their rule, and can be switched off.
import { describe, expect, it } from 'vitest';
import { row, sr, tick, viewer, type V } from './cov-viewer-helpers';

const LINES = [
  '2026-01-01T00:00:00Z INFO start',
  '2026-01-01T00:00:01Z ERROR boom',
  '2026-01-01T00:00:02Z ERROR again',
  '2026-01-01T00:00:03Z INFO fine',
];
const CONFIG = {
  formats: [{ id: 't', patterns: ['^(?<time>\\S+) (?<level>\\w+) (?<msg>.*)$'] }],
  highlights: [{ field: 'level', regex: '^ERROR$', background: 'rgba(255,107,107,.08)' }],
};
const CONFIG2 = {
  formats: CONFIG.formats,
  highlights: [{ field: 'level', regex: '^ERROR$', background: 'rgba(255,107,107,.08)' }, { field: 'msg', regex: 'quota', background: 'rgba(245,165,36,.09)' }],
};
const LINES2 = [
  '2026-01-01T00:00:00Z INFO start',
  '2026-01-01T00:00:01Z ERROR boom',
  '2026-01-01T00:00:02Z ERROR quota exceeded',
  '2026-01-01T00:00:03Z INFO quota at 87%',
];
const rowMenu = (v: V) => v.viewMenu().find((m: any) => m.label === 'Row colours').submenu;
const css = (v: V) => [...(sr(v).adoptedStyleSheets ?? [])].flatMap((s) => [...s.cssRules].map((r) => r.cssText)).join('\n') + [...sr(v).querySelectorAll('style')].map((s) => s.textContent).join('\n');

describe('row colours from highlights', () => {
  it('the tint is a CSS variable, so the selection classes win over it; marked rows get the full selection colour', async () => {
    const v = await viewer(LINES, CONFIG);
    const r = row(v, 1);
    expect(r.style.cssText).toContain('--lb-rowbg');
    expect(r.style.cssText).not.toMatch(/(^|;)\s*background:/);
    expect(css(v)).toMatch(/\.row\.multi\s*\{[^}]*background:\s*var\(--lb-sel\)\s*!important/);
    v.clickSelect(1, { shiftKey: false } as MouseEvent);
    v.clickSelect(2, { shiftKey: true } as MouseEvent);
    v.renderRows();
    expect(row(v, 1).classList.contains('multi') || row(v, 1).classList.contains('sel')).toBe(true);
    expect(row(v, 2).classList.contains('multi') || row(v, 2).classList.contains('sel')).toBe(true);
  });

  it('an unnamed rule puts no tooltip and no pattern on its rows; a named one shows its name, never the regex', async () => {
    const v = await viewer(LINES, CONFIG);
    expect(row(v, 1).style.cssText).toContain('--lb-rowbg');
    expect(row(v, 1).getAttribute('title')).toBeNull();
    expect(row(v, 1).getAttribute('aria-description') ?? '').not.toContain('ERROR');
    const w = await viewer(LINES, { ...CONFIG, highlights: [{ ...CONFIG.highlights[0], name: 'Watchdog resets' }] });
    expect(row(w, 1).getAttribute('title')).toBe('Row colour: Watchdog resets');
    expect(row(w, 1).getAttribute('aria-description')).toContain('row colour: Watchdog resets');
    expect(row(w, 1).getAttribute('title')).not.toContain('^ERROR$');
    expect(row(w, 0).getAttribute('title')).toBeNull();
  });

  it('View ▾ › Colour rows: the master switch turns the tints off, and the state remembers it', async () => {
    const v = await viewer(LINES, CONFIG);
    const sub = rowMenu(v);
    const master = sub.find((m: any) => m.label === 'Colour rows');
    expect(master.checked).toBe(true);
    master.action();
    expect(row(v, 1).style.cssText).not.toContain('--lb-rowbg');
    expect(row(v, 1).getAttribute('title')).toBeNull();
    expect(v.getState().rowColors).toBe(false);
    expect(v.viewMenu().find((m: any) => m.label === 'Row colours').hint).toBe('off');
    v.setState({ ...v.getState(), rowColors: undefined });
    v.renderRows();
    expect(row(v, 1).style.cssText).toContain('--lb-rowbg');
  });

  it('lists every rule with its colour at full strength and the lines it colours; rules switch off one by one', async () => {
    const v = await viewer(LINES2, CONFIG2);
    const rules = () => rowMenu(v).filter((m: any) => /matches/.test(m.label ?? ''));
    expect(rules().map((m: any) => [m.label, m.swatch, m.hint, m.checked])).toEqual([
      ['level matches /^ERROR$/', 'rgb(255, 107, 107)', '2 lines', true],
      ['msg matches /quota/', 'rgb(245, 165, 36)', '1 line', true],
    ]);
    expect(v.viewMenu().find((m: any) => m.label === 'Row colours').hint).toBe('all 2');
    // the ERROR rule off: the error line about the quota now gets the quota colour, the other error none
    rules()[0].action();
    expect(row(v, 1).style.cssText).not.toContain('--lb-rowbg');
    expect(row(v, 2).style.cssText).toContain('rgba(245,165,36');
    expect(rules().map((m: any) => [m.hint, m.checked])).toEqual([['0 lines', false], ['2 lines', true]]);
    expect(v.viewMenu().find((m: any) => m.label === 'Row colours').hint).toBe('1 of 2');
    expect(v.getState().hiddenHighlights).toEqual(['level=^ERROR$']);
    rules()[0].action();
    expect(v.getState().hiddenHighlights).toBeUndefined();
    expect(row(v, 2).style.cssText).toContain('rgba(255,107,107');
  });

  it('without rules the submenu says so and nothing can be switched', async () => {
    const v = await viewer(LINES, { formats: CONFIG.formats, highlights: [] });
    const sub = rowMenu(v);
    expect(sub.find((m: any) => m.label === 'Colour rows').disabled).toBe(true);
    expect(sub.some((m: any) => m.heading === 'No row colour rules yet')).toBe(true);
    expect(sub.some((m: any) => m.label === 'New rule…')).toBe(true);
  });
});

describe('your own row colour rules', () => {
  const dlg = (v: V, k: string) => v.shadowRoot.querySelector(`.dialog [data-f="${k}"]`) as HTMLInputElement;
  const fill = (v: V, values: Record<string, string>) => {
    for (const [k, val] of Object.entries(values)) { const el = dlg(v, k); el.value = val; el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input')); }
  };
  const save = (v: V) => (v.shadowRoot.querySelector('.dialog [data-save]') as HTMLElement).click();

  it('New rule… adds a rule that is tried before the configuration\'s, kept in the state and listed in the menu', async () => {
    const v = await viewer(LINES2, CONFIG2);
    rowMenu(v).find((m: any) => m.label === 'New rule…').action();
    fill(v, { name: 'boom', regex: 'BOOM' });
    expect(dlg(v, 'test').textContent).toBe('Matches 1 of 4 lines.'); // ignore case is on by default
    (v.shadowRoot.querySelector('.dialog .swb[data-color="#5aa9ff"]') as HTMLElement).click();
    save(v);
    expect(v.shadowRoot.querySelector('.dialog')).toBeNull();
    // the error line "boom" is now blue: own rules win over the configuration's ERROR rule
    expect(row(v, 1).style.cssText).toContain('#5aa9ff33');
    expect(row(v, 1).getAttribute('title')).toBe('Row colour: boom');
    expect(v.getState().highlights).toEqual([{ name: 'boom', regex: 'BOOM', flags: 'i', background: '#5aa9ff33' }]);
    const sub = rowMenu(v);
    expect(sub.map((m: any) => m.heading).filter(Boolean)).toEqual(['Your rules – tried first', 'From the configuration']);
    expect(sub.find((m: any) => m.label === 'boom')).toMatchObject({ swatch: '#5aa9ff', hint: '1 line', checked: true });
    expect(sub.find((m: any) => m.label === 'level matches /^ERROR$/').hint).toBe('1 line');
    // it survives a state round trip
    const w = await viewer(LINES2, CONFIG2);
    w.setState(v.getState()); w.renderRows();
    expect(row(w, 1).style.cssText).toContain('#5aa9ff33');
  });

  it('a rule on a field; editing renames it and keeps it switched off; Remove deletes it', async () => {
    const v = await viewer(LINES2, CONFIG2);
    v.editHighlight();
    fill(v, { name: 'infos', field: 'level', regex: '^INFO$' });
    save(v);
    expect(row(v, 0).style.cssText).toContain('--lb-rowbg');
    rowMenu(v).find((m: any) => m.label === 'infos').action(); // switched off
    expect(row(v, 0).style.cssText).not.toContain('--lb-rowbg');
    rowMenu(v).find((m: any) => m.label === 'Edit your rules').submenu[0].action();
    expect(dlg(v, 'name').value).toBe('infos');
    expect((v.shadowRoot.querySelector('.dialog [data-f="field"]') as HTMLSelectElement).value).toBe('level');
    fill(v, { name: 'info lines' });
    save(v);
    expect(v.getState().hiddenHighlights).toEqual(['own:info lines']);
    rowMenu(v).find((m: any) => m.label === 'Edit your rules').submenu[0].action();
    (v.shadowRoot.querySelector('.dialog [data-hl-remove]') as HTMLElement).click();
    expect(v.getState().highlights).toBeUndefined();
    expect(v.getState().hiddenHighlights).toBeUndefined();
  });

  it('a name is required and unique, the pattern must be valid', async () => {
    const v = await viewer(LINES2, CONFIG2);
    v.editHighlight();
    fill(v, { regex: 'x' }); save(v);
    expect(dlg(v, 'test').textContent).toBe('Give the rule a name.');
    fill(v, { name: 'a', regex: '(' }); save(v);
    expect(v.shadowRoot.querySelector('.dialog')).not.toBeNull();
    fill(v, { regex: 'start' }); save(v);
    v.editHighlight();
    fill(v, { name: 'a', regex: 'boom' }); save(v);
    expect(dlg(v, 'test').textContent).toBe('You already have a rule called “a”.');
  });

  it('the value menu offers a rule for that value, prefilled', async () => {
    const v = await viewer(LINES2, CONFIG2);
    const cell = row(v, 0).querySelector('[data-field="level"]') ?? row(v, 0).querySelector('[role="gridcell"]');
    cell!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, button: 2, clientX: 5, clientY: 5 }));
    const more = [...v.shadowRoot.querySelectorAll('.mi')].find((b: Element) => /More for this value/.test(b.textContent ?? '')) as HTMLElement | undefined;
    more?.click();
    const item = [...v.shadowRoot.querySelectorAll('.mi')].find((b: Element) => b.textContent?.includes('Colour rows with this value (rule)…')) as HTMLElement;
    expect(item).toBeTruthy();
    item.click();
    expect(dlg(v, 'regex').value).toMatch(/^\^.+\$$/);
    expect(dlg(v, 'test').textContent).toMatch(/^Matches [1-9]/);
  });

  it('Save to configuration sends the rule as a highlights item', async () => {
    const v = await viewer(LINES2, CONFIG2, { 'config-save': 'logbuch.config.json' });
    const got: any[] = [];
    v.addEventListener('logbuch:save-config', (e: CustomEvent) => got.push(e.detail));
    v.editHighlight();
    fill(v, { name: 'q', field: 'msg', regex: 'quota' });
    (v.shadowRoot.querySelector('.dialog [data-then="config"]') as HTMLElement).click();
    await tick(80);
    expect(got).toEqual([{ kind: 'highlights', item: { name: 'q', field: 'msg', regex: 'quota', flags: 'i', background: expect.stringMatching(/^#[0-9a-f]{6}33$/) } }]);
  });

  it('a field rule matches the value as shown too (mapped names), in the table and in the dialog count', async () => {
    const cfg = { ...CONFIG2, mappings: { '*': { level: { mode: 'append', values: { ERROR: 'kaputt' } } } } };
    const v = await viewer(LINES2, cfg);
    v.editHighlight();
    fill(v, { name: 'k', field: 'level', regex: 'kaputt' });
    expect(dlg(v, 'test').textContent).toBe('Matches 2 of 4 lines.');
    save(v);
    expect(row(v, 1).getAttribute('title')).toBe('Row colour: k');
  });
});
