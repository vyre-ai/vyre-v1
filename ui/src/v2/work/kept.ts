// What the Work surface last showed, so that opening it again draws at once and the Space's answers then replace it. Memory only, never stored.
// It belongs to one runtime: a new one (another Space, another person signing in) starts with nothing.
import type { TermView, WorkState } from "./queries.ts";

let owner: object | undefined;
const states = new Map<string, WorkState>();
const terms = new Map<string, TermView>();

export function ownedBy(o: object): void {
  if (o === owner) return;
  owner = o;
  states.clear();
  terms.clear();
}
export const keepState = (project: string, s: WorkState): void => void states.set(project, s);
export const keepTerm = (term: string, v: TermView): void => void terms.set(term, v);
export const seenTerm = (term: string): TermView | null => terms.get(term) ?? null;

/** The last state of a place, held by nobody: who has control now is only the Space's to say. */
export function seenState(project: string): WorkState | null {
  const s = states.get(project);
  if (!s) return null;
  return { ...s, control: false, tabs: s.tabs.map((t) => ({ ...t, held: false })), terms: s.terms.map((t) => ({ ...t, held: false })) };
}

/** The Space says there is nothing here for this person: what was kept of the place goes, its terminals too. */
export function forget(project: string): void {
  for (const t of states.get(project)?.terms ?? []) terms.delete(t.id);
  states.delete(project);
}
