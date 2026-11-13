import type { LevelDefinition } from './types';

export const DEFAULT_LEVELS: LevelDefinition[] = [
  { id: 'TRACE', label: 'Trace', color: '#6b7686', plain: 'TRC', emoji: '🔍' },
  { id: 'DEBUG', label: 'Debug', color: '#9aa5b5', plain: 'DBG', emoji: '🐞' },
  { id: 'INFO', label: 'Info', color: '#5aa9ff', plain: 'INF', emoji: 'ℹ️' },
  { id: 'NOTICE', label: 'Notice', color: '#7fc8c2', plain: 'NTC', emoji: '📣' },
  { id: 'WARN', label: 'Warn', color: '#f5a524', plain: 'WRN', emoji: '⚠️' },
  { id: 'ERROR', label: 'Error', color: '#ff6b6b', plain: 'ERR', emoji: '🛑' },
  { id: 'FATAL', label: 'Fatal', color: '#d36be0', plain: 'FTL', emoji: '💀' },
];

const ALIASES: Record<string, string[]> = {
  TRACE: ['trace', 'trc', 'verbose', 'v', 'finest', 'finer', '10'],
  DEBUG: ['debug', 'dbg', 'd', 'fine', '20'],
  INFO: ['info', 'inf', 'i', 'information', 'informational', '30'],
  NOTICE: ['notice'],
  WARN: ['warn', 'warning', 'w', 'wrn', '40'],
  ERROR: ['error', 'err', 'e', 'severe', '50'],
  FATAL: ['fatal', 'critical', 'crit', 'alert', 'emerg', 'emergency', 'panic', 'f', 'a', '60'],
};

export const LEVEL_ALIAS: Record<string, string> = {};
for (const [level, names] of Object.entries(ALIASES)) for (const n of names) LEVEL_ALIAS[n] = level;

/** Normalise common level spellings (`warning`, `W`, pino `40`, …) to canonical ids. */
export function levelAlias(value: string): string {
  return LEVEL_ALIAS[value.toLowerCase()] ?? value.toUpperCase();
}

export function mergeLevels(extra: LevelDefinition[] = []): LevelDefinition[] {
  const levels = [...DEFAULT_LEVELS];
  for (const x of extra) {
    const existing = levels.findIndex((l) => l.id === x.id);
    if (existing >= 0) { levels[existing] = { ...levels[existing], ...x }; continue; }
    const i = x.after ? levels.findIndex((l) => l.id === x.after) : -1;
    levels.splice(i < 0 ? levels.length : i + 1, 0, x);
  }
  return levels;
}
