import { defineLogbuchViewer } from './viewer';
import { defineLogbuchSplit } from './split';

export { LogbuchViewer, defineLogbuchViewer } from './viewer';
export { LogbuchSplit, defineLogbuchSplit } from './split';
export type { SplitLayout, PaneOptions } from './split';
export type { OpenSourceDetail, EntryDetail, ExportDetail, ExportKind, ExportOptions, ExportScope, ViewerState, ConfigItemKind, RedactOption } from './viewer';
export * from '@logbuch/core';
export { BUILTIN_FORMATS, DEFAULT_CONFIG, withDefaults } from '@logbuch/formats';

if (typeof customElements !== 'undefined') { defineLogbuchViewer(); defineLogbuchSplit(); }
