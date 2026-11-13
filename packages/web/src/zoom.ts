/** Time zoom for chart-like canvases: Ctrl/⌘ + wheel (pinch) zooms, horizontal wheel pans, drag selects, double-click resets. */
export interface ZoomCallbacks {
  /** factor < 1 zooms in around time `t`. */
  onZoom(factor: number, t: number): void;
  /** Shift the visible range by a fraction of its width. */
  onPan(fraction: number): void;
  onRange(from: number, to: number): void;
  onReset(): void;
}

/**
 * `timeAtX(canvas, clientX)` maps a position to a time key. Returns `dragged()`, which tells a click handler that
 * the mouse button was released after a zoom drag (so it should not jump to a line).
 */
export function attachZoom(root: HTMLElement, timeAtX: (canvas: HTMLCanvasElement, clientX: number) => number, cb: ZoomCallbacks): { dragged(): boolean } {
  const timeAt = (ev: MouseEvent) => {
    const canvas = (ev.target as HTMLElement | null)?.closest?.('canvas');
    return canvas && root.contains(canvas) ? { t: timeAtX(canvas, ev.clientX), canvas } : null;
  };
  const sel = document.createElement('div');
  sel.className = 'zoomsel';
  let drag: { x0: number; t0: number; canvas: HTMLCanvasElement; moved: boolean } | null = null;
  let justDragged = false;

  root.addEventListener('wheel', (ev) => {
    const hit = timeAt(ev);
    if (!hit) return;
    if (ev.ctrlKey || ev.metaKey) {
      ev.preventDefault();
      cb.onZoom(Math.exp(Math.max(-1, Math.min(1, ev.deltaY / 300))), hit.t);
    } else if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) || ev.shiftKey) {
      ev.preventDefault();
      const d = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
      cb.onPan(d / Math.max(1, hit.canvas.clientWidth));
    }
  }, { passive: false });

  root.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    const hit = timeAt(ev);
    if (!hit) return;
    drag = { x0: ev.clientX, t0: hit.t, canvas: hit.canvas, moved: false };
    const up = (e: MouseEvent) => {
      window.removeEventListener('mousemove', mv);
      window.removeEventListener('mouseup', up);
      sel.remove();
      const d = drag;
      drag = null;
      if (!d?.moved) return;
      justDragged = true;
      setTimeout(() => { justDragged = false; }, 0);
      const r = d.canvas.getBoundingClientRect();
      const end = timeAtX(d.canvas, Math.max(r.left, Math.min(r.right, e.clientX)));
      const [a, b] = [Math.min(d.t0, end), Math.max(d.t0, end)];
      if (b > a) cb.onRange(a, b);
    };
    const mv = (e: MouseEvent) => {
      if (!drag) return;
      if (!drag.moved && Math.abs(e.clientX - drag.x0) < 5) return;
      drag.moved = true;
      const r = drag.canvas.getBoundingClientRect(), host = root.getBoundingClientRect();
      const x1 = Math.max(r.left, Math.min(r.right, e.clientX));
      sel.style.left = `${Math.min(drag.x0, x1) - host.left}px`;
      sel.style.width = `${Math.abs(x1 - drag.x0)}px`;
      sel.style.top = `${root.scrollTop}px`;
      sel.style.height = `${root.clientHeight}px`;
      if (!sel.isConnected) root.appendChild(sel);
    };
    window.addEventListener('mousemove', mv);
    window.addEventListener('mouseup', up);
  });

  root.addEventListener('dblclick', (ev) => { if (timeAt(ev)) cb.onReset(); });
  return { dragged: () => justDragged };
}
