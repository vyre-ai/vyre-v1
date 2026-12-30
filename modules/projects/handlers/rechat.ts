// A project always has a chat. When its chat was erased for good (a fresh start takes every chat) it gets a new, empty one for the people and agents who are on it now, made by the host, and as open or as closed as the old one was.
import { clean, codeOf, ensure, call, membersOf, projectBy, projectByChannel, projectByRecord, readRecord, saveProject, writeRecord } from "../projections.ts";
import type { Member, Project, ProjectsCtx } from "../projections.ts";
import { isHere } from "./folders.ts";
import { chatNameOf, nameTaken } from "./names.ts";
import { agentsGone, oneAtATime, shareRole } from "./project.ts";

type HookEvent = { id?: string; name: string; payload: Record<string, unknown> };

const isGone = (e: unknown): boolean => ["validation.not_found", "permission.not_found"].includes(codeOf(e));

export async function onChatErased(ctx: ProjectsCtx, event: HookEvent): Promise<void> {
  ensure(ctx.db);
  const { channelId, recordId, threadId } = event.payload;
  if (event.name === "thread.erased") {
    // the chat of a task went: the task opens a new one when somebody asks for it
    if (typeof threadId === "string") ctx.db.run("UPDATE projects_plan SET threadId = NULL WHERE threadId = ?", threadId);
    return;
  }
  const p =
    typeof channelId === "string"
      ? lostBy(ctx, channelId)
      : typeof recordId === "string"
        ? projectByRecord(ctx.db, recordId)
        : undefined;
  if (p) await oneAtATime(ctx, p.projectId, () => newChat(ctx, p.projectId, typeof channelId === "string" ? channelId : undefined, typeof channelId === "string" ? channelId : String(event.id)));
}

/** A fresh start asks this before it clears the event log of the chats that went: after that the event above can no longer be read, and a try that failed would never be made again. */
export async function newChats(ctx: ProjectsCtx, input: { ids: string[] }): Promise<{ done: true }> {
  ensure(ctx.db);
  for (const id of input.ids) {
    const p = lostBy(ctx, id);
    if (p) await oneAtATime(ctx, p.projectId, () => newChat(ctx, p.projectId, id, id));
  }
  return { done: true };
}

/** The event is tried only a few times, all within a second. What was begun and not finished after that is finished here (projects.finish_begun), and one that still fails keeps nobody else waiting. */
export async function finishNewChats(ctx: ProjectsCtx): Promise<void> {
  ensure(ctx.db);
  for (const { projectId } of ctx.db.all("SELECT projectId FROM projects_new_chat") as Array<{ projectId: string }>) {
    try {
      await oneAtATime(ctx, projectId, () => newChat(ctx, projectId, undefined, ""));
    } catch (e) {
      ctx.log.warn("projects: a new chat could not be finished yet, it is tried again", { project: projectId, code: codeOf(e) });
    }
  }
}

/** A chat that is being made: what it was asked for with, and its id once it is there. */
type Begun = { erased: string | null; key: string; input: string; channelId: string | null };
type Asked = { name: string; visibility: "public" | "invite"; recordId: string; folderId?: string | undefined };

const begunBy = (ctx: ProjectsCtx, projectId: string): Begun | undefined =>
  (ctx.db.all("SELECT erased, key, input, channelId FROM projects_new_chat WHERE projectId = ?", projectId) as Begun[])[0];

/** The project that lost this chat, also when it has its new one already and not everybody is in it. */
function lostBy(ctx: ProjectsCtx, channelId: string): Project | undefined {
  const half = (ctx.db.all("SELECT projectId FROM projects_new_chat WHERE erased = ?", channelId) as Array<{ projectId: string }>)[0];
  return projectByChannel(ctx.db, channelId) ?? (half ? projectBy(ctx.db, half.projectId) : undefined);
}

/**
 * `erased`: the chat that went. Without it the project was brought back from the Trash, and gets a chat only when it lost its own while it lay there.
 * The chat is made with nobody in it and the project knows it at once. Whoever joins or leaves the project after that joins or leaves this chat, also when this stops half way and is made again.
 */
async function newChat(ctx: ProjectsCtx, projectId: string, erased: string | undefined, once: string): Promise<void> {
  const p = projectBy(ctx.db, projectId);
  if (!p) return;
  // the new chat itself was erased before everybody was in: that one is over
  if (erased) ctx.db.run("DELETE FROM projects_new_chat WHERE projectId = ? AND channelId = ?", projectId, erased);
  const begun = begunBy(ctx, projectId);
  if (!begun && p.channelId !== erased) return;
  // the chats of its tasks hung under the one that went, so they went too; the event of each may be cleared before it is read
  if (!begun && erased) ctx.db.run("UPDATE projects_plan SET threadId = NULL WHERE projectId = ?", projectId);
  const open = begun ? false : await wasOpen(ctx, projectId, erased);
  let title: string;
  try {
    const t = (await readRecord(ctx, p))["title"];
    title = typeof t === "string" ? t : "";
  } catch (e) {
    if (!isGone(e)) throw e;
    // in the Trash: it has no chat until it is brought back, and one that was begun is finished then
    if (begun) return;
    if (open) ctx.db.run("INSERT OR IGNORE INTO projects_lost_open (projectId) VALUES (?)", projectId);
    saveProject(ctx.db, { ...p, channelId: undefined, threadId: undefined });
    return;
  }
  if (!begun) {
    const asked: Asked = { name: chatNameOf(title), visibility: open ? "public" : "invite", recordId: p.recordId, folderId: p.folderId };
    ctx.db.run(
      "INSERT INTO projects_new_chat (projectId, erased, key, input) VALUES (?, ?, ?, ?)",
      projectId,
      erased ?? null,
      `prj-rechat:${projectId}:${once}`,
      JSON.stringify(asked),
    );
    ctx.db.run("DELETE FROM projects_lost_open WHERE projectId = ?", projectId);
  }
  const now = await made(ctx, p, title);
  await letIn(ctx, now);
  await writeRecord(ctx, now, { channel: now.channelId });
  // last: until here a try that fails is made again
  ctx.db.run("DELETE FROM projects_new_chat WHERE projectId = ?", projectId);
}

/** Not known is not closed: a try that cannot ask fails, and is made again. */
async function wasOpen(ctx: ProjectsCtx, projectId: string, erased: string | undefined): Promise<boolean> {
  if (!erased) return ctx.db.all("SELECT 1 FROM projects_lost_open WHERE projectId = ?", projectId).length > 0;
  return (await call<{ open: boolean }>(ctx, "host.hook.call.chat.was_open", { input: { channelId: erased } })).open;
}

/** The project with its new chat, which carries the name the project has now. */
async function made(ctx: ProjectsCtx, was: Project, title: string): Promise<Project> {
  const { key, input, channelId } = begunBy(ctx, was.projectId)!;
  const asked = JSON.parse(input) as Asked;
  const plain = chatNameOf(title);
  // two projects may share a name, two chats may not
  const apart = chatNameOf(title, was.recordId.slice(-4));
  let p = was;
  if (!channelId) {
    const make = () =>
      call<{ channel: { channelId: string; mainThreadId: string } }>(ctx, "channels.create", clean({ ...asked }), { idempotencyKey: `${key}:${asked.name}` });
    const { channel } = await make().catch((e: unknown) => {
      if (!nameTaken(e) || asked.name === apart) throw e;
      asked.name = apart;
      // written down first, so the next try asks for this one too
      ctx.db.run("UPDATE projects_new_chat SET input = ? WHERE projectId = ?", JSON.stringify(asked), p.projectId);
      return make();
    });
    p = { ...p, channelId: channel.channelId, threadId: channel.mainThreadId };
    saveProject(ctx.db, p);
    ctx.db.run("UPDATE projects_new_chat SET channelId = ? WHERE projectId = ?", channel.channelId, p.projectId);
  }
  if (asked.name !== plain && asked.name !== apart) {
    const rename = (name: string) => call(ctx, "channels.update", { channelId: p.channelId, name });
    await rename(plain).catch((e: unknown) => {
      if (!nameTaken(e)) throw e;
      return rename(apart);
    });
  }
  return p;
}

/** Everybody who is on the project now: their role on the chat, and their seat in it. */
async function letIn(ctx: ProjectsCtx, p: Project): Promise<void> {
  const channelId = p.channelId!;
  const members = membersOf(ctx.db, p.projectId);
  // one in the Trash or being erased (a fresh start puts every agent there before it takes the chats) keeps its role and gets no seat
  const going = await agentsGone(ctx, members.filter((m) => m.kind === "agent").map((m) => m.principal));
  // as in a new project: the first agent leads, so a plain message is answered
  const lead = members.find((m) => m.kind === "agent" && !going.has(m.principal))?.principal;
  const owe = (agentId: string): void => void ctx.db.run("INSERT OR IGNORE INTO projects_seat_owed (projectId, agentId) VALUES (?, ?)", p.projectId, agentId);
  const seat = async (m: Member): Promise<void> => {
    if (m.kind === "person") await call(ctx, "channels.members.add", { channelId, personIds: [m.principal] });
    if (m.kind !== "agent") return;
    // taken out too, not only left out: a try that seated it and then could not take it out is made again here
    if (going.has(m.principal)) {
      await call(ctx, "channels.agents.remove", { channelId, agentId: m.principal });
      return owe(m.principal);
    }
    await call(ctx, "channels.agents.add", { channelId, agentId: m.principal, mode: m.principal === lead ? "lead" : "listen" });
    // it may have gone while it was being seated: what takes a gone agent out of its chats has then already been past this one
    if ((await agentsGone(ctx, [m.principal])).size === 0) return;
    await call(ctx, "channels.agents.remove", { channelId, agentId: m.principal });
    owe(m.principal);
  };
  const gone = (): void => ctx.log.warn("projects: somebody on a project is gone, so the new chat is not shared with them", { project: p.projectId });
  let failed: { error: unknown } | undefined;
  for (const m of members) {
    try {
      // asked first: sharing with somebody who left goes through, and would let them in again if they ever came back
      if (!(await isHere(ctx, m.principal))) {
        gone();
        continue;
      }
      await shareRole(ctx, p, { type: "channel", id: channelId }, m, m.role);
      await seat(m);
    } catch (e) {
      if (isGone(e) || !(await isHere(ctx, m.principal))) gone();
      // one who can not be let in now keeps nobody after them waiting; the whole is tried again
      else failed ??= { error: e };
    }
  }
  if (failed) throw failed.error;
}

/** An agent came back from the Trash: it gets its seat in each project chat that was made without it, where it is still on the project. */
export async function seatRestored(ctx: ProjectsCtx, agentId: string): Promise<void> {
  ensure(ctx.db);
  const on = ctx.db.all("SELECT projectId FROM projects_member WHERE principal = ?", agentId) as Array<{ projectId: string }>;
  for (const { projectId } of on) {
    // asked for under the lock: a chat still being made has not noted it yet
    await oneAtATime(ctx, projectId, async () => {
      if (ctx.db.all("SELECT 1 FROM projects_seat_owed WHERE projectId = ? AND agentId = ?", projectId, agentId).length === 0) return;
      const p = projectBy(ctx.db, projectId);
      if (p?.channelId) {
        if ((await agentsGone(ctx, [agentId])).size > 0) return;
        await seatOne(ctx, p.channelId, agentId);
        if ((await agentsGone(ctx, [agentId])).size > 0) return void (await call(ctx, "channels.agents.remove", { channelId: p.channelId, agentId }));
      }
      ctx.db.run("DELETE FROM projects_seat_owed WHERE projectId = ? AND agentId = ?", projectId, agentId);
    });
  }
}

/** It listens, unless the chat has no lead: then a plain message would get no answer. */
async function seatOne(ctx: ProjectsCtx, channelId: string, agentId: string): Promise<void> {
  const { channel } = await call<{ channel: { agents?: Array<{ agentId: string; mode: string }> } | undefined }>(ctx, "channels.get", { channelId });
  const seated = channel?.agents ?? [];
  if (seated.some((a) => a.agentId === agentId)) return;
  await call(ctx, "channels.agents.add", { channelId, agentId, mode: seated.some((a) => a.mode === "lead") ? "listen" : "lead" });
}
