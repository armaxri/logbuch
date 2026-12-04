import type { LogbuchConfig } from './types';

/** Parse `key,value` CSV (optional header `key,value`; quotes supported; `#` comments). */
export function parseCsvTable(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const cells: string[] = [];
    let cur = '', q = false;
    /** The separator of this line: the first `,`, `;` or tab outside quotes – the others are part of values. */
    let sep = '';
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true;
      else if ((c === ',' || c === ';' || c === '\t') && (!sep || c === sep)) { sep = c; cells.push(cur); cur = ''; }
      else cur += c;
    }
    cells.push(cur);
    if (cells.length < 2) continue;
    const [k, ...rest] = cells.map((c) => c.trim());
    if (k.toLowerCase() === 'key' && rest[0]?.toLowerCase() === 'value') continue;
    out[k] = rest.join(', ');
  }
  return out;
}

/**
 * Load every `valuesFrom` file referenced in the config and merge it into `values`.
 * Inline `values` win over loaded ones. `load` receives the path as written in the config.
 */
export async function resolveExternalMappings(config: LogbuchConfig, load: (path: string) => Promise<string>): Promise<{ config: LogbuchConfig; errors: string[] }> {
  const cfg: LogbuchConfig = structuredClone(config);
  const errors: string[] = [];
  const sets = [cfg.mappings, ...(cfg.formats ?? []).map((f) => f.mappings)];
  const jobs: Promise<void>[] = [];
  for (const vm of sets) {
    for (const set of [vm?.['*'], vm?.plain, vm?.emoji]) {
      for (const mapping of Object.values(set ?? {})) {
        const from = mapping.valuesFrom;
        if (!from) continue;
        jobs.push(load(from).then((text) => {
          const table = /^\s*[{[]/.test(text) ? JSON.parse(text) as Record<string, string> : parseCsvTable(text);
          mapping.values = { ...table, ...(mapping.values ?? {}) };
        }).catch((e) => { errors.push(`${from}: ${(e as Error).message}`); }));
      }
    }
  }
  await Promise.all(jobs);
  return { config: cfg, errors };
}
