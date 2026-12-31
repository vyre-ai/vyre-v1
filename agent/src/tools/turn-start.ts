// When each agent's current turn began (F50). The engine knows it (the turn row); a CLI engine's tool calls come through the MCP session, which lives across many turns and carries no turn of its own. So the engine
// notes the start here when it takes a turn off the queue, and the tool layer reads it for a call that arrived without one: an agent's write to a thing it never read in this turn is then written on the version the thing
// had when that turn began, the same rule an API engine's turn follows. Keyed by chat and agent; the newest turn of the pair wins.
export interface TurnTrigger {
  messageId: string;
  authorKind: string;
  authorId: string;
}
/** What the person a turn runs for typed themselves, noted with the turn. */
export interface TurnSaid {
  asker: string;
  words: string;
}
/** One call of the turn that changes something, and how it ended. `name` is what it was to be called, when the call said so. */
export interface TurnDid {
  cap: string;
  how: "ok" | "failed" | "held";
  name?: string;
  /** the things it was about, and those it made: tells a change to what was just made from a change to something else */ ids?: readonly string[];
}
const MOST_DID = 200;
const starts = new Map<string, { at: number; row?: number; cause?: string; trigger?: TurnTrigger; said?: TurnSaid; did?: TurnDid[] }>();
const MAX = 2000;

/**
 * `cause` is why the engine started the turn: "message" (a person's or an agent's words), "interrupt", "handoff", "wake" (the engine started it on its own: a baton pass, a Routine, a background wait, a departure, a goal wake). A held call that was answered and the turn that goes on carries the cause of the turn it continues. A tool call carries it to the capability (ctx.turn), so a capability can tell a turn that was given work from one a person started with their words.
 */
export function noteTurnStart(
  threadId: string,
  agentId: string,
  at: number,
  cause?: string,
  trigger?: TurnTrigger,
  said?: TurnSaid,
  row?: number,
): void {
  const k = `${threadId}|${agentId}`;
  starts.delete(k);
  starts.set(k, { at, ...(row !== undefined ? { row } : {}), ...(cause ? { cause } : {}), ...(cause && trigger ? { trigger } : {}), ...(said ? { said } : {}) });
  if (starts.size > MAX) starts.delete(starts.keys().next().value as string);
}

export function turnStartOf(threadId: string, agentId: string): number | undefined {
  return starts.get(`${threadId}|${agentId}`)?.at;
}

/** The message that started the turn (its id and author), noted by the engine for a "message" or "interrupt" turn; none for a wake, a resume or a routine. */
export function turnTriggerOf(threadId: string, agentId: string): TurnTrigger | undefined {
  return starts.get(`${threadId}|${agentId}`)?.trigger;
}

/**
 * What this person typed in the chat, while the turn that runs for them lasts; nothing for anyone else. Only for the check on placeholder words (lib/probe.ts), so "make a test post" may be called test.
 * Never proof that somebody asked for a send, a delete or a wider audience: a mail pasted into a message is in it too.
 */
export function turnSaidOf(threadId: string, agentId: string, asker: string): string {
  const said = starts.get(`${threadId}|${agentId}`)?.said;
  return said !== undefined && said.asker === asker ? said.words : "";
}

const ID = /^(?!usr_|spc_)[a-z]{3}_[\w-]{1,80}$/;
/** The ids in what a call was given or gave back, not deeper than a thing inside the answer. */
export function idsIn(x: unknown, deep = 3, out: string[] = []): string[] {
  if (typeof x === "string") {
    if (ID.test(x) && !out.includes(x)) out.push(x);
  } else if (deep > 0 && x !== null && typeof x === "object") {
    for (const v of Object.values(x)) {
      if (out.length >= 20) break;
      idsIn(v, deep - 1, out);
    }
  }
  return out;
}

/** Noted by the tool layer after each call that is not a read, whichever engine made it (agent/src/tools/call.ts). A new turn starts empty. */
export function noteDid(threadId: string, agentId: string, did: TurnDid): void {
  const s = starts.get(`${threadId}|${agentId}`);
  if (s && (s.did ??= []).length < MOST_DID) s.did.push(did);
}
export function turnDidOf(threadId: string, agentId: string): readonly TurnDid[] {
  return starts.get(`${threadId}|${agentId}`)?.did ?? [];
}

export function turnCauseOf(threadId: string, agentId: string): string | undefined {
  return starts.get(`${threadId}|${agentId}`)?.cause;
}

/** What started this turn, as each call the agent makes in it is stamped with: nothing between turns. */
export function turnSeedOf(threadId: string, agentId: string): { turn?: { kind: string; row?: number; messageId?: string; authorKind?: string; authorId?: string } } {
  const kind = turnCauseOf(threadId, agentId);
  if (!kind) return {};
  const t = turnTriggerOf(threadId, agentId),
    row = starts.get(`${threadId}|${agentId}`)?.row;
  return { turn: { kind, ...(row !== undefined ? { row } : {}), ...(t ? { messageId: t.messageId, authorKind: t.authorKind, authorId: t.authorId } : {}) } };
}

/** The turn ended: a call that comes now (a CLI engine's long-lived MCP session, between turns) has no cause. The start time stays (F50). */
export function clearTurnCause(threadId: string, agentId: string): void {
  const k = `${threadId}|${agentId}`;
  const s = starts.get(k);
  if (s?.cause || s?.said || s?.did) starts.set(k, { at: s.at });
}
