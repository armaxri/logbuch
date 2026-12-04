#!/usr/bin/env node
/**
 * Screenshots for the README – taken from the real web app and examples in headless Chrome.
 *
 *   pnpm build && npm run site && node scripts/screenshots.mjs [--only hero,live] [--chrome /path/to/chrome]
 *
 * Like scripts/check-a11y.mjs it needs no Playwright: it serves the repository (with the fake live sources of
 * scripts/fake-sources.mjs) on a free port, starts Chrome headless through the DevTools protocol (Node 22's
 * built-in WebSocket), sets up each scene and writes docs/images/<scene>.png.
 * Chrome is looked up in $CHROME, then google-chrome, chromium, chromium-browser on the PATH, the macOS app and
 * Playwright's browser cache.
 */
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountFakeSources } from './fake-sources.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const out = join(root, 'docs/images');
const args = process.argv.slice(2);
const argOf = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const only = argOf('--only')?.split(',');

if (typeof WebSocket !== 'function') { console.error('screenshots: needs Node 22 or newer (built-in WebSocket)'); process.exit(2); }
if (!existsSync(join(root, 'packages/web/dist/logbuch.iife.js')) || !existsSync(join(root, 'site/app.js'))) { console.error('screenshots: build first (pnpm build && npm run site)'); process.exit(2); }

function findChrome() {
  const given = argOf('--chrome') ?? process.env.CHROME;
  if (given) return given;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try { return execFileSync('which', [name], { encoding: 'utf8' }).trim(); } catch { /* next */ }
  }
  for (const p of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']) if (existsSync(p)) return p;
  const cache = join(homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
  if (existsSync(cache)) {
    for (const d of readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse()) {
      for (const p of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-linux/chrome', 'chrome-linux64/chrome']) {
        if (existsSync(join(cache, d, p))) return join(cache, d, p);
      }
    }
  }
  return null;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.log': 'text/plain; charset=utf-8', '.csv': 'text/plain', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
function serve() {
  const server = createServer();
  const fake = mountFakeSources(server, '/fake');
  server.on('request', (req, res) => {
    res.setHeader('X-Logbuch-Dev', '1'); // the basic example uses the fake sources only on the dev server
    if (fake(req, res)) return;
    const url = new URL(req.url ?? '/', 'http://x');
    let file = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!(file + sep).startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if (url.pathname === '/__build-error') { res.writeHead(200).end(''); return; }
    try { if (statSync(file).isDirectory()) file = join(file, 'index.html'); res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file)); }
    catch { res.writeHead(404).end(); }
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch(chrome) {
  const dir = mkdtempSync(join(tmpdir(), 'logbuch-shots-'));
  const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--force-color-profile=srgb', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let port = null;
  proc.stderr.on('data', (b) => { const m = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(String(b)); if (m) port = +m[1]; });
  for (let i = 0; i < 100 && !port; i++) await sleep(100);
  if (!port) { proc.kill(); throw new Error('Chrome did not start its DevTools endpoint'); }
  return { port, close: () => { proc.kill(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked */ } } };
}

/** A minimal DevTools protocol client for one fresh page (own storage per scene: incognito context). */
async function openPage(port) {
  const ctx = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const browser = new WebSocket(ctx.webSocketDebuggerUrl);
  await new Promise((r, j) => { browser.onopen = r; browser.onerror = () => j(new Error('DevTools connection failed')); });
  let bid = 0;
  const bpending = new Map();
  browser.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && bpending.has(m.id)) { bpending.get(m.id)(m.result); bpending.delete(m.id); } };
  const bsend = (method, params = {}) => new Promise((r) => { const n = ++bid; bpending.set(n, r); browser.send(JSON.stringify({ id: n, method, params })); });
  const { browserContextId } = await bsend('Target.createBrowserContext');
  const { targetId } = await bsend('Target.createTarget', { url: 'about:blank', browserContextId });
  const ws = new WebSocket(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('DevTools page connection failed')); });
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const { r, j } = pending.get(msg.id); pending.delete(msg.id); if (msg.error) j(new Error(msg.error.message)); else r(msg.result); }
    else if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((r, j) => { const n = ++id; pending.set(n, { r, j }); ws.send(JSON.stringify({ id: n, method, params })); });
  await send('Runtime.enable');
  await send('Page.enable');
  const evaluate = async (fn, ...fnArgs) => {
    const res = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(fnArgs)})`, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    return res.result.value;
  };
  return {
    send, evaluate, errors,
    close: async () => { ws.close(); await bsend('Target.disposeBrowserContext', { browserContextId }); browser.close(); },
  };
}

/* ---------------- helpers that run inside the page (installed as window.__shots) ---------------- */

function installHelpers() {
  const roots = () => { const all = []; const walk = (r) => { all.push(r); for (const el of r.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot); }; walk(document); return all; };
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__shots = {
    sleep,
    /** First visible element matching a selector in any shadow root, optionally whose text contains `text`. */
    find(sel, text) {
      for (const r of roots()) for (const el of r.querySelectorAll(sel)) if (visible(el) && (!text || (el.textContent ?? '').includes(text) || el.getAttribute('aria-label')?.includes(text))) return el;
      return null;
    },
    /** All elements matching a selector in any shadow root. */
    all(sel) { return roots().flatMap((r) => [...r.querySelectorAll(sel)]); },
    async waitFor(sel, text, ms = 10000) {
      for (let t = 0; t < ms; t += 100) { const el = this.find(sel, text); if (el) return el; await sleep(100); }
      throw new Error(`not found: ${sel} ${text ?? ''}`);
    },
    async click(sel, text) { const el = await this.waitFor(sel, text); el.click(); await sleep(250); return el; },
    async type(el, value) { el.focus(); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true, composed: true })); await sleep(400); },
    /** Click a visible table row (the one nearest the middle of the table) whose text contains `text`. */
    async pickRow(v, text) {
      await v.whenIdle();
      await sleep(400);
      const table = v.shadowRoot.querySelector('[part="table"]')?.getBoundingClientRect();
      const rows = [...v.shadowRoot.querySelectorAll('[part="row"]')].filter((r) => { const b = r.getBoundingClientRect(); return b.height && (!table || (b.top >= table.top + 20 && b.bottom <= table.bottom - 20)); });
      const mid = table ? (table.top + table.bottom) / 2 : innerHeight / 2;
      const hits = rows.filter((r) => !text || r.textContent.includes(text)).sort((a, b) => Math.abs(a.getBoundingClientRect().top - mid) - Math.abs(b.getBoundingClientRect().top - mid));
      if (!hits[0]) throw new Error(`no visible row with “${text}”`);
      const cell = hits[0].querySelector('[data-field]') ?? hits[0];
      const b = cell.getBoundingClientRect();
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) cell.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, clientX: b.left + 5, clientY: b.top + 5, button: 0 }));
      await sleep(300);
      return hits[0];
    },
    async viewer(sel = 'logbuch-viewer') {
      const v = await this.waitFor(sel);
      for (let t = 0; t < 15000 && !(v.store?.entries?.length); t += 100) await sleep(100);
      await v.whenIdle?.();
      return v;
    },
  };
}

/* ---------------- scenes ---------------- */

/** Open an example log of the app (gateway: custom format with charts and state machines). */
async function appExample(page, which = 'gateway') {
  await page.goto(`/site/?example=${which}`);
  await page.evaluate(async () => { await __shots.viewer(); await __shots.sleep(400); });
}

const scenes = {
  /** The web app with the gateway example: facets, timeline, mapped values and emoji levels. */
  hero: { width: 1600, height: 900, scheme: 'dark', async run(page) {
    await appExample(page);
    await page.evaluate(async () => {
      const v = await __shots.viewer();
      v.setState({ ...v.getState(), timeFormat: 'time' });
      await v.whenIdle();
      await __shots.pickRow(v, 'took');
      document.activeElement?.blur?.();
      await v.whenIdle();
    });
  } },

  /** Light theme: the query language with field filters, comparisons and free text; facets count what is left. */
  query: { width: 1600, height: 820, scheme: 'light', async run(page) {
    await appExample(page);
    await page.evaluate(async () => {
      const v = await __shots.viewer();
      v.setState({ ...v.getState(), timeFormat: 'time' });
      const box = await __shots.waitFor('input[part="search"], [part="search"] input');
      await __shots.type(box, 'level:>=warn -module:mqtt (nack OR quota)');
      box.blur();
      await v.whenIdle();
      await __shots.sleep(500);
    });
  } },

  /** Timeline with value charts and state machine lanes unfolded. */
  charts: { width: 1600, height: 900, scheme: 'dark', async run(page) {
    await appExample(page);
    await page.evaluate(async () => {
      const v = await __shots.viewer();
      v.setState({ ...v.getState(), timeFormat: 'time', panelsFolded: false, sidebar: { hidden: true } });
      await v.whenIdle();
      await __shots.sleep(800);
    });
  } },

  /** A live WebSocket stream in the web app. */
  live: { width: 1600, height: 820, scheme: 'dark', settle: 300, async run(page) {
    // the gateway configuration as if loaded in Settings ⚙ (the app keeps it in localStorage)
    await page.goto('/site/');
    await page.evaluate(async () => {
      localStorage.setItem('logbuch-app:config', await (await fetch('examples/gateway.config.json')).text());
    });
    await page.goto('/site/');
    await page.evaluate(async (port) => {
      await __shots.click('#startStream');
      const input = await __shots.waitFor('dialog input');
      await __shots.type(input, `ws://127.0.0.1:${port}/fake/ws?kind=gateway&rate=25`);
      const ok = [...document.querySelectorAll('dialog button')].find((b) => /connect/i.test(b.textContent));
      ok?.click();
      await __shots.sleep(5000);
      const v = await __shots.viewer();
      v.setState({ ...v.getState(), timeFormat: 'time', sidebar: { hidden: true } });
      await v.whenIdle();
    }, page.port);
  } },

  /** The format studio with lines of an unknown format. */
  studio: { width: 1500, height: 900, scheme: 'dark', async run(page) {
    await appExample(page);
    await page.evaluate(async () => {
      const v = await __shots.viewer();
      v.formatStudio([
        '2026-11-13 09:12:05.045 pump-3 WARN [hydraulics] pressure 4.2 bar above limit (rpm=1820)',
        '2026-11-13 09:12:05.112 pump-1 INFO [scheduler] started cycle 118',
        '2026-11-13 09:12:06.020 valve-7 ERROR [hydraulics] stuck at 35% open, retry 2/3',
        '2026-11-13 09:12:06.508 pump-3 INFO [hydraulics] pressure back to 3.1 bar',
      ]);
      await __shots.sleep(600);
      await __shots.type(await __shots.waitFor('input[placeholder="My service"]'), 'Pump controller');
      await __shots.type(await __shots.waitFor('input[placeholder^="level:error"]'), 'level:>=warn hydraulics');
      document.activeElement?.blur?.();
      await __shots.sleep(600);
    });
  } },

  /** Two logs side by side with the time in sync. */
  split: { width: 1600, height: 900, scheme: 'dark', async run(page) {
    await page.goto('/examples/split/');
    await page.evaluate(async () => {
      await __shots.sleep(1500);
      const panes = [];
      for (let t = 0; t < 50 && panes.length < 2; t++) { panes.splice(0, panes.length, ...__shots.all('logbuch-viewer')); await __shots.sleep(100); }
      for (const v of panes) {
        await v.whenIdle();
        const loc = (v.config?.columns ?? []).find((c) => c.label === 'Location');
        v.setState({ ...v.getState(), timeFormat: 'time', hiddenColumns: ['verbosity', 'origin', 'duration', 'thread', loc?.template ?? loc?.label ?? ''] });
        await v.whenIdle();
      }
      panes[0].goTo('09:12:18');
      await __shots.pickRow(panes[0], 'nack');
      await __shots.sleep(800);
      document.activeElement?.blur?.();
    });
  } },

  /** Nested JSON: dotted fields, the JSON tree in the line details. */
  json: { width: 1600, height: 900, scheme: 'dark', async run(page) {
    await page.goto('/examples/basic/?log=services/api.log');
    await page.evaluate(async () => {
      document.querySelector('.bar')?.remove();
      const v = await __shots.viewer();
      v.setState({ ...v.getState(), timeFormat: 'time', query: 'http.status:>=500', panelsFolded: true, details: { height: 330 } });
      await v.whenIdle();
      await __shots.pickRow(v, '503');
      document.activeElement?.blur?.();
      await v.whenIdle();
    });
  } },
};

/* ---------------- run ---------------- */

const chrome = findChrome();
if (!chrome) { console.error('screenshots: no Chrome found – set CHROME=/path/to/chrome'); process.exit(2); }
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launch(chrome);
mkdirSync(out, { recursive: true });
let failed = 0;
try {
  for (const [name, scene] of Object.entries(scenes)) {
    if (only && !only.includes(name)) continue;
    const page = await openPage(browser.port);
    try {
      await page.send('Emulation.setDeviceMetricsOverride', { width: scene.width, height: scene.height, deviceScaleFactor: scene.scale ?? 1, mobile: false });
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scene.scheme ?? 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${installHelpers})()` });
      page.port = server.address().port;
      page.goto = async (path) => {
        await page.send('Page.navigate', { url: base + path });
        for (let t = 0; t < 10000; t += 100) { if (await page.evaluate(() => document.readyState === 'complete' && !!window.__shots).catch(() => false)) break; await sleep(100); }
        await sleep(300);
      };
      await scene.run(page);
      await sleep(scene.settle ?? 600);
      const shot = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      const file = join(out, `${name}.png`);
      writeFileSync(file, Buffer.from(shot.data, 'base64'));
      console.log(`✓ ${name}.png  ${Math.round(statSync(file).size / 1024)} KB${page.errors.length ? `  (page errors: ${page.errors.join(' | ')})` : ''}`);
    } catch (e) {
      failed++;
      console.error(`✗ ${name}: ${e.message}`);
    } finally { await page.close(); }
  }
} finally {
  browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
