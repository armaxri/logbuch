/**
 * Parts of the viewer a host can switch off with `viewer.features = { charts: false, … }`. A feature that is off
 * disappears everywhere: toolbar, menus, sidebar, keyboard shortcuts and the shortcut help. Everything is on by
 * default; the older `no-*` attributes (`no-detect`, `no-drop`, `no-paste`, `no-theme-toggle`) still switch their
 * feature off.
 */
export const DEFAULT_FEATURES = {
  /** Build a format from the lines when none matches (banner: edit, keep, drop). */
  detectFormat: true,
  /** The format studio (create and edit formats from sample lines). */
  formatStudio: true,
  /** The format list in the sidebar (switch formats off / plain / emoji). */
  formatSelector: true,
  /** Watches: count and mark lines, notify about new ones, heartbeats. */
  watches: true,
  /** Value charts over time. */
  charts: true,
  /** State machines as lanes over time. */
  stateMachines: true,
  /** Spans (durations between start and end lines) and the span analysis. */
  spans: true,
  /** Compare the log with another one by message pattern. */
  compare: true,
  /** Paste a log with Ctrl/⌘ V. */
  paste: true,
  /** “Save to <file>” for watches, charts and state machines (`config-save`). */
  configSave: true,
  /** The theme choice in the View menu. */
  themeToggle: true,
  /** The timeline above the table. */
  timeline: true,
  /** Bookmarks and notes on lines (M, N, F2, the sidebar list). */
  bookmarks: true,
  /** Drop files onto the viewer. */
  dropFiles: true,
  /** Open files with a file picker (“Open log files…”). */
  openFiles: true,
  /** Time anchors (A, ⚓ at a time): later times show the difference. */
  anchors: true,
  /** Saved views (filters and layout by name). */
  views: true,
  /** Sharing in Export: the interactive page (.html) and the notes summary (.md). */
  share: true,
  /** Clock offsets per source (align sources, set an offset). */
  clockOffsets: true,
};

export type Feature = keyof typeof DEFAULT_FEATURES;
export type Features = { [K in Feature]?: boolean };

/**
 * Keyboard shortcuts of the viewer. Each can be switched off with `viewer.shortcuts = { find: false, … }` (e.g. when
 * the host owns Ctrl+F); `feature` names the feature it belongs to – it is off with that feature, too. `keys` is for
 * help texts; the text of each comes from the string table (`shortcut.<id>`).
 */
export const SHORTCUTS = [
  { id: 'find', keys: 'Ctrl/⌘ F' },
  { id: 'nextMatch', keys: 'Enter / ⇧ Enter' },
  { id: 'move', keys: '↑ ↓ PgUp PgDn' },
  { id: 'multiSelect', keys: 'Ctrl/⌘ click, ⇧ click' },
  { id: 'copy', keys: 'Ctrl/⌘ C' },
  { id: 'selectAll', keys: 'Ctrl/⌘ A' },
  { id: 'undo', keys: 'Ctrl/⌘ Z' },
  { id: 'filterValue', keys: 'Alt click' },
  { id: 'anchor', keys: 'A', feature: 'anchors' },
  { id: 'openSource', keys: 'Double-click a location' },
  { id: 'bookmark', keys: 'M', feature: 'bookmarks' },
  { id: 'note', keys: 'N · ⇧ M', feature: 'bookmarks' },
  { id: 'slash', keys: '/' },
  { id: 'nextMatchN', keys: 'n / ⇧ N' },
  { id: 'topEnd', keys: 'g / ⇧ G' },
  { id: 'nextBookmark', keys: 'F2 / ⇧ F2', feature: 'bookmarks' },
  { id: 'nextError', keys: 'E / ⇧ E' },
  { id: 'nextWarning', keys: 'W / ⇧ W' },
  { id: 'nextWatch', keys: 'H / ⇧ H', feature: 'watches' },
  { id: 'goTo', keys: 'Ctrl/⌘ G' },
  { id: 'pause', keys: 'P' },
  { id: 'home', keys: 'Home / End' },
  { id: 'escape', keys: 'Esc' },
  { id: 'contextMenu', keys: 'Shift+F10 / menu key' },
  { id: 'help', keys: '?' },
] as const satisfies readonly { id: string; keys: string; feature?: Feature }[];

export type ShortcutId = (typeof SHORTCUTS)[number]['id'];
export type Shortcuts = { [K in ShortcutId]?: boolean };
