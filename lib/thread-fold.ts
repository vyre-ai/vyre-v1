// What becomes of a reply chain in 2.0 (DESIGN-threads-data B.3), as one pure function. A reply chain is a short talk under a message; 2.0 has one level of thread, so a short chain folds into its parent and a longer or
// busier one becomes a thread of its own. Nothing here reads a table: the caller gathers the facts, so the rule can be tested over every combination and read in one place.
//   fold      3 messages or fewer, nothing open (no question, wait or turn), no task or goal tied to it, and nobody in it who is not in the parent
//   promote   anything else that is settled
//   later     a fact could not be read: change nothing now, ask again on the next pass (the closed choice)

export const FOLD_MAX_MESSAGES = 3;

export interface ChainFacts {
  /** Messages in the chain that are not deleted. */
  messages: number;
  openBlocks: number;
  /** Held calls and parked turns of the chain's thread. Absent when the engine could not be asked. */
  openWaits: number | undefined;
  /** Turns queued or running in the chain's thread. Absent when the engine could not be asked. */
  openTurns: number | undefined;
  /** A task or a goal is tied to this thread. */
  linked: boolean;
  /** People in the chain, and in its parent. */
  people: readonly string[];
  parentPeople: readonly string[];
  /** Agents in the chain, and in its parent. */
  agents: readonly string[];
  parentAgents: readonly string[];
}

export type ChainReason =
  | "long"
  | "open_block"
  | "open_wait"
  | "open_turn"
  | "linked"
  | "other_people"
  | "other_agents";

export type ChainVerdict =
  | { action: "fold" }
  | { action: "promote"; reasons: ChainReason[] }
  | { action: "later"; why: "engine_unknown" };

const outside = (a: readonly string[], b: readonly string[]): boolean => a.some((x) => !b.includes(x));

export function chainVerdict(f: ChainFacts): ChainVerdict {
  const reasons: ChainReason[] = [];
  if (f.messages > FOLD_MAX_MESSAGES) reasons.push("long");
  if (f.openBlocks > 0) reasons.push("open_block");
  if ((f.openWaits ?? 0) > 0) reasons.push("open_wait");
  if ((f.openTurns ?? 0) > 0) reasons.push("open_turn");
  if (f.linked) reasons.push("linked");
  if (outside(f.people, f.parentPeople)) reasons.push("other_people");
  if (outside(f.agents, f.parentAgents)) reasons.push("other_agents");
  if (reasons.length > 0) return { action: "promote", reasons };
  // a chain that looks foldable is folded only when the engine said nothing is running or parked in it: not knowing is not a yes
  if (f.openWaits === undefined || f.openTurns === undefined) return { action: "later", why: "engine_unknown" };
  return { action: "fold" };
}
