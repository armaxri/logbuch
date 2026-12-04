/**
 * Line details view: messages from its webview (copy, open source), first reveal, re-render when visible or hidden,
 * and the header / table variants (unparsed lines, continuation lines, decoded values, structures).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env, mock, window } from './vscode-mock';
import { DetailsViewProvider } from '../src/details';

function fakeView(visible = true) {
  const handlers: ((m: unknown) => void)[] = [];
  const disposed: (() => void)[] = [];
  const v = {
    visible, shown: [] as unknown[],
    webview: { options: {} as unknown, html: '', onDidReceiveMessage: (h: (m: unknown) => void) => { handlers.push(h); return { dispose() {} }; } },
    onDidDispose: (h: () => void) => { disposed.push(h); return { dispose() {} }; },
    show(preserveFocus?: boolean) { v.shown.push(preserveFocus); },
    send: (m: unknown) => handlers.forEach((h) => h(m)),
    dispose: () => disposed.forEach((h) => h()),
  };
  return v;
}
const detail = (extra: object = {}) => ({ line: 12, format: 'jsonl', variant: 'plain', fields: [{ name: 'msg', value: 'hello', shown: 'hello' }], resolvedTime: null, raw: '{"msg":"hello"}', continuation: 0, ...extra });
const bodyOf = (html: string) => html.split('<script')[0];

beforeEach(() => { mock.reset(); env.clipboard.text = ''; });

describe('Line details view: messages from the webview', () => {
  it('copies the text it is given and says so in the status bar; an empty copy request does nothing', async () => {
    const status = vi.spyOn(window, 'setStatusBarMessage');
    const view = fakeView();
    new DetailsViewProvider(() => {}).resolveWebviewView(view as never);
    view.send({ type: 'copy', text: '{"msg":"hello"}' });
    await Promise.resolve();
    expect(env.clipboard.text).toBe('{"msg":"hello"}');
    expect(status).toHaveBeenCalledWith('Logbuch: copied', 1500);
    view.send({ type: 'copy' });
    expect(status).toHaveBeenCalledTimes(1);
    status.mockRestore();
  });

  it('"open" opens the source file of the shown line, only when it has one', async () => {
    const opened: [string, number | undefined][] = [];
    const view = fakeView();
    const p = new DetailsViewProvider((f, l) => opened.push([f, l]));
    p.resolveWebviewView(view as never);
    view.send({ type: 'open' });
    await p.show(detail() as never);
    view.send({ type: 'open' });
    expect(opened).toEqual([]);
    await p.show(detail({ file: 'src/net/socket.c', fileLine: 88 }) as never);
    view.send({ type: 'open' });
    view.send({ type: 'other' });
    expect(opened).toEqual([['src/net/socket.c', 88]]);
  });
});

describe('Line details view: showing a line', () => {
  it('before the view exists, the first line reveals the panel once and gives the focus back to the editor', async () => {
    const p = new DetailsViewProvider(() => {});
    await p.show(detail() as never);
    await p.show(detail() as never);
    expect(mock.executed).toEqual([['logbuch.details.focus'], ['workbench.action.focusActiveEditorGroup']]);
    // when VS Code then creates the view, it shows the last line straight away
    const view = fakeView();
    p.resolveWebviewView(view as never);
    expect(bodyOf(view.webview.html)).toContain('Line <b>12</b>');
  });

  it('a hidden view is shown without taking the focus; a visible one is only re-rendered', async () => {
    const p = new DetailsViewProvider(() => {});
    const hidden = fakeView(false);
    p.resolveWebviewView(hidden as never);
    await p.show(detail() as never);
    expect(hidden.shown).toEqual([true]);
    const visible = fakeView(true);
    p.resolveWebviewView(visible as never);
    await p.show(detail({ line: 13 }) as never);
    expect(visible.shown).toEqual([]);
    expect(bodyOf(visible.webview.html)).toContain('Line <b>13</b>');
    expect(mock.executed).toEqual([]);
  });

  it('after the view is closed nothing is rendered into it; the next line opens the panel view again', async () => {
    const p = new DetailsViewProvider(() => {});
    const view = fakeView();
    p.resolveWebviewView(view as never);
    view.dispose();
    const before = view.webview.html;
    await p.show(detail({ line: 99 }) as never);
    expect(view.webview.html).toBe(before);
    expect(mock.executed).toEqual([['logbuch.details.focus'], ['workbench.action.focusActiveEditorGroup']]);
  });

  it('unparsed lines: no format, no field table, no JSON copy', async () => {
    const view = fakeView();
    const p = new DetailsViewProvider(() => {});
    p.resolveWebviewView(view as never);
    await p.show(detail({ format: undefined, fields: [], raw: 'free text' }) as never);
    const body = bodyOf(view.webview.html);
    expect(body).toContain('Line <b>12</b> · unparsed');
    expect(body).not.toContain('<table>');
    expect(body).not.toContain('data-copy="json"');
    expect(body).toContain('data-copy="raw"');
    expect(body).toContain('<pre>free text</pre>');
  });

  it('shows continuation lines, decoded values, the resolved time, structures and an open button with the line', async () => {
    const view = fakeView();
    const p = new DetailsViewProvider(() => {});
    p.resolveWebviewView(view as never);
    await p.show(detail({
      continuation: 3,
      fields: [{ name: 'code', value: '0x1F', shown: '31' }, { name: 'msg', value: 'm', shown: 'm' }],
      resolvedTime: '2026-11-13T09:00:00.000Z',
      structures: [{ label: 'payload', value: { a: [1, true] } }],
      file: 'src/a/b/main.c', fileLine: 7,
    }) as never);
    const body = bodyOf(view.webview.html);
    expect(body).toContain('· jsonl · plain · 3 continuation lines');
    expect(body).toContain('<td>code</td><td>0x1F <span class="shown">→ 31</span></td>');
    expect(body).toContain('<td>msg</td><td>m</td>');
    expect(body).toContain('<tr><td>resolved</td><td>2026-11-13T09:00:00.000Z</td></tr>');
    expect(body).toContain('payload – structure');
    expect(body).toContain('<button data-open>Open main.c:7</button>');
    expect(body).toContain('data-copy="json"');
    // the JSON copied by "Copy as JSON" holds the raw field values
    expect(view.webview.html).toContain('json = "{\\"code\\":\\"0x1F\\",\\"msg\\":\\"m\\"}"');
  });

  it('an open button without a line number names only the file', async () => {
    const view = fakeView();
    const p = new DetailsViewProvider(() => {});
    p.resolveWebviewView(view as never);
    await p.show(detail({ file: 'only.c' }) as never);
    expect(bodyOf(view.webview.html)).toContain('<button data-open>Open only.c</button>');
  });
});
