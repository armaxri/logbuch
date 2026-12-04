// @vitest-environment happy-dom
/**
 * Overlay scrollbars (macOS) are drawn over the right edge of a list and covered the facet counts
 * (“Message patterns 12” showed as “1”). The viewer measures them with a probe and keeps that edge free.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { overlayScrollbars } from '../src/util';
import { STYLES } from '../src/styles';

const proto = HTMLElement.prototype;
const saved = { offsetWidth: Object.getOwnPropertyDescriptor(proto, 'offsetWidth'), clientWidth: Object.getOwnPropertyDescriptor(proto, 'clientWidth') };
function widths(offset: number, client: number) {
  Object.defineProperty(proto, 'offsetWidth', { configurable: true, get: () => offset });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => client });
}
afterEach(() => {
  for (const [k, d] of Object.entries(saved)) if (d) Object.defineProperty(proto, k, d);
});

describe('overlayScrollbars', () => {
  it('is true when a scrolling probe loses no width to its scrollbar', () => {
    widths(100, 100);
    expect(overlayScrollbars(document.body)).toBe(true);
  });

  it('is false for classic scrollbars that take room', () => {
    widths(100, 85);
    expect(overlayScrollbars(document.body)).toBe(false);
  });

  it('is false while nothing is laid out (the probe measures 0)', () => {
    widths(0, 0);
    expect(overlayScrollbars(document.body)).toBe(false);
  });

  it('measures inside the given element and leaves nothing behind', () => {
    widths(100, 100);
    const host = document.createElement('div');
    document.body.append(host);
    expect(overlayScrollbars(host)).toBe(true);
    expect(host.children.length).toBe(0);
  });

  it('lists keep their right edge free under overlay scrollbars, and counts do not shrink', () => {
    expect(STYLES).toMatch(/\.overlay-sb ul\{padding-right:14px\}/);
    expect(STYLES).toMatch(/li \.c\{flex:none;/);
  });
});
