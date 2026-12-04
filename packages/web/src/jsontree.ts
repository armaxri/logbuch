/**
 * Collapsible JSON trees for line details (`<details>` elements, so they work without script – also in the
 * VS Code details view). No DOM access: returns HTML text.
 */

import { defaultI18n, type I18n } from './i18n';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

const MAX_NODES = 2000;

function leaf(v: unknown): string {
  if (v === null) return '<span class="jv jn">null</span>';
  if (typeof v === 'string') return `<span class="jv js">"${esc(v)}"</span>`;
  if (typeof v === 'number') return `<span class="jv jnum">${v}</span>`;
  if (typeof v === 'boolean') return `<span class="jv jb">${v}</span>`;
  return `<span class="jv">${esc(String(v))}</span>`;
}

/**
 * `value` as a tree. Objects and arrays are collapsible; the first `openDepth` levels start open.
 * Every node's title is its dotted field name (`http.status`, `tags.0`) as used by filters and columns; leaf rows
 * and summaries carry it as `data-jp` too (context menus: copy path, copy subtree, filter by this field).
 */
export function jsonTreeHtml(value: unknown, options: { openDepth?: number; path?: string; i18n?: I18n } = {}): string {
  const openDepth = options.openDepth ?? 2;
  const i18n = options.i18n ?? defaultI18n();
  let budget = MAX_NODES;
  const node = (key: string | null, v: unknown, path: string, depth: number): string => {
    if (--budget < 0) return budget === -1 ? '<div class="jt-row jt-more">…</div>' : '';
    const k = key == null ? '' : `<span class="jk" title="${esc(path)}">${esc(key)}</span>: `;
    if (v === null || typeof v !== 'object') return `<div class="jt-row" title="${esc(path)}" data-jp="${esc(path)}">${k}${leaf(v)}</div>`;
    const arr = Array.isArray(v);
    const entries: [string, unknown][] = arr ? (v as unknown[]).map((x, i) => [String(i), x]) : Object.entries(v as object);
    const brace = arr ? ['[', ']'] : ['{', '}'];
    if (!entries.length) return `<div class="jt-row">${k}<span class="jv">${brace.join('')}</span></div>`;
    const sum = `${k}<span class="jt-sum">${brace[0]}${esc(i18n.t(arr ? 'json.items' : 'json.keys', { count: entries.length }))}${brace[1]}</span>`;
    const kids = entries.map(([ck, cv]) => node(ck, cv, path ? `${path}.${ck}` : ck, depth + 1)).join('');
    return `<details class="jt"${depth < openDepth ? ' open' : ''}><summary data-jp="${esc(path)}">${sum}</summary><div class="jt-kids">${kids}</div></details>`;
  };
  return `<div class="jtree">${node(null, value, options.path ?? '', 0)}</div>`;
}

/**
 * A JSON object or array inside a text: the whole text, or from the first `{` / `[` to the end
 * (`payload {"a":1}`). Returns null for plain values or invalid JSON.
 */
export function embeddedJson(text: string | undefined): { prefix: string; value: object } | null {
  if (!text || text.length < 2) return null;
  const t = text.trimEnd();
  const last = t[t.length - 1];
  if (last !== '}' && last !== ']') return null;
  let tries = 0;
  for (let i = 0; i < t.length && i < 2000 && tries < 20; i++) {
    const c = t[i];
    if (c !== '{' && c !== '[') continue;
    if ((c === '{') !== (last === '}')) continue;
    tries++;
    try {
      const v = JSON.parse(t.slice(i));
      if (v && typeof v === 'object') return { prefix: t.slice(0, i).trim(), value: v };
    } catch { /* try the next opening brace */ }
  }
  return null;
}

/** Does a parsed JSON object contain nested objects or arrays (otherwise the field table says it all)? */
export function isNested(v: unknown): boolean {
  return !!v && typeof v === 'object' && Object.values(v as object).some((x) => x !== null && typeof x === 'object');
}
