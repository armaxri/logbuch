/**
 * Icons of the viewer chrome, by stable key. The defaults are text glyphs; a host replaces any of them with
 * `viewer.icons = { close: '<svg …>' }` (an SVG string or an element, used as given – it should be
 * `currentColor`-based and about 1em in size). Icons are decorative (`aria-hidden`); the accessible name comes from
 * the text next to them or the button's label.
 */
export const DEFAULT_ICONS = {
  close: '✕',
  menu: '⋯',
  sidebar: '☰',
  swap: '⇄',
  add: '＋',
  remove: '－',
  edit: '✎',
  show: '👁',
  expand: '▸',
  expanded: '▾',
  unfold: '▴',
  prev: '‹',
  next: '›',
  up: '▲',
  down: '▼',
  newLines: '↓',
  onlyMatches: '⏷',
  bell: '🔔',
  bellOff: '🔕',
  note: '📝',
  anchor: '⚓',
  timer: '⏱',
  pause: '⏸',
  chart: '📈',
  stateMachine: '🚦',
  warning: '⚠',
  error: '✖',
  info: 'ⓘ',
  reconnect: '⟳',
  search: '🔍',
  detected: '✨',
  clockShift: '⇄',
  continuation: '⤵',
  check: '✓',
  submenu: '▸',
  plainVariant: 'Aa',
  emojiVariant: '😀',
} as const;

export type IconKey = keyof typeof DEFAULT_ICONS;
/** `viewer.icons`: an SVG string or an element per key. */
export type IconOverrides = { [K in IconKey]?: string | Element };
