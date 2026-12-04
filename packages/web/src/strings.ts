import type { TextHelpers } from './i18n';
import { EMBED_STRINGS } from './strings/embed';
import { VIEWER_STRINGS } from './strings/viewer';
import { PARTS_STRINGS } from './strings/parts';

/**
 * Every visible text of the viewer, by stable key. Override any of them with `viewer.strings = { key: text }`:
 * a string (with `{name}` placeholders for the values of the message) or a function `(values, { n }) => string`
 * (`n` formats a number in `viewer.locale`). Keys are stable across minor versions; new keys may be added.
 *
 * Texts are plain text. Two marks are rendered where the viewer shows formatted text: `**bold**` and `` `code` ``.
 */
export const DEFAULT_STRINGS = { ...EMBED_STRINGS, ...VIEWER_STRINGS, ...PARTS_STRINGS };

export type Strings = typeof DEFAULT_STRINGS;
export type StringKey = keyof Strings;
/** The values a message takes (`{ count, line }` …), or undefined for fixed texts. */
export type StringArgs<K extends StringKey> = Strings[K] extends (a: infer A, h: TextHelpers) => string ? A : undefined;
/** `viewer.strings`: any subset of the keys; a misspelled key is a type error. */
export type StringOverrides = {
  [K in StringKey]?: StringArgs<K> extends undefined ? string : string | ((values: StringArgs<K>, helpers: TextHelpers) => string)
};
/** One entry of a string table section (used with `satisfies` so argument types are kept). */
export type StringTable = Record<string, string | ((a: never, h: TextHelpers) => string)>;
