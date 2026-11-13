import { defineLogbuchViewer } from './viewer';

export { LogbuchViewer, defineLogbuchViewer } from './viewer';
export type { OpenSourceDetail } from './viewer';
export * from '@logbuch/core';
export { BUILTIN_FORMATS, DEFAULT_CONFIG, withDefaults } from '@logbuch/formats';

if (typeof customElements !== 'undefined') defineLogbuchViewer();
