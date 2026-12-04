// UX audit (app shell): installed app – manifest file handlers, offline cache, start-page promises vs. what opens.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { needsDecoder } from '../src/files';

const read = (p: string) => readFileSync(join(process.cwd(), 'app', p), 'utf8');
const manifest = JSON.parse(read('manifest.webmanifest')) as { name: string; short_name: string; description: string; display: string; start_url: string; file_handlers: { accept: Record<string, string[]> }[] };
const handled = manifest.file_handlers.flatMap((h) => Object.values(h.accept).flat());
const sw = read('sw.js');
const index = read('index.html');

describe('manifest', () => {
  it('installs as a standalone app called Logbuch with the same promise as the page ("nothing is uploaded")', () => {
    expect(manifest.short_name).toBe('Logbuch');
    expect(manifest.display).toBe('standalone');
    expect(manifest.description).toMatch(/nothing is uploaded/);
    expect(index).toContain(manifest.description);
  });
  it('"Open with Logbuch" covers every archive type the start page advertises (.log, .txt, .gz, .zip, .tar)', () => {
    for (const ext of ['.log', '.txt', '.gz', '.zip', '.tar']) expect(handled, ext).toContain(ext);
  });
  it('opens saved sessions from the file manager', () => {
    expect(handled).toContain('.logbuch.json');
  });
  it('UX-BUG: the own binary record format (.lrec), which the app decodes, cannot be opened from the file manager', () => {
    expect(handled).toContain('.lrec');
  });
  it('every handled compressed type goes through the decoders', () => {
    for (const ext of handled.filter((e) => /gz|zip|tar/.test(e))) expect(needsDecoder(`x${ext}`), ext).toBe(true);
  });
});

describe('offline (service worker)', () => {
  it('caches the page and its files, network first so a new version shows at once', () => {
    for (const f of ['./index.html', './app.js', './app.css', './manifest.webmanifest']) expect(sw).toContain(`'${f}'`);
    expect(sw).toMatch(/fetch\(ev\.request\)\.then/);
  });
  it('UX-BUG: the examples on the start page are not cached – "Try an example" fails offline with a fetch error', () => {
    expect(sw).toMatch(/examples\/gateway\.log/);
  });
  it('never caches logs (only the app files)', () => {
    expect(sw).toMatch(/FILES\.some/);
  });
});

describe('start page copy', () => {
  it('names the drop target and the paste shortcut on the cards', () => {
    expect(index).toMatch(/drop them anywhere/);
    expect(index).toMatch(/Ctrl\/⌘ V/);
  });
  it('UX-BUG: the "Open files" card does not mention saved sessions (.logbuch.json), the only way back to a saved session besides the Open menu', () => {
    expect(index).toMatch(/startOpen[^]*?logbuch\.json[^]*?<\/button>/);
  });
  it('UX-BUG: "Help" leaves the app for GitHub – there is no in-app help (and it fails offline in the installed app)', () => {
    expect(index).not.toMatch(/class="help" href="https:\/\/github\.com/);
  });
});
