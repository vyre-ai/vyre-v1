// chat module entry (lane L2). The host loads the generated stubs while host/modules.json says `status: 'stub'` and this file once it says `live` (ruling 25).
import { cosChat, cosSay } from "./handlers/agent-dm.ts";
import { dropOthersPicks, setModelHistory } from "./handlers/others-picks.ts";
import { setSpaceHiding } from "./handlers/hiding.ts";
import { pressedBy } from "./call-key.ts";
import { nameMains, renameMains } from "./handlers/agent-main.ts";
import { freshStartChat, freshStartChatsLeft, freshStartClearChats } from "./handlers/fresh-start.ts";
import { chatHeld } from "./handlers/holds.ts";
import { wasOpen } from "./handlers/purge.ts";
import { tryAll, tryRun } from "../../lib/erase-agent.ts";
import { onAutomationTrouble, onTimeMissed } from "./handlers/trouble-line.ts";
import type { TimeMissed, Trouble } from "./handlers/trouble-line.ts";
import { answerHome, answerPost } from "./handlers/answer-line.ts";
import { joinProject } from "./handlers/project-main.ts";
import type { ProjectCreated } from "./handlers/project-main.ts";
import { onDiscussionMessage } from "./handlers/round.ts";
import type { Handler } from "../../host/src/invoke.ts";
import { handlers as table } from "./handlers/index.ts";
import { recentWithUnread } from "./handlers/g26.ts";
import { onAgentDeleted, onKeyboardTaken, onPersonLeft } from "./handlers/departures.ts";
import { eraseAgent, onAgentRestored, unseatErased } from "./handlers/erase-agent.ts";
import { forgetMentions } from "./handlers/pace.ts";
import { onCardAnswered, onDirectReply, sendDue } from "./handlers/agent-dm.ts";
import { keyAnsweredByOther } from "./handlers/connect-line.ts";
import { onChangesetSettled } from "./handlers/review-line.ts";
import { askerOf, channelBy, ensure, threadBy } from "./projections.ts";
import type { ChatCtx } from "./projections.ts";
import { floorOfPerson } from "./handlers/floor.ts";
import { mayWrite } from "./handlers/may-write.ts";
import { canSpeak, leadRefusal, madeByMe, mayGovernChannel, mayLetSelfIn, maySeat, rootOf } from "./handlers/may-read.ts";
import { flushSeats } from "./handlers/reach-door.ts";
import { nextIn, shutTo } from "./handlers/next-in.ts";
import { closedChannelHeirs, handOnChannels } from "./handlers/hand-on-channels.ts";
import { putAwayEmptyHome } from "./handlers/home-channel.ts";
import { closePlaceholderQuestions } from "./handlers/placeholders.ts";
import { onNeverSwitch } from "./handlers/never.ts";
import { letBackIn } from "./handlers/task-lockout.ts";
import { closeLeftOver, onGuestOut } from "./handlers/guest-out.ts";
import { onOwnerOut } from "./handlers/own-agents-out.ts";
import { NOTIFY_EVENTS, notify } from "./handlers/notify.ts";
import type { NotifyEvent } from "./handlers/notify.ts";

import { convergeAllHomes } from "./handlers/owned.ts";

import { stateKinds } from "./state.ts";
export { stateKinds };

/**
 * May the caller read this chat as far back as `madeAt`? Access asks it for the tasks made from one (host/src/daemon/chat-door.ts). A chat that is gone lets nobody in. An agent is held to the floor of the person
 * it works for, not to the room's: this is about the task itself, not about what may be said in the chat.
 */
export function letsIn(ctx: ChatCtx, threadId: string, madeAt: () => number | null): boolean {
  const t = threadBy(ctx.db, threadId);
  if (t === null || !canSpeak(ctx, t)) return false;
  const floor = floorOfPerson(ctx, rootOf(ctx, t).id, askerOf(ctx));
  return floor === 0 || (madeAt() ?? 0) >= floor;
}

export const handlers: Record<string, Handler> = table as unknown as Record<string, Handler>;

/** What the host hands this module at boot. */
export const hostSeams = { setModelHistory, setSpaceHiding };

/** The first channel of older Spaces is put away when nobody wrote in it. */
export const periodic = {
  "chat.home_channel": {
    everyMs: 86_400_000,
    immediate: true,
    run: (ctx: ChatCtx) => {
      putAwayEmptyHome(ctx);
    },
  },
  /** Agent messages to teammates whose time came: checked again and sent, or moved to their new time (lane l-agentdm). */
  /** Once, on update: question cards an agent threw in as a test close, and their tasks leave Needs you. */
  "chat.placeholder_cleanup": {
    everyMs: 86_400_000,
    immediate: true,
    run: (ctx: ChatCtx) => {
      closePlaceholderQuestions(ctx);
    },
  },
  /** Main chats an earlier version named for a topic take their agent's name. It changes nothing once they have. */
  "chat.main_names": { everyMs: 86_400_000, immediate: true, run: (ctx: ChatCtx) => nameMains(ctx) },
  /** Once, on update: an AI account a colleague picked for somebody else's own agent no longer pays. */
  "chat.others_picks": { everyMs: 86_400_000, immediate: true, run: (ctx: ChatCtx) => dropOthersPicks(ctx) },
  /** Once, on update: a chat owner whom a task took out of their own chat is back in it. */
  "chat.task_lockout": {
    everyMs: 86_400_000,
    immediate: true,
    run: async (ctx: ChatCtx) => {
      await letBackIn(ctx);
    },
  },
  /** At start and daily: what an invite gave a guest who is off the channel's list is taken back. The first time, the owner reads who could still open what. */
  "chat.guests_left_over": { everyMs: 86_400_000, immediate: true, run: (ctx: ChatCtx) => closeLeftOver(ctx) },
  "chat.agent_dm_due": { everyMs: 30_000, run: (ctx: ChatCtx) => sendDue(ctx) },
  /** At start and daily: the agents chats made, and their files folders, in line with who reads their chats (a folder made before folders followed their chats is closed now). */
  "chat.agent_homes": { everyMs: 86_400_000, immediate: true, run: (ctx: ChatCtx) => convergeAllHomes(ctx) },
};

export const consumers = {
  /** The Space switched "Agents may work without asking" off: its Never ask chats become Auto and say so. */
  "chat.never_off": {
    on: ["settings.changed"],
    run: async (ctx: ChatCtx, event: Parameters<typeof onNeverSwitch>[1]) => onNeverSwitch(ctx, event),
  },
  /** A project was made: its channel's own chat is its main chat. */
  "chat.project_main": {
    on: ["project.created"],
    run: (ctx: ChatCtx, event: { payload: ProjectCreated }) => joinProject(ctx, event.payload),
  },
  /** An automation that is on failed: its keeper says so in the chat that concerns. */
  "chat.automation_trouble": {
    on: ["automation.trouble"],
    run: (ctx: ChatCtx, event: { payload: Trouble }) => onAutomationTrouble(ctx, event),
  },
  /** A planned time of one that is on passed without a run: its keeper says so in the same chat. */
  "chat.automation_missed": {
    on: ["automation.time_missed"],
    run: (ctx: ChatCtx, event: { payload: TimeMissed }) => onTimeMissed(ctx, event),
  },
  /** A person left or was removed: they come off every thread, a thread they started gets a new owner, and each chat gets one line. */
  "chat.person_left": {
    on: ["member.removed"],
    run: (ctx: ChatCtx, event: Parameters<typeof onPersonLeft>[1]) => onPersonLeft(ctx, event),
  },
  /** A guest was taken out of a channel, or left it: the access their invite gave on it goes too. */
  "chat.guest_out": {
    on: ["channel.member_removed"],
    run: (ctx: ChatCtx, event: Parameters<typeof onGuestOut>[1]) => onGuestOut(ctx, event),
  },
  /** Somebody was taken out of a channel or a project, or left it: the agents of their own that they brought in go with them. */
  "chat.own_agents_out": {
    on: ["channel.member_removed"],
    run: (ctx: ChatCtx, event: Parameters<typeof onOwnerOut>[1]) => onOwnerOut(ctx, event),
  },
  /** A manager took or gave back the keyboard of an agent's terminal: its owner reads one quiet line in their chat with it. */
  "chat.keyboard_lines": {
    on: ["terminal.taken", "terminal.given_back"],
    run: (ctx: ChatCtx, event: Parameters<typeof onKeyboardTaken>[1]) => onKeyboardTaken(ctx, event),
  },
  /**
   * An agent was deleted, or came back from Trash: it comes off the chats it was in (each gets one line), or goes back into them (the line is taken back). One consumer for both, so a delete and a restore
   * that follow each other are applied in the order they happened, not in the order two consumers happen to run.
   */
  "chat.agent_renamed": {
    on: ["agent.renamed"],
    run: (ctx: ChatCtx, event: Parameters<typeof renameMains>[1]) => renameMains(ctx, event),
  },
  "chat.agent_deleted": {
    on: ["agent.deleted", "agent.restored"],
    run: (ctx: ChatCtx, event: { name?: string; payload: { agentId?: string; name?: string } }) =>
      event.name === "agent.restored" ? onAgentRestored(ctx, event) : onAgentDeleted(ctx, event),
  },
  /** A teammate wrote in a direct chat an agent messaged them in: it goes back to the chat the person asked in (lane l-agentdm). */
  "chat.agent_dm_reply": {
    on: ["message.received"],
    run: (ctx: ChatCtx, event: Parameters<typeof onDirectReply>[1]) => onDirectReply(ctx, event),
  },
  /** A teammate answered a card an agent sent them (an Approve or Review task, a key request): the answer goes back to the agent. */
  "chat.agent_dm_answer": {
    on: ["task.approved", "task.rejected", "task.sent_back", "vault.request_fulfilled", "vault.request_declined"],
    run: async (ctx: ChatCtx, event: Parameters<typeof onCardAnswered>[1] & Parameters<typeof keyAnsweredByOther>[1]) => [...(await onCardAnswered(ctx, event)), ...(await keyAnsweredByOther(ctx, event))],
  },
  /** The files a reply said wait for your OK were approved or thrown away: its line says so. */
  "chat.review_line": {
    on: ["changeset.approved", "changeset.discarded"],
    run: (ctx: ChatCtx, event: Parameters<typeof onChangesetSettled>[1]) => onChangesetSettled(ctx, event),
  },
  /** An agent spoke in a discussion thread: the "talking it over" line in the chat becomes what they decided, or says they did not settle it (G57). */
  "chat.discussion_outcome": {
    on: ["message.received"],
    run: (ctx: ChatCtx, event: Parameters<typeof onDiscussionMessage>[1]) => onDiscussionMessage(ctx, event),
  },
  /** A direct message, an @mention or a reply in a thread someone follows: a notification for that person (and, in a task's thread, a mention makes them a follower of the task). */
  "chat.notify": { on: [...NOTIFY_EVENTS], run: (ctx: ChatCtx, event: NotifyEvent) => notify(ctx, event) },
};

/**
 * Host calls for the removal wizard (members.owned, host/src/seams/people.ts): what a person owns here and what happens to it (P-L7_21). The host runs them with this module's ctx, so no other module
 * reads these tables. `owned_by` answers { <kind>: { count, sample, ids } }; `reassign_owned` applies one wizard action to one kind and answers how many things it touched.
 */
type OwnedRow = Record<string, unknown>;
const ownedRows = (
  ctx: { db: { all(sql: string, ...a: unknown[]): unknown[] } },
  sql: string,
  ...a: unknown[]
): OwnedRow[] => tryAll(ctx.db, sql, ...a);
const ownedKept = (r: OwnedRow[], type: string, title: string) => ({
  count: r.length,
  sample: r.slice(0, 5).map((x) => ({ type, id: String(x["id"]), title: String(x[title] ?? x["id"]) })),
  ids: r.slice(0, 500).map((x) => String(x["id"])),
});

const PRIVATE_CHATS = `FROM chat_thread t WHERE t."kind" IN ('chat', 'ask') AND t."starter" = ? AND t."deleted_at" IS NULL
  AND NOT EXISTS (SELECT 1 FROM chat_thread_member m WHERE m."thread" = t."id" AND m."principal" <> t."starter" AND m."principal" LIKE 'usr\\_%' ESCAPE '\\' AND m."deleted_at" IS NULL)`;

type Owned = ReturnType<typeof ownedKept>;
/** What they own, or, asked with `heirs`, only who takes over each closed channel of theirs (handlers/hand-on-channels.ts). */
function ownedBy(ctx: ChatCtx, i: { person: string }): { channels: Owned; private_chats: Owned };
function ownedBy(
  ctx: ChatCtx,
  i: { person: string; heirs: { to: string; owner: string | null } },
): { heirs: Record<string, string> };
function ownedBy(ctx: ChatCtx, i: { person: string; heirs?: { to: string; owner: string | null } }): object {
  if (i.heirs) return { heirs: closedChannelHeirs(ctx, i.person, i.heirs) };
  return {
    channels: ownedKept(
      ownedRows(ctx, `SELECT "id", "name" FROM chat_channel WHERE "createdBy" = ? AND "archived" = 0`, i.person),
      "channel",
      "name",
    ),
    private_chats: ownedKept(
      ownedRows(ctx, `SELECT t."id" AS "id", COALESCE(t."title", 'Chat') AS "title" ${PRIVATE_CHATS}`, i.person),
      "chat",
      "title",
    ),
  };
}

export const hostCalls = {
  /** The Chief of Staff's morning line: handlers/agent-dm.ts. */
  "chat.cos_chat": (ctx: ChatCtx, i: Parameters<typeof cosChat>[1]) => cosChat(ctx, i),
  "chat.cos_say": (ctx: ChatCtx, i: Parameters<typeof cosSay>[1]) => cosSay(ctx, i),
  /** The printout of a fresh start: see handlers/fresh-start.ts. */
  "chat.fresh_start": (ctx: ChatCtx) => freshStartChat(ctx),
  "chat.fresh_start_left": (ctx: ChatCtx, i: { before: number }) => freshStartChatsLeft(ctx, i),
  "chat.fresh_start_clear": (ctx: ChatCtx, i: Parameters<typeof freshStartClearChats>[1]) => freshStartClearChats(ctx, i),
  /** Delete for good (F77): see handlers/erase-agent.ts. */
  "chat.erase_agent": (ctx: ChatCtx, i: Parameters<typeof eraseAgent>[1]) => eraseAgent(ctx, i),
  "chat.unseat_erased": (ctx: ChatCtx, i: Parameters<typeof unseatErased>[1]) => unseatErased(ctx, i),
  /** Was this erased channel open to everybody? See handlers/purge.ts. */
  "chat.was_open": (ctx: ChatCtx, i: { channelId: string }) => wasOpen(ctx, i),
  /** Did the asking person press a button to say this? See call-key.ts. */
  "chat.pressed": (ctx: ChatCtx, i: { messageId: string }) => pressedBy(ctx, i),
  /** Is this chat or channel on legal hold? See handlers/holds.ts. */
  "chat.held": (ctx: ChatCtx, i: Parameters<typeof chatHeld>[1]) => chatHeld(ctx, i),
  "chat.owned_by": ownedBy,
  "chat.reassign_owned": async (
    ctx: ChatCtx,
    i: { person: string; kind: string; action: string; to?: string; heirs?: Record<string, string> },
  ): Promise<number> => {
    const now = ctx.now();
    // without `to` only the closed channels named in `heirs` move
    if (i.kind === "channels" && i.action === "reassign" && (i.to || i.heirs)) {
      const { person, to, heirs } = i;
      return (await flushSeats((c) => handOnChannels(c, person, to, heirs))(ctx, {})) as number;
    }
    if (i.kind === "private_chats" && i.action === "delete") {
      const ids = ownedRows(ctx, `SELECT t."id" AS "id" ${PRIVATE_CHATS}`, i.person).map((r) => String(r["id"]));
      for (const id of ids) {
        forgetMentions(ctx, { thread: id });
        tryRun(
          ctx.db,
          `UPDATE chat_message SET "deleted_at" = ?, "updated_at" = ? WHERE "thread" = ? AND "deleted_at" IS NULL`,
          now,
          now,
          id,
        );
        tryRun(
          ctx.db,
          `UPDATE chat_thread SET "deleted_at" = ?, "updated_at" = ?, "closedAt" = COALESCE("closedAt", ?) WHERE "id" = ?`,
          now,
          now,
          now,
          id,
        );
      }
      return ids.length;
    }
    return 0;
  },
  /**
   * May this person see this chat or channel? (stars and follows ask it, by the id the sidebar sends: a channel id for a channel, a thread id for a chat or a thread). True for a public channel, for a channel they are in, for
   * a chat they are in; false for anything else, including an id that names nothing.
   */
  "chat.visible_to_me": async (ctx: ChatCtx, i: { type: "thread" | "channel"; id: string }): Promise<boolean> => {
    ensure(ctx.db);
    const t = threadBy(ctx.db, i.type === "channel" ? (channelBy(ctx.db, i.id)?.mainThread ?? "") : i.id);
    return t !== null && canSpeak(ctx, t);
  },
  /** May this person and this agent still write in this chat? An alarm asks it of the chat it was set in, as its owner. A helper's chat takes no words, so the chat it was started from answers for it. */
  "chat.may_write": (ctx: ChatCtx, i: { threadId: string; agentId: string }) => (ensure(ctx.db), mayWrite(ctx, i)),
  /** The answer of a finished automation: where it goes, then the words (host/src/seams/automation-answer.ts). */
  "chat.answer_home": (ctx: ChatCtx, i: Parameters<typeof answerHome>[1]) => answerHome(ctx, i),
  "chat.answer_post": (ctx: ChatCtx, i: Parameters<typeof answerPost>[1]) => answerPost(ctx, i),
  /** Who is still in a private chat when somebody goes: the host asks, for the agents that chat made (handlers/next-in.ts). */
  "chat.next_in": (ctx: ChatCtx, i: Parameters<typeof nextIn>[1]) => (ensure(ctx.db), nextIn(ctx, i)),
  /** Who takes over what somebody made in a chat they are now out of (host/src/seams/made-in-chat.ts). */
  "chat.shut_to": (ctx: ChatCtx, i: Parameters<typeof shutTo>[1]) => (ensure(ctx.db), shutTo(ctx, i)),
  /** Is this chat there, and may this person know of it? The door asks it of every chat a call names (invoke.ts). A deleted chat is no secret: each action says it in its own words. `seats`: the call only changes who is in it, which the owner of the company may do from outside for themselves (handlers/load.ts, which looks at who). */
  "chat.sight": async (ctx: ChatCtx, i: { threadId: string; seats?: boolean }): Promise<"open" | "shut" | "gone"> => {
    ensure(ctx.db);
    const t = threadBy(ctx.db, i.threadId);
    if (t !== null) {
      const governs = i.seats === true && t.kind === "channel" && t.channelId !== undefined && (mayGovernChannel(ctx, t.channelId) || mayLetSelfIn(ctx));
      return governs || canSpeak(ctx, t) ? "open" : "shut";
    }
    return ctx.db.all("SELECT 1 FROM chat_thread WHERE id = ?", i.threadId).length > 0 ? "open" : "gone";
  },
  /** The same of a channel: an invite-only one is there only for who is in it, whatever their role. The door asks it (invoke.ts). `seats` as in chat.sight. */
  "chat.channel_sight": async (ctx: ChatCtx, i: { channelId: string; seats?: boolean }): Promise<"open" | "shut" | "gone"> => {
    ensure(ctx.db);
    const ch = channelBy(ctx.db, i.channelId);
    if (ch === null) return "gone";
    const main = threadBy(ctx.db, ch.mainThread);
    // who made it still finds it after leaving it (handlers/g24b.ts, load)
    return (main !== null && canSpeak(ctx, main)) || madeByMe(ctx, ch) || (i.seats === true && mayLetSelfIn(ctx)) ? "open" : "shut";
  },
  /** Why the caller may not choose which agent leads this chat, for the engine's own way to set it (engine.set_mode). Empty: they may. */
  "chat.lead_refusal": (ctx: ChatCtx, i: { threadId: string; stepsBack?: string }): { why?: string } => {
    const t = threadBy(ctx.db, i.threadId);
    const why = t === null ? "That chat does not exist or is not yours." : leadRefusal(ctx, t, i.stepsBack);
    return why === undefined ? {} : { why };
  },
  /** May the caller bring this person or agent into a channel through the project it belongs to? The host asks before a project does it with the rights of the program (host/src/seams/project-chat-people.ts). */
  "chat.may_seat": (ctx: ChatCtx, i: { channelId: string; adds?: string }): "yes" | "self" | "no" => (
    ensure(ctx.db), maySeat(ctx, i.channelId, i.adds)
  ),
  /** Does this agent sit in a chat this person can open? Then they know of it there, also when it is somebody's private agent that was brought in. The door asks it (invoke.ts). */
  "chat.agent_beside_me": async (ctx: ChatCtx, i: { agentId: string }): Promise<boolean> => {
    ensure(ctx.db);
    return (ctx.db.all('SELECT DISTINCT thread FROM chat_thread_agent WHERE "agentId" = ? AND deleted_at IS NULL', i.agentId) as { thread: string }[]).some((r) => {
      const t = threadBy(ctx.db, r.thread);
      return t !== null && canSpeak(ctx, t);
    });
  },
  /** What the Space switcher shows as unread on this person's tile: their unread messages across the chats they are in (spaces.attention). */
  "chat.attention": async (ctx: ChatCtx): Promise<number> => {
    try {
      const r = (await recentWithUnread(ctx, {})) as Record<string, Array<{ unread?: number }>>;
      return ["starred", "today", "yesterday", "earlier"].reduce(
        (n, k) => n + (r[k] ?? []).reduce((m, t) => m + Number(t.unread ?? 0), 0),
        0,
      );
    } catch {
      return 0;
    }
  },
};

// the consumers that write the seats (a person who left, an agent deleted or restored) put the narrowed threads right with the door before they return, like every chat capability
for (const c of Object.values(consumers) as Array<{ run: (ctx: never, event: never) => unknown }>) {
  const run = c.run as unknown as Parameters<typeof flushSeats>[0];
  c.run = flushSeats(run) as never;
}
