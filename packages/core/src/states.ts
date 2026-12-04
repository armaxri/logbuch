import type { LogEntry, StateMachineDefinition } from './types';

export interface CompiledMachine {
  def: StateMachineDefinition;
  re: RegExp | null;
  events: { re: RegExp; state: string }[];
  allowed: Set<string> | null;
}

export interface StateSegment {
  state: string;
  from: number;
  /** End time: the next transition, or the end of the time range. */
  to: number;
  /** Entry that started this state. */
  id: number;
}

export interface StateTransition {
  from: string;
  to: string;
  t: number;
  id: number;
  /** false when `transitions` is defined and does not allow this change. */
  allowed: boolean;
}

export interface MachineInstance {
  key: string;
  segments: StateSegment[];
  transitions: StateTransition[];
}

export interface MachineResult {
  name: string;
  /** All states in display order (configured first). */
  states: string[];
  instances: MachineInstance[];
  /** Number of transitions that are not allowed. */
  violations: number;
}

export function compileMachine(def: StateMachineDefinition): CompiledMachine {
  const re = (src: string, what: string) => {
    try { return new RegExp(src, 'i'); } catch (e) { throw new Error(`state machine "${def.name}" ${what}: ${(e as Error).message}`); }
  };
  if (!def.regex && !def.events?.length) throw new Error(`state machine "${def.name}": needs "regex" or "events"`);
  return {
    def,
    re: def.regex ? re(def.regex, 'regex') : null,
    events: (def.events ?? []).map((ev, i) => ({ re: re(ev.match, `event ${i + 1}`), state: ev.state })),
    allowed: def.transitions?.length ? new Set(def.transitions.map((t) => t.replace(/\s+/g, '').toUpperCase())) : null,
  };
}

function isAllowed(m: CompiledMachine, from: string, to: string): boolean {
  if (!m.allowed) return true;
  const f = from.toUpperCase(), t = to.toUpperCase();
  return m.allowed.has(`${f}->${t}`) || m.allowed.has(`*->${t}`) || m.allowed.has(`${f}->*`) || m.allowed.has('*->*');
}

/** State of one entry for one machine, plus the instance key; null when the line says nothing about it. */
export function stateOf(m: CompiledMachine, e: LogEntry): { state: string; key: string } | null {
  const text = m.def.field === 'raw' || e.unparsed ? e.raw : e.fields[m.def.field ?? 'msg'];
  if (text == null) return null;
  let state: string | undefined, key: string | undefined;
  if (m.re) {
    const hit = m.re.exec(text);
    if (hit) { state = hit.groups?.state ?? hit.slice(1).find((g) => g != null) ?? hit[0]; key = hit.groups?.key; }
  }
  if (state == null) for (const ev of m.events) if (ev.re.test(text)) { state = ev.state; break; }
  if (state == null) return null;
  return { state, key: key ?? (m.def.key ? e.fields[m.def.key] ?? '' : '') };
}

/**
 * Follow every machine through the entries (in time order) and build state segments per instance.
 * `end` closes the last segment of each instance (usually the end of the visible time range).
 */
export function collectStates(entries: LogEntry[], machines: CompiledMachine[], timeKey: (e: LogEntry) => number | null, end?: number): MachineResult[] {
  return machines.map((m) => {
    const inst = new Map<string, MachineInstance & { current?: StateSegment }>();
    const seen = new Set<string>(m.def.states ?? []);
    // states are told apart without case (`running` = `RUNNING`, as in `transitions`); the configured or first
    // spelling names the state
    const spelling = new Map((m.def.states ?? []).map((x) => [x.toUpperCase(), x]));
    let last = -Infinity;
    for (const e of entries) {
      const s = stateOf(m, e);
      if (!s) continue;
      const u = s.state.toUpperCase();
      s.state = spelling.get(u) ?? (spelling.set(u, s.state), s.state);
      const t = timeKey(e);
      if (t == null) continue;
      if (t > last) last = t;
      seen.add(s.state);
      let it = inst.get(s.key);
      if (!it) inst.set(s.key, (it = { key: s.key, segments: [], transitions: [] }));
      const cur = it.current;
      if (cur && cur.state === s.state) continue; // repeated state: no transition
      if (cur) {
        cur.to = t;
        it.transitions.push({ from: cur.state, to: s.state, t, id: e.id, allowed: isAllowed(m, cur.state, s.state) });
      }
      it.current = { state: s.state, from: t, to: t, id: e.id };
      it.segments.push(it.current);
    }
    const stop = end ?? last;
    let violations = 0;
    const instances: MachineInstance[] = [...inst.values()].map((it) => {
      if (it.current) it.current.to = Math.max(it.current.from, stop);
      violations += it.transitions.filter((x) => !x.allowed).length;
      return { key: it.key, segments: it.segments, transitions: it.transitions };
    }).sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
    return { name: m.def.name, states: [...seen], instances, violations };
  });
}
