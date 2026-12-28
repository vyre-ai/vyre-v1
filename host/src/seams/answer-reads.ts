// What an agent read during a turn in a chat (agent-visibility gap 6). The invoke pipeline notes every read an agent makes for a person inside a chat: the resource it resolved to, the same one
// authorize checked. When the turn's answer is about to be posted where other people read, the engine module compares each of these against everyone in the chat (modules/engine/answer-audience.ts):
// an answer built on something one of them may not open goes to the asker privately.
// Two places: the turn's own notes, per chat, agent and asker, taken when its answer is checked; and what the agent has read in this chat at all (modules.db, so a restart keeps it). The agent still has
// those words in the chat it works from, so a later answer, post or task rests on them too, whoever asked for it. A new chat starts with nothing.

import { allKept, forgetRead, handOn, keepReads, shutNow, unseenBoth } from "./answer-kept.ts";
import type { Unseen } from "./answer-kept.ts";
import { asName, isGiven, isName, nameless } from "./answer-names.ts";

export { linkReads, startsWith } from "./answer-kept.ts";

export interface ReadResource {
  type: string;
  id: string | null;
}
/** A read as the checks see it. `others`: it was read for another person than the one asking now, so the asker must be checked like everyone else. `opened`: the asker could open it when it was read, so they are checked too: it can be closed to them since. `askers`: everybody it was read for in this chat, when that is somebody else too: the agent knows what any of them saw. `unseen`: the fields of a record that each of them did not see when it was read. */
export interface HeldRead extends ReadResource {
  others?: boolean;
  opened?: boolean;
  askers?: readonly string[];
  unseen?: Unseen;
}
/** An agent from outside works in no chat, so what it reads is kept for itself and its person. The MCP door names the place (CtxSeed.readIn). */
export const outsidePlace = (person: string): string => `outside:${person}`;
type Placed = { thread?: string | undefined; readIn?: string | undefined };
/** Where to look up what the agent of a call has read. For one from outside that is everything it read, in whatever chat. */
export const readPlace = (c: Placed): string | undefined => c.readIn ?? c.thread;
/** Where to note what it reads: also in the chat of its job, whose answer is checked there. */
export const notePlaces = (c: Placed): string[] => [...new Set([c.readIn, c.thread].filter((x): x is string => x !== undefined))];

export interface ReadNote {
  thread: string;
  agent: string;
  asker: string;
  resource: ReadResource;
}

const MAX_KEYS = 2_000;
const MAX_PER_TURN = 1_000;
const notes = new Map<string, Map<string, ReadResource & { cleared?: boolean; fresh?: boolean }>>();

/** Reads whose handler gives only what every reader of the chat may open, and notes what it gave itself. The pipeline does not note them: it cannot tell an empty answer from a full one. */
/** files.resolve is here for the other reason: it answers a path the caller typed with an id and nothing else. An agent asks it where to save, and saving a file is not reading its folder. */
export const NOTES_ITSELF: ReadonlySet<string> = new Set(["forum.feed", "forum.get", "forum.did", "files.resolve", "tasks.digest"]);
/** Reads that can answer with nothing but "fine", and how that looks. Such an answer holds only what the caller sent, so it is not something it read. Any other answer of theirs counts as always:
 *  a check of an automation's steps that finds something may name a skill, a Journey value or a record type it looked up. */
export const ONLY_FINE: Readonly<Record<string, (answer: unknown) => boolean>> = {
  "automations.validate": (answer) => {
    const { ok, issues, ...more } = (answer ?? {}) as { ok?: unknown; issues?: unknown };
    return ok === true && Array.isArray(issues) && issues.length === 0 && Object.keys(more).length === 0;
  },
};
const keyOf = (thread: string, agent: string, asker: string): string => `${thread}\u0000${agent}\u0000${asker}`;

/** `cleared`: every reader of the chat could open it when it was read, so the live text need not be held back. The posted answer is still checked against it. */
export const noteRead = (n: ReadNote, cleared = false): void => noteReads(n, [n.resource], cleared);

/** Many at once: what one list or search gave. */
export function noteReads(n: Omit<ReadNote, "resource">, reads: readonly (ReadResource & { opened?: boolean; unseen?: Unseen; goal?: string; openers?: readonly string[] })[], cleared = false): void {
  if (reads.length === 0) return;
  const k = keyOf(n.thread, n.agent, n.asker);
  let m = notes.get(k);
  if (!m) {
    if (notes.size >= MAX_KEYS) notes.delete(notes.keys().next().value as string);
    m = new Map();
    notes.set(k, m);
  }
  const added = keepReads(n, reads, cleared);
  // names are counted apart, as in the chat's own store
  let names = [...m.values()].filter(isName).length;
  for (const r of reads) {
    const at = `${r.type}:${r.id ?? ""}`;
    const fresh = added.has(at) || m.get(at)?.fresh === true;
    // one read that was not cleared holds the live text, whatever else named the same resource
    const name = isName(r);
    if (m.has(at) || (name ? names : m.size - names) < MAX_PER_TURN) {
      if (name && !m.has(at)) names += 1;
      m.set(at, { type: r.type, id: r.id, cleared: cleared && m.get(at)?.cleared !== false, fresh });
    } else if (name) m.set("names:*", asName({ type: "*", id: null }));
    // past the cap the turn read too much to list: one marker makes the check treat it as unknown, which never shares
    else m.set("*:*", { type: "*", id: null });
  }
}

/** The turn's notes and what the chat already holds, each thing once. The memory it was handed is only in restsOn. */
const readsOf = (thread: string, agent: string, asker: string): Array<HeldRead & { cleared: boolean }> => allOf(thread, agent, asker).filter((r) => !isGiven(r));
function allOf(thread: string, agent: string, asker: string): Array<HeldRead & { cleared: boolean }> {
  const out = new Map<string, HeldRead & { cleared: boolean }>();
  for (const [at, r] of notes.get(keyOf(thread, agent, asker)) ?? [])
    out.set(at, { type: r.type, id: r.id, cleared: r.cleared === true });
  for (const r of allKept(thread, agent)) {
    const at = `${r.type}:${r.id ?? ""}`;
    const have = out.get(at);
    const others = nameless(r).type !== "*" && !r.askers.includes(asker) && !have;
    out.set(at, {
      type: r.type,
      id: r.id,
      cleared: r.cleared && have?.cleared !== false,
      ...(others ? { others: true } : {}),
      ...(r.opened[asker] === 1 ? { opened: true } : {}),
      ...(r.askers.some((a) => a !== asker) ? { askers: [...new Set([...r.askers, ...(have ? [asker] : [])])] } : {}),
      ...(r.unseen ? { unseen: r.unseen } : {}),
    });
  }
  return [...out.values()];
}
/** The things themselves, each once: one that was read and also seen by its name is read. */
function withNames(reads: ReadonlyArray<HeldRead & { cleared: boolean }>): Array<HeldRead & { cleared: boolean }> {
  const read = new Set(reads.filter((r) => !isName(r)).map((r) => `${r.type}:${r.id ?? ""}`));
  return reads.flatMap((r) => {
    const own = nameless(r);
    return isName(r) && read.has(`${own.type}:${own.id ?? ""}`) ? [] : [own];
  });
}
const bare = (r: HeldRead & { cleared: boolean }): HeldRead => ({
  type: r.type,
  id: r.id,
  ...(r.others ? { others: true } : {}),
  ...(r.opened ? { opened: true } : {}),
  ...(r.askers ? { askers: r.askers } : {}),
  ...(r.unseen ? { unseen: r.unseen } : {}),
});

// A list or a search of this turn was cut down for the people in the chat (seams/answer-names.ts): the person who asked is told, privately, when the answer is posted.
const cut = new Set<string>();
export function noteLeftOut(thread: string, agent: string, asker: string): void {
  if (cut.size >= MAX_KEYS) cut.delete(cut.keys().next().value as string);
  cut.add(keyOf(thread, agent, asker));
}
export const takeLeftOut = (thread: string, agent: string, asker: string): boolean => cut.delete(keyOf(thread, agent, asker));

/** Does the agent hold, in this chat, anything that is closed to the person asking now? Then nothing it writes shows, not even to them. */
export const shutTo = (thread: string, agent: string, asker: string): boolean => shutNow(asker, readsOf(thread, agent, asker));

/** Has the agent read, in this chat, anything that someone in it may not open? */
export const hasReads = (thread: string, agent: string, asker: string): boolean =>
  readsOf(thread, agent, asker).some((r) => !r.cleared && !isName(r));

/** The same, with the names it saw in a list. (The live text of such a turn streams to the asker only.) */
export const hasShown = (thread: string, agent: string, asker: string): boolean =>
  readsOf(thread, agent, asker).some((r) => !r.cleared);

/** What an answer now ending rests on, with the names it saw in a list: an answer in a chat others read is held to them too. The turn's own notes are cleared as they are taken; the chat keeps what was read. */
export function takeReads(thread: string, agent: string, asker: string): HeldRead[] {
  const out = peekShown(thread, agent, asker);
  notes.delete(keyOf(thread, agent, asker));
  return out;
}

export function clearReads(thread: string, agent: string, asker: string): void {
  const k = keyOf(thread, agent, asker);
  if (!carried.delete(k)) notes.delete(k);
}

// A turn that stops for an OK, or waits for a full AI plan, goes on in a new turn that still knows what was read: the next clearReads leaves the notes.
const carried = new Set<string>();
export function carryReads(thread: string, agent: string, asker: string): void {
  if (carried.size >= MAX_KEYS) carried.delete(carried.keys().next().value as string);
  carried.add(keyOf(thread, agent, asker));
}

/** What words written now rest on: looked at, and left for the finished answer. A name from a list is no such thing (seams/answer-names.ts). */
export const peekReads = (thread: string, agent: string, asker: string): HeldRead[] =>
  readsOf(thread, agent, asker).filter((r) => !isName(r)).map(bare);
/** The same, with those names: for what is said in the chat itself. */
export function peekShown(thread: string, agent: string, asker: string): HeldRead[] {
  return withNames(readsOf(thread, agent, asker)).map(bare);
}
/** One thing noted in two ways, such as read and seen by its name: whom it was read for, and which fields each of them never saw, either time. */
function bothNotes(asker: string, a: HeldRead, b: HeldRead | undefined): Pick<HeldRead, "askers" | "unseen"> {
  if (!b) return a;
  const [forA, forB] = [a.askers ?? [asker], b.askers ?? [asker]];
  const askers = [...new Set([...forA, ...forB])];
  const unseen = askers.flatMap((p) => {
    const [x, y] = [a.unseen?.[p], b.unseen?.[p]];
    const left = forA.includes(p) && forB.includes(p) ? unseenBoth(x, y) : (x ?? y);
    return left ? [[p, left] as const] : [];
  });
  return { ...(askers.some((p) => p !== asker) ? { askers } : {}), ...(unseen.length > 0 ? { unseen: Object.fromEntries(unseen) } : {}) };
}
/** All that words written now may come from, for words that are to go to everyone: what the agent read, the names it saw, and the memory it was handed. Its own profile is no secret; its own memory is. */
export function restsOn(thread: string, agent: string, asker: string): HeldRead[] {
  const out = new Map<string, HeldRead>();
  for (const r of allOf(thread, agent, asker)) {
    const own = nameless(r);
    if (own.type === "agent" && own.id === agent && !isGiven(r)) continue;
    const at = `${own.type}:${own.id ?? ""}`;
    // noted in more than one way: checked for the asker too when one of them was for somebody else
    const others = r.others === true || out.get(at)?.others === true;
    const { askers, unseen } = bothNotes(asker, r, out.get(at));
    out.set(at, { type: own.type, id: own.id, ...(others ? { others: true } : {}), ...(askers ? { askers } : {}), ...(unseen ? { unseen } : {}) });
  }
  return [...out.values()];
}

// A call the gateway noted as the agent's own Space browser that its handler sent to the agent's computer instead (the browser was not usable; review A2, 12 Nov): the handler puts the computer in
// the browser's place, so the answer check and the audit row name the place the call really went.
const fellBack = new Map<string, string>();

/** The handler sent a call noted as the agent's browser profile to its computer: note the computer instead, and remember it for this trace's audit row. */
export function retargetRead(n: {
  thread?: string | undefined;
  agent: string;
  asker?: string | undefined;
  traceId: string;
  computerId: string;
}): void {
  if (fellBack.size >= MAX_KEYS) fellBack.delete(fellBack.keys().next().value as string);
  fellBack.set(n.traceId, n.computerId);
  if (n.thread === undefined || n.asker === undefined) return;
  const m = notes.get(keyOf(n.thread, n.agent, n.asker));
  const noted = m?.get(`browser_profile:${n.agent}`);
  if (!m || !noted || !m.delete(`browser_profile:${n.agent}`)) return;
  if (noted.fresh) forgetRead(n.thread, n.agent, { type: "browser_profile", id: n.agent });
  keepReads({ thread: n.thread, agent: n.agent, asker: n.asker }, [{ type: "computer", id: n.computerId }], false);
  m.set(`computer:${n.computerId}`, { type: "computer", id: n.computerId });
}

/** The computer a call of this trace fell back to, taken once (for its audit row). */
export function takeFallback(traceId: string): string | undefined {
  const c = fellBack.get(traceId);
  fellBack.delete(traceId);
  return c;
}

const PLACE = /^(thr|tsk)_/;
const MAX_PLACES = 50;

/** An agent's write put words in the chats and tasks its call names, going in or coming out (a message in another chat, a nudge, a new task and its chat). Each takes over what the agent had read. */
export async function handOnToNamed(from: string, agent: string, named: readonly unknown[], covered: ReadonlySet<string>, keepsClosed: (to: string) => Promise<boolean>): Promise<void> {
  const places = new Set<string>();
  const look = (v: unknown, depth: number): void => {
    if (places.size >= MAX_PLACES || depth > 4) return;
    if (typeof v === "string") {
      if (PLACE.test(v)) places.add(v);
    } else if (typeof v === "object" && v !== null) for (const x of Object.values(v)) look(x, depth + 1);
  };
  look(named, 0);
  // What a yes let out to other people does not close the chat it lands in to them; that chat still asks before words leave it (noteOwnChat)
  for (const to of places) handOn(from, agent, to, covered.size > 0 && (await keepsClosed(to)) ? covered : undefined);
}
