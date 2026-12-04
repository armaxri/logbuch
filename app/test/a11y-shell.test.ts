// @vitest-environment happy-dom
/**
 * Accessibility of the web app shell (app/index.html, app/src/main.ts, app/app.css): landmarks, the bar menus
 * (menu button pattern), the native <dialog>, status messages and narrow layouts.
 * Tests named `A11Y-BUG: …` document a known defect (see the a11y audit report) and are expected to fail until fixed.
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

// happy-dom replaces URL, so files are read relative to the repository root (vitest runs there)
const read = (p: string) => readFileSync(`${process.cwd()}/app/${p}`, 'utf8');
const html = read('index.html');
const css = read('app.css');
const mainSrc = read('src/main.ts');
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const key = (t: EventTarget | null, k: string, o: KeyboardEventInit = {}) => t!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;

beforeAll(async () => {
  document.documentElement.lang = /<html lang="(\w+)"/.exec(html)?.[1] ?? '';
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1].replace(/<script[\s\S]*?<\/script>/g, '');
  await import('@logbuch/web');
  await import('../src/main');
  await tick(100);
});

describe('page structure', () => {
  it('declares its language', () => { expect(html).toMatch(/<html lang="en">/); });
  it('has a descriptive <title>', () => { expect(/<title>([^<]+)<\/title>/.exec(html)![1]).toMatch(/Logbuch/); });
  it('allows zoom (no user-scalable=no / maximum-scale)', () => { expect(html).not.toMatch(/user-scalable\s*=\s*no|maximum-scale/); });
  it('has header and main landmarks and one h1 on the start page', () => {
    expect($('header')).toBeTruthy();
    expect($('main')).toBeTruthy();
    expect(document.querySelectorAll('h1').length).toBe(1);
  });
  it('the start section is labelled by its heading', () => {
    expect($('#start').getAttribute('aria-labelledby')).toBe('startTitle');
    expect($('#startTitle').textContent).toBeTruthy();
  });
  it('the start cards are real buttons with a text name; their emoji icons are aria-hidden', () => {
    for (const id of ['startOpen', 'startPaste', 'startUrl', 'startStream']) {
      const b = $(`#${id}`);
      expect(b.localName).toBe('button');
      expect(b.querySelector('b')!.textContent!.trim().length).toBeGreaterThan(3);
      expect(b.querySelector('.ic')!.getAttribute('aria-hidden')).toBe('true');
    }
  });
  it('the anchor emoji in the brand button is aria-hidden', () => {
    expect($('#home span').getAttribute('aria-hidden')).toBe('true');
  });
  it('the drop overlay is aria-hidden (purely visual)', () => {
    expect($('.dropzone').getAttribute('aria-hidden')).toBe('true');
  });
  it('the status text is a role=status live region', () => {
    expect($('#status').getAttribute('role')).toBe('status');
  });
  it('“Forget” buttons of recent logs get an aria-label with the log name', () => {
    expect(mainSrc).toMatch(/class="x"[^>]*aria-label="Forget \$\{esc\(r\.title\)\}"/);
  });
  it('the follow checkbox is labelled by its wrapping label', () => {
    expect($('#follow').closest('label')!.textContent).toMatch(/Follow file/);
  });
});

describe('bar menus (menu button pattern)', () => {
  for (const [id, first] of [['openBtn', 'Open files'], ['configBtn', 'Edit configuration']] as const) {
    it(`${id}: aria-haspopup=menu and aria-expanded toggles`, async () => {
      const b = $(`#${id}`);
      expect(b.getAttribute('aria-haspopup')).toBe('menu');
      expect(b.getAttribute('aria-expanded')).toBe('false');
      b.focus(); b.click(); await tick();
      expect(b.getAttribute('aria-expanded')).toBe('true');
      expect($('#menu').hidden).toBe(false);
      expect(document.activeElement!.textContent).toContain(first);
      key(document.activeElement, 'Escape'); await tick();
      expect($('#menu').hidden).toBe(true);
      expect(b.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(b);
    });
  }

  it('items are role=menuitem inside role=menu; separators are role=separator', async () => {
    $('#openBtn').click(); await tick();
    const m = $('#menu');
    expect(m.getAttribute('role')).toBe('menu');
    for (const b of m.querySelectorAll('button')) expect(b.getAttribute('role')).toBe('menuitem');
    expect(m.querySelector('.sep')!.getAttribute('role')).toBe('separator');
    key(document.activeElement, 'Escape'); await tick();
  });

  it('ArrowDown / ArrowUp move through the items and wrap', async () => {
    $('#openBtn').click(); await tick();
    const items = [...$('#menu').querySelectorAll<HTMLElement>('button')];
    key(document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    key(document.activeElement, 'ArrowUp'); key(document.activeElement, 'ArrowUp');
    expect(document.activeElement).toBe(items[items.length - 1]);
    key(document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(items[0]);
    key(document.activeElement, 'Escape'); await tick();
  });

  it('clicking the button again closes the menu', async () => {
    $('#configBtn').click(); await tick();
    $('#configBtn').click(); await tick();
    expect($('#menu').hidden).toBe(true);
  });

  it('A11Y-BUG: the open menu is labelled by its button (aria-labelledby)', async () => {
    $('#openBtn').click(); await tick();
    try { expect($('#menu').getAttribute('aria-labelledby') ?? $('#menu').getAttribute('aria-label')).toBeTruthy(); }
    finally { key(document.activeElement, 'Escape'); await tick(); }
  });

  it('A11Y-BUG: Home / End move to the first / last item', async () => {
    $('#openBtn').click(); await tick();
    const items = [...$('#menu').querySelectorAll<HTMLElement>('button')];
    try { key(document.activeElement, 'End'); expect(document.activeElement).toBe(items[items.length - 1]); }
    finally { key(document.activeElement, 'Escape'); await tick(); }
  });

  it('A11Y-BUG: Tab (focus leaving the menu) closes it', async () => {
    $('#openBtn').click(); await tick();
    key(document.activeElement, 'Tab');
    $('#shareBtn').focus();
    $('#shareBtn').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await tick();
    const open = !$('#menu').hidden;
    if (open) { $('#openBtn').click(); await tick(); }
    expect(open).toBe(false);
  });
});

describe('dialogs', () => {
  it('uses a native modal <dialog> labelled by its title', () => {
    expect($('#dlg').localName).toBe('dialog');
    expect($('#dlg').getAttribute('aria-labelledby')).toBe('dlgTitle');
    expect(mainSrc).toMatch(/dlg\.showModal\(\)/);
  });

  it('“Open from URL” asks with a labelled field that gets the focus', async () => {
    $('#startUrl').click(); await tick(80);
    const field = $<HTMLInputElement>('#dlgField');
    expect(field).toBeTruthy();
    expect($('label[for="dlgField"]').textContent).toMatch(/Address/);
    expect($('#dlgTitle').textContent).toMatch(/URL/);
    expect(document.activeElement).toBe(field);
    $<HTMLDialogElement>('#dlg').close();
    await tick();
  });
});

describe('styles', () => {
  it('has a visible :focus-visible outline', () => { expect(css).toMatch(/:focus-visible\s*\{\s*outline:\s*2px solid/); });
  it('menu items show focus with a background change', () => { expect(css).toMatch(/\.menu button:focus-visible[^{]*\{[^}]*background/); });

  it('A11Y-BUG: the role=status text is not hidden with display:none on narrow screens (announcements would be lost)', () => {
    const narrow = /@media \(max-width: 760px\)\s*\{([^}]*)\}/.exec(css)![1];
    expect(narrow).not.toMatch(/\.bar \.status/);
  });

  it('A11Y-BUG: the bar reflows at 320 CSS px (wraps or moves buttons into a menu) instead of clipping “Configuration”', () => {
    const bar = /\.bar\s*\{([^}]*)\}/.exec(css)![1];
    const wraps = /flex-wrap:\s*wrap/.test(bar) || /@media \(max-width: (3|4)\d\dpx\)[^{]*\{[^}]*(#shareBtn|#configBtn)/.test(css);
    expect(wraps).toBe(true);
  });
});
