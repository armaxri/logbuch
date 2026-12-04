import { isSafeColor } from '@logbuch/core';
import type { MachineResult, StateSegment, StateTransition } from '@logbuch/core';
import { esc, onPress } from './util';
import { defaultI18n, type I18n } from './i18n';
import { attachZoom, type ZoomCallbacks } from './zoom';

export interface StateLanesCallbacks extends ZoomCallbacks {
  onJump(id: number): void;
  onCursor(t: number | null): void;
  onEdit(machine: string): void;
  onRemove(machine: string): void;
  formatTime(key: number): string;
  /** Texts, numbers and icons (the viewer's). */
  i18n?: I18n;
}

const LANE = 18;
const PALETTE = ['#5aa9ff', '#c084fc', '#7fc8c2', '#e879f9', '#a3e635', '#94a3b8'];

/** Colour by meaning of the state name, then by palette. */
function stateColor(state: string, i: number, colors?: Record<string, string>, tok: { good: string; warn: string; err: string } = { good: '#46c37b', warn: '#f5a524', err: '#ff6b6b' }): string {
  if (colors?.[state] && isSafeColor(colors[state])) return colors[state];
  const s = state.toLowerCase();
  // whole words only: "upgrade_failed" is not "up", "disconnected" is not "connected"
  if (/(^|[_\W])(run|running|online|up|ok|ready|connected|active|idle|done|success)($|[_\W])/.test(s)) return tok.good;
  if (/reconnect|retry|recover|resync/.test(s)) return '#c084fc';
  if (/degrad|warn|slow|busy|pending|wait/.test(s)) return tok.warn;
  if (/off|down|fail|error|crash|stop|dead|lost|fault|abort|disconnect/.test(s)) return tok.err;
  if (/init|boot|start|load|connect/.test(s)) return '#5aa9ff';
  return PALETTE[i % PALETTE.length];
}

const dur = (ms: number, t: I18n) => (ms < 1000 ? t.t('unit.ms', { n: Math.round(ms) })
  : ms < 60_000 ? t.t('unit.s', { n: ms / 1000, digits: 1 })
    : ms < 3_600_000 ? t.t('unit.minS', { min: Math.floor(ms / 60_000), s: Math.round((ms % 60_000) / 1000) })
      : t.t('unit.h', { n: ms / 3_600_000, digits: 1 }));

interface Block {
  r: MachineResult;
  box: HTMLDivElement;
  head: HTMLDivElement;
  canvas: HTMLCanvasElement;
  base: HTMLCanvasElement;
  colors: Map<string, string>;
}

/**
 * State machines as lanes on the shared time axis: one block per machine, one lane per instance (key),
 * coloured segments per state and red marks for transitions that are not allowed.
 */
export class StateLanes {
  readonly el: HTMLDivElement;
  private blocks: Block[] = [];
  private min = 0;
  private max = 1;
  private cursor: number | null = null;
  private marker: number | null = null;
  private hover: { b: Block; lane: number; seg: StateSegment } | null = null;
  private violationIdx = new Map<string, number>();
  private defColors: Record<string, Record<string, string> | undefined> = {};
  /** Machines from the configuration (✕ hides them instead of removing). */
  configured = new Set<string>();

  private get i18n(): I18n { return this.cb.i18n ?? defaultI18n(); }

  constructor(private readonly cb: StateLanesCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'states';
    this.el.addEventListener('mousemove', (ev) => {
      const hit = this.hit(ev);
      this.setHover(hit && hit.seg ? { b: hit.b, lane: hit.lane, seg: hit.seg } : null);
      this.cb.onCursor(hit ? hit.t : null);
    });
    this.el.addEventListener('mouseleave', () => { this.setHover(null); this.cb.onCursor(null); });
    const zoom = attachZoom(this.el, (canvas, x) => { const r = canvas.getBoundingClientRect(); return this.min + ((x - r.left) / Math.max(1, r.width)) * (this.max - this.min); }, cb);
    onPress(this.el, (_ev, b) => {
      if (b.dataset.viol) { this.nextViolation(b.dataset.viol); return; }
      const n = b.closest<HTMLElement>('[data-machine]')!.dataset.machine!;
      if (b.dataset.sa === 'edit') this.cb.onEdit(n); else this.cb.onRemove(n);
    }, '[data-viol],[data-sa]');
    this.el.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('[data-viol],[data-sa]')) return;
      const hit = this.hit(ev);
      if (!hit || zoom.dragged()) return;
      // a click near a transition jumps to it, otherwise to the start of the state
      const inst = hit.b.r.instances[hit.lane];
      const near = inst?.transitions.reduce<StateTransition | null>((best, x) => (Math.abs(x.t - hit.t) < (best ? Math.abs(best.t - hit.t) : Infinity) ? x : best), null);
      const px = (this.max - this.min) / Math.max(1, hit.b.canvas.clientWidth);
      if (near && Math.abs(near.t - hit.t) < 4 * px) this.cb.onJump(near.id);
      else if (hit.seg) this.cb.onJump(hit.seg.id);
    });
  }

  get size() { return this.blocks.length; }

  /** Update the headers only when the hovered segment changes (keeps their buttons clickable). */
  private setHover(h: { b: Block; lane: number; seg: StateSegment } | null) {
    if (h?.seg === this.hover?.seg && h?.b === this.hover?.b) return;
    const before = this.hover?.b;
    this.hover = h;
    for (const b of new Set([before, h?.b])) if (b) this.renderHead(b);
  }

  private hit(ev: MouseEvent): { b: Block; lane: number; t: number; seg: StateSegment | null } | null {
    const canvas = (ev.target as HTMLElement).closest('canvas');
    const b = this.blocks.find((x) => x.canvas === canvas);
    if (!b) return null;
    const r = b.canvas.getBoundingClientRect();
    const t = this.min + ((ev.clientX - r.left) / Math.max(1, r.width)) * (this.max - this.min);
    const lane = Math.floor((ev.clientY - r.top) / LANE);
    const inst = b.r.instances[lane];
    const seg = inst?.segments.find((s) => t >= s.from && t <= s.to) ?? null;
    return { b, lane, t, seg };
  }

  /**
   * The state machine under a pointer event (for context menus): its name and – on the lanes – the time, the
   * instance and state there and the line where that state began.
   */
  hitAt(ev: { target: EventTarget | null; clientX: number; clientY: number }): { name: string; violations: number; t: number | null; key: string | null; state: string | null; nearest: number | null } | null {
    const box = (ev.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-machine]');
    const b = box ? this.blocks.find((x) => x.box === box) : undefined;
    if (!b) return null;
    const hit = this.hit(ev as MouseEvent);
    const inst = hit ? b.r.instances[hit.lane] : undefined;
    return { name: b.r.name, violations: b.r.violations, t: hit?.t ?? null, key: inst?.key ?? null, state: hit?.seg?.state ?? null, nearest: hit?.seg?.id ?? null };
  }

  /** Jump to the next transition of machine `name` that is not allowed. */
  nextViolation(name: string) {
    const b = this.blocks.find((x) => x.r.name === name);
    if (!b) return;
    const all = b.r.instances.flatMap((i) => i.transitions.filter((x) => !x.allowed)).sort((a, z) => a.t - z.t);
    if (!all.length) return;
    const i = ((this.violationIdx.get(name) ?? -1) + 1) % all.length;
    this.violationIdx.set(name, i);
    this.cb.onJump(all[i].id);
  }

  update(results: MachineResult[], min: number, max: number, colors: Record<string, Record<string, string> | undefined>) {
    this.min = min; this.max = max > min ? max : min + 1;
    this.defColors = colors;
    const names = results.map((r) => `${r.name}\u0000${r.instances.length}`).join('\u0001');
    if (names !== this.blocks.map((b) => `${b.r.name}\u0000${b.r.instances.length}`).join('\u0001')) {
      this.el.innerHTML = '';
      this.blocks = results.map((r) => {
        const box = document.createElement('div');
        box.className = 'smachine';
        box.dataset.machine = r.name;
        const head = document.createElement('div');
        head.className = 'legend shead';
        const canvas = document.createElement('canvas');
        canvas.setAttribute('role', 'img');
        box.append(head, canvas);
        this.el.appendChild(box);
        return { r, box, head, canvas, base: document.createElement('canvas'), colors: new Map() };
      });
    }
    // fills behind dark labels: the bright status colours of the theme (--lb-*-bg tokens)
    const cs = getComputedStyle(this.el);
    const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
    const tok = { good: v('--lb-good-bg', '#46c37b'), warn: v('--lb-warn-bg', '#f5a524'), err: v('--lb-err-bg', '#ff6b6b') };
    this.blocks.forEach((b, i) => {
      b.r = results[i];
      b.box.dataset.machine = b.r.name;
      b.colors = new Map(b.r.states.map((s, k) => [s, stateColor(s, k, this.defColors[b.r.name], tok)]));
      this.drawBase(b);
      this.renderHead(b);
      this.describe(b);
    });
    this.drawOverlays();
  }

  setCursor(t: number | null) { this.cursor = t; this.drawOverlays(); }
  setMarker(t: number | null) { this.marker = t; this.drawOverlays(); }

  /** Text alternative of the lanes: the current state of every instance and the unexpected transitions. */
  private describe(b: Block) {
    const t = this.i18n;
    const now = b.r.instances.map((x) => t.t('state.instanceNow', { name: x.key || b.r.name, state: x.segments[x.segments.length - 1]?.state ?? t.t('state.noState') }));
    let label = t.t('state.label', { name: b.r.name, count: b.r.instances.length });
    if (now.length) label = t.t('state.labelNow', { label, now: `${now.slice(0, 12).join('; ')}${now.length > 12 ? ' …' : ''}` });
    if (b.r.violations) label = t.t('state.labelViolations', { label, count: b.r.violations });
    if (b.canvas.getAttribute('aria-label') !== label) b.canvas.setAttribute('aria-label', label);
  }

  private renderHead(b: Block) {
    const t = this.i18n;
    const h = this.hover && this.hover.b === b ? this.hover : null;
    const info = h
      ? `<span class="when">${esc(b.r.instances[h.lane]?.key || b.r.name)} · <b>${esc(h.seg.state)}</b> · ${esc(this.cb.formatTime(h.seg.from))} → ${esc(this.cb.formatTime(h.seg.to))} (${esc(dur(h.seg.to - h.seg.from, t))})</span>`
      : `${b.r.states.map((s) => `<span class="li"><i data-css="background:${esc(b.colors.get(s)!)}"></i>${esc(s)}</span>`).join('')}`;
    const viol = b.r.violations ? `<button class="viol" data-viol="${esc(b.r.name)}" title="${esc(t.t('state.nextViolation'))}">${t.icon('warning')} ${esc(t.t('state.unexpected', { count: b.r.violations }))}</button>` : '';
    const cfg = this.configured.has(b.r.name);
    b.head.innerHTML = `<span class="cn">${esc(b.r.name)} <span class="u">(${esc(t.t('state.instances', { count: b.r.instances.length }))})</span></span>${info}<span class="sp"></span>${viol}`
      + `<button data-sa="edit" title="${esc(t.t(cfg ? 'state.editConfigured' : 'state.edit'))}">${t.icon('edit')}</button>`
      + `<button data-sa="remove" title="${esc(t.t(cfg ? 'state.hide' : 'state.remove'))}">${t.icon('close')}</button>`;
  }

  private drawBase(b: Block) {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(50, b.canvas.clientWidth || this.el.clientWidth || 600);
    const lanes = Math.max(1, b.r.instances.length);
    const W = Math.round(w * dpr), H = Math.round(lanes * LANE * dpr);
    b.canvas.style.height = `${lanes * LANE}px`;
    b.canvas.width = W; b.canvas.height = H;
    b.base.width = W; b.base.height = H;
    const g = b.base.getContext('2d')!;
    g.clearRect(0, 0, W, H);
    const x = (t: number) => ((t - this.min) / (this.max - this.min)) * W;
    const cs = getComputedStyle(this.el);
    const fg = cs.getPropertyValue('--lb-fg').trim() || '#d6dde8';
    const bg = cs.getPropertyValue('--lb-panel').trim() || '#151a21';
    const onFill = cs.getPropertyValue('--lb-badge-fg').trim() || '#0b0e12', bad = cs.getPropertyValue('--lb-violation').trim() || '#ff3b3b';
    g.font = `${11 * dpr}px ${cs.getPropertyValue('--lb-ui').trim() || 'system-ui, sans-serif'}`;
    g.textBaseline = 'middle';
    b.r.instances.forEach((inst, lane) => {
      const y = lane * LANE * dpr, h = (LANE - 4) * dpr, top = y + 2 * dpr;
      const labelW = inst.key ? g.measureText(inst.key).width + 8 * dpr : 0;
      for (const s of inst.segments) {
        const x0 = Math.max(0, x(s.from)), x1 = Math.min(W, x(s.to));
        if (x1 < 0 || x0 > W) continue;
        const wSeg = Math.max(1, x1 - x0);
        g.fillStyle = b.colors.get(s.state)!;
        g.globalAlpha = 0.8;
        g.fillRect(x0, top, wSeg, h);
        g.globalAlpha = 1;
        const tx = Math.max(x0, labelW) + 4 * dpr; // keep state names clear of the lane label
        if (x1 - tx > g.measureText(s.state).width + 4 * dpr) {
          g.fillStyle = onFill;
          g.fillText(s.state, tx, top + h / 2);
        }
      }
      for (const tr of inst.transitions) if (!tr.allowed) {
        const xx = x(tr.t);
        g.fillStyle = bad;
        g.beginPath(); g.moveTo(xx - 4 * dpr, top); g.lineTo(xx + 4 * dpr, top); g.lineTo(xx, top + 6 * dpr); g.closePath(); g.fill();
        g.fillRect(xx - 0.75 * dpr, top, 1.5 * dpr, h);
      }
      // instance label on the left
      if (inst.key) {
        const label = inst.key;
        const tw = g.measureText(label).width + 8 * dpr;
        g.fillStyle = bg; g.globalAlpha = 0.85; g.fillRect(0, top, tw, h); g.globalAlpha = 1;
        g.fillStyle = fg; g.fillText(label, 4 * dpr, top + h / 2);
      }
    });
  }

  private drawOverlays() {
    const dpr = window.devicePixelRatio || 1;
    const cs = getComputedStyle(this.el);
    const accent = cs.getPropertyValue('--lb-accent').trim() || '#5aa9ff';
    const muted = cs.getPropertyValue('--lb-muted').trim() || '#8592a6';
    for (const b of this.blocks) {
      const g = b.canvas.getContext('2d')!;
      const W = b.canvas.width, H = b.canvas.height;
      g.clearRect(0, 0, W, H);
      g.drawImage(b.base, 0, 0);
      const line = (t: number, dash: number[], color: string) => {
        const xx = Math.round(((t - this.min) / (this.max - this.min)) * (W - 1)) + 0.5;
        g.save(); g.strokeStyle = color; g.lineWidth = dpr; g.setLineDash(dash.map((d) => d * dpr));
        g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx, H); g.stroke(); g.restore();
      };
      if (this.marker != null) line(this.marker, [3, 3], muted);
      if (this.cursor != null) line(this.cursor, [], accent);
    }
  }
}
