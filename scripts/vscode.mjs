// npm run vscode [-- <workspace>] [--no-live] [--no-watch]
//
// Builds the extension (watch mode), opens an Extension Development Host with the example
// workspaces and appends lines to examples/workspaces/live-tail/live.log while running.
//
//   <workspace>  all (default) | custom-format | builtin-formats | live-tail | any folder path
//   VSCODE_BIN   editor command, default "code" (e.g. code-insiders, codium, cursor)
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute, join, resolve } from 'node:path';
import { createGenerator } from './samples.mjs';

const r = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const target = args.find((a) => !a.startsWith('--')) ?? 'all';
const wsRoot = r('examples/workspaces');
const extPath = r('packages/vscode');
const bin = process.env.VSCODE_BIN ?? 'code';

const workspace = target === 'all'
  ? join(wsRoot, 'logbuch-examples.code-workspace')
  : existsSync(join(wsRoot, target)) ? join(wsRoot, target)
  : isAbsolute(target) ? target : resolve(process.cwd(), target);
if (!existsSync(workspace)) {
  console.error(`Workspace not found: ${workspace}\nUse one of: all, custom-format, builtin-formats, live-tail, or a folder path.`);
  process.exit(1);
}

// 1. build (and keep watching)
const children = [];
const build = spawn(process.execPath, [join(extPath, 'build.mjs'), ...(flags.has('--no-watch') ? [] : ['--watch'])], { stdio: ['ignore', 'pipe', 'inherit'] });
children.push(build);
await new Promise((res, rej) => {
  build.stdout.on('data', (d) => { process.stdout.write(d); if (/watching|built/.test(String(d))) res(); });
  build.on('exit', (code) => (code ? rej(new Error(`build failed (${code})`)) : res()));
});

// 2. live log writer
const live = join(wsRoot, 'live-tail', 'live.log');
let timer;
if (!flags.has('--no-live')) {
  const g = createGenerator(Date.now() % 1000, Date.now());
  const kinds = ['jsonl', 'logfmt', 'rust', 'python', 'jvm'];
  const seed = [];
  while (seed.length < 200) seed.push(...g.nextMixed(kinds));
  writeFileSync(live, seed.join('\n') + '\n');
  timer = setInterval(() => {
    g.setNow(Date.now());
    const lines = [];
    for (let i = 0; i < 1 + Math.floor(Math.random() * 4); i++) lines.push(...g.nextMixed(kinds));
    appendFileSync(live, lines.join('\n') + '\n');
  }, 250);
  console.log(`✓ appending to ${live} (≈10 lines/s)`);
}

// 3. Extension Development Host
const codeArgs = [`--extensionDevelopmentPath=${extPath}`, '--new-window', workspace];
const code = spawn(bin, codeArgs, { stdio: 'inherit', shell: process.platform === 'win32' });
code.on('error', (e) => {
  if (e.code === 'ENOENT') {
    console.error(`\n✗ "${bin}" was not found on PATH.
  In VS Code run "Shell Command: Install 'code' command in PATH", or set VSCODE_BIN,
  or open this repository in VS Code and press F5 ("Run Logbuch extension").`);
  } else console.error(e);
  stop(1);
});

console.log(`\n⚓ Extension host opening ${workspace}\n  Edits in packages/* rebuild automatically – run "Developer: Reload Window" in the host to pick them up.\n  Press Ctrl+C to stop.\n`);

function stop(code = 0) {
  clearInterval(timer);
  for (const c of children) c.kill();
  process.exit(code);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
