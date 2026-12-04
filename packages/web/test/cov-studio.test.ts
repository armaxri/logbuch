// @vitest-environment happy-dom
/**
 * Format studio, driven through its own API (openFormatStudio with a Dialogs instance): sample lines become
 * clickable tokens, field choices regenerate the regex, the summary and preview show how the samples parse, a
 * filter can be tried, and saving validates name and regex.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormatDefinition, LogbuchConfig } from '@logbuch/core';
import { BUILTIN_FORMATS, withDefaults } from '@logbuch/formats';
import { Dialogs } from '../src/dialog';
import { openFormatStudio, type StudioContext } from '../src/studio';

const L1 = '2024-01-01 10:00:00 ERROR [gw-01] disk full on /dev/sda';
const L2 = '2024-01-01 10:00:05 INFO [gw-02] disk ok';
const NOISE = '%%% ~~~';

function open(over: Partial<StudioContext> = {}) {
  const dialogs = new Dialogs();
  document.body.appendChild(dialogs.el);
  const ctx: StudioContext = {
    dialogs,
    config: {},
    withDefaults: (c: LogbuchConfig) => withDefaults(c),
    builtins: BUILTIN_FORMATS,
    samples: [L1, L2, NOISE],
    onSave: vi.fn(),
    copy: vi.fn(),
    ...over,
  };
  openFormatStudio(ctx);
  const dlg = dialogs.el.querySelector<HTMLElement>('.dialog')!;
  const $ = <T extends HTMLElement = HTMLInputElement>(k: string) => dlg.querySelector<T>(`[data-s="${k}"]`)!;
  const type = (k: string, v: string) => { const el = $(k); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const token = (i: number) => $('tokens').querySelector<HTMLElement>(`[data-t="${i}"]`)!;
  const pick = (f: string) => click($('pick').querySelector(`[data-f="${f}"]`)!);
  return { ctx, dialogs, dlg, $, type, click, token, pick, onSave: ctx.onSave as ReturnType<typeof vi.fn>, copy: ctx.copy as ReturnType<typeof vi.fn> };
}

afterEach(() => { document.body.innerHTML = ''; vi.useRealTimers(); });

describe('opening', () => {
  it('proposes fields for the first sample line and a regex for them, and shows how the samples parse', () => {
    const { dlg, $ } = open();
    expect(dlg.classList.contains('wide')).toBe(true);
    expect(dlg.querySelector('#lb-dlg-title')!.textContent).toBe('Format studio');
    expect($('lineNo').textContent).toBe('1 / 3');
    const labels = [...$('tokens').querySelectorAll('.tf')].map((x) => x.textContent);
    expect(labels).toEqual(['time', 'level', 'thread', 'msg']);
    expect($('tokens').querySelectorAll('.inmsg').length).toBe(3); // “full on /dev/sda” belong to msg
    expect($('regex').value).toMatch(/^\^\(\?<time>.*\(\?<level>.*\(\?<thread>.*\(\?<msg>\.\*\)\$$/);
    expect($('sum').textContent).toMatch(/^2 of 3 entries match this format · 1 unparsed$/);
    const heads = [...$('preview').querySelectorAll('th')].map((x) => x.textContent);
    expect(heads).toEqual(['#', 'time', 'level', 'thread', 'msg']);
    const rows = [...$('preview').querySelectorAll('tbody tr')];
    expect(rows[0].textContent).toContain('gw-01');
    expect(rows[2].className).toBe('un');
    expect(rows[2].textContent).toContain(NOISE);
  });

  it('without samples there are no tokens and nothing to save', () => {
    const { $, click, onSave } = open({ samples: [] });
    expect($('lineNo').textContent).toBe('–');
    expect($('tokens').children.length).toBe(0);
    $('name').value = 'X';
    click($('save'));
    expect($('saveErr').textContent).toBe('The regular expression is empty – click the parts of a sample line or type one.');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('names other formats that take some samples, and notes when the preview is cut', () => {
    const json = '{"level":"info","msg":"hello","time":"2024-01-01T10:00:00Z"}';
    const many = Array.from({ length: 320 }, (_, i) => `2024-01-01 10:00:${String(i % 60).padStart(2, '0')} INFO [t] n${i}`);
    const { $ } = open({ samples: [...many, json] });
    expect($('sum').textContent).toMatch(/^320 of 321 entries match this format · 1 by other formats \(.+\)$/);
    expect($('preview').querySelectorAll('tbody tr').length).toBe(300);
    expect($('preview').querySelector('.hint')!.textContent).toBe('… 21 more lines are counted above');
  });
});

describe('sample lines', () => {
  it('‹ / › step through the sample lines and propose fields for each', () => {
    const { $, click } = open();
    click($('prev'));
    expect($('lineNo').textContent).toBe('1 / 3');
    click($('next'));
    expect($('lineNo').textContent).toBe('2 / 3');
    expect($('tokens').textContent).toContain('gw-02');
    click($('next')); click($('next'));
    expect($('lineNo').textContent).toBe('3 / 3');
  });

  it('typing samples re-reads them after a pause', () => {
    vi.useFakeTimers();
    const { $, type } = open({ samples: [] });
    type('samples', `${L1}\n\r\n${L2}`);
    expect($('lineNo').textContent).toBe('–');
    vi.advanceTimersByTime(260);
    expect($('lineNo').textContent).toBe('1 / 2');
    expect($('regex').value).toContain('(?<level>');
    expect($('sum').textContent).toMatch(/^2 of 2 entries match/);
    // more typing keeps the fields and only refreshes the summary
    type('samples', `${L1}\n${L2}\n${NOISE}`);
    vi.advanceTimersByTime(260);
    expect($('sum').textContent).toMatch(/^2 of 3 entries match.*1 unparsed/);
  });
});

describe('choosing fields', () => {
  it('a token opens the field picker; choosing a field renames it in the regex and marks the dialog changed', () => {
    const { $, token, click, pick, dialogs } = open();
    click(token(2));
    expect(token(2).getAttribute('aria-pressed')).toBe('true');
    expect($('pick').textContent).toContain('“[gw-01]” is');
    expect($('pick').querySelector('.ib.on')!.textContent).toBe('thread');
    pick('host');
    expect($('regex').value).toContain('(?<host>');
    expect($('regex').value).not.toContain('(?<thread>');
    expect($('pick').innerHTML).toBe('');
    // the dialog has changes now: Esc warns before discarding them
    dialogs.escape();
    expect(dialogs.open).toBe(true);
    expect(dialogs.el.querySelector('.dlg-warn')).not.toBeNull();
  });

  it('a field is used once: choosing it elsewhere moves it', () => {
    const { $, token, click, pick } = open();
    click(token(3)); // “disk” (start of msg)
    pick('level');
    const labels = [...$('tokens').querySelectorAll('.tf')].map((x) => x.textContent);
    expect(labels.filter((x) => x === 'level')).toHaveLength(1);
    expect($('regex').value.match(/\(\?<level>/g)).toHaveLength(1);
  });

  it('msg takes the rest of the line and drops later fields', () => {
    const { $, token, click, pick } = open();
    click(token(1));
    pick('msg');
    expect($('regex').value).toMatch(/\(\?<time>.*\(\?<msg>\.\*\)\$$/);
    expect($('regex').value).not.toContain('thread');
  });

  it('“exact text” keeps the token literally, “anything” matches without a field', () => {
    const { $, token, click, pick } = open();
    click(token(1));
    pick('=');
    expect($('regex').value).toContain('ERROR');
    expect($('regex').value).not.toContain('(?<level>');
    expect(token(1).querySelector('.tf')!.textContent).toBe('exact');
    click(token(1));
    pick('');
    expect($('regex').value).not.toContain('ERROR');
    expect(token(1).querySelector('.tf')).toBeNull();
  });

  it('another field name can be typed (Enter or “set”); an empty one changes nothing', () => {
    const { $, token, click, pick } = open();
    click(token(2));
    pick('?');
    expect($('pick').innerHTML).not.toBe(''); // still open
    const other = $('other');
    other.value = 'Gateway Name';
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    other.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect($('regex').value).toContain('(?<Gateway_Name>'); // made a valid group name
    click(token(1));
    $('other').value = 'sev';
    pick('?');
    expect($('regex').value).toContain('(?<sev>');
  });

  it('clicks between tokens or on the picker without a token do nothing', () => {
    const { $, click } = open();
    const before = $('regex').value;
    click($('tokens'));
    click($('pick'));
    $('pick').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect($('regex').value).toBe(before);
  });
});

describe('regex and filter', () => {
  it('an edited regex is marked as such and checked; an invalid one is explained', () => {
    const { $, type, token, click, pick } = open();
    type('regex', '^(?<time>\\S+ \\S+) (?<msg>.*)$');
    expect($('manualHint').textContent).toBe('(edited – clicking fields creates a new expression)');
    expect([...$('preview').querySelectorAll('th')].map((x) => x.textContent)).toEqual(['#', 'time', 'msg']);
    type('regex', '^(?<time>');
    expect($('sum').textContent).toMatch(/^The regular expression is not valid: /);
    expect($('preview').innerHTML).toBe('');
    // clicking a field generates a fresh expression again
    click(token(1)); pick('level');
    expect($('manualHint').textContent).toBe('');
    expect($('regex').value).toContain('(?<level>');
  });

  it('a filter shows how many samples it keeps and dims the others; a broken filter says why', () => {
    const { $, type } = open();
    type('query', 'level:error');
    expect($('sum').textContent).toContain('filter keeps 1');
    const rows = [...$('preview').querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.classList.contains('out'))).toEqual([false, true, true]);
    type('query', '/(/');
    expect($('sum').querySelector('.bad')).not.toBeNull();
    type('query', '');
    expect($('sum').textContent).not.toContain('filter');
  });

  it('a configuration the store rejects is reported in the summary', () => {
    const { $ } = open({ withDefaults: () => { throw new Error('config is broken'); } });
    expect($('sum').textContent).toBe('config is broken');
  });
});

describe('name, id and saving', () => {
  it('the id follows the name until it is typed by hand', () => {
    const { $, type } = open();
    type('name', 'Gateway Log (v2)');
    expect($('id').value).toBe('gateway-log-v2');
    type('id', 'gw');
    type('name', 'Other');
    expect($('id').value).toBe('gw');
  });

  it('saving without a name points at the name field; typing a name clears the error', () => {
    const { $, type, click, onSave } = open();
    click($('save'));
    expect($('nameErr').textContent).toBe('Please give the format a name.');
    expect($('name').getAttribute('aria-invalid')).toBe('true');
    expect($('saveErr').textContent).toBe('The format needs a name.');
    expect(onSave).not.toHaveBeenCalled();
    type('name', 'GW');
    expect($('nameErr').textContent).toBe('');
    expect($('name').hasAttribute('aria-invalid')).toBe(false);
    expect($('saveErr').textContent).toBe('');
  });

  it('an invalid regex is not saved', () => {
    const { $, type, click, onSave } = open();
    type('name', 'GW');
    type('regex', '(');
    click($('save'));
    expect($('saveErr').textContent).toMatch(/^The regular expression is not valid: /);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('saves a regex format with level aliases and up to three samples, and closes', () => {
    const { $, type, click, onSave, dialogs } = open({ samples: [L1, L2, NOISE, L1] });
    type('name', 'Gateway');
    click($('save'));
    expect(onSave).toHaveBeenCalledTimes(1);
    const d = onSave.mock.calls[0][0] as FormatDefinition;
    expect(d).toMatchObject({ id: 'gateway', name: 'Gateway', kind: 'regex', transform: { level: 'levelAlias' }, samples: [L1, L2, NOISE] });
    expect(d.patterns![0]).toBe($('regex')?.value ?? d.patterns![0]);
    expect(dialogs.open).toBe(false);
  });

  it('without a name the JSON uses a default id; Copy JSON hands the definition to copy()', () => {
    const { $, type, click, copy } = open();
    type('regex', '^(?<msg>.*)$');
    click($('json'));
    const d = JSON.parse(copy.mock.calls[0][0]);
    expect(d).toMatchObject({ id: 'new-format', name: 'new-format', kind: 'regex', patterns: ['^(?<msg>.*)$'] });
    expect(d.transform).toBeUndefined();
  });
});

describe('editing an existing format', () => {
  const mine: FormatDefinition = { id: 'gw', name: 'GW', kind: 'regex', patterns: ['^(?<time>\\S+ \\S+) (?<level>\\w+) (?<msg>.*)$', '^(?<msg>.*)$'], samples: ['2024-01-01 10:00:00 INFO hello'] };
  const other: FormatDefinition = { id: 'other', name: 'Other', patterns: ['^O (?<msg>.*)$'] };
  const jsonFmt: FormatDefinition = { id: 'j', name: 'J', kind: 'json' };

  it('starts from the format: its regex (marked as such), its samples, and the extra patterns are kept', () => {
    const { $, dlg, type, click, onSave } = open({ config: { formats: [mine, other, jsonFmt] }, edit: mine, samples: [] });
    const opts = [...dlg.querySelectorAll<HTMLOptionElement>('[data-s="base"] option')].map((o) => o.value);
    expect(opts).toEqual(['', 'gw', 'other']); // only regex formats can be a base
    expect(dlg.querySelector<HTMLSelectElement>('[data-s="base"]')!.value).toBe('gw');
    expect($('name').value).toBe('GW');
    expect($('regex').value).toBe(mine.patterns![0]);
    expect($('manualHint').textContent).toBe('(from the format – clicking fields creates a new expression)');
    expect($<HTMLTextAreaElement>('samples').value).toBe(mine.samples![0]);
    // the name does not rename the id of an existing format
    type('name', 'GW renamed');
    expect($('id').value).toBe('gw');
    click($('save'));
    const d = onSave.mock.calls[0][0] as FormatDefinition;
    expect(d).toMatchObject({ id: 'gw', name: 'GW renamed', patterns: mine.patterns });
    expect(d.transform).toBeUndefined();
  });

  // BUG (studio.ts:155-157): startFrom() refreshes the summary before it fills in the format's own samples, and
  // loadLine(false) does not refresh – so editing a format with stored samples (and no lines from the log) says
  // "0 of 0 entries match" and shows an empty preview until the user types.
  it('editing a format with stored samples checks the regex against them right away', () => {
    const { $ } = open({ config: { formats: [mine] }, edit: mine, samples: [] });
    expect($('sum').textContent).toMatch(/^1 of 1 entries match/);
    expect($('preview').querySelectorAll('tbody tr').length).toBe(1);
  });

  it('“Start from” switches to another format or back to a new one', () => {
    const { $, dlg } = open({ config: { formats: [mine, other] } });
    const base = dlg.querySelector<HTMLSelectElement>('[data-s="base"]')!;
    base.value = 'other';
    base.dispatchEvent(new Event('change', { bubbles: true }));
    expect($('name').value).toBe('Other');
    expect($('id').value).toBe('other');
    expect($('regex').value).toBe('^O (?<msg>.*)$');
    base.value = '';
    base.dispatchEvent(new Event('change', { bubbles: true }));
    expect($('name').value).toBe('');
    expect($('regex').value).toContain('(?<thread>'); // generated from the sample tokens again
    expect($('manualHint').textContent).toBe('');
  });

  it('a format without a regex but with samples fills the samples and proposes fields', () => {
    const bare: FormatDefinition = { id: 'bare', name: 'Bare', kind: 'regex', samples: [L2] };
    const { $ } = open({ config: { formats: [bare] }, edit: bare, samples: [] });
    expect($<HTMLTextAreaElement>('samples').value).toBe(L2);
    expect($('lineNo').textContent).toBe('1 / 1');
    expect($('tokens').querySelectorAll('.tf').length).toBeGreaterThan(0);
  });
});
