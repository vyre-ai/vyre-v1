// What a person does to one message (heart, edit, delete, pin, task, forward) and what has happened to it since it was said, mapped to chat.*.
import type { CapMap } from "../../../../generated/types.ts";
import { chatReadership } from "../../../../lib/audience.ts";
import type { LiveCall, LiveMap, LiveMaps } from "../provider/types.ts";
import type { ForwardTarget } from "./queries.ts";

type Row = CapMap["chat.messages.list"]["out"]["messages"][number];
type ReachLevel = CapMap["access.reach"]["out"]["items"][number]["level"];
type Candidate = { id: string; name: string };

const REACH_MAX = 200;
const CAN_WRITE: ReadonlySet<ReachLevel> = new Set<ReachLevel>(["use", "edit", "manage"]);

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** What has happened to a message since it was said: hearts, a pin, an edit, the message it answers. */
export const afterOf = (r: Row): { hearts?: string[]; pinned?: true; edited?: true; replyTo?: string; passwordHidden?: true; modelSaw?: string } => {
  const hearts = (r.reactions ?? []).find((x) => x.emoji === "heart")?.by;
  return { ...(hearts?.length ? { hearts: [...hearts] } : {}), ...(r.pinned ? { pinned: true as const } : {}), ...(r.editedAt ? { edited: true as const } : {}), ...(r.replyTo ? { replyTo: r.replyTo } : {}), ...(r.passwordHidden ? { passwordHidden: true as const, ...(str(r.modelSaw) ? { modelSaw: str(r.modelSaw) } : {}) } : {}) };
};

/** A press on one message: the thread and the message, and what the capability answers is read again with the thread. */
const onMessage = (cap: string, more: (i: Record<string, unknown>) => Record<string, unknown> = () => ({})): LiveMap => ({
  cap,
  input: (i) => ({ threadId: str(obj(i)["thread"]), messageId: str(obj(i)["message"]), ...more(obj(i)) }),
  out: () => ({ ok: true }),
});

/** Every chat and channel the sidebar lists for this person, once each, that they may write in and that is open; with who can read each one there. */
const forwardTo: LiveMap = {
  cap: "chats.sidebar",
  input: () => ({}),
  // who reads a chat, by id: lib/audience.ts reads the one audience rule, people and agents together
  out: async (raw, _input, _also, call, client) => {
    if (!call || !client) throw new Error("forward needs a live session to check access");
    const out = raw as CapMap["chats.sidebar"]["out"];
    const rows = [out.pinned, out.chats, out.channels, out.team, out.goals].flatMap((s) => s?.rows ?? []);
    const candidates: Candidate[] = [];
    const seenIds = new Set<string>();
    for (const r of rows) {
      if (!r.threadId || seenIds.has(r.threadId)) continue;
      seenIds.add(r.threadId);
      candidates.push({ id: r.threadId, name: r.title });
    }
    const me = str(obj(client.session?.read("me"))["id"]);
    const allowed = new Set<string>();
    for (let i = 0; i < candidates.length; i += REACH_MAX) {
      const chunk = candidates.slice(i, i + REACH_MAX);
      const ans = (await call("access.reach", { items: chunk.map((c) => ({ type: "thread", id: c.id })) })) as CapMap["access.reach"]["out"];
      for (const item of ans.items) if (item.type === "thread" && CAN_WRITE.has(item.level)) allowed.add(item.id);
    }
    const targets = await Promise.all(candidates.filter((c) => allowed.has(c.id)).map((c) => forwardTarget(call, c, me)));
    return targets.filter((t): t is ForwardTarget => t !== null);
  },
};

const openTarget = (c: Candidate, open: "space" | "project"): ForwardTarget => ({ id: c.id, name: c.name, readers: [], open });
const privateTarget = (c: Candidate, readers: readonly string[], me: string): ForwardTarget => {
  const rest = [...new Set(readers)].filter((id) => id !== "" && id !== me).sort();
  return { id: c.id, name: c.name, readers: me !== "" ? [me, ...rest] : rest };
};

const forwardTarget = async (call: LiveCall, c: Candidate, me: string): Promise<ForwardTarget | null> => {
  const read = await chatReadership(call, c.id);
  const t = read.thread;
  if (!t || t.threadId !== c.id || t.closedAt !== undefined) return null;
  if (read.audience.space) return openTarget(c, "space");
  if (read.audience.project !== undefined) return openTarget(c, "project");
  return privateTarget(c, read.readers, me);
};

export const messageMaps: LiveMaps = {
  get: { "room.forward_to": forwardTo },
  act: {
    "room.message.heart": onMessage("chat.react", (i) => ({ emoji: "heart", ...(i["remove"] ? { remove: true } : {}) })),
    "room.message.edit": onMessage("chat.edit", (i) => ({ body: str(i["text"]) })),
    "room.message.delete": onMessage("chat.delete_message"),
    "room.message.pin": onMessage("chat.pin"),
    "room.message.unpin": onMessage("chat.unpin"),
    "room.message.task": onMessage("chat.make_task", (i) => ({ idempotencyKey: str(i["key"]) })),
    "room.message.forward": onMessage("chat.share", (i) => ({ toThreadId: str(i["to"]), idempotencyKey: str(i["key"]) })),
  },
};
