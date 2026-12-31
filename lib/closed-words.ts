// May everyone who gets an agent's words also open what the agent read? One question for each place those words are kept for others: a task, an Automation, a template.
import { closedFor, judgedOf } from "./answer-closed.ts";
import type { ClosedDeps, Held } from "./answer-closed.ts";

export interface ClosedCtx {
  call?(cap: string, input: unknown): Promise<unknown>;
  mayAll?: ClosedDeps["mayAll"];
  readsChat?: ClosedDeps["readsChat"];
  nothingMissing?: ClosedDeps["nothingMissing"];
  /** Was this chat always this person's alone, with agents: nobody else ever in it or writing there? */
  aloneIn?(person: string, threadId: string, from?: string): boolean;
  everyone?(): readonly string[];
  /** Those of them who may open the company itself: everybody but its guests. */
  members?(): readonly string[];
  inSeat?(seat: { kind: "group" | "role"; id: string }, id: string): boolean;
}
/** Where words land: what somebody could open there, and the people, groups and roles named. */
export interface WordsLand {
  places: readonly { type: string; id: string }[];
  people: readonly string[];
  /** The places are not all of where the words land. */
  partial?: boolean;
  /** The people and places are exactly who gets them: not every member. */
  exactly?: boolean;
}

/** What an agent is told when its words may not be kept there. */
export const notOpen = (what: string): string =>
  `Some of what you used is not open to everyone ${what}. Tell the person who asked, in your answer: it reaches them privately. A new chat starts clean.`;

/** What the refusal carries. `mayAsk`: everything closed was read for the person the agent works for, so that person can say yes to exactly these words (host/src/invoke.ts asks an agent from outside's person). */
export const closedDetails = (mayAsk: boolean): Record<string, unknown> => ({ reason: "not_open_to_everyone", ...(mayAsk ? { mayAsk: true } : {}) });

/** Every active person of the company; null while that is not known. */
export function everyoneIn(ctx: ClosedCtx): readonly string[] | null {
  try {
    const all = ctx.everyone?.() ?? [];
    return all.length > 0 ? all : null;
  } catch {
    return null; // who is in the company is being read again: not known now
  }
}

/** The members of the company, without its guests: what every member may open is open to the company. Null while that is not known. */
export function membersIn(ctx: ClosedCtx): readonly string[] | null {
  if (!ctx.members) return everyoneIn(ctx);
  try {
    const all = ctx.members();
    return all.length > 0 ? all : null;
  } catch {
    return null; // as above
  }
}

/** Who may read words that land there: every member, and each guest who may open one of the places or is named. Where they land not known (null): every guest. */
export function readersAt(ctx: ClosedCtx, land: WordsLand | null): readonly string[] | null {
  const [all, members] = [everyoneIn(ctx), membersIn(ctx)];
  if (all === null || members === null) return null;
  if (land === null || !ctx.mayAll) return all;
  const named = (p: string): boolean =>
    land.people.some((x) => x === p || (/^(grp|rol)_/.test(x) && ctx.inSeat?.({ kind: x.startsWith("grp_") ? "group" : "role", id: x }, p) !== false));
  const opens = (p: string): boolean =>
    land.places.some((x) => ctx.mayAll!([p], { perm: null, level: "view" }, x) || ((x.type === "thread" || x.type === "channel") && ctx.readsChat?.([p], x) === true));
  const member = new Set(members);
  return all.filter((p) => member.has(p) || named(p) || opens(p));
}

/**
 * Who reads words that land only in folders and files: whoever may open one of them, not every colleague. Every share counts, from above too.
 * A share to anything but a person or the asking agent (another agent, a group, a role, a link) has no fixed list of readers, so the answer is null, as when it can not be read: then every colleague counts.
 * Sharing or moving it later is its own question (files.move_widens, share-asks.ts).
 */
export async function openersOf(ctx: ClosedCtx, land: WordsLand | null, asker: string, agent: string): Promise<readonly string[] | null> {
  if (land?.exactly && land.places.length === 0) return land.people.length > 0 ? land.people : null;
  if (!ctx.call || !ctx.mayAll || !land || land.partial || land.places.length === 0 || (!land.exactly && land.places.some((x) => x.type !== "folder" && x.type !== "file")) || land.people.some((p) => p !== asker)) return null;
  const all = everyoneIn(ctx);
  if (!all) return null;
  const readers = new Set<string>();
  try {
    for (const place of land.places) {
      const { shares } = (await ctx.call("access.shares_of", { resource: place })) as { shares: readonly { grant: { subject: { kind: string; id: string } } }[] };
      for (const { grant: { subject: s } } of shares) {
        if (s.kind === "person") readers.add(s.id);
        else if (!(s.kind === "agent" && s.id === agent)) return null;
      }
      for (const p of all) if (ctx.mayAll([p], { perm: null, level: "view" }, place)) readers.add(p);
    }
  } catch {
    return null; // who it is shared with could not be read
  }
  return [...readers];
}

/** Is one of these closed to one of `people`? Not known who they are (null) counts as closed. `asker` is whom it was read for, so they count only for what was read for somebody else, or can be closed to them since. */
export async function anyClosed(ctx: ClosedCtx, reads: readonly Held[], people: readonly string[] | null, asker: string): Promise<boolean> {
  if (reads.length === 0) return false;
  if (people === null) return true;
  const d: ClosedDeps = {
    call: (cap, input) => (ctx.call ? ctx.call(cap, input) : Promise.reject(new Error("no way to ask about this agent"))),
    ...(ctx.mayAll ? { mayAll: ctx.mayAll.bind(ctx) } : {}),
    ...(ctx.readsChat ? { readsChat: ctx.readsChat.bind(ctx) } : {}),
    ...(ctx.nothingMissing ? { nothingMissing: ctx.nothingMissing.bind(ctx) } : {}),
  };
  for (const r of reads) if (await closedFor(d, r, judgedOf(r, people, asker), asker)) return true;
  return false;
}

/** May the person the agent works for let these words out with a yes? All of it was read for them, and nothing of it is closed to them now. */
export const theirsToGive = async (ctx: ClosedCtx, reads: readonly Held[], asker: string): Promise<boolean> =>
  !reads.some((r) => r.others) && !(await anyClosed(ctx, reads, [asker], asker));
