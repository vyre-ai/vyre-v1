// What a person does to one message (heart, edit, delete, pin, task, forward) and what has happened to it since it was said, mapped to chat.*.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";

type Row = CapMap["chat.messages.list"]["out"]["messages"][number];

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** What has happened to a message since it was said: hearts, a pin, an edit, the message it answers. */
export const afterOf = (r: Row): { hearts?: string[]; pinned?: true; edited?: true; replyTo?: string } => {
  const hearts = (r.reactions ?? []).find((x) => x.emoji === "heart")?.by;
  return {
    ...(hearts?.length ? { hearts: [...hearts] } : {}),
    ...(r.pinned ? { pinned: true as const } : {}),
    ...(r.editedAt ? { edited: true as const } : {}),
    ...(r.replyTo ? { replyTo: r.replyTo } : {}),
  };
};

/** A press on one message: the thread and the message, and what the capability answers is read again with the thread. */
const onMessage = (
  cap: string,
  more: (i: Record<string, unknown>) => Record<string, unknown> = () => ({}),
): LiveMap => ({
  cap,
  input: (i) => ({ threadId: str(obj(i)["thread"]), messageId: str(obj(i)["message"]), ...more(obj(i)) }),
  out: () => ({ ok: true }),
});

/** Every chat and channel the sidebar lists for this person, once each. */
const forwardTo: LiveMap = {
  cap: "chats.sidebar",
  input: () => ({}),
  out: (raw) => {
    const out = raw as CapMap["chats.sidebar"]["out"];
    const rows = [out.pinned, out.chats, out.channels, out.team, out.goals].flatMap((s) => s?.rows ?? []);
    return [
      ...new Map(
        rows.flatMap((r) => (r.threadId ? [[r.threadId, { id: r.threadId, name: r.title }] as const] : [])),
      ).values(),
    ];
  },
};

export const messageMaps: LiveMaps = {
  get: { "room.forward_to": forwardTo },
  act: {
    "room.message.heart": onMessage("chat.react", (i) => ({
      emoji: "heart",
      ...(i["remove"] ? { remove: true } : {}),
    })),
    "room.message.edit": onMessage("chat.edit", (i) => ({ body: str(i["text"]) })),
    "room.message.delete": onMessage("chat.delete_message"),
    "room.message.pin": onMessage("chat.pin"),
    "room.message.unpin": onMessage("chat.unpin"),
    "room.message.task": onMessage("chat.make_task", (i) => ({ idempotencyKey: str(i["key"]) })),
    "room.message.forward": onMessage("chat.share", (i) => ({
      toThreadId: str(i["to"]),
      idempotencyKey: str(i["key"]),
    })),
  },
};
