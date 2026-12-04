/**
 * Reports: a Markdown summary of bookmarks and notes, and a self-contained HTML file that embeds
 * the viewer, the log and the UI state – it can still be filtered after it was sent around.
 */
import type { LogbuchConfig } from '@logbuch/core';
import type { ViewerState } from './viewer';

export interface ReportLine {
  /** 0-based line number in the report's own copy of the log (used to jump there). */
  line: number;
  time: string;
  level: string;
  origin?: string;
  message: string;
  raw: string;
  note?: string;
  color: string;
}

export interface ReportData {
  title: string;
  generated: string;
  sources: string[];
  filters: string[];
  totals: { entries: number; visible: number; unparsed: number };
  /** What the report misses, e.g. older lines dropped by the line limit or lines held back by Pause (shown as a warning). */
  incomplete?: string[];
  levels: [string, number][];
  bookmarks: ReportLine[];
  watches: { name: string; count: number }[];
}

export interface ReportPayload {
  config: LogbuchConfig;
  /** One text per origin (merged by time again when opened), or a single unnamed text. */
  sources: { name?: string; text: string }[];
  state: ViewerState;
}

const mdEsc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const htmlEsc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fence = (s: string) => { const n = Math.max(3, ...(s.match(/`+/g) ?? []).map((m) => m.length + 1)); return '`'.repeat(n); };

export function markdownReport(d: ReportData): string {
  const out: string[] = [`# ${d.title}`, ''];
  out.push(`- Generated: ${d.generated}`);
  if (d.sources.length) out.push(`- Sources: ${d.sources.join(', ')}`);
  out.push(`- Lines: ${d.totals.entries} (${d.totals.visible} visible with the filters below${d.totals.unparsed ? `, ${d.totals.unparsed} unparsed` : ''})`);
  if (d.incomplete?.length) out.push(`- **Incomplete:** ${d.incomplete.join('; ')}`);
  out.push(`- Filters: ${d.filters.length ? d.filters.join('; ') : 'none'}`);
  if (d.levels.length) out.push(`- Levels (visible): ${d.levels.map(([l, n]) => `${l} ${n}`).join(', ')}`);
  if (d.watches.length) out.push(`- Watches: ${d.watches.map((w) => `${w.name} ${w.count}`).join(', ')}`);
  out.push('', `## Notes and bookmarks (${d.bookmarks.length})`, '');
  if (!d.bookmarks.length) out.push('_No bookmarks._');
  else {
    out.push('| # | Line | Time | Level | Message | Note |', '| --- | --- | --- | --- | --- | --- |');
    d.bookmarks.forEach((b, i) => out.push(`| ${i + 1} | ${b.line + 1} | ${mdEsc(b.time)} | ${mdEsc(b.level)} | ${mdEsc(b.message)} | ${mdEsc(b.note ?? '')} |`));
    for (const [i, b] of d.bookmarks.entries()) {
      out.push('', `### ${i + 1}. Line ${b.line + 1}${b.origin ? ` · ${b.origin}` : ''}${b.time ? ` · ${b.time}` : ''}`, '');
      if (b.note) out.push(...b.note.split('\n').map((l) => `> ${l}`), '');
      const f = fence(b.raw);
      out.push(f, b.raw, f);
    }
  }
  return out.join('\n') + '\n';
}

/** JSON or JS that is safe inside a `<script>` element. */
const scriptSafe = (s: string) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\u0021--');
const LS = new RegExp(String.fromCharCode(0x2028), 'g'), PS = new RegExp(String.fromCharCode(0x2029), 'g');
const jsonSafe = (v: unknown) => scriptSafe(JSON.stringify(v)).replace(LS, '\\u2028').replace(PS, '\\u2029');

export function htmlReport(d: ReportData, payload: ReportPayload, bundle: string): string {
  const notes = d.bookmarks.map((b, i) => `<li data-line="${b.line}" title="Show this line"><i style="background:${htmlEsc(b.color)}"></i><span class="n">${i + 1}</span><span class="t">${htmlEsc(b.time || `line ${b.line + 1}`)}</span><span class="lv">${htmlEsc(b.level)}</span><span class="m">${htmlEsc(b.message || b.raw)}</span>${b.note ? `<span class="note">${htmlEsc(b.note)}</span>` : ''}</li>`).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Logbuch">
<title>${htmlEsc(d.title)}</title>
<style>
:root{color-scheme:light dark;--bg:#0e1116;--fg:#d6dde8;--muted:#8592a6;--line:#262e3a;--panel:#151a21;--accent:#5aa9ff;--note:#3a3320;--note-fg:#f3dc8b}
@media (prefers-color-scheme: light){:root{--bg:#fff;--fg:#1f2630;--muted:#5f6b7c;--line:#dde2ea;--panel:#f4f6f9;--accent:#2f6fd6;--note:#fff4c7;--note-fg:#5c4a00}}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font:13px system-ui,sans-serif}
body{display:flex;flex-direction:column}
header{border-bottom:1px solid var(--line);background:var(--panel);max-height:45vh;overflow:auto}
header summary{cursor:pointer;padding:10px 14px;font-size:15px;font-weight:600;list-style:none}
header summary::before{content:'▸ ';color:var(--muted)}
header details[open] summary::before{content:'▾ '}
.meta{display:flex;flex-wrap:wrap;gap:4px 18px;padding:0 14px 8px;color:var(--muted)}
.meta b{color:var(--fg);font-weight:500}
ol{list-style:none;margin:0;padding:0 8px 10px}
li{display:flex;gap:10px;align-items:baseline;padding:4px 6px;border-radius:5px;cursor:pointer}
li:hover{background:color-mix(in srgb,var(--accent) 14%,transparent)}
li i{width:4px;align-self:stretch;border-radius:2px;flex:none}
li .n{color:var(--muted);min-width:1.5em;text-align:right}
li .t{font-family:ui-monospace,monospace;white-space:nowrap}
li .lv{color:var(--muted);min-width:4em}
li .m{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,monospace}
li .note{flex:0 1 45%;background:var(--note);color:var(--note-fg);padding:1px 8px;border-radius:4px;white-space:pre-wrap}
.empty{padding:0 14px 10px;color:var(--muted)}
logbuch-viewer{flex:1;min-height:0}
</style>
</head>
<body>
<header><details open><summary>⚓ ${htmlEsc(d.title)}</summary>
<div class="meta"><span>Generated <b>${htmlEsc(d.generated)}</b></span>${d.sources.length ? `<span>Sources <b>${htmlEsc(d.sources.join(', '))}</b></span>` : ''}<span>Lines <b>${d.totals.entries}</b> · visible <b>${d.totals.visible}</b></span>${d.incomplete?.length ? `<span style="color:#cf222e">Incomplete: <b>${htmlEsc(d.incomplete.join('; '))}</b></span>` : ''}<span>Filters <b>${htmlEsc(d.filters.join('; ') || 'none')}</b></span>${d.levels.length ? `<span>Levels <b>${htmlEsc(d.levels.map(([l, n]) => `${l} ${n}`).join(', '))}</b></span>` : ''}</div>
${notes ? `<ol>${notes}</ol>` : '<div class="empty">No bookmarks.</div>'}
</details></header>
<logbuch-viewer id="viewer"></logbuch-viewer>
<script>${scriptSafe(bundle)}</script>
<script type="application/json" id="logbuch-report">${jsonSafe(payload)}</script>
<script>
(async () => {
  const data = JSON.parse(document.getElementById('logbuch-report').textContent);
  const v = document.getElementById('viewer');
  v.setConfig(data.config);
  v.setState(data.state);
  const named = data.sources.filter((s) => s.name);
  if (named.length) v.loadSources(named); else await v.load(data.sources.map((s) => s.text).join('\\n'));
  document.querySelectorAll('li[data-line]').forEach((li) => li.addEventListener('click', () => v.revealLine(+li.dataset.line)));
})();
</script>
</body>
</html>
`;
}
