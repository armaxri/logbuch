#!/usr/bin/env node
/**
 * Accessibility check of the built web component in a real browser – without Playwright or a DOM library.
 *
 *   pnpm build && node scripts/check-a11y.mjs [--chrome /path/to/chrome] [--keep-open]
 *
 * Serves the repository on a free local port, starts Chrome/Chromium headless with the DevTools protocol (Node's
 * built-in WebSocket), opens the example pages and checks inside every shadow root:
 *
 *   - buttons have a name (icon-only buttons such as ✕ an aria-label), form fields a label, images an alt text
 *   - the table is an ARIA grid (rows, gridcells, exactly one row aria-selected after a click)
 *   - menus use menu roles (menuitem / menuitemcheckbox with aria-checked, aria-haspopup on submenu items,
 *     aria-expanded and a labelled role=menu for opened submenus – also a submenu inside a submenu)
 *   - dialogs are modal (role=dialog, aria-modal, a title) and take the focus
 *   - ids are unique per shadow root, and no errors are logged to the console
 *
 * Exit code 0: no problems; 1: problems (listed); 2: the check could not run (no browser, no build).
 * Chrome is looked up in $CHROME, then google-chrome, chromium, chromium-browser on the PATH.
 */
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
const argOf = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

if (typeof WebSocket !== 'function') { console.error('check-a11y: needs Node 22 or newer (built-in WebSocket)'); process.exit(2); }
if (!existsSync(join(root, 'packages/web/dist/logbuch.iife.js'))) { console.error('check-a11y: build first (pnpm build)'); process.exit(2); }

function findChrome() {
  const given = argOf('--chrome') ?? process.env.CHROME;
  if (given) return given;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try { return execFileSync('which', [name], { encoding: 'utf8' }).trim(); } catch { /* next */ }
  }
  for (const p of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']) if (existsSync(p)) return p;
  return null;
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.log': 'text/plain', '.csv': 'text/plain', '.txt': 'text/plain', '.svg': 'image/svg+xml' };
function serve() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    let file = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try { if (statSync(file).isDirectory()) file = join(file, 'index.html'); res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file)); }
    catch { res.writeHead(404).end(); }
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch(chrome) {
  const dir = mkdtempSync(join(tmpdir(), 'logbuch-a11y-'));
  const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--window-size=1400,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let port = null;
  proc.stderr.on('data', (b) => { const m = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(String(b)); if (m) port = +m[1]; });
  for (let i = 0; i < 100 && !port; i++) await sleep(100);
  if (!port) { proc.kill(); throw new Error('Chrome did not start its DevTools endpoint'); }
  return { port, close: () => { proc.kill(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked */ } } };
}

/** A minimal DevTools protocol client for one page. */
async function openPage(port) {
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('DevTools connection failed')); });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const { r, j } = pending.get(msg.id); pending.delete(msg.id); if (msg.error) j(new Error(msg.error.message)); else r(msg.result); }
    else for (const l of listeners) l(msg);
  };
  const send = (method, params = {}) => new Promise((r, j) => { const n = ++id; pending.set(n, { r, j }); ws.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async (fn, ...fnArgs) => {
    const res = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(fnArgs)})`, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    return res.result.value;
  };
  const key = async (k, mods = 0) => {
    const code = { ArrowDown: 40, ArrowUp: 38, ArrowRight: 39, ArrowLeft: 37, Escape: 27, Enter: 13, F10: 121 }[k];
    for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code, modifiers: mods });
    await sleep(60);
  };
  return { send, evaluate, key, on: (f) => listeners.push(f), close: () => ws.close() };
}

/* ---------------- checks that run inside the page ---------------- */

/** Collects problems of the current DOM state; `where` names the situation in the report. */
function audit(where) {
  const problems = [];
  const roots = [];
  const walk = (r) => { roots.push(r); for (const el of r.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot); };
  walk(document);
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const desc = (el) => {
    const attrs = [...el.attributes].filter((a) => a.name !== 'class' && a.name !== 'style').map((a) => `${a.name}="${a.value.slice(0, 20)}"`).join(' ');
    const where = el.parentElement?.closest('[class]')?.className;
    return `<${el.localName}${el.className && typeof el.className === 'string' ? ` class="${el.className.trim()}"` : ''}${attrs ? ' ' + attrs : ''}> “${(el.textContent ?? '').trim().slice(0, 30)}”${where ? ` in .${String(where).split(/\s+/)[0]}` : ''}`;
  };
  const add = (rule, el, text) => problems.push(`${where}: ${rule}: ${text ?? ''}${el ? ` – ${desc(el)}` : ''}`);
  const iconOnly = (t) => !!t.trim() && !/[\p{L}\p{N}]/u.test(t);
  const labelled = (el, r) => {
    const ids = el.getAttribute('aria-labelledby');
    if (ids) return ids.split(/\s+/).every((id) => (r.getElementById?.(id) ?? r.querySelector(`#${CSS.escape(id)}`))?.textContent.trim());
    return !!el.getAttribute('aria-label')?.trim();
  };
  for (const r of roots) {
    // unique ids
    const seen = new Set();
    for (const el of r.querySelectorAll('[id]')) { if (seen.has(el.id)) add('duplicate id', el, `#${el.id}`); seen.add(el.id); }
    for (const b of r.querySelectorAll('button, [role="button"]')) {
      if (!visible(b)) continue;
      const text = b.textContent ?? '';
      if (labelled(b, r)) continue;
      if (!text.trim() && !b.title) add('button without a name', b);
      else if (iconOnly(text)) add('icon-only button without aria-label', b, b.title ? `(title “${b.title}”)` : '');
    }
    for (const f of r.querySelectorAll('input, select, textarea')) {
      if (!visible(f) || f.type === 'hidden') continue;
      if (labelled(f, r) || f.title || f.placeholder || f.closest('label')) continue;
      if (f.id && r.querySelector(`label[for="${CSS.escape(f.id)}"]`)) continue;
      add('form field without a label', f);
    }
    for (const img of r.querySelectorAll('img')) if (visible(img) && !img.hasAttribute('alt')) add('image without alt', img);
    for (const g of r.querySelectorAll('[role="grid"]')) {
      if (!visible(g)) continue;
      const rows = [...g.querySelectorAll('.row')];
      if (!rows.length) add('grid without rows', g);
      for (const row of rows.slice(0, 50)) {
        if (row.getAttribute('role') !== 'row') { add('table line without role=row', row); break; }
        const cells = [...row.children].filter((c) => !c.classList.contains('gapmark'));
        if (cells.some((c) => !['gridcell', 'rowheader', 'columnheader'].includes(c.getAttribute('role') ?? ''))) { add('row with a cell that is no gridcell', row); break; }
      }
    }
    for (const m of r.querySelectorAll('.ctx.on')) {
      if (m.getAttribute('role') !== 'menu') add('open menu without role=menu', m);
      for (const mi of m.querySelectorAll('.mi')) {
        const role = mi.getAttribute('role');
        if (role !== 'menuitem' && role !== 'menuitemcheckbox') add('menu item without menu role', mi);
        if (role === 'menuitemcheckbox' && !['true', 'false'].includes(mi.getAttribute('aria-checked'))) add('checkbox item without aria-checked', mi);
        if (mi.classList.contains('has-sub') && mi.getAttribute('aria-haspopup') !== 'menu') add('submenu item without aria-haspopup', mi);
        if (mi.classList.contains('open') && mi.getAttribute('aria-expanded') !== 'true') add('opened submenu item without aria-expanded', mi);
      }
      if (m.classList.contains('sub') && !m.getAttribute('aria-label')) add('submenu without a label', m);
    }
    for (const d of r.querySelectorAll('[role="dialog"]')) {
      if (!visible(d)) continue;
      if (d.getAttribute('aria-modal') !== 'true') add('dialog not modal', d);
      if (!labelled(d, r)) add('dialog without a title', d);
      if (!d.contains(r.activeElement)) add('dialog without the focus', d);
    }
  }
  return problems;
}

/* ---------------- scenario ---------------- */

async function run() {
  const chrome = findChrome();
  if (!chrome) { console.error('check-a11y: no Chrome/Chromium found – set CHROME=/path/to/chrome'); process.exit(2); }
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch(chrome);
  const page = await openPage(browser.port);
  const errors = [];
  page.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  await page.send('Runtime.enable');
  await page.send('Page.enable');
  const problems = [];
  const check = async (where) => { problems.push(...await page.evaluate(audit, where)); };
  const waitFor = async (expr, what) => {
    for (let i = 0; i < 100; i++) { if (await page.evaluate(`() => !!(${expr})`)) return; await sleep(100); }
    throw new Error(`timeout: ${what}`);
  };

  // 1. single viewer with a log that has spans, watches, charts
  await page.send('Page.navigate', { url: `${base}/examples/basic/?log=services/api.log` });
  await waitFor(`document.querySelector('logbuch-viewer')?.store?.entries.length > 100`, 'log loaded');
  await sleep(300);
  await check('viewer');
  // select a line: exactly one row is aria-selected
  await page.evaluate(() => {
    const v = document.querySelector('logbuch-viewer');
    v.shadowRoot.querySelector('.row [role=gridcell]')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, button: 0 }));
    v.shadowRoot.querySelector('.row [role=gridcell]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0, detail: 1 }));
  });
  await sleep(200);
  const selected = await page.evaluate(() => document.querySelector('logbuch-viewer').shadowRoot.querySelectorAll('.row[aria-selected="true"]').length);
  if (selected !== 1) problems.push(`viewer: after a click ${selected} rows are aria-selected (expected 1)`);
  await check('line selected');
  // the ⋯ menu, a submenu and a submenu inside a submenu (blank-area menu ▸ More actions ▸ Remove lines)
  await page.evaluate(() => document.querySelector('logbuch-viewer').els.actBtn.click());
  await sleep(150);
  await check('⋯ menu');
  await page.key('Escape');
  await page.evaluate(() => {
    const v = document.querySelector('logbuch-viewer');
    const r = v.els.scroller.getBoundingClientRect();
    v.els.scroller.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, button: 2, clientX: r.left + 100, clientY: r.bottom - 10 }));
  });
  await sleep(150);
  const opened = await page.evaluate(() => {
    const v = document.querySelector('logbuch-viewer');
    const more = [...v.els.ctx.querySelectorAll('.mi.has-sub')].pop();
    more?.focus();
    return !!more;
  });
  if (!opened) problems.push('blank-area menu: no submenu item');
  await page.key('ArrowRight');
  await page.evaluate(() => [...document.querySelector('logbuch-viewer').shadowRoot.querySelectorAll('.ctx.sub.on .mi.has-sub:not([disabled])')][0]?.focus());
  await page.key('ArrowRight');
  const depth = await page.evaluate(() => document.querySelector('logbuch-viewer').shadowRoot.querySelectorAll('.ctx.sub.on').length);
  if (depth < 2) problems.push(`nested submenus: ${depth} open (expected 2)`);
  await check('nested submenus');
  await page.key('Escape'); await page.key('Escape'); await page.key('Escape');
  // dialogs
  await page.evaluate(() => document.querySelector('logbuch-viewer').showSpans());
  await sleep(200);
  await check('span analysis dialog');
  await page.evaluate(() => document.querySelector('logbuch-viewer').dialogs.dismiss());
  await page.evaluate(() => { document.querySelector('logbuch-viewer').editWatch(); });
  await sleep(200);
  await check('watch dialog');
  await page.evaluate(() => document.querySelector('logbuch-viewer').dialogs.dismiss());

  // 2. split view
  await page.send('Page.navigate', { url: `${base}/examples/split/` });
  await waitFor(`document.querySelector('logbuch-split')?.names?.length > 1`, 'split view');
  await sleep(500);
  await check('split view');

  page.close(); browser.close(); server.close();
  for (const e of errors) problems.push(`console: ${e}`);
  if (problems.length) {
    console.log(`check-a11y: ${problems.length} problem(s)`);
    for (const p of [...new Set(problems)]) console.log(`  - ${p}`);
    process.exit(1);
  }
  console.log('check-a11y: no problems (viewer, line selection, ⋯ menu, nested submenus, dialogs, split view)');
}

run().catch((e) => { console.error(`check-a11y: ${e.message}`); process.exit(2); });
