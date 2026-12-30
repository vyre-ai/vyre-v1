// Who may read a chat and write in it: the one rule (canSpeak) and the questions it is made of. Every read and every write in this module asks here.
//   It imports no other handler, so any of them can ask it without the chat files loading each other in a circle (host/tests/slice-graph.test.ts).
import { agentStanding } from "../../../lib/agent-asker.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import { agentsOf, askerOf, channelBy, channelOfRecord, isMember, membersOf, raise, threadBy } from "../projections.ts";
import type { ChannelRec, ChatCtx, Db, ThreadRec } from "../projections.ts";

type Row = Record<string, unknown>;

/** The top of a thread chain: the chat, Ask pane or channel an inline thread hangs under. */
export function rootOf(ctx: Pick<ChatCtx, "db">, t: ThreadRec): ThreadRec {
  let cur = t;
  for (let i = 0; i < 8 && cur.parentThreadId; i++) {
    const up = threadBy(ctx.db, cur.parentThreadId);
    if (!up) break;
    cur = up;
  }
  return cur;
}

/**
 * The door rule of a chat (owner, 15 Nov 2026): an agent that belongs to this chat (the channel's agents, a chat's participants, the agents of the thread a reply hangs under) is reachable there by whoever may post
 * there, guests at their level included; the turn runs for the asker. Outside the chat nothing changes: the agent is not theirs to start a chat with, open or list. One helper for every door in the chat module.
 */
export function mayAskInChat(ctx: Pick<ChatCtx, "db">, agentId: string, threadId: string): boolean {
  const t = threadBy(ctx.db, threadId);
  if (!t) return false;
  const root = rootOf(ctx, t);
  return [t.id, root.id].some((th) => agentsOf(ctx.db, th).some((a) => a.agentId === agentId));
}

export const isPrivateRoot = (root: ThreadRec): boolean => root.kind === "chat" || root.kind === "ask";

/** Does the caller see the Space as a whole (View on the Space)? A guest does not: they list only the channels they are in (l-perms). No authorize (module tests): yes. */
export function seesSpace(ctx: ChatCtx): boolean {
  const host = ctx as ChatCtx & {
    authorize?: (
      action: { perm: string | null; level: string },
      resource: { type: string; id: string | null },
    ) => { effect?: string };
  };
  return (
    typeof host.authorize !== "function" ||
    host.authorize({ perm: null, level: "view" }, { type: "space", id: ctx.space }).effect === "allow"
  );
}
/** May the caller see this thread or channel through a grant (a guest's access is exactly such a grant)? No authorize (module tests): yes. */
export function mayView(ctx: ChatCtx, type: "thread" | "channel", id: string): boolean {
  const host = ctx as ChatCtx & {
    authorize?: (
      action: { perm: string | null; level: string },
      resource: { type: string; id: string | null },
    ) => { effect?: string };
  };
  return (
    typeof host.authorize !== "function" ||
    host.authorize({ perm: null, level: "view" }, { type, id }).effect === "allow"
  );
}
export const mayViewChannel = (ctx: ChatCtx, channelId: string): boolean => mayView(ctx, "channel", channelId);

/** Did this person have a place here that somebody else ended? A place that ended before Vyre kept who did it counts as taken out. */
export function wasTakenOut(db: Db, thread: string, person: string): boolean {
  if (isMember(db, thread, person)) return false;
  const last = (
    db.all(
      `SELECT "leftBy" FROM chat_thread_member WHERE "thread" = ? AND "principal" = ? ORDER BY "deleted_at" DESC, rowid DESC LIMIT 1`,
      thread,
      person,
    ) as Row[]
  )[0];
  return last !== undefined && last["leftBy"] !== person;
}

/** Who made the channel still finds it after leaving it, and not after being taken out of it. */
export const madeByMe = (ctx: ChatCtx, ch: ChannelRec): boolean =>
  ch.createdBy === askerOf(ctx) && !wasTakenOut(ctx.db, ch.mainThread, ch.createdBy);

/** Is a closed channel there for the caller: are they in it now, or did they make it and leave by themselves? No role counts here, so an admin outside is like everybody else outside. */
function insideClosed(ctx: ChatCtx, ch: ChannelRec): boolean {
  const main = threadBy(ctx.db, ch.mainThread);
  return (main !== null && canSpeak(ctx, main)) || madeByMe(ctx, ch);
}

/**
 * The owner of the company may let themselves in to a closed channel, so none is ever lost, and it shows a line that they did (taken-out.ts). It is all they may do from outside: everything else waits until they are in.
 * Only they themselves: an agent that works for them does not.
 */
export const mayLetSelfIn = (ctx: ChatCtx): boolean =>
  ctx.principal.kind === "person" && ctx.inSeat?.({ kind: "role", id: "rol_owner" }, ctx.principal.id) === true;

/**
 * May the caller bring somebody into this channel by way of its project? An open channel and one that is gone: the project decides. A closed one: only who is in it, whatever their role, or when the one they name is in
 * it already. "self": the owner of the company, for themselves alone.
 */
export function maySeat(ctx: ChatCtx, channelId: string, adds?: string): "yes" | "self" | "no" {
  const ch = channelBy(ctx.db, channelId);
  if (ch === null || ch.visibility !== "invite" || insideClosed(ctx, ch)) return "yes";
  if (adds === undefined) return "no";
  if (isMember(ctx.db, ch.mainThread, adds) || agentsOf(ctx.db, ch.mainThread).some((a) => a.agentId === adds)) return "yes";
  return adds === ctx.principal.id && mayLetSelfIn(ctx) ? "self" : "no";
}

/**
 * May the caller manage this channel: change it, archive it and say who is in it? A closed one asks first whether they are in it, and only then about their role, so an admin from outside finds nothing there. An open one
 * is managed from outside too. Every way to manage a channel asks here. The host's own authorize decides; a hand-built test context without it grants no one.
 */
export function mayGovernChannel(ctx: ChatCtx, channelId: string): boolean {
  const host = ctx as ChatCtx & {
    authorize?: (
      action: { perm: string | null; level: string },
      resource: { type: string; id: string | null },
    ) => { effect?: string };
  };
  const ch = channelBy(ctx.db, channelId);
  if (ch?.visibility === "invite" && !insideClosed(ctx, ch)) return false;
  return (
    typeof host.authorize === "function" &&
    host.authorize({ perm: null, level: "manage" }, { type: "channel", id: channelId }).effect === "allow"
  );
}

/** Is this person here as a guest: someone the door does not let see the Space? Always asked on the person's own access, also for the agent that works for them. No door to ask (module tests): no. */
export const isGuest = (ctx: ChatCtx, person: string): boolean =>
  person.startsWith("usr_") && ctx.mayAll?.([person], { perm: null, level: "view" }, { type: "space", id: ctx.space }) === false;

/** The Manage check on a channel says NO to this caller. In a module test with no authorize at all nothing is denied (the pipeline's own check is not there); a real daemon always has it. */
export function channelManageDenied(ctx: ChatCtx, channelId: string): boolean {
  const host = ctx as ChatCtx & { authorize?: unknown };
  return typeof host.authorize === "function" && !mayGovernChannel(ctx, channelId);
}

/** The main chat of a project. */
export function projectMain(db: ChatCtx["db"], projectId: string): ThreadRec | null {
  const row = (
    db.all(
      "SELECT c.mainThread AS id FROM chat_channel c JOIN chat_thread th ON th.id = c.mainThread WHERE th.projectId = ? AND th.deleted_at IS NULL ORDER BY c.createdAt LIMIT 1",
      projectId,
    ) as Array<Record<string, unknown>>
  )[0];
  return row ? threadBy(db, String(row["id"])) : null;
}

/**
 * What somebody has to manage to say which agent leads here: the channel this chat is or hangs under, else the main chat of its project. That chat learns its project a moment after both are made, so it is
 * looked for by the project's page too, and a project without a chat is asked about itself. A chat for chosen people is theirs, and one that belongs to no channel and no project has nobody above it.
 */
function governs(ctx: ChatCtx, t: ThreadRec): { type: "channel" | "project"; id: string } | undefined {
  const chain = chainOf(ctx, t);
  if (chain.some((c) => c.reach === "people")) return undefined;
  const root = chain[chain.length - 1]!;
  const of = t.projectId !== undefined ? t : root;
  const byPage = (): string | undefined => (of.recordId === undefined ? undefined : channelOfRecord(ctx.db, of.recordId)?.id);
  const channelId = root.channelId ?? (of.projectId === undefined ? undefined : (projectMain(ctx.db, of.projectId)?.channelId ?? byPage()));
  if (channelId !== undefined) return { type: "channel", id: channelId };
  return of.projectId === undefined ? undefined : { type: "project", id: of.projectId };
}

/** Is choosing the lead, and what an agent does unasked, NOT for this caller? In a thread it is also for the person who started it. An agent is held to the person it works for. */
function leadIsNotTheirs(ctx: ChatCtx, t: ThreadRec): boolean {
  if (t.kind !== "channel" && t.starter === askerOf(ctx)) return false;
  const over = governs(ctx, t);
  if (over === undefined) return false;
  if (over.type === "channel") return channelManageDenied(ctx, over.id);
  const { authorize } = ctx as ChatCtx & { authorize?: (action: { perm: null; level: string }, resource: { type: string; id: string }) => { effect?: string } };
  return typeof authorize === "function" && authorize({ perm: null, level: "manage" }, over).effect !== "allow";
}

/** Does the caller manage the channel or the project this thread belongs to? Asked there and not on the thread, which takes that on only a moment after it starts. */
export function managesAbove(ctx: ChatCtx, t: ThreadRec): boolean {
  const over = governs(ctx, t);
  const { authorize } = ctx as ChatCtx & { authorize?: (action: { perm: null; level: string }, resource: { type: string; id: string }) => { effect?: string } };
  if (over === undefined || typeof authorize !== "function") return false;
  return over.type === "channel" ? mayGovernChannel(ctx, over.id) : authorize({ perm: null, level: "manage" }, over).effect === "allow";
}

const whoChooses = (t: ThreadRec): string =>
  t.kind === "channel" ? "Only somebody who manages this chat" : "Only whoever started this thread, or somebody who manages the chat it belongs to,";

/** Why the caller may not choose which agent leads here, or undefined when they may. An agent may always step back itself (`stepsBack`). The engine asks this too (chat.lead_refusal). */
export const leadRefusal = (ctx: ChatCtx, t: ThreadRec, stepsBack?: string): string | undefined =>
  stepsBack === ctx.principal.id || !leadIsNotTheirs(ctx, t) ? undefined : `${whoChooses(t)} chooses which agent leads it.`;

/** Who leads the main chat of a channel or a project, or a thread under it, whatever door is used. */
export function mustChooseLead(ctx: ChatCtx, t: ThreadRec, stepsBack?: string): void {
  const why = leadRefusal(ctx, t, stepsBack);
  if (why !== undefined) raise(ctx, "permission.role_lacks_permission", why);
}

/** What an agent does there unasked, and everything about the one that leads it, is for the same people, whoever brought the agent in. */
export function mustSetUnasked(ctx: ChatCtx, t: ThreadRec, leads: boolean): void {
  if (!leadIsNotTheirs(ctx, t)) return;
  raise(
    ctx,
    "permission.role_lacks_permission",
    `${whoChooses(t)} ${leads ? "changes how its lead agent answers." : "decides when an agent answers without being named."}`,
  );
}

/**
 * Who a chat answers to by being its starter alone: an Ask pane has no member list and is its starter's. Every other chat answers to its live member rows: a creator who left reads and posts nothing, and a
 * starter is no access by itself (r-keyreach, 14 Nov 2026).
 */
export const startsAlone = (root: ThreadRec): boolean => root.kind === "ask";

/**
 * An invite-only channel is for the people in it, for reading and writing alike (its threads, messages, reactions and pins follow). The pipeline's grants are role wide, so the channel's own member
 * list is the check: its members, the person who started it, the agents added to it, and the Space's trusted services (a tenant service such as a public form is not one). A public channel is open to the Space,
 * and a guest is not of the Space: they are held to the list in every channel, so taking them off it closes it, whatever their invite gave them.
 */
function mayEnterChannel(ctx: ChatCtx, root: ThreadRec, thread: ThreadRec, asker: string): boolean {
  const channel = root.channelId === undefined ? null : channelBy(ctx.db, root.channelId);
  if (!channel || (channel.visibility !== "invite" && !isGuest(ctx, asker))) return true;
  if (isTrustedService(ctx.principal)) return true;
  // an agent is in when it was added to the channel or its thread and it acts for nobody; asked by a person, the person's own place in the channel decides (lib/agent-asker.ts)
  if (
    ctx.principal.kind === "agent" &&
    agentStanding(ctx, () => false) &&
    (agentsOf(ctx.db, root.id).some((a) => a.agentId === ctx.principal.id) ||
      agentsOf(ctx.db, thread.id).some((a) => a.agentId === ctx.principal.id))
  )
    return true;
  return isMember(ctx.db, root.id, asker);
}

/** The same call, asked as another person: for "may they read this". The door is asked about that person, on their own access and never the caller's; with no door to ask, it is a no. */
export function asPerson(ctx: ChatCtx, person: string): ChatCtx {
  const as: ChatCtx = {
    ...ctx,
    principal: { kind: "person", id: person },
    authorize: (action, resource) => ({ effect: ctx.mayAll?.([person], action, resource) === true ? "allow" : "deny" }),
  };
  delete (as as { actingFor?: string }).actingFor;
  return as;
}

/** This thread and every thread it hangs under, the nearest first. */
export function chainOf(ctx: Pick<ChatCtx, "db">, t: ThreadRec): ThreadRec[] {
  const out = [t];
  for (let i = 0; i < 8 && out[i]?.parentThreadId !== undefined; i++) {
    const up = threadBy(ctx.db, out[i]!.parentThreadId!);
    if (!up) break;
    out.push(up);
  }
  return out;
}

/** An agent that sits in one of these threads and acts for nobody; asked by a person, the person's own place decides (lib/agent-asker.ts). */
export const agentSits = (ctx: ChatCtx, ids: string[]): boolean =>
  ctx.principal.kind === "agent" &&
  agentStanding(ctx, () => false) &&
  ids.some((id) => agentsOf(ctx.db, id).some((a) => a.agentId === ctx.principal.id));

/** A thread narrowed to some people lets in those people, the agents in it and the Space's trusted services, wherever it hangs. */
function mayEnterNarrowed(ctx: ChatCtx, narrowed: ThreadRec, thread: ThreadRec, asker: string): boolean {
  return (
    isTrustedService(ctx.principal) ||
    isMember(ctx.db, narrowed.id, asker) ||
    (startsAlone(narrowed) && narrowed.starter === asker) ||
    agentSits(ctx, [narrowed.id, thread.id])
  );
}

/** A chat that is open to its whole project is for everybody who sees the project. The door knows who that is (for an agent, it checks the person it acts for too); with no door to ask, nobody is let in this way. */
function opensToProject(ctx: ChatCtx, root: ThreadRec): boolean {
  if (root.kind !== "chat" || root.projectId === undefined || root.reach !== "project") return false;
  if (ctx.principal.kind !== "person" && ctx.principal.kind !== "agent") return false;
  return ctx.authorize?.({ perm: null, level: "view" }, { type: "project", id: root.projectId }).effect === "allow";
}

/**
 * A seat in a chat that is open to its project, or having started it, counts only while that person still sees the project: a project that closes, or a role that ends, closes its chats to them too. Somebody who was given this one
 * chat (a guest) keeps it. Its starter holds the chat at the door for good, so for them only the project decides. With no door to ask (module tests) the seat is enough.
 */
function seatHolds(ctx: ChatCtx, root: ThreadRec, asker: string): boolean {
  if (ctx.authorize === undefined || root.kind !== "chat" || root.projectId === undefined || root.reach !== "project") return true;
  const sees = (type: string, id: string): boolean => ctx.mayAll?.([asker], { perm: null, level: "view" }, { type, id }) === true;
  return sees("project", root.projectId) || (root.starter !== asker && sees("thread", root.id));
}

/** Does this person hold the chat by name, and not through the project? One for chosen people always; one that is open to the project when they do not see the project and were given the chat itself. */
export function givenByName(ctx: ChatCtx, root: ThreadRec, person: string): boolean {
  if (root.reach === "people") return true;
  const sees = (type: string, id: string): boolean => ctx.mayAll?.([person], { perm: null, level: "view" }, { type, id }) === true;
  return root.projectId !== undefined && !sees("project", root.projectId) && sees("thread", root.id);
}

/**
 * The chats this person has a seat in that no longer let them in (seatHolds), for the lists that go by the seats: they leave these out. The door is asked once for each project, not for each chat.
 */
export function closedSeats(ctx: ChatCtx, asker: string): ReadonlySet<string> {
  const out = new Set<string>();
  if (ctx.authorize === undefined) return out;
  const projects = ctx.db.all(
    `SELECT DISTINCT t.projectId AS id FROM chat_thread t JOIN chat_thread_member m ON m.thread = t.id AND m.principal = ? AND m.deleted_at IS NULL
      WHERE t.kind = 'chat' AND t.reach = 'project' AND t.projectId IS NOT NULL AND t.deleted_at IS NULL`,
    asker,
  ) as { id: string }[];
  for (const p of projects) {
    if (ctx.mayAll?.([asker], { perm: null, level: "view" }, { type: "project", id: p.id }) === true) continue;
    for (const r of ctx.db.all(
      `SELECT t.id AS id FROM chat_thread t JOIN chat_thread_member m ON m.thread = t.id AND m.principal = ? AND m.deleted_at IS NULL
        WHERE t.kind = 'chat' AND t.reach = 'project' AND t.projectId = ? AND t.deleted_at IS NULL`,
      asker,
      p.id,
    ) as { id: string }[]) {
      const t = threadBy(ctx.db, r.id);
      if (t && !seatHolds(ctx, t, asker)) out.add(t.id);
    }
  }
  for (const r of ctx.db.all(
    `SELECT t.id AS id FROM chat_thread t JOIN chat_thread_member m ON m.thread = t.id AND m.principal = ? AND m.deleted_at IS NULL
      WHERE t.scopeType = 'goal' AND t.deleted_at IS NULL`,
    asker,
  ) as { id: string }[]) {
    const t = threadBy(ctx.db, r.id);
    if (t && !mayEnterGoal(ctx, t, [t], asker)) out.add(t.id);
  }
  return out;
}

/**
 * The chat of a goal in a project is for whoever may open the project: a seat in it, the goal's owner's too, counts no longer than that. An agent at work inside that chat is doing the goal's own job, and the goal's
 * own posts are the server's. An agent anywhere else is held to the person it works for.
 */
function mayEnterGoal(ctx: ChatCtx, goalChat: ThreadRec, chain: readonly ThreadRec[], asker: string): boolean {
  if (goalChat.scopeId === undefined || !asker.startsWith("usr_") || isTrustedService(ctx.principal) || ctx.callerModule === "goals") return true;
  if (ctx.principal.kind === "agent" && chain.some((t) => t.id === ctx.thread)) return true;
  const project = ctx.goalProject?.(goalChat.scopeId);
  return project === undefined || ctx.mayAll?.([asker], { perm: null, level: "view" }, { type: "project", id: project }) === true;
}

/**
 * The chat of a task is for whoever may see the task, and the door knows who that is: a task in a closed project is closed with it. Having written in the chat or followed it is no way in, because that
 * stays after the project closes. With no door to ask (module tests) it is open, as a task is.
 */
function mayEnterTask(ctx: ChatCtx, task: ThreadRec, thread: ThreadRec): boolean {
  if (ctx.authorize === undefined || task.scopeId === undefined) return true;
  return (
    isTrustedService(ctx.principal) ||
    agentSits(ctx, [task.id, thread.id]) ||
    ctx.authorize({ perm: null, level: "view" }, { type: "task", id: task.scopeId }).effect === "allow"
  );
}

/**
 * May the caller see the run or task a chat is the chat of? A run follows what it is about, so one in a closed project is closed. One the door does not know (made in this very call, or never registered) is nobody's to refuse.
 */
export function seesOwner(ctx: ChatCtx, type: "run" | "task", id: string): boolean {
  if (ctx.authorize === undefined || isTrustedService(ctx.principal)) return true;
  const said = ctx.authorize({ perm: null, level: "view" }, { type, id });
  return said.effect === "allow" || said.reason === "not_found";
}

/** The chat of a run is for whoever may see the run. An agent that sits in it and was asked by a person is held to that person. */
function mayEnterRun(ctx: ChatCtx, run: ThreadRec, thread: ThreadRec, asker: string): boolean {
  if (run.scopeId === undefined || seesOwner(ctx, "run", run.scopeId) || agentSits(ctx, [run.id, thread.id])) return true;
  return (
    ctx.principal.kind === "agent" &&
    [run.id, thread.id].some((id) => agentsOf(ctx.db, id).some((a) => a.agentId === ctx.principal.id)) &&
    ctx.mayAll?.([asker], { perm: null, level: "view" }, { type: "run", id: run.scopeId }) === true
  );
}

/**
 * The chat of a teammate or helper can hold whatever the person who gave the job may read, so it is that person's: theirs, the agents on the job, and anybody they add to it on purpose (guard, 27 Dec).
 * Being in the chat the job was given in is not enough. A job nobody in particular gave (a service's) follows the chat.
 */
function mayEnterJob(ctx: ChatCtx, job: ThreadRec, thread: ThreadRec, asker: string): boolean {
  if (job.starter === undefined || !job.starter.startsWith("usr_")) return true;
  return job.starter === asker || isMember(ctx.db, job.id, asker) || isTrustedService(ctx.principal) || agentSits(ctx, [job.id, thread.id]);
}

/**
 * Who may read a thread and write in it: the one rule, asked by every read and every write. It looks at the thread and at all it hangs under.
 *   narrowed to some people   those people, for the thread and for everything under it, also after it left its project
 *   the chat of a task        whoever may see the task
 *   the chat of a run         whoever may see the run
 *   the chat of a given job   the person who gave it and whom they add, for it and everything under it, on top of the rest
 *   in a channel              whoever the channel lets in (the pipeline checked the grants; an invite-only channel has its own list)
 *   a chat of its own         the people and agents in it; when it is open to its project, everybody who sees the project, and a seat in it counts no longer than that
 */
export function canSpeak(ctx: ChatCtx, thread: ThreadRec): boolean {
  const chain = chainOf(ctx, thread);
  const root = chain[chain.length - 1]!;
  const asker = askerOf(ctx);
  const narrowed = chain.filter((t) => t.reach === "people");
  if (!narrowed.every((t) => mayEnterNarrowed(ctx, t, thread, asker))) return false;
  if (!chain.filter((t) => t.scopeType === "task").every((t) => mayEnterTask(ctx, t, thread))) return false;
  if (!chain.filter((t) => t.scopeType === "goal").every((t) => mayEnterGoal(ctx, t, chain, asker))) return false;
  if (!chain.filter((t) => t.kind === "run").every((t) => mayEnterRun(ctx, t, thread, asker))) return false;
  if (!chain.filter((t) => t.kind === "helper").every((t) => mayEnterJob(ctx, t, thread, asker))) return false;
  if (root.channelId !== undefined && !mayEnterChannel(ctx, root, thread, asker)) return false;
  if (!isPrivateRoot(root)) return true;
  const seated = isMember(ctx.db, root.id, asker) || (startsAlone(root) && root.starter === asker);
  return (seated && seatHolds(ctx, root, asker)) || agentSits(ctx, [root.id, thread.id]) || opensToProject(ctx, root);
}

/**
 * Somebody given a question or a plan as a task answers it from outside the chat: they see the task, never the chat. tasks.act has checked that the step is theirs, and only the chat writes the note
 * that ties a task to its question, so the answer is taken as that of this one block and nothing else is opened.
 */
export const answersForTask = (ctx: ChatCtx): boolean => ctx.callerModule === "tasks" && ctx.callerCap === "tasks.act";
const DECIDING = new Set(["chat.answer_block", "chat.approve_plan", "chat.plan.reject"]);
/** The one line the chat writes for such an answer, so the agent that asked hears it. */
export const carriesAnswer = (ctx: ChatCtx): boolean => ctx.callerModule === "chat" && DECIDING.has(ctx.callerCap ?? "");

/** The people in a chat (its members that are not agents). */
export function peopleIn(ctx: Pick<ChatCtx, "db">, t: ThreadRec): string[] {
  return membersOf(ctx.db, t.id).filter((p) => !p.startsWith("agt_"));
}

/**
 * A direct message: a chat, no channel, exactly two people and no agent. A chat of two people with agents in it ("Billing review" with Dev, Ledger and Nova) is a group chat: pressing Dev must open
 * the direct message with Dev, never that chat (lane l-polish, L0). Agents sit in chat_thread_agent, not in the members, so they are counted there.
 */
export function isDirect(ctx: Pick<ChatCtx, "db">, t: ThreadRec): boolean {
  if (t.kind !== "chat" || t.channelId !== undefined) return false;
  return peopleIn(ctx, t).length === 2 && agentsOf(ctx.db, t.id).length === 0;
}
