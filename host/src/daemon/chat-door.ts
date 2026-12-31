// A task made from a chat is for whoever the chat lets in. Who that is, only the chat module knows, so access asks it here, at the moment somebody looks (kernel closedChatAt): a person who leaves the chat loses its tasks at once, and one who reads the chat only from the day they came does not get the tasks from before.
import { authorize } from "../../../kernel/src/authorize/index.ts";
import type { AccessSnapshot, Level } from "../../../kernel/src/authorize/index.ts";
import type { RawDb } from "../ctx/db.ts";
import { inSeat } from "../../../lib/seat.ts";

type Action = { perm: string | null; level: Level };
type Thing = { type: string; id: string | null };
/** What the chat's rule needs to know of the one who asks. */
export interface ChatDoorCtx {
  space: string;
  principal: { kind: "person" | "agent" | "service"; id: string };
  actingFor?: string;
  now(): number;
  db: Pick<RawDb, "all">;
  authorize(action: Action, resource: Thing): { effect: string; reason?: string };
  mayAll(people: readonly string[], action: Action, resource: Thing): boolean;
  inSeat(seat: { kind: "group" | "role"; id: string }, id: string): boolean;
}
/** `madeAt`: when the task was made, or null when nobody knows. */
export type LetsIn = (ctx: ChatDoorCtx, threadId: string, madeAt: () => number | null) => boolean;

/** A chat may ask about its task, and that task about the chat it came from. Real ones are a few steps deep; past this the answer is no. */
const DEEPEST = 8;

/**
 * May this person read this chat now, or the main chat of this channel? For the check on an agent's words (lib/answer-closed.ts). It looks at who is let in, not at how far back they may read: a reader who came later counts as one.
 */
export const readsChatOf =
  (db: Pick<RawDb, "all">, door: NonNullable<AccessSnapshot["chatOpenTo"]>, now: () => number) =>
  (person: string, chat: Thing): boolean => {
    const id = chat.type === "channel" ? (db.all("SELECT mainThread AS id FROM chat_channel WHERE id = ?", chat.id)[0] as { id: string } | undefined)?.id : chat.id;
    return typeof id === "string" && person.startsWith("usr_") && door(id, { kind: "person", id: person, now: now() }, "");
  };

/**
 * Was this chat always this person's alone, with agents: nobody else ever a member or an author there, or in a chat it was carried on or copied from? Who was taken out since may have left words that the agent still reads.
 * A side chat never is: its first message holds words of the chat it was asked from. Nor is one that belongs to a closed place, or came from there, also when only this person is in it: a channel, or a project not every member may open (`allOpen`).
 */
export const aloneInOf =
  (db: Pick<RawDb, "all">, allOpen: (projectId: string) => boolean) =>
  (person: string, threadId: string, from?: string): boolean => {
    // the table of copies is made with the first copy
    const copies = db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chat_fork'").length > 0;
    const UP = `WITH RECURSIVE came(id, source) AS (SELECT id, parentThreadId FROM chat_thread WHERE parentThreadId IS NOT NULL ${copies ? "UNION ALL SELECT thread, source FROM chat_fork" : ""}),
       up(id) AS (SELECT ? UNION SELECT came.source FROM came JOIN up ON came.id = up.id)`;
    if (db.all(`${UP} SELECT 1 FROM chat_thread WHERE id IN (SELECT id FROM up) AND (scopeType = 'aside' OR channelId IS NOT NULL)`, threadId).length > 0) return false;
    // also the projects one of them has left: what was said there is still in it
    const projects = db.all(
      `${UP} SELECT projectId AS id FROM chat_thread WHERE id IN (SELECT id FROM up) AND projectId IS NOT NULL UNION SELECT projectId FROM chat_project_left WHERE thread IN (SELECT id FROM up)`,
      threadId,
    ) as { id: string }[];
    if (!projects.every((p) => allOpen(p.id))) return false;
    if (from !== undefined && db.all(`${UP} SELECT 1 FROM up WHERE id = ?`, threadId, from).length === 0) return false;
    const people = db.all(
      `${UP}
       SELECT principal AS who FROM chat_thread_member WHERE thread IN (SELECT id FROM up) AND principal LIKE 'usr_%'
       UNION SELECT author FROM chat_message WHERE thread IN (SELECT id FROM up) AND author LIKE 'usr_%'
       UNION SELECT askedBy FROM chat_message WHERE thread IN (SELECT id FROM up) AND askedBy LIKE 'usr_%'`,
      threadId,
    ) as { who: string }[];
    return people.length === 1 && people[0]!.who === person;
  };

export function chatDoor(o: {
  space: string;
  db: Pick<RawDb, "all">;
  snap(): AccessSnapshot;
  letsIn: LetsIn;
  madeAt(taskId: string): number | null;
  failed(threadId: string, err: unknown): void;
}): NonNullable<AccessSnapshot["chatOpenTo"]> {
  let depth = 0;
  return (threadId, who, taskId) => {
    if (depth >= DEEPEST) return false;
    depth++;
    const ask = (principal: string, actingFor: string | undefined, action: Action, resource: Thing) =>
      authorize(o.snap(), { principal, actingFor, action, resource, now: who.now });
    try {
      return o.letsIn(
        {
          space: o.space,
          principal: { kind: who.kind === "svc" ? "service" : who.kind, id: who.id },
          ...(who.actingFor === undefined ? {} : { actingFor: who.actingFor }),
          now: () => who.now,
          db: o.db,
          authorize: (action, resource) => ask(who.id, who.actingFor, action, resource),
          inSeat: (seat, id) => inSeat(o.snap(), seat, id),
          mayAll: (people, action, resource) => people.every((p) => ask(p, undefined, action, resource).effect === "allow"),
        },
        threadId,
        () => o.madeAt(taskId),
      );
    } catch (err) {
      o.failed(threadId, err);
      return false;
    } finally {
      depth--;
    }
  };
}
