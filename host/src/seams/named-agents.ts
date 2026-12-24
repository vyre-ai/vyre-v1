// An agent shared only with people (or agents) by name stays among them. When its person leaves or is removed it goes to the first of those people who could already change it, and so read its files. When
// the others could only use it, it pauses: handing it on would show them files they never saw. Then the Space's owner hears its name and chooses one of those people, or deletes it
// (modules/agents/left-behind.ts); they never see what is in it. The admin who removes the person gets neither it nor its name.
import { givenToOthers } from "../../../lib/agent-home.ts";
import type { AccessSnapshot, GrantRec } from "../../../kernel/src/authorize/snapshot.ts";

export interface NamedAgent {
  agentId: string;
  /** the project or chat it was made for: such an agent follows that, not this rule */
  madeFor?: string;
}

/** Someone may be given it for a while, or on a condition. That is no reason to have it for good. */
const forGood = (g: GrantRec): boolean =>
  g.exp === Infinity && g.nb === -Infinity && g.na === Infinity && Object.keys(g.row.conditions ?? {}).length === 0;

/** The grants of an agent that is shared with people (or agents) by name and with nobody else; undefined for any other agent. */
function byNameOnly(snap: AccessSnapshot, gone: string, a: NamedAgent): GrantRec[] | undefined {
  if (a.madeFor !== undefined) return undefined;
  // the roles that "Only people added" keeps on a thing are nobody's choice of people
  const given = givenToOthers(snap.grantsOn(a.agentId) ?? [], gone, a.agentId).filter(
    (g) => !(g.key.startsWith("role:") && g.row.source === "audience"),
  );
  return given.length === 0 || given.some((g) => !g.key.startsWith("actor:")) ? undefined : given;
}

const peopleIn = (snap: AccessSnapshot, given: readonly GrantRec[]): string[] => {
  const here = given.filter((g) => {
    const who = snap.info(g.row.subject_id);
    return forGood(g) && who?.p.kind === "person" && who.p.status === "active" && !who.guest;
  });
  return [...new Set(here.map((g) => g.row.subject_id))];
};

/** Everybody the agent was shared with by name for good, also who could only use it: members who are here now. Undefined when it is not shared by name only. */
export function namedPeople(snap: AccessSnapshot, gone: string, a: NamedAgent): string[] | undefined {
  const given = byNameOnly(snap, gone, a);
  return given && peopleIn(snap, given);
}

/** For each agent shared by name only: who can take it over, the first in line first. An agent that is shared with nobody, or with a group, a role or everybody, is not in the answer. */
export function leftByName(snap: AccessSnapshot, gone: string, agents: readonly NamedAgent[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const a of agents) {
    const given = byNameOnly(snap, gone, a);
    if (given) out.set(a.agentId, peopleIn(snap, given.filter((g) => g.row.level === "edit" || g.row.level === "manage")));
  }
  return out;
}
