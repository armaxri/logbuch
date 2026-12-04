/**
 * UX audit (VS Code specifics): package.json contributions, settings, JSON schema, Marketplace presentation.
 * `it('FIXED: …')` documents a real defect – it turns red once the defect is fixed (then make it a plain `it`).
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import pkgJson from '../package.json';

const pkg = pkgJson as any;
const c = pkg.contributes;
const root = path.resolve(__dirname, '..');
const repo = path.resolve(root, '../..');
const commandIds = new Set<string>(c.commands.map((x: any) => x.command));
const src = fs.readFileSync(path.join(root, 'src/extension.ts'), 'utf8');

/** Ajv from the pnpm store (a transitive dependency of vsce); the schema tests are skipped without it. */
function loadAjv(): any {
  const store = path.join(repo, 'node_modules/.pnpm');
  const dir = fs.existsSync(store) ? fs.readdirSync(store).find((d) => /^ajv@8\./.test(d)) : undefined;
  if (!dir) return undefined;
  const mod = createRequire(__filename)(path.join(store, dir, 'node_modules/ajv'));
  return mod.default ?? mod;
}
const Ajv = loadAjv();
const schema = JSON.parse(fs.readFileSync(path.join(root, 'schema/logbuch.schema.json'), 'utf8'));

describe('commands', () => {
  it('every command has a title and the Logbuch category', () => {
    for (const cmd of c.commands) {
      expect(cmd.title, cmd.command).toBeTruthy();
      expect(cmd.category, cmd.command).toBe('Logbuch');
      expect(cmd.command).toMatch(/^logbuch\.[a-zA-Z]+$/);
    }
  });

  it('command ids are unique', () => {
    expect(commandIds.size).toBe(c.commands.length);
  });

  it('every command used in menus and keybindings is contributed', () => {
    const submenus = new Set<string>((c.submenus ?? []).map((s: any) => s.id));
    for (const [menu, items] of Object.entries<any[]>(c.menus)) {
      for (const m of items) {
        if (m.submenu) expect(submenus.has(m.submenu), `${menu}: ${m.submenu}`).toBe(true);
        else expect(commandIds.has(m.command), `${menu}: ${m.command}`).toBe(true);
      }
    }
    for (const k of c.keybindings) expect(commandIds.has(k.command), k.command).toBe(true);
  });

  it('every contributed command is registered by activate() and vice versa', async () => {
    const { mock, context } = await import('./vscode-mock');
    const { activate } = await import('../src/extension');
    mock.reset();
    activate(context() as never);
    expect(new Set(Object.keys(mock.commands))).toEqual(commandIds);
  });

  it('commands with enablement logbuch.active are also hidden from the palette without an active viewer', () => {
    const palette = new Map<string, string>(c.menus.commandPalette.map((m: any) => [m.command, m.when]));
    for (const cmd of c.commands.filter((x: any) => x.enablement)) expect(palette.get(cmd.command), cmd.command).toBe(cmd.enablement);
  });

  it('commands with an icon (editor title) also have a plain title for the palette', () => {
    for (const cmd of c.commands.filter((x: any) => x.icon)) expect(cmd.title).not.toMatch(/\$\(/);
  });

  it('FIXED: Reopen as Text and Open with rotated parts need a Logbuch viewer/log but are always in the palette', () => {
    const palette = new Map<string, string>(c.menus.commandPalette.map((m: any) => [m.command, m.when]));
    expect(palette.get('logbuch.reopenAsText')).toBeTruthy();
    expect(palette.get('logbuch.openRotated')).toBeTruthy();
  });

  it('FIXED: command titles follow the VS Code Title Case convention', () => {
    const small = new Set(['a', 'an', 'the', 'and', 'or', 'with', 'by', 'for', 'to', 'in', 'of', 'as', 'on', 'at', 'from']);
    const bad = c.commands.filter((x: any) => x.title.split(/\s+/).some((w: string, i: number) => /^[a-z]/.test(w) && (i === 0 || !small.has(w))));
    expect(bad.map((x: any) => x.title)).toEqual([]);
  });

  it('FIXED: palette titles are short – no explanations in parentheses', () => {
    const long = c.commands.filter((x: any) => x.title.length > 40 || /\(.*\)/.test(x.title));
    expect(long.map((x: any) => x.title)).toEqual([]);
  });

  it('FIXED: “Logbuch: Open with Logbuch” repeats the category', () => {
    for (const cmd of c.commands) expect(cmd.title, cmd.command).not.toMatch(/Logbuch/);
  });
});

describe('menus', () => {
  it('editor title: Reopen as Text only for the Logbuch custom editor, with an icon', () => {
    const e = c.menus['editor/title'].find((m: any) => m.command === 'logbuch.reopenAsText');
    expect(e.when).toBe('activeCustomEditorId == logbuch.viewer');
    expect(c.commands.find((x: any) => x.command === 'logbuch.reopenAsText').icon).toBeTruthy();
  });

  it('explorer context entries never show for folders', () => {
    for (const m of c.menus['explorer/context']) expect(m.when).toContain('!explorerResourceIsFolder');
  });

  it('the explorer regex of Open with Logbuch covers exactly the custom editor selector', () => {
    // Open in Log View sits in the Logbuch submenu of the explorer, which shows for the same files
    const when = c.menus['logbuch.explorer'].find((m: any) => m.command === 'logbuch.open').when;
    expect(c.menus['explorer/context'].find((m: any) => m.submenu === 'logbuch.explorer').when).toBe(when);
    const rx = new RegExp(/=~ \/(.*)\/$/.exec(when)![1]);
    for (const f of ['a.log', 'a.txt', 'a.gz', 'a.zip', 'a.tgz', 'a.tar', 'app.log.1', 'app.log.2.gz']) expect(rx.test(f), f).toBe(true);
    for (const f of ['a.ts', 'a.json', 'logs']) expect(rx.test(f), f).toBe(false);
  });

  it('FIXED: Toggle Log View is not offered in the editor title of a text editor (only in the palette)', () => {
    expect(c.menus['editor/title'].some((m: any) => m.command === 'logbuch.toggle')).toBe(true);
  });

  it('FIXED: panels created by Open file / merged / side by side / rotated / live have no editor title actions', () => {
    expect(c.menus['editor/title'].some((m: any) => /activeWebviewPanelId/.test(m.when ?? ''))).toBe(true);
  });

  it('FIXED: four explorer entries sit in the “navigation” group (top of the context menu) instead of a Logbuch submenu', () => {
    expect(c.submenus?.length ?? 0).toBeGreaterThan(0);
    expect(c.menus['explorer/context'].filter((m: any) => m.group === 'navigation')).toHaveLength(0);
  });
});

describe('custom editor', () => {
  it('does not hijack *.log / *.txt: priority is “option” (opt-in via Open With or Logbuch: Use … as default)', () => {
    expect(c.customEditors).toHaveLength(1);
    expect(c.customEditors[0].priority).toBe('option');
    expect(c.customEditors[0].viewType).toBe('logbuch.viewer');
  });

  it('the CLAIMED regex in extension.ts matches the selector of package.json', () => {
    const rx = new RegExp(/const CLAIMED = \/(.*)\/i;/.exec(src)![1], 'i');
    const sample: Record<string, string> = { '*.log': 'a.log', '*.log.*': 'a.log.3', '*.txt': 'a.txt', '*.gz': 'a.gz', '*.zip': 'a.zip', '*.tgz': 'a.tgz', '*.tar': 'a.tar' };
    for (const s of c.customEditors[0].selector) expect(rx.test(sample[s.filenamePattern]), s.filenamePattern).toBe(true);
  });

  it('FIXED: webview panels (merged, side by side, file, rotated, live) are not restored after a reload – no serializer', () => {
    expect(src).toMatch(/registerWebviewPanelSerializer/);
  });
});

describe('keybindings', () => {
  it('only act while a Logbuch viewer is active and never steal keys from inputs, panel or side bars', () => {
    for (const k of c.keybindings) {
      for (const part of ['logbuch.active', '!inputFocus', '!panelFocus', '!sideBarFocus', '!auxiliaryBarFocus']) expect(k.when, k.command).toContain(part);
    }
  });

  it('no two keybindings share a key', () => {
    const keys = c.keybindings.map((k: any) => k.mac ?? k.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('FIXED: on macOS Go to Line is ⌃G in VS Code; Logbuch binds ⌘G, which is Find Next there', () => {
    expect(c.keybindings.find((k: any) => k.command === 'logbuch.goTo').mac).toBe('ctrl+g');
  });

  it('FIXED: logbuch.active-based keybindings should be scoped to the editor (activeCustomEditorId / activeWebviewPanelId)', () => {
    for (const k of c.keybindings) expect(k.when).toMatch(/activeCustomEditorId|activeWebviewPanelId/);
  });
});

describe('activation', () => {
  it('activation events only name contributed commands and views', () => {
    const views = new Set(Object.values<any[]>(c.views).flat().map((v) => v.id));
    for (const e of pkg.activationEvents) {
      const [kind, id] = e.split(':');
      if (kind === 'onCommand') expect(commandIds.has(id), e).toBe(true);
      else if (kind === 'onView') expect(views.has(id), e).toBe(true);
    }
  });

  it('no eager activation (*, onStartupFinished)', () => {
    expect(pkg.activationEvents).not.toContain('*');
    expect(pkg.activationEvents).not.toContain('onStartupFinished');
  });

  it('FIXED: activationEvents only lists what VS Code cannot generate (panel serializers), no partial command list', () => {
    // engine ≥ 1.74 generates onCommand/onView/onCustomEditor events from the contributions
    for (const e of pkg.activationEvents ?? []) expect(e).toMatch(/^onWebviewPanel:logbuch\.viewer\.(file|merged|split|rotated|live)$/);
    for (const m of ['file', 'merged', 'split', 'rotated', 'live']) expect(src).toContain(`${m}: '`);
  });
});

describe('settings', () => {
  const props = c.configuration.properties as Record<string, any>;

  it('every setting has a description, a type and a default', () => {
    for (const [k, p] of Object.entries(props)) {
      expect(p.description ?? p.markdownDescription, k).toBeTruthy();
      expect(p.type, k).toBeTruthy();
      expect('default' in p, k).toBe(true);
    }
  });

  it('enums have enumDescriptions of the same length', () => {
    for (const [k, p] of Object.entries(props)) if (p.enum) expect(p.enumDescriptions?.length, k).toBe(p.enum.length);
  });

  it('every setting read by the extension is contributed', () => {
    const read = new Set([...src.matchAll(/getConfiguration\('logbuch'[^)]*\)\.get<[^>]+>\('([a-zA-Z]+)'/g)].map((m) => `logbuch.${m[1]}`));
    read.add('logbuch.config');
    for (const k of read) expect(props[k], k).toBeTruthy();
  });

  it('pollInterval has the same minimum as the code (500 ms)', () => {
    expect(props['logbuch.pollInterval'].minimum).toBe(500);
    expect(src).toContain('Math.max(500');
  });

  it('FIXED: per-file settings are read with a resource but declared without "scope": "resource" (ignored per folder in multi-root workspaces)', () => {
    for (const k of ['config', 'follow', 'timeZone', 'details', 'notifyWatches', 'pollInterval']) expect(props[`logbuch.${k}`].scope, k).toBe('resource');
  });

  it('FIXED: recentStreams (may hold $ commands) is not application-scoped – a workspace can plant entries', () => {
    expect(props['logbuch.recentStreams'].scope).toBe('application');
  });

  it('FIXED: settings have no order – the essentials are not on top in the Settings UI', () => {
    for (const [k, p] of Object.entries(props)) expect(p.order, k).toBeTypeOf('number');
  });

  it('FIXED: logbuch.timeZone offers no enum suggestions for source/utc/local', () => {
    expect(props['logbuch.timeZone'].examples ?? props['logbuch.timeZone'].anyOf).toBeTruthy();
  });
});

describe('views', () => {
  it('the details view lives in an own panel container', () => {
    expect(c.viewsContainers.panel[0].id).toBe('logbuch');
    expect(c.views.logbuch[0]).toMatchObject({ type: 'webview', id: 'logbuch.details' });
  });

  it('FIXED: the Line details view stays in the panel when logbuch.details is “editor” or “off”', () => {
    expect(c.views.logbuch[0].when).toMatch(/config\.logbuch\.details/);
  });
});

describe('workspace trust and virtual workspaces', () => {
  it('the code gates decoders and $ commands behind workspace trust', () => {
    expect(src).toMatch(/if \(!vscode\.workspace\.isTrusted\) return \['decoders are only loaded in trusted workspaces'\]/);
    expect(src).toMatch(/target\.kind === 'command' && !vscode\.workspace\.isTrusted/);
  });

  it('FIXED: no capabilities.untrustedWorkspaces – Logbuch is disabled completely in Restricted Mode (viewing logs is safe)', () => {
    expect(pkg.capabilities?.untrustedWorkspaces?.supported).toBe('limited');
    expect(pkg.capabilities.untrustedWorkspaces.description).toBeTruthy();
  });

  it('FIXED: no capabilities.virtualWorkspaces – openRotated and decoders use node:fs (no virtual file systems)', () => {
    expect(pkg.capabilities?.virtualWorkspaces).toBeDefined();
  });

  it('FIXED: trust granted later does not reload the configuration (decoders stay “only in trusted workspaces”)', () => {
    expect(src).toMatch(/onDidGrantWorkspaceTrust/);
  });
});

describe('JSON schema (logbuch.config.json)', () => {
  it('is wired to the config files through jsonValidation', () => {
    const v = c.jsonValidation[0];
    expect(v.fileMatch).toEqual(expect.arrayContaining(['logbuch.config.json', '.vscode/logbuch.json']));
    expect(fs.existsSync(path.join(root, v.url))).toBe(true);
  });

  it('is draft-07 with a title', () => {
    expect(schema.$schema).toMatch(/draft-07/);
    expect(schema.title).toBeTruthy();
  });

  it('covers every key of LogbuchConfig', () => {
    const types = fs.readFileSync(path.join(repo, 'packages/core/src/types.ts'), 'utf8');
    const body = /export interface LogbuchConfig \{([\s\S]*?)\n\}/.exec(types)![1];
    const keys = [...body.matchAll(/^\s{2}([a-zA-Z]+)\??:/gm)].map((m) => m[1]);
    for (const k of keys) expect(schema.properties[k], k).toBeTruthy();
  });

  it.skipIf(!Ajv)('compiles with ajv', () => {
    expect(() => new Ajv({ strict: false, allErrors: true }).compile(schema)).not.toThrow();
  });

  const examples = fs.readdirSync(path.join(repo, 'examples/workspaces'))
    .map((d) => path.join(repo, 'examples/workspaces', d, 'logbuch.config.json')).filter((f) => fs.existsSync(f));
  it.skipIf(!Ajv).each(examples.map((f) => [path.basename(path.dirname(f)), f]))('example workspace %s is valid', (_n, f) => {
    const validate = new Ajv({ strict: false, allErrors: true }).compile(schema);
    const ok = validate(JSON.parse(fs.readFileSync(f as string, 'utf8')));
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it.skipIf(!Ajv)('the starter written by “Open workspace configuration” is valid', () => {
    const validate = new Ajv({ strict: false }).compile(schema);
    expect(validate({ formats: [], builtins: {}, defaultFilters: {}, time: { display: 'source' } })).toBe(true);
  });

  it.skipIf(!Ajv)('rejects wrong types (maxLines as a string, unknown builtin variant)', () => {
    const validate = new Ajv({ strict: false }).compile(schema);
    expect(validate({ maxLines: '100' })).toBe(false);
    expect(validate({ builtins: { jsonl: 'fancy' } })).toBe(false);
  });

  it('FIXED: a typo in a top-level key (“format”, “maxLine”) is not flagged – no additionalProperties: false', () => {
    const validate = new Ajv({ strict: false }).compile(schema);
    expect(validate({ format: [], maxLine: 5 })).toBe(false);
  });

  it('FIXED: most schema properties have no description (no hover help / autocomplete docs)', () => {
    let total = 0, missing = 0;
    const walk = (n: any) => {
      if (!n || typeof n !== 'object') return;
      for (const v of Object.values<any>(n.properties ?? {})) { total++; if (!v.description && !v.markdownDescription) missing++; walk(v); }
      for (const k of ['items', 'additionalProperties']) walk(n[k]);
      for (const k of ['oneOf', 'anyOf', 'allOf']) for (const x of n[k] ?? []) walk(x);
      for (const v of Object.values(n.definitions ?? {})) walk(v);
    };
    walk(schema);
    expect(missing / total).toBeLessThan(0.1); // today: 95 of 135
  });

  it('FIXED: the central keys formats, builtins, mappings, columns, time and maxLines have no description', () => {
    for (const k of ['formats', 'builtins', 'mappings', 'columns', 'time', 'maxLines']) expect(schema.properties[k].description ?? schema.properties[k].markdownDescription, k).toBeTruthy();
  });
});

describe('Marketplace presentation', () => {
  it('has a display name, description, license, repository and LICENSE file', () => {
    expect(pkg.displayName).toBeTruthy();
    expect(pkg.description.length).toBeGreaterThan(20);
    expect(pkg.license).toBe('MIT');
    expect(pkg.repository.url).toMatch(/github\.com/);
    // LICENSE is copied from the repository root by build.mjs (and git-ignored here)
    expect(fs.existsSync(path.join(root, '../../LICENSE'))).toBe(true);
    expect(fs.readFileSync(path.join(root, 'build.mjs'), 'utf8')).toMatch(/copyFileSync\(src\('..\/..\/LICENSE'\)/);
  });

  it('uses valid Marketplace categories and at most 30 keywords', () => {
    const allowed = ['Azure', 'Data Science', 'Debuggers', 'Education', 'Extension Packs', 'Formatters', 'Keymaps', 'Language Packs', 'Linters', 'Machine Learning', 'Notebooks', 'Programming Languages', 'SCM Providers', 'Snippets', 'Testing', 'Themes', 'Visualization', 'Other', 'AI', 'Chat'];
    for (const cat of pkg.categories) expect(allowed, cat).toContain(cat);
    expect(pkg.keywords.length).toBeLessThanOrEqual(30);
  });

  it('FIXED: no icon (Marketplace and Extensions view show a placeholder)', () => {
    expect(pkg.icon).toBeTruthy();
    expect(fs.existsSync(path.join(root, pkg.icon))).toBe(true);
  });

  it('FIXED: no galleryBanner, homepage or bugs URL', () => {
    expect(pkg.galleryBanner).toBeTruthy();
    expect(pkg.homepage).toBeTruthy();
    expect(pkg.bugs).toBeTruthy();
  });

  it('FIXED: the extension README is 5 lines with relative ../../ links (broken on the Marketplace)', () => {
    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
    expect(readme).not.toMatch(/\]\(\.\.\//);
    expect(readme.split('\n').length).toBeGreaterThan(30);
  });

  it('FIXED: no CHANGELOG.md for the Marketplace “Changelog” tab', () => {
    expect(fs.existsSync(path.join(root, 'CHANGELOG.md'))).toBe(true);
  });

  it('FIXED: .vscodeignore ships the test folder in the .vsix', () => {
    const ignore = fs.readFileSync(path.join(root, '.vscodeignore'), 'utf8').split('\n');
    expect(ignore).toContain('test/**');
  });

  it('.vscodeignore excludes sources, maps and node_modules but keeps the schema', () => {
    const ignore = fs.readFileSync(path.join(root, '.vscodeignore'), 'utf8');
    for (const p of ['src/**', '**/*.map', 'node_modules/**']) expect(ignore).toContain(p);
    expect(ignore).not.toMatch(/schema/);
  });
});
