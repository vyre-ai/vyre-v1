// The requests that wait in a chat and that no message shows: what an agent asked there before its reply ended, and the request a chat was made for (an automation asks, and Home opens that chat to read it).
// Each stands there as its card, with Allow and Deny.
// Whether this person may answer, and whether it still waits, is what the server says about the request now. Nothing is taken from a message.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall } from "../provider/types.ts";
import type { Message } from "./queries.ts";

/** The request each chat belongs to, or none. A chat never moves to another one, so it is read once. */
const requestOf = new Map<string, string>();

/** What a chat belongs to, from any row of it that was read already: such a chat opens without one more question to the server. */
export function rememberScope(t: { threadId: string; scopeType?: string | undefined; scopeId?: string | undefined }): string {
  const task = t.scopeType === "task" && t.scopeId ? t.scopeId : "";
  requestOf.set(t.threadId, task);
  return task;
}

async function belongsTo(call: LiveCall, threadId: string): Promise<string> {
  const known = requestOf.get(threadId);
  if (known !== undefined) return known;
  const got = (await call("threads.get", { threadId }).catch(() => null)) as CapMap["threads.get"]["out"] | null;
  return got ? rememberScope({ ...got.thread, threadId }) : "";
}

/** Who asked, as the server recorded it: a call that runs as the person names its agent apart. The request itself carries the Space's owner whoever asked, so it is never taken from there: not readable is nobody, and the card says "Someone". */
async function askerOf(call: LiveCall, holdId: string): Promise<string> {
  const got = (await call("gate.holds.get", { holdId }).catch(() => null)) as CapMap["gate.holds.get"]["out"] | null;
  return (got?.hold.askedBy ?? got?.hold.principal)?.id ?? "";
}

type Asked = Pick<CapMap["tasks.get"]["out"]["task"], "id" | "kind" | "source" | "yourTurn" | "createdAt">;

/** A request put away is off the waiting list, yet the chat keeps a line that brings it back. It is found by the line that points at it. */
async function putAway(call: LiveCall, messages: Message[]): Promise<Asked[]> {
  const ids = [...new Set(messages.flatMap((m) => (m.k === "line" && m.request ? [m.request] : [])))];
  const read = ids.map(async (id) => {
    const got = (await call("tasks.get", { taskId: id }).catch(() => null)) as CapMap["tasks.get"]["out"] | null;
    return got?.task.snoozedUntil !== undefined ? [{ ...got.task, id }] : [];
  });
  return (await Promise.all(read)).flat();
}

/** The request the chat was made for. */
async function ownTask(call: LiveCall, threadId: string): Promise<Asked[]> {
  const id = await belongsTo(call, threadId);
  if (!id) return [];
  const got = (await call("tasks.get", { taskId: id }).catch(() => null)) as CapMap["tasks.get"]["out"] | null;
  return got ? [{ ...got.task, id }] : [];
}

/** What was asked in this chat and waits for this person. An agent's reply can end while its request waits, and then no message carries the card: only the server knows it. */
async function askedHere(call: LiveCall, threadId: string): Promise<Asked[]> {
  const got = (await call("tasks.needs_you", { askedIn: threadId }).catch(() => null)) as CapMap["tasks.needs_you"]["out"] | null;
  return (got?.items ?? []).filter((i) => i.task.askThreadId === threadId).map((i) => ({ ...i.task, yourTurn: i.yourTurn === true }));
}

/** The chat's open requests as cards, oldest first: those that wait for this person and that nothing in the chat shows already (`shown`: what a question or a plan stands for). */
export async function ownAsk(call: LiveCall, threadId: string, messages: Message[], shown: Iterable<string> = []): Promise<Message[]> {
  const seen = new Set([...shown, ...messages.flatMap((m) => (m.k === "ask" && m.task ? [m.task] : []))]);
  const all = (await Promise.all([ownTask(call, threadId), askedHere(call, threadId), putAway(call, messages)])).flat();
  const open = new Map(all.flatMap((t) => (!seen.has(t.id) && t.kind === "approve" && t.source?.kind === "gate" && t.yourTurn === true ? [[t.id, { ...t, source: t.source }] as const] : [])));
  return Promise.all(
    [...open.values()]
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(async (t): Promise<Message> => ({ k: "ask", id: "ask:" + t.id, day: "", at: "", ts: t.createdAt, by: await askerOf(call, t.source.id), question: "Waiting for your OK", what: "", yes: "Allow", no: "Don't allow", task: t.id })),
  );
}
