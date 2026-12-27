// Which of the things an agent read may somebody in a chat not open (agent-visibility gap 6). One rule for the two places that show an agent's words to others: the answer and its unfinished
// words (modules/engine/answer-audience.ts) and the cards the agent puts in the chat itself, a question or a plan (modules/chat). A check that cannot be made counts everything as closed.
import { chatAudience } from "./audience.ts";
import type { Audience } from "./audience.ts";

export interface Thing {
  type: string;
  id: string | null;
  /** of a record: the fields that were read, "*" for all. Whoever may not see one of them may not have the words. */
  fields?: readonly string[];
  /** the words go back into this very record: only its fields are asked about, not who may open it */
  fieldsOnly?: boolean;
}
export interface ClosedDeps {
  /** Call a capability as a person. */
  call(cap: string, input: unknown, as?: string): Promise<unknown>;
  /** May every one of these people do this on this resource (each on their own grants)? */
  mayAll?(people: readonly string[], action: { perm: string | null; level: "view" | "use" | "edit" | "manage" }, resource: Thing): boolean;
  /** Does nobody of these people open this record with a field missing that one of `askers` sees, or any field when there are none (host/src/daemon/record-access.ts)? Whether they open it is not asked here: mayAll does that. */
  nothingMissing?(people: readonly string[], record: Thing, askers: readonly string[]): boolean;
  /** May every one of these people read this chat or channel, by the chat's own rule? A closed channel has its own list, and mayAll does not know it. */
  readsChat?(people: readonly string[], chat: Thing): boolean;
  /** Every active person of the company, whoever asks. Throws while that is not known. */
  everyone?(): readonly string[];
  /** Before each thing of a long list: a moment for everybody else who waits for the server. */
  turn?(): Promise<void>;
}

/**
 * Everyone who reads the chat: its people, with everybody who sees the project for a chat open to it, everybody who may open it for a public channel, or every active person for any other Space-wide chat. Null when it cannot be known.
 * Never an empty list: a chat always has a reader, so nobody found means the question was not answered. Who is in the company comes from the door, because a list a caller asks for holds only
 * whom that caller may see: for a service or a guest that is a few people, or none.
 */
export async function readersOf(d: ClosedDeps, threadId: string, asker: string): Promise<string[] | null> {
  return readersIn(d, await audienceOf(d, threadId, asker), threadId);
}

const audienceOf = (d: ClosedDeps, threadId: string, asker: string): Promise<Audience> => chatAudience((cap, input) => d.call(cap, input, asker), threadId);

function readersIn(d: ClosedDeps, a: Audience, threadId: string): string[] | null {
  const known = (people: readonly string[]): string[] | null => (people.length > 0 ? [...new Set(people)] : null);
  if (!a.space && a.project === undefined) return known(a.people);
  if (!d.everyone || !d.mayAll) return null;
  let all: readonly string[];
  try {
    all = d.everyone();
  } catch {
    return null; // who is in the company is being read again: not known now
  }
  if (all.length === 0) return null;
  const { mayAll } = d;
  const opens = (p: string, type: string, id: string): boolean => mayAll([p], { perm: null, level: "view" }, { type, id });
  const sees = (p: string): boolean => {
    if (a.channel !== undefined) return opens(p, "channel", a.channel) || opens(p, "thread", threadId); // a guest who may open neither reads nothing here
    return a.space || opens(p, "project", a.project!);
  };
  return known([...a.people, ...all.filter(sees)]);
}

/** What an agent read, without its own profile: looking itself up tells it nothing it did not know, and its name stands on all it writes. */
export const besidesItself = <R extends Thing>(reads: readonly R[], agentId: string): R[] => reads.filter((r) => !(r.type === "agent" && r.id === agentId));

/** May every one of these people ask this agent themselves? Fails closed: an agent whose class cannot be read, a private or personal one, or a reader the kernel does not allow. */
async function allMayAsk(
  d: ClosedDeps,
  people: readonly string[],
  asker: string,
  agentId: string,
): Promise<boolean> {
  if (agentId === "" || !d.mayAll) return false;
  let cls: string | undefined;
  try {
    cls = ((await d.call("agents.share_class", { agentId }, asker)) as { class?: string }).class;
  } catch {
    return false;
  }
  if (cls !== "shared" && cls !== "space") return false;
  return d.mayAll(people, { perm: null, level: "view" }, { type: "agent", id: agentId });
}

const CHATS: ReadonlySet<string> = new Set(["thread", "channel"]);
/** May every one of these people open what was read? For a chat the chat itself is asked too; with no way to ask it, no. A person's skill is never open here: access files every skill under the
 *  whole Space, so it says yes for a private one, and only the skills themselves know who has it (modules/agents/handlers/skill-scopes.ts). */
const opensIt = (d: ClosedDeps, people: readonly string[], r: Thing): boolean =>
  r.type !== "skill" && d.mayAll?.(people, { perm: null, level: "view" }, r) === true && (!CHATS.has(r.type) || d.readsChat?.(people, r) === true);

/** `others`: it was read for somebody else. `opened`: the person asking could open it when it was read for them. In both cases they are asked about like everybody else: it may be closed to them now. `askers`: everybody it was read for, when that is somebody else too. `unseen`: the fields each of them did not see when it was read; nothingMissing counts every other field as known to the agent. */
export type Held = Thing & { others?: boolean; opened?: boolean; askers?: readonly string[]; unseen?: Readonly<Record<string, readonly string[]>> };
/** Do they all see what the agent saw of this record? A field hidden from somebody closes it, unless nobody it was read for sees that field either. When it is known which fields were read, only those are asked about. */
const seeAll = (d: ClosedDeps, people: readonly string[], r: Held, asker: string): boolean =>
  r.type !== "record" || (r.fields ? d.mayAll?.(people, { perm: null, level: "view" }, { ...r, fieldsOnly: true }) === true : d.nothingMissing?.(people, r, r.askers ?? (r.others === true ? [] : [asker])) === true);
const askerToo = (r: Held): boolean => r.others === true || r.opened === true || r.askers !== undefined;

/** The ones that are closed to the person asking now. Then not even a private answer may carry them. */
export const closedToAsker = <R extends Held>(d: ClosedDeps, closed: readonly R[], asker: string): R[] => closed.filter((r) => askerToo(r) && !(opensIt(d, [asker], r) && seeAll(d, [asker], r, asker)));

/** Those of `people` who are asked about for this read: not the person it was read for, unless it can be closed to them. */
export const judgedOf = (r: Held, people: readonly string[], asker: string): string[] => people.filter((p) => p !== asker || askerToo(r));

/** The resources among `reads` that some other reader of the chat may not open. `asker` is the person the agent works for. `judged`: what is left to judge once it is known who reads there; when that is not known, all of it counts as closed. */
export async function closedReads<R extends Held>(
  d: ClosedDeps,
  reads: readonly R[],
  q: { threadId: string; asker: string },
  judged: (readers: readonly string[]) => readonly R[] = () => reads,
): Promise<R[]> {
  if (reads.length === 0) return [];
  const a = await audienceOf(d, q.threadId, q.asker);
  const readers = readersIn(d, a, q.threadId);
  if (readers === null || !d.mayAll) return [...reads]; // who reads the chat, or what they may open, cannot be known: never share
  const all = [...new Set([...readers, q.asker])];
  // The record a comment is on is judged for the people of the chat alone: whoever else reads the comment has opened the record. Not "who may open it" from the list of the company: somebody who
  // is given only some rows can open it, and the check by its id says no (kernel authorize: a row filter needs the row). Opening it is not seeing every field, so that is asked for all of them.
  const chat = [...new Set([...a.people, q.asker])];
  const closed: R[] = [];
  for (const r of judged(readers)) {
    if (d.turn) await d.turn();
    const own = a.record !== undefined && r.type === "record" && r.id === a.record;
    if ((await closedFor(d, r, judgedOf(r, own ? chat : all, q.asker), q.asker)) || (own && !seeAll(d, judgedOf(r, all, q.asker), r, q.asker))) closed.push(r);
  }
  return closed;
}

/** May one of these people not open this thing? A check that cannot be made says yes. */
export async function closedFor(d: ClosedDeps, r: Held, readers: readonly string[], asker: string): Promise<boolean> {
  if (readers.length === 0) return false;
  if (r.type === "*" || !d.mayAll) return true;
  // a read in an agent's own Space browser profile (a chrome tool with no computer named): shared with the readers who could have got the same by asking the agent themselves (lead, 12 Nov;
  // the rule the Vault set for a team agent's shared computer). Who may ask an agent is who may see it (view on the agent, the check that lets a person address it), asked of the kernel in one
  // pass for every reader. A private agent or an Assistant (personal) is asked by its person alone, so its answers stay private. Watching the live view is a different question (sbrowser/policy.ts).
  // A skill in an agent's own library, named by the agent, is as open as that: whoever may ask the agent can hear it.
  if (r.type === "browser_profile" || r.type === "agent_skill") return !(await allMayAsk(d, readers, asker, String(r.id ?? "")));
  return !(opensIt(d, readers, r) && seeAll(d, readers, r, asker));
}
