// @vitest-environment happy-dom
/**
 * util: the own text-field context menu (Cut, Copy, Paste, Select all), which fields count as text fields,
 * plain-language errors that pass through, and keeping the focus across a re-render (focusKey / rewrite).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText, download, focusKey, isTextField, plainError, rewrite, textFieldMenu } from '../src/util';

const clip = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
function setClipboard(value: unknown) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => value });
}
afterEach(() => {
  if (clip) Object.defineProperty(navigator, 'clipboard', clip);
  else delete (navigator as unknown as Record<string, unknown>).clipboard;
  document.body.innerHTML = '';
});

function field(value: string, s: number, e: number, tag: 'input' | 'textarea' = 'input') {
  const el = document.createElement(tag) as HTMLInputElement | HTMLTextAreaElement;
  el.value = value;
  document.body.appendChild(el);
  el.setSelectionRange(s, e);
  const inputs: string[] = [];
  el.addEventListener('input', () => inputs.push(el.value));
  return { el, inputs };
}
const byLabel = (items: ReturnType<typeof textFieldMenu>, label: string) => items.find((x) => x.label === label)!;
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('isTextField', () => {
  it('accepts text-like inputs and textareas only', () => {
    const input = (type: string) => { const i = document.createElement('input'); i.type = type; return i; };
    expect(['text', 'search', 'url', 'email', 'tel', 'password', 'number'].every((t) => isTextField(input(t)))).toBe(true);
    expect(isTextField(document.createElement('textarea'))).toBe(true);
    expect(isTextField(input('checkbox'))).toBe(false);
    expect(isTextField(input('color'))).toBe(false);
    expect(isTextField(document.createElement('div'))).toBe(false);
    expect(isTextField(null)).toBe(false);
  });
});

describe('textFieldMenu', () => {
  it('offers Cut, Copy, Paste, Select all with their keys', () => {
    setClipboard({ readText: () => Promise.resolve('') });
    const { el } = field('hello world', 0, 5);
    const items = textFieldMenu(el, vi.fn(), vi.fn());
    expect(items.map((x) => [x.label, x.hint, !!x.disabled])).toEqual([
      ['Cut', 'Ctrl+X', false], ['Copy', 'Ctrl+C', false], ['Paste', 'Ctrl+V', false], ['Select all', 'Ctrl+A', false],
    ]);
  });

  it('Cut copies the selection, removes it and fires input like typing', () => {
    const { el, inputs } = field('hello world', 0, 6);
    const copy = vi.fn();
    byLabel(textFieldMenu(el, copy, vi.fn()), 'Cut').action!();
    expect(copy).toHaveBeenCalledWith('hello ');
    expect(el.value).toBe('world');
    expect(inputs).toEqual(['world']);
    expect(document.activeElement).toBe(el);
  });

  it('Copy copies the selection and keeps it selected', () => {
    const { el, inputs } = field('hello world', 6, 11);
    const copy = vi.fn();
    byLabel(textFieldMenu(el, copy, vi.fn()), 'Copy').action!();
    expect(copy).toHaveBeenCalledWith('world');
    expect([el.selectionStart, el.selectionEnd]).toEqual([6, 11]);
    expect(el.value).toBe('hello world');
    expect(inputs).toEqual([]);
  });

  it('Paste replaces the selection with the clipboard text', async () => {
    setClipboard({ readText: () => Promise.resolve('there') });
    const { el, inputs } = field('hello world', 6, 11, 'textarea');
    byLabel(textFieldMenu(el, vi.fn(), vi.fn()), 'Paste').action!();
    await flush();
    expect(el.value).toBe('hello there');
    expect(inputs).toEqual(['hello there']);
  });

  it('when reading the clipboard is refused, Paste says how to paste instead and restores the selection', async () => {
    setClipboard({ readText: () => Promise.reject(new Error('denied')) });
    const { el } = field('hello world', 0, 5);
    const notice = vi.fn();
    byLabel(textFieldMenu(el, vi.fn(), notice), 'Paste').action!();
    await flush();
    expect(notice).toHaveBeenCalledWith('The browser does not let the page read the clipboard here – paste with Ctrl/⌘ V');
    expect(el.value).toBe('hello world');
    expect([el.selectionStart, el.selectionEnd]).toEqual([0, 5]);
  });

  it('without clipboard access Paste is disabled and its hint names the key', () => {
    setClipboard(undefined);
    const { el } = field('x', 0, 1);
    const paste = byLabel(textFieldMenu(el, vi.fn(), vi.fn()), 'Paste');
    expect(paste.disabled).toBe(true);
    expect(paste.hint).toBe('Ctrl+V (menu blocked here)');
  });

  it('read-only fields allow only Copy and Select all; without a selection Copy and Cut are off', () => {
    setClipboard({ readText: () => Promise.resolve('') });
    const { el } = field('abc', 1, 1);
    el.readOnly = true;
    const items = textFieldMenu(el, vi.fn(), vi.fn());
    expect(items.map((x) => !!x.disabled)).toEqual([true, true, true, false]);
    const empty = field('', 0, 0).el;
    expect(byLabel(textFieldMenu(empty, vi.fn(), vi.fn()), 'Select all').disabled).toBe(true);
  });

  it('Select all selects the whole text', () => {
    const { el } = field('hello', 2, 3);
    byLabel(textFieldMenu(el, vi.fn(), vi.fn()), 'Select all').action!();
    expect([el.selectionStart, el.selectionEnd]).toEqual([0, 5]);
  });

  it('fields without a selection API (number inputs) work on the whole value', () => {
    const el = document.createElement('input');
    el.value = '1234';
    document.body.appendChild(el);
    Object.defineProperty(el, 'selectionStart', { get: () => { throw new Error('no selection'); } });
    el.setRangeText = () => { throw new Error('no range text'); };
    el.setSelectionRange = () => { throw new Error('no range'); };
    const copy = vi.fn();
    const items = textFieldMenu(el, copy, vi.fn());
    byLabel(items, 'Copy').action!();
    expect(copy).toHaveBeenLastCalledWith('1234');
    byLabel(items, 'Cut').action!();
    expect(el.value).toBe('');
  });
});

describe('plainError', () => {
  it('passes messages it does not know through', () => {
    expect(plainError('Something else went wrong')).toBe('Something else went wrong');
  });
});

describe('focusKey and rewrite', () => {
  it('names an element by its data attributes and those of its list item', () => {
    const host = document.createElement('div');
    host.innerHTML = '<ul><li data-i="3" data-name="ab"><button data-act="x">x</button></li></ul><button data-k="y">y</button>';
    const inner = host.querySelector<HTMLElement>('[data-act]')!;
    const key = focusKey(inner, host);
    expect(key).toMatch(/^li\[data-i=.*\]\[data-name=.*\] button\[data-act="x"\]$/);
    expect(host.querySelector(key)).toBe(inner); // values are CSS-escaped (a leading digit becomes \\33 ) and still match
    expect(focusKey(host.querySelector<HTMLElement>('[data-k]')!, host)).toBe('button[data-k="y"]');
    const li = host.querySelector('li')!;
    expect(focusKey(li, host)).not.toContain(' '.repeat(2));
    expect(host.querySelector(focusKey(li, host))).toBe(li);
  });

  it('rewrite keeps the focus on the equivalent element after re-rendering', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.innerHTML = '<ul><li data-i="1"><button data-a="go">1</button></li><li data-i="2"><button data-a="go">2</button></li></ul>';
    host.querySelector<HTMLElement>('li[data-i="2"] button')!.focus();
    rewrite(host, '<ul><li data-i="2"><button data-a="go">two</button></li><li data-i="1"><button data-a="go">one</button></li></ul>');
    expect(document.activeElement?.textContent).toBe('two');
  });

  it('rewrite leaves the focus alone when it is outside the container', () => {
    const outside = document.createElement('input');
    const host = document.createElement('div');
    document.body.append(outside, host);
    outside.focus();
    rewrite(host, '<button data-a="x">x</button>');
    expect(document.activeElement).toBe(outside);
    expect(host.innerHTML).toBe('<button data-a="x">x</button>');
  });
});

describe('copyText', () => {
  it('uses the async clipboard when it is there', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    setClipboard({ writeText });
    expect(await copyText('abc', document.body)).toBe(true);
    expect(writeText).toHaveBeenCalledWith('abc');
  });

  it('falls back to a hidden textarea and execCommand, and cleans up', async () => {
    setClipboard({ writeText: () => Promise.reject(new Error('blocked')) });
    const exec = vi.fn((cmd: string) => cmd === 'copy' && document.querySelector('textarea')?.value === 'abc');
    (document as unknown as { execCommand: unknown }).execCommand = exec;
    expect(await copyText('abc', document.body)).toBe(true);
    expect(exec).toHaveBeenCalledWith('copy');
    expect(document.querySelector('textarea')).toBeNull();
    (document as unknown as { execCommand: unknown }).execCommand = () => { throw new Error('unsupported'); };
    expect(await copyText('abc', document.body)).toBe(false);
    expect(document.querySelector('textarea')).toBeNull();
    delete (document as unknown as { execCommand?: unknown }).execCommand;
  });
});

describe('download', () => {
  it('clicks a temporary link to a blob with the file name and frees the URL later', () => {
    vi.useFakeTimers();
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clicked: { href: string; download: string }[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push({ href: this.href, download: this.download }); });
    try {
      download('log.txt', 'hello', 'text/plain');
      const blob = create.mock.calls[0][0] as Blob;
      expect(blob.type).toBe('text/plain');
      expect(clicked).toEqual([{ href: 'blob:x', download: 'log.txt' }]);
      expect(document.querySelector('a')).toBeNull();
      expect(revoke).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      expect(revoke).toHaveBeenCalledWith('blob:x');
    } finally {
      create.mockRestore(); revoke.mockRestore(); click.mockRestore(); vi.useRealTimers();
    }
  });
});
