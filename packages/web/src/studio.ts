/**
 * Format studio: paste sample lines, click tokens to name fields, check the generated regex against all
 * samples and try filters on the result before saving the format.
 */
import {
  patternRegexes, LogStore, buildPattern, fieldName, parseQuery, suggestFields, tokenizeLine,
  type FormatDefinition, type LineToken, type LogbuchConfig,
} from '@logbuch/core';
import type { Dialogs } from './dialog';
import { esc, friendlyRegexError, short } from './util';
import type { I18n } from './i18n';

export interface StudioContext {
  dialogs: Dialogs;
  /** The viewer's configuration (user part, without defaults). */
  config: LogbuchConfig;
  /** Applies defaults like the viewer does. */
  withDefaults(config: LogbuchConfig): LogbuchConfig;
  builtins: FormatDefinition[];
  samples: string[];
  /** Custom format to edit. */
  edit?: FormatDefinition;
  onSave(def: FormatDefinition): void;
  copy(text: string): void;
  /** Texts and numbers (default: those of `dialogs`). */
  i18n?: I18n;
}

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const FIELDS = ['time', 'level', 'host', 'app', 'module', 'thread', 'file', 'line', 'msg'];
const MAX_PREVIEW = 300;

export function openFormatStudio(ctx: StudioContext): void {
  const custom = ctx.config.formats ?? [];
  let edit = ctx.edit;
  let lineNo = 0;
  let tokens: LineToken[] = [];
  let assign: Record<number, string> = {};
  let literal = new Set<number>();
  let active = -1;
  let manual = false;
  const i18n = ctx.i18n ?? ctx.dialogs.i18n;
  const t = i18n;
  const a = (k: Parameters<I18n['text']>[0]) => esc(i18n.text(k));

  const body = ctx.dialogs.show(t.t('studio.title'), `
<div class="studio">
  <div class="st-row">
    <label>${a('studio.startFrom')}<select data-s="base"><option value="">${a('studio.newFormat')}</option>${custom.filter((f) => (f.kind ?? 'regex') === 'regex').map((f) => `<option value="${esc(f.id)}" ${edit?.id === f.id ? 'selected' : ''}>${esc(f.name)} (${esc(f.id)})</option>`).join('')}</select></label>
    <label>${a('studio.name')}<input type="text" data-s="name" placeholder="${a('studio.namePlaceholder')}" required aria-describedby="lb-st-nameerr"><span class="st-err" data-s="nameErr" id="lb-st-nameerr"></span></label>
    <label>${a('studio.id')}<input type="text" data-s="id" placeholder="${a('studio.idPlaceholder')}" spellcheck="false"></label>
  </div>
  <label class="st-lbl">${a('studio.samples')}<textarea data-s="samples" rows="6" spellcheck="false" wrap="off"></textarea></label>
  <div class="st-lbl">${a('studio.fieldsOfLine')} <button class="ib" data-s="prev" title="${a('studio.prevLine')}" aria-label="${a('studio.prevLine')}">${i18n.icon('prev')}</button> <span data-s="lineNo"></span> <button class="ib" data-s="next" title="${a('studio.nextLine')}" aria-label="${a('studio.nextLine')}">${i18n.icon('next')}</button>
    <span class="hint">${i18n.html('studio.tokensHint')}</span></div>
  <div class="st-tokens" data-s="tokens"></div>
  <div class="st-pick" data-s="pick"></div>
  <label class="st-lbl">${a('studio.regex')} <span class="hint" data-s="manualHint"></span><input type="text" data-s="regex" spellcheck="false"></label>
  <div class="st-row st-test">
    <label>${a('studio.tryFilter')}<input type="text" data-s="query" placeholder="${a('studio.queryPlaceholder')}" spellcheck="false"></label>
  </div>
  <div class="st-sum" data-s="sum" role="status" aria-live="polite"></div>
  <div class="st-prev" data-s="preview"></div>
</div>`, `<span class="st-err st-saveerr" data-s="saveErr" role="alert"></span><button class="btn" data-dlg-close>${a('common.cancel')}</button><button class="btn" data-s="json">${a('studio.copyJson')}</button><button class="btn on" data-s="save">${a('studio.save')}</button>`);
  const dlg = body.closest<HTMLElement>('.dialog')!;
  dlg.classList.add('wide');
  const $ = <T extends HTMLElement = HTMLInputElement>(k: string) => dlg.querySelector<T>(`[data-s="${k}"]`)!;

  const samples = () => $<HTMLTextAreaElement>('samples').value.replace(/\r/g, '').split('\n').filter((l) => l.trim());

  const def = (): FormatDefinition => {
    const id = $('id').value.trim() || slug($('name').value) || 'new-format';
    const base: FormatDefinition = edit ? { ...edit } : { id, name: '' };
    const out: FormatDefinition = { ...base, id, name: $('name').value.trim() || id, kind: 'regex', patterns: [$('regex').value, ...(edit?.patterns?.slice(1) ?? [])] };
    // like the built-in formats: E/W/I, warning, err … become canonical levels
    if (/\(\?<level>/.test($('regex').value) && !out.transform?.level && !edit) out.transform = { ...out.transform, level: 'levelAlias' };
    return out;
  };

  const loadLine = (reset: boolean) => {
    const lines = samples();
    lineNo = Math.max(0, Math.min(lineNo, lines.length - 1));
    $('lineNo').textContent = lines.length ? t.t('studio.lineOf', { line: lineNo + 1, count: lines.length }) : '–';
    tokens = lines.length ? tokenizeLine(lines[lineNo]) : [];
    if (reset) { assign = suggestFields(tokens); literal = new Set(); active = -1; }
    renderTokens();
  };

  const regenerate = () => {
    if (!tokens.length) return;
    $('regex').value = buildPattern(tokens, assign, literal);
    manual = false;
    $('manualHint').textContent = '';
    refresh();
  };

  const msgIndex = () => Number(Object.keys(assign).find((k) => assign[+k] === 'msg') ?? Infinity);

  const renderTokens = () => {
    const mi = msgIndex();
    $('tokens').innerHTML = tokens.map((tk, i) => {
      const f = i >= mi ? (i === mi ? 'msg' : '') : assign[i];
      const cls = ['tok', tk.spaceBefore && i ? 'sp' : '', f ? 'on' : '', i > mi ? 'inmsg' : '', literal.has(i) ? 'lit' : '', i === active ? 'act' : ''].filter(Boolean).join(' ');
      return `<button class="${cls}" data-t="${i}" title="${esc(tk.kind)}" aria-pressed="${i === active}">${f ? `<span class="tf">${esc(f)}</span>` : literal.has(i) ? `<span class="tf">${a('studio.exact')}</span>` : ''}${esc(tk.text)}</button>`;
    }).join('');
    $('pick').innerHTML = active < 0 ? '' : `<span class="hint">${esc(t.t('studio.tokenIs', { text: short(tokens[active].text, 30) }))}</span>`
      + FIELDS.map((f) => `<button class="ib ${assign[active] === f ? 'on' : ''}" data-f="${f}">${f === 'msg' ? a('studio.msgField') : f}</button>`).join('')
      + `<span class="st-other"><input type="text" data-s="other" placeholder="${a('studio.otherField')}" spellcheck="false"><button class="ib" data-f="?">${a('studio.set')}</button></span>`
      + `<button class="ib" data-f="=">${a('studio.exactText')}</button><button class="ib" data-f="">${a('studio.anything')}</button>`;
  };

  const refresh = () => {
    const lines = samples();
    let def0: FormatDefinition;
    try { def0 = def(); patternRegexes(def0.patterns![0], ''); } catch (e) {
      $('sum').innerHTML = `<span class="bad">${esc(t.t('studio.invalidRegex', { why: friendlyRegexError((e as Error).message, i18n) }))}</span>`; $('preview').innerHTML = ''; return;
    }
    const cfg: LogbuchConfig = { ...ctx.config, formats: [def0, ...custom.filter((f) => f.id !== def0.id && f.id !== edit?.id)] };
    let store: LogStore;
    try { store = new LogStore(ctx.withDefaults(cfg), { builtins: ctx.builtins }); } catch (e) {
      $('sum').innerHTML = `<span class="bad">${esc((e as Error).message)}</span>`; return;
    }
    store.load(lines);
    const entries = store.entries;
    const mine = entries.filter((e) => e.format?.id === def0.id);
    const other = entries.filter((e) => !e.unparsed && e.format?.id !== def0.id);
    const none = entries.filter((e) => e.unparsed);
    let keep: Set<number> | null = null;
    const q = $('query').value.trim();
    let qInfo = '';
    if (q) {
      try {
        const terms = parseQuery(q, store.fieldAliases()).terms;
        const r = store.query({ terms, showUnparsed: true });
        keep = new Set(r.view.map((e) => e.id));
        qInfo = ` · ${i18n.html('studio.filterKeeps', { count: keep.size })}`;
      } catch (e) { qInfo = ` · <span class="bad">${esc((e as Error).message)}</span>`; }
    }
    $('sum').innerHTML = i18n.html('studio.matchCount', { mine: mine.length, total: entries.length }).replace('<b>', `<b class="${mine.length === entries.length ? 'ok' : ''}">`)
      + (other.length ? ` · ${esc(t.t('studio.otherFormats', { count: other.length, names: [...new Set(other.map((e) => e.format!.name))].join(', ') }))}` : '')
      + (none.length ? ` · <span class="bad">${esc(t.t('studio.unparsed', { count: none.length }))}</span>` : '') + qInfo;
    const fields = [...new Set(mine.flatMap((e) => Object.keys(e.fields)))].filter((f) => f !== 'fmt' && f !== 'origin');
    const shown = entries.slice(0, MAX_PREVIEW);
    $('preview').innerHTML = `<table><thead><tr><th>#</th>${fields.map((f) => `<th>${esc(f)}</th>`).join('')}</tr></thead><tbody>${shown.map((e) => {
      const cls = [e.unparsed ? 'un' : e.format?.id !== def0.id ? 'oth' : '', keep && !keep.has(e.id) ? 'out' : ''].filter(Boolean).join(' ');
      if (e.format?.id !== def0.id) return `<tr class="${cls}"><td>${e.line + 1}</td><td colspan="${Math.max(1, fields.length)}">${e.unparsed ? '' : `<i>${esc(e.format!.name)}:</i> `}${esc(short(e.raw, 300))}</td></tr>`;
      return `<tr class="${cls}"><td>${e.line + 1}</td>${fields.map((f) => `<td>${esc(short(e.fields[f] ?? '', 120))}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table>${entries.length > MAX_PREVIEW ? `<div class="hint">${esc(t.t('studio.moreLines', { count: entries.length - MAX_PREVIEW }))}</div>` : ''}`;
  };

  const startFrom = (f?: FormatDefinition) => {
    edit = f;
    $('name').value = f?.name ?? '';
    $('id').value = f?.id ?? '';
    if (f?.patterns?.[0]) { $('regex').value = f.patterns[0]; manual = true; $('manualHint').textContent = t.t('studio.fromFormat'); refresh(); }
    else regenerate();
    if (f?.samples?.length && !samples().length) { $<HTMLTextAreaElement>('samples').value = f.samples.join('\n'); loadLine(!f.patterns?.length); refresh(); }
  };

  // events
  $<HTMLTextAreaElement>('samples').value = ctx.samples.join('\n');
  let typing: ReturnType<typeof setTimeout> | undefined;
  $<HTMLTextAreaElement>('samples').addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => { const fresh = !tokens.length; loadLine(fresh); if (fresh && !manual) regenerate(); else refresh(); }, 250);
  });
  $('prev').addEventListener('click', () => { lineNo--; loadLine(true); if (!manual) regenerate(); });
  $('next').addEventListener('click', () => { lineNo++; loadLine(true); if (!manual) regenerate(); });
  $('tokens').addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-t]');
    if (!b) return;
    active = +b.dataset.t!;
    renderTokens();
  });
  const choose = (choice: string) => {
    let f = choice;
    literal.delete(active);
    if (f === '?') { const v = $('other').value.trim(); if (!v) return; f = fieldName(v); }
    if (f === '=') { literal.add(active); delete assign[active]; f = ''; }
    else if (f) {
      // a field is used once (unless the neighbour has it too: date and time written apart)
      for (const k of Object.keys(assign)) if (assign[+k] === f && Math.abs(+k - active) > 1) delete assign[+k];
      if (f === 'msg') for (const k of Object.keys(assign)) if (+k > active) delete assign[+k];
      assign[active] = f;
    } else delete assign[active];
    active = -1;
    ctx.dialogs.markDirty();
    renderTokens();
    regenerate();
  };
  $('pick').addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-f]');
    if (b && active >= 0) choose(b.dataset.f!);
  });
  $('pick').addEventListener('keydown', (ev) => {
    if ((ev as KeyboardEvent).key === 'Enter' && (ev.target as HTMLElement).dataset.s === 'other') { ev.preventDefault(); choose('?'); }
  });
  $('regex').addEventListener('input', () => { manual = true; $('manualHint').textContent = t.t('studio.edited'); refresh(); });
  $('query').addEventListener('input', () => refresh());
  $('name').addEventListener('input', () => { if (!edit && !$('id').dataset.touched) $('id').value = slug($('name').value); });
  $('id').addEventListener('input', () => { $('id').dataset.touched = '1'; });
  $<HTMLSelectElement>('base').addEventListener('change', () => startFrom(custom.find((f) => f.id === $<HTMLSelectElement>('base').value)));
  $('json').addEventListener('click', () => ctx.copy(JSON.stringify(withSamples(def()), null, 2)));
  const saveErr = (msg: string) => { $('saveErr').textContent = msg; };
  $('save').addEventListener('click', () => {
    saveErr(''); $('nameErr').textContent = ''; $('name').removeAttribute('aria-invalid');
    if (!$('name').value.trim()) {
      $('nameErr').textContent = t.t('studio.nameMissing');
      $('name').setAttribute('aria-invalid', 'true');
      saveErr(t.t('studio.needsName'));
      $('name').focus();
      return;
    }
    const d = withSamples(def());
    if (!d.patterns![0]) { saveErr(t.t('studio.regexEmpty')); $('regex').focus(); return; }
    try { patternRegexes(d.patterns![0], ''); } catch (e) { saveErr(t.t('studio.invalidRegex', { why: friendlyRegexError((e as Error).message, i18n) })); $('regex').focus(); return; }
    ctx.dialogs.dismiss();
    ctx.onSave(d);
  });
  $('name').addEventListener('input', () => { if ($('name').value.trim()) { $('nameErr').textContent = ''; $('name').removeAttribute('aria-invalid'); saveErr(''); } });

  const withSamples = (d: FormatDefinition): FormatDefinition => ({ ...d, samples: samples().slice(0, 3) });

  loadLine(true);
  if (edit) startFrom(edit); else regenerate();
}
