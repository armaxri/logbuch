import { groupRotated, rotationOf, type DecodedLog } from '@logbuch/core';

const baseName = (p: string) => p.replace(/\\/g, '/').split('/').pop() ?? p;

export interface FileLogs {
  /** Path (or URI path) of the file that was opened. */
  file: string;
  /** Logs decoded from it: one for a plain file, several for an archive. */
  logs: DecodedLog[];
  /** The file itself is a plain log (not an archive or compressed file). */
  plain?: boolean;
}

/**
 * Sources for merging several files by time. Every log keeps its own origin name: logs inside archives are not
 * joined into one, rotated parts (`app.log`, `app.log.1`, `app.log.2.gz`) become one source as in rotated mode,
 * and names that occur twice are made distinct with the archive or directory they come from.
 * `originOf` maps each plain file to the origin name its appended lines must carry.
 */
export function mergeSources(files: FileLogs[]): { sources: { name: string; text: string }[]; originOf: Map<string, string> } {
  type Item = DecodedLog & { container: string; file: string; plain: boolean };
  const items: Item[] = [];
  for (const f of files) {
    for (const l of f.logs) {
      // logs inside an archive keep their path in it (web-01/access.log, web-02/access.log)
      const loose = f.plain || baseName(f.file).replace(/\.(gz|gzip)$/i, '') === baseName(l.name);
      items.push({ ...l, name: loose ? baseName(l.name) : l.name, container: f.file, file: f.file, plain: !!f.plain });
    }
  }
  // rotated parts of the same base name from the same directory belong together
  const dirOf = (p: string) => p.replace(/\\/g, '/').replace(/\/[^/]*$/, '');
  const byDir = new Map<string, Item[]>();
  for (const it of items) {
    const k = dirOf(it.file);
    let g = byDir.get(k);
    if (!g) byDir.set(k, (g = []));
    g.push(it);
  }
  const groups: { name: string; text: string; members: Item[] }[] = [];
  for (const list of byDir.values()) {
    // archives keep their logs apart from loose files of the same name
    const loose = list.filter((i) => i.plain || baseName(i.file).replace(/\.(gz|gzip)$/i, '') === i.name);
    const inner = list.filter((i) => !loose.includes(i));
    for (const g of groupRotated(loose)) groups.push({ name: g.name, text: g.text, members: loose.filter((i) => g.parts.includes(i.name)) });
    const byArchive = new Map<string, Item[]>();
    for (const i of inner) { let a = byArchive.get(i.file); if (!a) byArchive.set(i.file, (a = [])); a.push(i); }
    for (const a of byArchive.values()) for (const g of groupRotated(a)) groups.push({ name: g.parts.length > 1 ? rotationOf(g.parts[0]).base : g.name, text: g.text, members: a.filter((i) => g.parts.includes(i.name)) });
  }
  // distinct names: prefix duplicates with their archive (or directory) name
  const count = new Map<string, number>();
  for (const g of groups) count.set(g.name, (count.get(g.name) ?? 0) + 1);
  const used = new Set<string>();
  const sources: { name: string; text: string }[] = [];
  const originOf = new Map<string, string>();
  for (const g of groups) {
    let name = g.name;
    if ((count.get(name) ?? 0) > 1) {
      const m = g.members[0];
      const where = m.plain || baseName(m.file).replace(/\.(gz|gzip)$/i, '') === m.name ? baseName(dirOf(m.file)) : baseName(m.file);
      name = `${where}/${g.name}`;
    }
    let unique = name, n = 2;
    while (used.has(unique)) unique = `${name} (${n++})`;
    used.add(unique);
    sources.push({ name: unique, text: g.text });
    for (const m of g.members) if (m.plain) originOf.set(m.file, unique);
  }
  return { sources, originOf };
}
