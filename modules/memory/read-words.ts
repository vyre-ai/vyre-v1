// What an agent writes into memory is read by everybody who can open that memory, and it may come from something one of them may not open. So a write by an agent is asked about here first, and what
// the words were made from is kept with the fact or page: an agent in a new chat that reads them knows it too. A person who writes or moves memory themselves is never stopped: they know what they show.
// The same rule as for tasks (modules/tasks/handlers/read-words.ts).
import { notePlaces, peekReads, readPlace } from "../../host/src/seams/answer-reads.ts";
import { keepHanded, keepReads, keptReads, perAsker, unseenFrom, unseenKept } from "../../host/src/seams/answer-kept.ts";
import type { Unseen } from "../../host/src/seams/answer-kept.ts";
import { asGiven } from "../../host/src/seams/answer-names.ts";
import { behindLines, closedInChat, noteSources } from "../../host/src/seams/made-from.ts";
import { besidesItself } from "../../lib/answer-closed.ts";
import { anyClosed, closedDetails, everyoneIn, notOpen } from "../../lib/closed-words.ts";
import { placeOf } from "./place.ts";
import { loadFact, raise, rowsOf, str } from "./projections.ts";
import { wordsOf } from "./stands-in.ts";
import type { Db, Fact, Layer, MemCtx } from "./projections.ts";

export type Read = { type: string; id: string | null; fields?: readonly string[]; person: string; others?: boolean; opened?: boolean; unseen?: Unseen };
export type Kept = { kind: "fact" | "page"; id: string };
/** Who will read the words: a layer, or the chat they are kept for. `owner`: the person of a person layer. */
export interface Target {
  layer: Layer;
  owner: string;
  agentId: string | null;
  projectId: string | null;
  chat?: string;
}
type Handler = (ctx: MemCtx, input: never) => Promise<unknown>;

/** The agent of this call, whom it works for, and where what it has read is kept. */
function asking(ctx: MemCtx): { agent: string; asker: string; place: string } | null {
  const place = readPlace(ctx);
  return ctx.principal.kind === "agent" && ctx.actingFor !== undefined && place !== undefined
    ? { agent: ctx.principal.id, asker: ctx.actingFor, place }
    : null;
}

const readByStep = (ctx: MemCtx): Read[] =>
  (ctx.stepRead ?? []).flatMap(({ person, reads }) => reads.map((r) => ({ ...r, person })));

/** What the agent has read in this chat, or for the step of an automation that makes this call. */
export function readNow(ctx: MemCtx): Read[] {
  const a = asking(ctx);
  const chat =
    a === null
      ? []
      : besidesItself(peekReads(a.place, a.agent, a.asker), a.agent).map((r): Read => ({ ...r, person: a.asker }));
  return [...chat, ...readByStep(ctx)];
}

/** What an agent has read in one chat, for everybody it read for: what is learned from that chat rests on it. */
export const readIn = (threadId: string, agentId: string | null): Read[] =>
  agentId === null
    ? []
    : besidesItself(keptReads(threadId, agentId), agentId).flatMap(perAsker);

/** What the words of these facts and pages were made from. */
export function sourcesOf(db: Db, of: readonly Kept[]): Read[] {
  const out = new Map<string, Read>();
  for (const k of of)
    for (const r of rowsOf(
      db,
      "SELECT resource_type, resource_id, person, unseen FROM memory_read WHERE kind = ? AND id = ?",
      k.kind,
      k.id,
    )) {
      const person = str(r["person"]);
      const read: Read = { type: str(r["resource_type"]), id: str(r["resource_id"]) || null, person, ...unseenFrom(person, r["unseen"] as string | null) };
      out.set(JSON.stringify(read), read);
    }
  return [...out.values()];
}

/** Keep with a fact or page what its words were made from: what the agent of this call has read, what the facts it was made from rest on, and `reads` when memory learns by itself. */
export function keepSources(ctx: MemCtx, to: Kept, from: readonly Kept[] = [], reads: readonly Read[] = []): void {
  const a = asking(ctx);
  const own = a === null ? [] : readIn(a.place, a.agent);
  for (const r of [...own, ...readByStep(ctx), ...sourcesOf(ctx.db, from), ...reads]) {
    const at = [to.kind, to.id, r.type, r.id ?? "", r.person];
    const had = rowsOf(ctx.db, "SELECT unseen FROM memory_read WHERE kind = ? AND id = ? AND resource_type = ? AND resource_id = ? AND person = ?", ...at)[0];
    ctx.db.run(
      "INSERT INTO memory_read (kind, id, resource_type, resource_id, person, unseen) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (kind, id, resource_type, resource_id, person) DO UPDATE SET unseen = excluded.unseen",
      ...at,
      unseenKept(r, r.person, had?.["unseen"] as string | null | undefined),
    );
  }
}

export function forgetSources(db: Db, of: Kept): void {
  db.run("DELETE FROM memory_read WHERE kind = ? AND id = ?", of.kind, of.id);
}

/** The folder a layer is opened by; null when it can not be found. */
export async function folderOf(ctx: MemCtx, t: Target): Promise<string | null> {
  try {
    if (t.layer === "agent")
      return (
        str(
          ((await ctx.call("agents.get", { agentId: t.agentId })) as { agent?: { folderId?: string } }).agent?.folderId,
        ) || null
      );
    return (
      str(
        ((await ctx.call("projects.get", { projectId: t.projectId })) as { project?: { folderId?: string } }).project
          ?.folderId,
      ) || null
    );
  } catch {
    return null; // not known who can open it, which counts as closed
  }
}

/** Everybody who can open a shared layer; null while that is not known. */
export async function whoOpens(ctx: MemCtx, t: Target): Promise<string[] | null> {
  const all = everyoneIn(ctx);
  const mayAll = ctx.mayAll?.bind(ctx);
  if (all === null || !mayAll) return null;
  const folder = t.layer === "space" ? null : await folderOf(ctx, t);
  if (t.layer !== "space" && folder === null) return null;
  const at = folder === null ? { type: "space", id: ctx.space } : { type: "folder", id: folder };
  const opens = all.filter((p) => mayAll([p], { perm: null, level: "view" }, at));
  return opens.length > 0 ? opens : null; // nobody found is not the same as nobody there
}

async function closedTo(ctx: MemCtx, reads: readonly Read[], people: readonly string[] | null): Promise<boolean> {
  for (const r of reads) if (await anyClosed(ctx, [r], people, r.person)) return true;
  return false;
}

/** May somebody who will read the words there not open what they were made from? */
export async function tooWide(ctx: MemCtx, reads: readonly Read[], t: Target): Promise<boolean> {
  if (reads.length === 0) return false;
  if (t.layer === "person") return closedTo(ctx, reads, [t.owner]);
  if (t.chat !== undefined) return (await closedInChat(ctx, reads, t.chat)).length > 0;
  return closedTo(ctx, reads, await whoOpens(ctx, t));
}

/** Everybody in the company may open what this was made from, or it was made from nothing. Only that goes into what every chat is given by itself: there nothing says where a line came from. */
export const openToAll = async (ctx: MemCtx, of: Kept): Promise<boolean> =>
  !(await tooWide(ctx, sourcesOf(ctx.db, [of]), { layer: "space", owner: "", agentId: null, projectId: null }));

/** Where a fact is read now: its layer, or the chat it is kept for. */
export const targetOf = (f: Pick<Fact, "layer" | "ownerRef" | "agentId" | "projectId" | "audience">): Target => ({
  layer: f.layer,
  owner: f.ownerRef,
  agentId: f.agentId,
  projectId: f.projectId,
  ...(f.layer !== "person" && f.audience?.live ? { chat: f.audience.live } : {}),
});

/** The same for a fact that goes to another layer: one kept for a chat goes only as a marker, which still opens for the people of that chat alone. */
export const promotedTo = (f: Fact, to: Target): Target => {
  const { chat } = targetOf(f);
  return { ...to, ...(chat !== undefined && f.placeId !== null ? { chat } : {}) };
};

/** The chat whose readers get what is saved from this one. */
export const chatFor = async (ctx: MemCtx, threadId: string): Promise<string> =>
  (await placeOf(ctx, threadId)).thread ?? threadId;

/** Stop an agent, or a step of an automation, before it writes words where somebody may not open what they came from. `of`: facts and pages whose words go there; `now`: also what the agent has read. */
export async function refuseWide(ctx: MemCtx, t: Target, of: readonly Kept[] = [], now = true): Promise<void> {
  if (ctx.principal.kind !== "agent" && ctx.stepRead === undefined) return;
  const reads = [...(now ? readNow(ctx) : []), ...sourcesOf(ctx.db, of)];
  if (!(await tooWide(ctx, reads, t))) return;
  const theirs = ctx.actingFor !== undefined && !(await closedTo(ctx, reads, [ctx.actingFor]));
  raise(
    ctx,
    "validation.precondition_failed",
    notOpen("who can open this memory, so nothing was changed in it"),
    closedDetails(theirs),
  );
}

const IDS = /\b(?:fct|pg)_[A-Za-z0-9]+/g;
/** What memory puts in front of a turn is asked for by the server, which names the chat and the agent. */
const FOR_TURN: ReadonlySet<string> = new Set(["memory.pointer"]);

/** Who may open this fact or page, as a thing the checks know. Undefined: everybody. A person's own memory is closed to all others, but for what they put on their public profile. */
export function openedAs(db: Db, k: Kept): Omit<Read, "person"> | undefined {
  const from = k.kind === "fact" ? "SELECT * FROM memory_facts WHERE id = ?" : "SELECT * FROM memory_pages WHERE page_id = ?";
  const r = rowsOf(db, from, k.id)[0];
  if (!r) return undefined;
  const layer = str(r["layer"]);
  if (layer === "person") return str(r["profile"]) === "public" ? undefined : { type: "*", id: null };
  const live = r["audience"] ? (JSON.parse(str(r["audience"])) as { live?: string }).live : undefined;
  if (live) return { type: "thread", id: live };
  if (layer === "agent") return { type: "agent", id: str(r["agent_id"]) };
  return layer === "project" ? { type: "project", id: str(r["project_id"]) } : undefined;
}

/** Did the agent say these words itself, in this very call? A fact it saves was not handed to it by memory. */
function ownWords(ctx: MemCtx, id: string, input: string): boolean {
  const flat = (x: string): string => x.replace(/\s+/g, " ").trim();
  const text = flat(loadFact(ctx, id)?.text ?? "");
  return text !== "" && flat(input).includes(text);
}

/** An agent that is given a fact, a page or a quote has read what it was made from. */
async function noteGiven(ctx: MemCtx, cap: string, input: unknown, out: unknown): Promise<void> {
  const named = input as { threadId?: unknown; agentId?: unknown };
  const byAgent = ctx.principal.kind === "agent" && ctx.actingFor !== undefined;
  if (!byAgent && !(FOR_TURN.has(cap) && typeof named.threadId === "string" && typeof named.agentId === "string"))
    return;
  const agent = byAgent ? ctx.principal.id : String(named.agentId);
  const asker = ctx.actingFor ?? ctx.principal.id;
  const ids = new Set((JSON.stringify(out) ?? "").match(IDS) ?? []);
  const kept = [...ids].map((id): Kept => ({ kind: id.startsWith("fct_") ? "fact" : "page", id }));
  const places = byAgent ? notePlaces(ctx) : [String(named.threadId)];
  const memory = kept.flatMap((k) => openedAs(ctx.db, k) ?? []).map(asGiven);
  for (const thread of memory.length > 0 ? places : []) keepReads({ thread, agent, asker }, memory, false);
  const said = byAgent ? wordsOf(input) : "";
  const handed = kept.filter((k) => k.kind === "fact" && !ownWords(ctx, k.id, said)).map((k) => k.id);
  for (const thread of handed.length > 0 ? places : []) keepHanded({ thread, agent, asker }, handed);
  const sources = [
    ...sourcesOf(ctx.db, kept),
    ...(cap === "memory.quote" ? behindLines((out as { quotes?: Parameters<typeof behindLines>[0] }).quotes ?? []) : []),
  ];
  await noteSources(ctx, { agent, asker, places }, sources);
}

/** Put around every action of memory: what an agent gets back carries what its words were made from. */
export function sourcesNoted<T extends Record<string, Handler>>(all: T): T {
  const after =
    (cap: string, run: Handler): Handler =>
    async (ctx, input) => {
      const out = await run(ctx, input);
      await noteGiven(ctx, cap, input, out);
      return out;
    };
  return Object.fromEntries(Object.entries(all).map(([cap, run]) => [cap, after(cap, run)])) as T;
}
