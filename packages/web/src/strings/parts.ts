import type { StringTable } from '../strings';
import type { TextHelpers } from '../i18n';

type N = { count: number };
const count = (n: number, one: string, many: string, h: TextHelpers) => `${h.n(n)} ${n === 1 ? one : many}`;
const lines = (n: number, h: TextHelpers) => count(n, 'line', 'lines', h);

/** Texts of the parts around the table: dialogs, format studio, timeline, charts, state lanes, split view, shared exports (notes summary, interactive page). */
export const PARTS_STRINGS = {
  // durations (`digits`: exactly that many decimals)
  'unit.ms': ({ n }: { n: number }, h: TextHelpers) => `${h.n(n)} ms`,
  'unit.s': ({ n, digits }: { n: number; digits?: number }, h: TextHelpers) => `${h.n(n, digits)} s`,
  'unit.minS': ({ min, s }: { min: number; s: number }, h: TextHelpers) => `${h.n(min)} min ${h.n(s)} s`,
  'unit.hMin': ({ hours, min }: { hours: number; min: number }, h: TextHelpers) => `${h.n(hours)} h ${h.n(min)} min`,
  'unit.h': ({ n, digits }: { n: number; digits?: number }, h: TextHelpers) => `${h.n(n, digits)} h`,

  // context menu of text fields
  'menu.cut': 'Cut',
  'menu.copy': 'Copy',
  'menu.paste': 'Paste',
  'menu.selectAll': 'Select all',
  'menu.pasteBlocked': 'Ctrl+V (menu blocked here)',
  'menu.clipboardBlocked': 'The browser does not let the page read the clipboard here – paste with Ctrl/⌘ V',
  'key.cut': 'Ctrl+X',
  'key.copy': 'Ctrl+C',
  'key.paste': 'Ctrl+V',
  'key.selectAll': 'Ctrl+A',

  // chips of value filters (`values`: one or more shown names, comma separated)
  'filter.none': ({ label }: { label: string }) => `${label}: none`,
  'filter.noneTitle': ({ label }: { label: string }) => `${label}: every value is hidden`,
  'filter.only': ({ label, values }: { label: string; values: string }) => `${label} = ${values}`,
  'filter.onlyTitle': ({ label, values }: { label: string; values: string }) => `${label} = ${values} (other values hidden)`,
  'filter.not': ({ label, values }: { label: string; values: string }) => `${label} ≠ ${values}`,
  'filter.nValues': ({ count }: N, h: TextHelpers) => `${h.n(count)} values`,

  // regular expression errors in plain words
  'regex.unterminatedGroup': 'a “(” has no matching “)”',
  'regex.unmatchedClose': 'a “)” or “]” has no opening partner – write \\) or \\] for the character itself',
  'regex.unterminatedClass': 'a “[” has no matching “]”',
  'regex.nothingToRepeat': '*, + or ? must follow something – write \\*, \\+ or \\? for the character itself',
  'regex.trailingBackslash': 'it ends with a single \\',
  'regex.invalidGroup': 'a group name is invalid or used twice',
  'regex.outOfOrder': 'a range like {5,2} or [z-a] is reversed',
  'regex.invalidEscape': 'it contains an unknown escape like \\q',
  'error.needsRule': 'Add at least one rule like “connected => ONLINE”, or choose “The line contains the state as a value”.',
  'error.ruleRegex': ({ rule, why }: { rule: string; why: string }) => `Rule ${rule} is not a valid regular expression: ${why}.`,
  'error.patternRegex': ({ why }: { why: string }) => `The pattern is not a valid regular expression: ${why}.`,

  // dialogs
  'dialog.unsavedEscape': 'Unsaved changes – press Esc again to discard them',
  'dialog.unsavedBackdrop': ({ close }: { close: string }) => `Unsaved changes – use Cancel or ${close} to discard them`,

  // format studio
  'studio.title': 'Format studio',
  'studio.startFrom': 'Start from',
  'studio.newFormat': 'a new format',
  'studio.name': 'Name',
  'studio.namePlaceholder': 'My service',
  'studio.id': 'Id',
  'studio.idPlaceholder': 'my-service',
  'studio.samples': 'Sample lines – paste lines of your log here',
  'studio.fieldsOfLine': 'Fields of line',
  'studio.prevLine': 'Previous sample line',
  'studio.nextLine': 'Next sample line',
  'studio.lineOf': ({ line, count }: { line: number; count: number }, h: TextHelpers) => `${h.n(line)} / ${h.n(count)}`,
  'studio.tokensHint': 'Click a part of the line and choose a field. **msg** takes the rest of the line.',
  'studio.regex': 'Regular expression',
  'studio.fromFormat': '(from the format – clicking fields creates a new expression)',
  'studio.edited': '(edited – clicking fields creates a new expression)',
  'studio.tryFilter': 'Try a filter on the samples',
  'studio.queryPlaceholder': 'level:error -host:gw-02 "text" /regex/',
  'studio.copyJson': 'Copy JSON',
  'studio.save': 'Save format',
  'studio.exact': 'exact',
  'studio.tokenIs': ({ text }: { text: string }) => `“${text}” is`,
  'studio.msgField': 'msg (rest of line)',
  'studio.otherField': 'other field',
  'studio.set': 'set',
  'studio.exactText': 'exact text',
  'studio.anything': 'anything',
  'studio.invalidRegex': ({ why }: { why: string }) => `The regular expression is not valid: ${why}`,
  'studio.matchCount': ({ mine, total }: { mine: number; total: number }, h: TextHelpers) => `**${h.n(mine)}** of ${h.n(total)} entries match this format`,
  'studio.otherFormats': ({ count, names }: { count: number; names: string }, h: TextHelpers) => `${h.n(count)} by other formats (${names})`,
  'studio.unparsed': ({ count }: N, h: TextHelpers) => `${h.n(count)} unparsed`,
  'studio.filterKeeps': ({ count }: N, h: TextHelpers) => `filter keeps **${h.n(count)}**`,
  'studio.moreLines': ({ count }: N, h: TextHelpers) => `… ${h.n(count)} more lines are counted above`,
  'studio.nameMissing': 'Please give the format a name.',
  'studio.needsName': 'The format needs a name.',
  'studio.regexEmpty': 'The regular expression is empty – click the parts of a sample line or type one.',

  // timeline
  'timeline.title': 'Click: jump · drag: filter time range · double-click: clear time range · keyboard: ← → move, Enter jumps, Shift+← → selects a time range, Esc clears it',
  'timeline.label': 'Timeline of errors and warnings',
  'timeline.noTimes': 'Timeline: no times in the log',
  'timeline.summary': ({ from, to, lines: all, errors, warnings, peak }: { from: string; to: string; lines: number; errors: number; warnings: number; peak: string }, h: TextHelpers) =>
    `Timeline ${from} to ${to}: ${lines(all, h)}, ${count(errors, 'error', 'errors', h)}, ${count(warnings, 'warning', 'warnings', h)}${peak ? `, most at ${peak}` : ''}`,
  'timeline.bucket': ({ time, lines: all, errors, warnings }: { time: string; lines: number; errors: number; warnings: number }, h: TextHelpers) =>
    `${time}: ${lines(all, h)}${errors ? `, ${count(errors, 'error', 'errors', h)}` : ''}${warnings ? `, ${count(warnings, 'warning', 'warnings', h)}` : ''}`,
  'timeline.tip': ({ time, lines: all, errors, warnings }: { time: string; lines: number; errors: number; warnings: number }, h: TextHelpers) =>
    `${time} · ${lines(all, h)}${errors ? ` · ${count(errors, 'error', 'errors', h)}` : ''}${warnings ? ` · ${count(warnings, 'warning', 'warnings', h)}` : ''}`,
  'timeline.noCursor': 'No time selected – use the arrow keys',

  // metric charts (`unit` comes with a leading space, or empty)
  'chart.labelCount': ({ name }: { name: string }) => `Chart ${name} (lines per interval)`,
  'chart.labelRange': ({ name, lo, hi, unit }: { name: string; lo: string; hi: string; unit: string }) => `Chart ${name}, ${lo} to ${hi}${unit}`,
  'chart.labelSeries': ({ chart, series }: { chart: string; series: string }) => `${chart} – ${series}`,
  'chart.seriesNamed': ({ name, value }: { name: string; value: string }) => `${name}: ${value}`,
  'chart.seriesLines': ({ count }: N, h: TextHelpers) => lines(count, h),
  'chart.seriesLast': ({ value, unit }: { value: string; unit: string }) => `last ${value}${unit}`,
  'chart.noValues': 'no values',
  'chart.countValue': ({ count }: N, h: TextHelpers) => `${h.n(count)}×`,
  'chart.perInterval': 'per interval',
  'chart.range': ({ lo, hi }: { lo: string; hi: string }) => `${lo} – ${hi}`,
  'chart.edit': 'Edit',
  'chart.editConfigured': 'Edit (saves your own copy instead of the configured chart)',
  'chart.remove': 'Remove chart',
  'chart.hide': 'Hide chart (from configuration)',

  // state machine lanes
  'state.label': ({ name, count }: { name: string; count: number }, h: TextHelpers) => `State machine ${name}, ${h.n(count)} ${count === 1 ? 'instance' : 'instances'}`,
  'state.labelNow': ({ label, now }: { label: string; now: string }) => `${label} – now ${now}`,
  'state.labelViolations': ({ label, count }: { label: string; count: number }, h: TextHelpers) => `${label} – ${h.n(count)} unexpected transitions`,
  'state.instanceNow': ({ name, state }: { name: string; state: string }) => `${name}: ${state}`,
  'state.noState': 'no state',
  'state.instances': ({ count }: N, h: TextHelpers) => `${h.n(count)} ${count === 1 ? 'instance' : 'instances'}`,
  'state.unexpected': ({ count }: N, h: TextHelpers) => `${h.n(count)} unexpected`,
  'state.nextViolation': 'Jump to the next transition that is not allowed',
  'state.edit': 'Edit how states are read',
  'state.editConfigured': 'Edit (saves your own copy instead of the configured one)',
  'state.remove': 'Remove',
  'state.hide': 'Hide (from configuration)',

  // JSON trees in the line details
  'json.items': ({ count }: N, h: TextHelpers) => `${h.n(count)} ${count === 1 ? 'item' : 'items'}`,
  'json.keys': ({ count }: N, h: TextHelpers) => `${h.n(count)} ${count === 1 ? 'key' : 'keys'}`,

  // split view
  'split.layout': 'Layout',
  'split.tabs': 'Tabs',
  'split.columns': 'Side by side',
  'split.rows': 'Stacked',
  'split.sync': 'Sync time',
  'split.syncTitle': 'Selecting a line in one log shows the same time in the others',
  'split.logs': 'Logs',
  'split.show': 'Show',
  'split.moveLeft': 'Move left',
  'split.moveRight': 'Move right',
  'split.moveUp': 'Move up',
  'split.moveDown': 'Move down',
  'split.close': 'Close pane',
  'split.closeHint': 'Undo next to the tabs',
  'split.closeTab': 'Close (Undo appears next to the tabs)',
  'split.closed': ({ name }: { name: string }) => `“${name}” closed`,
  'split.undoTitle': 'Bring the pane back',
  'split.undoClose': ({ name }: { name: string }) => `Undo close “${name}”`,

  // notes summary (.md) and interactive page (.html)
  'share.generated': 'Generated',
  'share.sources': 'Sources',
  'share.filters': 'Filters',
  'share.none': 'none',
  'share.incomplete': 'Incomplete',
  'share.levels': 'Levels',
  'share.levelsVisible': 'Levels (visible)',
  'share.watches': 'Watches',
  'share.mdLines': ({ entries, visible, unparsed }: { entries: number; visible: number; unparsed: number }, h: TextHelpers) =>
    `Lines: ${h.n(entries)} (${h.n(visible)} visible with the filters below${unparsed ? `, ${h.n(unparsed)} unparsed` : ''})`,
  'share.htmlLines': ({ entries, visible }: { entries: number; visible: number }, h: TextHelpers) => `Lines **${h.n(entries)}** · visible **${h.n(visible)}**`,
  'share.notesHeading': ({ count }: N, h: TextHelpers) => `Notes and bookmarks (${h.n(count)})`,
  'share.noBookmarks': 'No bookmarks.',
  'share.colLine': 'Line',
  'share.colTime': 'Time',
  'share.colLevel': 'Level',
  'share.colMessage': 'Message',
  'share.colNote': 'Note',
  'share.bookmarkHeading': ({ index, line }: { index: number; line: number }) => `${index}. Line ${line}`,
  'share.showLine': 'Show this line',
  'share.lineFallback': ({ line }: { line: number }) => `line ${line}`,
} satisfies StringTable;
