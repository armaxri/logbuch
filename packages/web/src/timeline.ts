import type { LogEntry } from '@logbuch/core';

export interface TimelineCallbacks {
  /** Jump to the first entry of a bucket (index into the entries passed to `update`). */
  onJump(index: number): void;
  /** Drag selected a time range; null clears it. */
  onRange(from: number | null, to: number | null): void;
  formatTime(key: number): string;
  /** Ctrl/⌘ + wheel: zoom by `factor` around time `t`. */
  onZoom?(factor: number, t: number): void;
  /** Horizontal wheel: pan by a fraction of the visible width. */
  onPan?(fraction: number): void;
}

interface Bucket { from: number; to: number; err: number; warn: number; other: number; first: number }

/** Small histogram of entries over time: errors red, warnings amber, rest muted. Click jumps, drag filters. */
export class Timeline {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private tip: HTMLDivElement;
  private buckets: Bucket[] = [];
  private min = 0;
  private max = 0;
  private drag: { x0: number; x1: number } | null = null;
  /** Position of the zoomed range within all data (0..1), shown as a small overview bar. */
  private window: { a: number; b: number } | null = null;
  private colors = { err: '#ff6b6b', warn: '#f5a524', other: '#5b6678', sel: 'rgba(106,167,255,.25)' };

  constructor(private readonly cb: TimelineCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'timeline';
    this.el.title = 'Click: jump · drag: filter time range · double-click: clear time range';
    this.canvas = document.createElement('canvas');
    this.tip = document.createElement('div');
    this.tip.className = 'tip';
    this.el.append(this.canvas, this.tip);
    this.el.addEventListener('mousedown', (e) => this.down(e));
    this.el.addEventListener('mousemove', (e) => this.move(e));
    this.el.addEventListener('mouseleave', () => { this.tip.style.display = 'none'; });
    this.el.addEventListener('dblclick', () => this.cb.onRange(null, null));
    this.el.addEventListener('wheel', (ev) => {
      if (!this.buckets.length) return;
      if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); this.cb.onZoom?.(Math.exp(Math.max(-1, Math.min(1, ev.deltaY / 300))), this.keyAt(ev.offsetX)); }
      else if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) || ev.shiftKey) { ev.preventDefault(); this.cb.onPan?.((Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY) / Math.max(1, this.el.clientWidth)); }
    }, { passive: false });
  }

  /** Recompute buckets. `key` returns the time key (or null), `level` the canonical level. */
  update(entries: LogEntry[], key: (e: LogEntry) => number | null, level: (e: LogEntry) => string | undefined,
    range?: { from: number; to: number }, full?: { min: number; max: number }) {
    let min = Infinity, max = -Infinity;
    if (range) { min = range.from; max = range.to; }
    else for (const e of entries) { const k = key(e); if (k == null) continue; if (k < min) min = k; if (k > max) max = k; }
    this.window = range && full && full.max > full.min ? { a: (range.from - full.min) / (full.max - full.min), b: (range.to - full.min) / (full.max - full.min) } : null;
    const width = Math.max(50, this.el.clientWidth || 600);
    const n = Math.max(20, Math.min(400, Math.floor(width / 4)));
    this.buckets = [];
    if (!isFinite(min)) { this.min = this.max = 0; this.draw(); return; }
    if (max === min) max = min + 1;
    this.min = min; this.max = max;
    const size = (max - min) / n;
    for (let i = 0; i < n; i++) this.buckets.push({ from: min + i * size, to: min + (i + 1) * size, err: 0, warn: 0, other: 0, first: -1 });
    entries.forEach((e, i) => {
      const k = key(e);
      if (k == null || k < min || k > max) return;
      const b = this.buckets[Math.min(n - 1, Math.floor((k - min) / size))];
      const l = level(e);
      if (l === 'ERROR' || l === 'FATAL') b.err++; else if (l === 'WARN') b.warn++; else b.other++;
      if (b.first < 0) b.first = i;
    });
    this.draw();
  }

  get empty() { return !this.buckets.length; }

  private draw() {
    const light = (this.el.getRootNode() as ShadowRoot).host?.getAttribute('data-mode') === 'light';
    this.colors.other = light ? '#a8b3c0' : '#5b6678';
    const c = this.canvas, dpr = window.devicePixelRatio || 1;
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    const n = this.buckets.length;
    if (!n) return;
    const peak = Math.max(1, ...this.buckets.map((b) => b.err + b.warn + b.other));
    const bw = w / n, top = 4, avail = h - top - 2;
    this.buckets.forEach((b, i) => {
      const tot = b.err + b.warn + b.other;
      if (!tot) return;
      const H = Math.max(2, Math.sqrt(tot / peak) * avail); // sqrt keeps small bursts visible
      let y = h - 1;
      for (const [count, color] of [[b.other, this.colors.other], [b.warn, this.colors.warn], [b.err, this.colors.err]] as const) {
        if (!count) continue;
        const bh = Math.max(1, (H * count) / tot);
        g.fillStyle = color;
        g.fillRect(i * bw + 0.5, y - bh, Math.max(1, bw - 1), bh);
        y -= bh;
      }
    });
    if (this.window) {
      // overview: where the zoomed range lies within the whole log
      g.fillStyle = this.colors.other; g.globalAlpha = 0.35; g.fillRect(0, 0, w, 3);
      g.globalAlpha = 1; g.fillStyle = '#5aa9ff';
      g.fillRect(this.window.a * w, 0, Math.max(3, (this.window.b - this.window.a) * w), 3);
    }
    if (this.drag) {
      const [a, z] = [Math.min(this.drag.x0, this.drag.x1), Math.max(this.drag.x0, this.drag.x1)];
      g.fillStyle = this.colors.sel;
      g.fillRect(a, 0, z - a, h);
    }
  }

  /** Time and first line (index into the entries) at a viewport x position – for context menus. */
  at(clientX: number): { t: number; from: number; to: number; first: number } | null {
    if (!this.buckets.length) return null;
    const x = clientX - this.el.getBoundingClientRect().left;
    let b = this.bucketAt(x);
    const t = this.keyAt(x);
    if (b && b.first < 0) b = this.buckets.slice(this.buckets.indexOf(b)).find((y) => y.first >= 0) ?? b;
    return b ? { t, from: b.from, to: b.to, first: b.first } : null;
  }

  private keyAt(x: number) { return this.min + (x / this.el.clientWidth) * (this.max - this.min); }
  private bucketAt(x: number) { return this.buckets[Math.min(this.buckets.length - 1, Math.max(0, Math.floor((x / this.el.clientWidth) * this.buckets.length)))]; }

  private down(e: MouseEvent) {
    if (!this.buckets.length || e.button !== 0) return;
    const x0 = e.offsetX;
    this.drag = { x0, x1: x0 };
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', mv);
      window.removeEventListener('mouseup', up);
      const d = this.drag!;
      this.drag = null;
      if (Math.abs(d.x1 - d.x0) < 4) {
        let b = this.bucketAt(d.x0);
        if (b?.first < 0) b = this.buckets.slice(this.buckets.indexOf(b)).find((x) => x.first >= 0) ?? b;
        if (b && b.first >= 0) this.cb.onJump(b.first);
        this.draw();
      } else {
        const [a, z] = [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)];
        this.cb.onRange(this.keyAt(a), this.keyAt(z));
      }
      ev.preventDefault();
    };
    const mv = (ev: MouseEvent) => {
      const r = this.el.getBoundingClientRect();
      this.drag!.x1 = Math.max(0, Math.min(r.width, ev.clientX - r.left));
      this.draw();
    };
    window.addEventListener('mousemove', mv);
    window.addEventListener('mouseup', up);
  }

  private move(e: MouseEvent) {
    const b = this.bucketAt(e.offsetX);
    if (!b) return;
    this.tip.style.display = 'block';
    this.tip.textContent = `${this.cb.formatTime(b.from)} · ${b.err + b.warn + b.other} lines${b.err ? ` · ${b.err} errors` : ''}${b.warn ? ` · ${b.warn} warnings` : ''}`;
    const tw = this.tip.offsetWidth;
    this.tip.style.left = `${Math.max(2, Math.min(this.el.clientWidth - tw - 2, e.offsetX + 10))}px`;
  }
}
