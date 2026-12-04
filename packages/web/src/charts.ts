import { isSafeColor } from '@logbuch/core';
import type { MetricSeries } from '@logbuch/core';
import { esc, onPress } from './util';
import { defaultI18n, type I18n } from './i18n';
import { attachZoom, type ZoomCallbacks } from './zoom';

export interface ChartCallbacks extends ZoomCallbacks {
  /** Jump to the line of a data point. */
  onJump(id: number): void;
  /** Hover moved to a time key (null: left the charts) – used to show a cursor in all charts. */
  onCursor(t: number | null): void;
  onEdit(metric: string): void;
  onRemove(metric: string): void;
  formatTime(key: number): string;
  /** Texts, numbers and icons (the viewer's). */
  i18n?: I18n;
}

const PALETTE = ['#5aa9ff', '#f5a524', '#46c37b', '#ff6b6b', '#c084fc', '#7fc8c2', '#e879f9', '#a3e635'];
const H = 64;
export const MIN_CHART_HEIGHT = H;

interface Chart {
  name: string;
  series: (MetricSeries & { stroke: string })[];
  box: HTMLDivElement;
  canvas: HTMLCanvasElement;
  legend: HTMLDivElement;
  base: HTMLCanvasElement | null;
  lo: number;
  hi: number;
}

/** A chart value: whole numbers from 1000 on, else two (below 10) or one decimal; no thousands separators. */
const fmt = (v: number, i18n: I18n) => {
  if (Math.abs(v) >= 1000 || Number.isInteger(v)) return i18n.format(Math.round(v) || 0, { useGrouping: false, maximumFractionDigits: 0 });
  const d = Math.abs(v) < 10 ? 2 : 1;
  return i18n.format(v, { useGrouping: false, minimumFractionDigits: d, maximumFractionDigits: d });
};

/** Index of the last point with t <= key (or 0). */
function at(t: number[], key: number): number {
  let lo = 0, hi = t.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (t[mid] <= key) lo = mid; else hi = mid - 1; }
  return lo;
}

/**
 * Small multiples of metric series on one shared time axis (the axis of the timeline).
 * Several series of one metric (e.g. per host) share a chart; every metric gets its own chart.
 */
export class Charts {
  readonly el: HTMLDivElement;
  private charts: Chart[] = [];
  private min = 0;
  private max = 1;
  private cursor: number | null = null;
  private marker: number | null = null;
  private colors = { fg: '#d6dde8', muted: '#8592a6', line: '#262e3a', cursor: '#5aa9ff' };
  /** Series colours; warn/ok/error entries follow the theme tokens. */
  private palette = PALETTE;
  /** Height of every chart in px. */
  chartHeight = H;
  /** Metric names that come from the configuration (cannot be edited or removed, only hidden). */
  configured = new Set<string>();

  private get i18n(): I18n { return this.cb.i18n ?? defaultI18n(); }

  constructor(private readonly cb: ChartCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'charts';
    this.el.addEventListener('mousemove', (ev) => {
      const c = this.chartAt(ev);
      if (!c) return;
      this.cb.onCursor(this.timeAt(c, ev));
    });
    this.el.addEventListener('mouseleave', () => this.cb.onCursor(null));
    const zoom = attachZoom(this.el, (canvas, x) => { const r = canvas.getBoundingClientRect(); return this.min + ((x - r.left) / Math.max(1, r.width)) * (this.max - this.min); }, cb);
    onPress(this.el, (_ev, btn) => {
      const name = btn.closest<HTMLElement>('[data-chart]')!.dataset.chart!;
      const metrics = this.charts.find((c) => c.name === name)?.series.map((s) => s.metric) ?? [name];
      for (const m of new Set(metrics)) btn.dataset.ca === 'edit' ? this.cb.onEdit(m) : this.cb.onRemove(m);
    }, '[data-ca]');
    this.el.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('[data-ca]')) return;
      const c = this.chartAt(ev);
      if (!c || zoom.dragged()) return;
      const id = this.nearest(c, this.timeAt(c, ev));
      if (id != null) this.cb.onJump(id);
    });
  }

  /** Id of the data point nearest to time `key` in any series of the chart. */
  private nearest(c: Chart, key: number): number | null {
    let best: { id: number; d: number } | null = null;
    for (const s of c.series) {
      if (!s.t.length) continue;
      const i = at(s.t, key);
      for (const j of [i, i + 1]) {
        if (j >= s.t.length) continue;
        const d = Math.abs(s.t[j] - key);
        if (!best || d < best.d) best = { id: s.ids[j], d };
      }
    }
    return best?.id ?? null;
  }

  /**
   * The chart under a pointer event (for context menus): its name, the metrics drawn in it and – on the canvas –
   * the time there and the nearest data point.
   */
  hitAt(ev: { target: EventTarget | null; clientX: number }): { name: string; metrics: string[]; t: number | null; nearest: number | null } | null {
    const box = (ev.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-chart]');
    const c = box ? this.charts.find((x) => x.box === box) : undefined;
    if (!c) return null;
    const onCanvas = !!(ev.target as HTMLElement).closest('canvas');
    const t = onCanvas ? this.timeAt(c, ev as MouseEvent) : null;
    return { name: c.name, metrics: [...new Set(c.series.map((s) => s.metric))], t, nearest: t == null ? null : this.nearest(c, t) };
  }

  get size() { return this.charts.length; }

  private chartAt(ev: MouseEvent): Chart | undefined {
    const box = (ev.target as HTMLElement).closest<HTMLElement>('[data-chart]');
    if (!box || !(ev.target as HTMLElement).closest('canvas')) return undefined;
    return this.charts.find((c) => c.box === box);
  }

  private timeAt(c: Chart, ev: MouseEvent): number {
    const r = c.canvas.getBoundingClientRect();
    return this.min + ((ev.clientX - r.left) / Math.max(1, r.width)) * (this.max - this.min);
  }

  /** Replace all series; `min`/`max` is the shared time range. */
  update(series: MetricSeries[], min: number, max: number) {
    const cs = getComputedStyle(this.el);
    const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
    this.colors = { fg: v('--lb-fg', '#d6dde8'), muted: v('--lb-muted', '#8592a6'), line: v('--lb-line', '#262e3a'), cursor: v('--lb-accent', '#5aa9ff') };
    this.palette = PALETTE.map((p) => (p === '#f5a524' ? v('--lb-warn', p) : p === '#46c37b' ? v('--lb-good', p) : p === '#ff6b6b' ? v('--lb-err-line', p) : p));
    this.min = min; this.max = max > min ? max : min + 1;
    const groups = new Map<string, MetricSeries[]>();
    for (const s of series) { let g = groups.get(s.chart); if (!g) groups.set(s.chart, (g = [])); g.push(s); }
    // rebuild DOM only when the set of charts changed
    const names = [...groups.keys()];
    if (names.join('\u0000') !== this.charts.map((c) => c.name).join('\u0000')) {
      this.el.innerHTML = '';
      this.charts = names.map((name) => {
        const box = document.createElement('div');
        box.className = 'chart';
        box.dataset.chart = name;
        const head = document.createElement('div');
        head.className = 'chead';
        const legend = document.createElement('div');
        legend.className = 'legend';
        const canvas = document.createElement('canvas');
        canvas.setAttribute('role', 'img');
        head.append(legend);
        box.append(head, canvas);
        this.el.appendChild(box);
        return { name, series: [], box, canvas, legend, base: null, lo: 0, hi: 1 };
      });
    }
    for (const c of this.charts) {
      const list = groups.get(c.name)!;
      c.series = list.map((s, i) => ({ ...s, stroke: isSafeColor(s.color) && (list.length === 1 || i === 0) ? s.color : this.palette[i % this.palette.length] }));
      this.drawBase(c);
      this.renderLegend(c);
      this.describe(c);
    }
    this.drawOverlays();
  }

  /** Show a time cursor (hover) in every chart; null hides it. */
  setCursor(t: number | null) {
    this.cursor = t;
    for (const c of this.charts) this.renderLegend(c);
    this.drawOverlays();
  }

  /** Mark the time of the selected line. */
  setMarker(t: number | null) {
    this.marker = t;
    this.drawOverlays();
  }

  /** Text alternative of a chart canvas: name, range and the last value of every series. */
  private describe(c: Chart) {
    const t = this.i18n;
    const unit = c.series[0]?.unit ? ` ${c.series[0].unit}` : '';
    const count = c.series[0]?.kind === 'count';
    const parts = c.series.map((s) => {
      const name = s.key || (c.series.length > 1 ? s.metric : '');
      const last = s.v.length ? (count ? t.t('chart.seriesLines', { count: s.v.length }) : t.t('chart.seriesLast', { value: fmt(s.v[s.v.length - 1], t), unit })) : t.t('chart.noValues');
      return name ? t.t('chart.seriesNamed', { name, value: last }) : last;
    });
    const head = count ? t.t('chart.labelCount', { name: c.name }) : t.t('chart.labelRange', { name: c.name, lo: fmt(c.lo, t), hi: fmt(c.hi, t), unit });
    const label = parts.length ? t.t('chart.labelSeries', { chart: head, series: parts.join('; ') }) : head;
    if (c.canvas.getAttribute('aria-label') !== label) c.canvas.setAttribute('aria-label', label);
  }

  private renderLegend(c: Chart) {
    const t = this.i18n;
    const unit = c.series[0]?.unit ? ` ${c.series[0].unit}` : '';
    const count = c.series[0]?.kind === 'count';
    const items = c.series.map((s) => {
      let val = '';
      if (s.v.length) {
        if (count) val = this.cursor == null ? t.t('chart.countValue', { count: s.v.length }) : '';
        else {
          const i = this.cursor == null ? s.v.length - 1 : at(s.t, this.cursor);
          val = `${fmt(s.v[i], t)}${unit}`;
        }
      }
      const label = s.key || (c.series.length > 1 ? s.metric : '');
      return `<span class="li"><i data-css="background:${esc(s.stroke)}"></i>${label ? `${esc(label)} ` : ''}<b>${esc(val)}</b></span>`;
    }).join('');
    const own = c.series.some((s) => !this.configured.has(s.metric));
    const when = this.cursor != null ? `<span class="when">${esc(this.cb.formatTime(this.cursor))}</span>` : '';
    c.legend.innerHTML = `<span class="cn">${esc(c.name)}${count ? ` <span class="u">${esc(t.t('chart.perInterval'))}</span>` : unit ? ` <span class="u">(${esc(unit.trim())})</span>` : ''}</span>${items}${when}<span class="sp"></span>`
      + `<span class="range">${count ? '' : esc(t.t('chart.range', { lo: fmt(c.lo, t), hi: fmt(c.hi, t) }))}</span>`
      + `<button data-ca="edit" title="${esc(t.t(own ? 'chart.edit' : 'chart.editConfigured'))}">${t.icon('edit')}</button>`
      + `<button data-ca="remove" title="${esc(t.t(own ? 'chart.remove' : 'chart.hide'))}">${t.icon('close')}</button>`;
  }

  /** Draw the series into an offscreen canvas; hover only blits it and adds the cursor. */
  private drawBase(c: Chart) {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(50, c.canvas.clientWidth || this.el.clientWidth || 600);
    const W = Math.round(w * dpr), Hpx = Math.round(this.chartHeight * dpr);
    c.canvas.style.height = `${this.chartHeight}px`;
    const base = c.base ?? document.createElement('canvas');
    base.width = W; base.height = Hpx;
    c.canvas.width = W; c.canvas.height = Hpx;
    c.base = base;
    const g = base.getContext('2d')!;
    g.clearRect(0, 0, W, Hpx);
    const pad = 4 * dpr, span = this.max - this.min;
    const x = (t: number) => ((t - this.min) / span) * (W - 1);
    const count = c.series[0]?.kind === 'count';

    // values per pixel column (counts per bucket for count metrics)
    const cols = c.series.map((s) => {
      if (count) {
        const bw = Math.max(1, Math.round(4 * dpr)), n = Math.ceil(W / bw);
        const b = new Float64Array(n);
        for (const t of s.t) if (t >= this.min && t <= this.max) b[Math.min(n - 1, Math.floor(x(t) / bw))]++;
        return { bw, b };
      }
      return null;
    });
    let lo = Infinity, hi = -Infinity;
    c.series.forEach((s, i) => {
      if (count) { for (const n of cols[i]!.b) hi = Math.max(hi, n); lo = 0; }
      else if (s.t.length) {
        // points in the window plus one neighbour on each side, so lines crossing the window stay inside
        const i0 = at(s.t, this.min), i1 = Math.min(s.t.length - 1, at(s.t, this.max) + 1);
        for (let i = i0; i <= i1; i++) { const v = s.v[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      }
    });
    if (!isFinite(lo)) { lo = 0; hi = 1; }
    if (hi === lo) { hi += 1; lo -= count ? 0 : 1; }
    const m = count ? 0 : (hi - lo) * 0.08;
    c.lo = lo; c.hi = hi;
    const y = (v: number) => Hpx - pad - ((v - (lo - m)) / (hi + m - (lo - m))) * (Hpx - 2 * pad);

    g.strokeStyle = this.colors.line; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, Math.round(Hpx / 2) + 0.5); g.lineTo(W, Math.round(Hpx / 2) + 0.5); g.stroke();

    c.series.forEach((s, si) => {
      g.strokeStyle = s.stroke; g.fillStyle = s.stroke; g.lineWidth = 1.5 * dpr;
      if (count) {
        const { bw, b } = cols[si]!;
        g.globalAlpha = c.series.length > 1 ? 0.75 : 0.9;
        const off = c.series.length > 1 ? (si * bw) / c.series.length : 0, w1 = c.series.length > 1 ? Math.max(1, bw / c.series.length) : Math.max(1, bw - dpr);
        b.forEach((n, i) => { if (n) g.fillRect(i * bw + off, y(n), w1, Hpx - pad - y(n)); });
        g.globalAlpha = 1;
        return;
      }
      if (!s.t.length) return;
      const i0 = at(s.t, this.min), i1 = Math.min(s.t.length - 1, at(s.t, this.max) + 1);
      const vis = i1 - i0 + 1;
      if (vis <= W / 2) {
        g.beginPath();
        for (let i = i0; i <= i1; i++) (i > i0 ? g.lineTo(x(s.t[i]), y(s.v[i])) : g.moveTo(x(s.t[i]), y(s.v[i])));
        g.stroke();
        if (vis <= W / 8) for (let i = i0; i <= i1; i++) { g.beginPath(); g.arc(x(s.t[i]), y(s.v[i]), 2 * dpr, 0, Math.PI * 2); g.fill(); }
        return;
      }
      // dense: min/max band per pixel column plus a line through the column means
      const n = W;
      const mn = new Float64Array(n).fill(Infinity), mx = new Float64Array(n).fill(-Infinity), sum = new Float64Array(n), cnt = new Uint32Array(n);
      s.t.forEach((t, i) => { if (t < this.min || t > this.max) return; const c2 = Math.min(n - 1, Math.max(0, Math.round(x(t)))); const v = s.v[i]; if (v < mn[c2]) mn[c2] = v; if (v > mx[c2]) mx[c2] = v; sum[c2] += v; cnt[c2]++; });
      g.globalAlpha = 0.25;
      for (let i = 0; i < n; i++) if (cnt[i]) g.fillRect(i, y(mx[i]), 1, Math.max(1, y(mn[i]) - y(mx[i])));
      g.globalAlpha = 1;
      g.beginPath();
      let started = false;
      for (let i = 0; i < n; i++) if (cnt[i]) { const yy = y(sum[i] / cnt[i]); if (started) g.lineTo(i, yy); else { g.moveTo(i, yy); started = true; } }
      g.stroke();
    });
  }

  private drawOverlays() {
    for (const c of this.charts) {
      if (!c.base) continue;
      const g = c.canvas.getContext('2d')!;
      const W = c.canvas.width, Hpx = c.canvas.height, dpr = window.devicePixelRatio || 1;
      g.clearRect(0, 0, W, Hpx);
      g.drawImage(c.base, 0, 0);
      const line = (t: number, dash: number[], color: string) => {
        const xx = Math.round(((t - this.min) / (this.max - this.min)) * (W - 1)) + 0.5;
        g.save(); g.strokeStyle = color; g.lineWidth = dpr; g.setLineDash(dash.map((d) => d * dpr));
        g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx, Hpx); g.stroke(); g.restore();
      };
      if (this.marker != null) line(this.marker, [3, 3], this.colors.muted);
      if (this.cursor != null) line(this.cursor, [], this.colors.cursor);
    }
  }

  /** Re-draw after a size change. */
  resize() {
    for (const c of this.charts) this.drawBase(c);
    this.drawOverlays();
  }
}
