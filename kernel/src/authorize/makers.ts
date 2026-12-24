// A helper an agent makes is never allowed more than its maker: every maker up the line must be allowed too, asked at the time of the question (lead, 23 Dec 2026).
import type { AccessSnapshot, SubjectInfo } from "./snapshot.ts";

/** More makers above each other than this is not real work. */
const DEEPEST = 10;

/**
 * The agents this one comes from, nearest first; empty for one a person made. Null when a maker cannot be found or the line does not end: the answer is then no.
 * A maker that is gone from work (in the Trash) still counts with what it holds, so its helper never ends up with more than before.
 */
export function makersOf(snap: AccessSnapshot, agentId: string): SubjectInfo[] | null {
  const out: SubjectInfo[] = [];
  const seen = new Set([agentId]);
  for (let at = snap.makerOf?.(agentId); at !== undefined; at = snap.makerOf?.(at)) {
    const info = snap.info(at);
    if (!info || seen.has(at) || out.length === DEEPEST) return null;
    seen.add(at);
    out.push(info.p.status === "active" ? info : { ...info, p: { ...info.p, status: "active" } });
  }
  return out;
}
