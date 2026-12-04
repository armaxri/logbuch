import { defineLogbuchViewer } from './viewer';
import { defineLogbuchSplit } from './split';

export { LogbuchViewer, defineLogbuchViewer, migrateState, VIEWER_STATE_VERSION } from './viewer';
export { I18n, markup } from './i18n';
export type { TextHelpers } from './i18n';
export { DEFAULT_STRINGS } from './strings';
export type { StringKey, StringArgs, StringOverrides, Strings } from './strings';
export { DEFAULT_ICONS } from './icons';
export type { IconKey, IconOverrides } from './icons';
export { DEFAULT_FEATURES, SHORTCUTS } from './features';
export type { Feature, Features, ShortcutId, Shortcuts } from './features';
export { LogbuchSplit, defineLogbuchSplit } from './split';
export type { SplitLayout, PaneOptions } from './split';
export type { OpenSourceDetail, EntryDetail, ExportDetail, ExportKind, ExportOptions, ExportScope, ViewerState, ConfigItemKind, RedactOption, HostUi, HostStorage } from './viewer';
export * from '@logbuch/core';
export { BUILTIN_FORMATS, DEFAULT_CONFIG, withDefaults } from '@logbuch/formats';

if (typeof customElements !== 'undefined') { defineLogbuchViewer(); defineLogbuchSplit(); }
