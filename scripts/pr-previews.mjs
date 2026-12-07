// node scripts/pr-previews.mjs <prs.json> <out dir>
//
// Builds the web app of each open pull request into <out>/pr/<number>/ (next to the main site in <out>) and writes
// <out>/pr/index.html, a list of the previews. Used by .github/workflows/pages.yml; <prs.json> is
// [{ number, sha, title, url }] of the pull requests from this repository (not from forks).
// Each pull request is checked out at its head commit in a git worktree, installed, built and turned into a site with
// `pnpm site -- --preview <n>`. A pull request that does not build gets a page saying so instead of a preview.
// Prints a JSON object { "<number>": "ok" | "failed" } as the last line.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [prsFile, outArg] = process.argv.slice(2);
if (!prsFile || !outArg) { console.error('usage: node scripts/pr-previews.mjs <prs.json> <out dir>'); process.exit(1); }
const out = resolve(outArg);
const prs = JSON.parse(readFileSync(prsFile, 'utf8'));
const root = resolve(new URL('..', import.meta.url).pathname);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, CI: 'true' } });

const status = {};
mkdirSync(join(out, 'pr'), { recursive: true });
for (const pr of prs) {
  const n = String(pr.number);
  if (!/^\d+$/.test(n) || !/^[0-9a-f]{40}$/.test(pr.sha)) { console.error(`skipping ${JSON.stringify(pr)}`); continue; }
  const dir = resolve(root, '..', `pr-${n}`);
  const dest = join(out, 'pr', n);
  console.log(`::group::PR #${n} (${pr.sha.slice(0, 7)}) ${pr.title}`);
  try {
    rmSync(dir, { recursive: true, force: true });
    run('git', ['fetch', '--depth=1', 'origin', `pull/${n}/head`], root);
    run('git', ['worktree', 'add', '--detach', dir, pr.sha], root);
    run('pnpm', ['install', '--frozen-lockfile'], dir);
    run('pnpm', ['build'], dir);
    run('pnpm', ['site', '--', '--out', dest, '--preview', n, '--label', `PR #${n} · ${pr.title} (${pr.sha.slice(0, 7)})`, '--url', pr.url], dir);
    status[n] = 'ok';
  } catch (e) {
    console.error(`PR #${n} did not build: ${e.message}`);
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, 'index.html'), `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>PR #${n} – no preview</title>
<body style="font:15px system-ui;margin:2rem"><h1>PR #${n}: no preview</h1><p>${esc(pr.title)} (${pr.sha.slice(0, 7)}) did not build – see the run of the <em>Web app (GitHub Pages)</em> workflow.</p>
<p><a href="${esc(pr.url)}">Pull request</a> · <a href="../../">Main version</a></p></body></html>\n`);
    status[n] = 'failed';
  } finally {
    try { run('git', ['worktree', 'remove', '--force', dir], root); } catch { /* not created */ }
    console.log('::endgroup::');
  }
}

const items = prs.filter((p) => status[p.number]).map((p) => `<li><a href="${esc(p.number)}/">PR #${esc(p.number)}: ${esc(p.title)}</a> <small>(${esc(p.sha.slice(0, 7))}${status[p.number] === 'failed' ? ', did not build' : ''})</small> – <a href="${esc(p.url)}">pull request</a></li>`);
writeFileSync(join(out, 'pr', 'index.html'), `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Logbuch – pull request previews</title>
<body style="font:15px system-ui;margin:2rem"><h1>Pull request previews</h1>
${items.length ? `<ul>${items.join('\n')}</ul>` : '<p>No open pull requests.</p>'}
<p><a href="../">Main version</a></p></body></html>\n`);
console.log(JSON.stringify(status));
