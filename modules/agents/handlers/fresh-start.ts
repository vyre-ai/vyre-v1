// A fresh start of a Space's agents (Forum #kqz0bpb4): what would go, what stays and where every file moves, for the Space's owner to read before anybody says yes.
import { agentOf, ensure, raise } from "../projections.ts";
import type { AgentsCtx } from "../projections.ts";
import { peopleNamed } from "./erase.ts";

type Files = {
  files: { fileId: string; ownerId: string; trashed: boolean; from?: string; to?: string }[];
  go: number;
};
type Memory = { stay: number; go: number; moveOut: number };
type Chat = { chats: number; channels: number; messages: number };
/** People's own folders on agents' computers: they go with the computer and nothing moves them out. */
type Computers = { folders: number; people: number };

/** Only the Space's owner, signed in as themselves: not an admin, not an agent acting for the owner, not a service. */
export function ownerOnly(ctx: AgentsCtx): void {
  const owner = ctx.left?.spaceOwner();
  if (ctx.principal.kind !== "person" || !owner || ctx.principal.id !== owner)
    raise(ctx, "permission.role_lacks_permission", "Only the owner of this Space can start fresh.");
}

/** A store that does not answer is an error, never a zero: a person says yes to this list, and a move counts as done by it. */
export async function hook<T>(ctx: AgentsCtx, call: string, input: Record<string, unknown>): Promise<T> {
  const r = await ctx.call?.(`host.hook.call.${call}`, { input });
  if (r === undefined || r === null)
    raise(ctx, "internal.unexpected", "A part of Vyre did not answer, so this stopped. Try again.", { call });
  return r as T;
}

/** Every agent of the Space, Trash included, and what Files needs to know of each. */
async function everyAgent(ctx: AgentsCtx) {
  const agents = (ctx.db.all("SELECT * FROM agents_agent ORDER BY id") as Record<string, unknown>[]).map(agentOf);
  const people = await peopleNamed(ctx, [...new Set(agents.map((a) => a.ownerId))].sort());
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const named = agents.map((a) => ({
    agentId: a.id,
    ownerId: a.ownerId,
    ownerName: nameOf.get(a.ownerId) ?? "Someone",
    ...(a.folderId ? { folderId: a.folderId } : {}),
  }));
  return { agents, named };
}

export async function freshStartPreview(ctx: AgentsCtx) {
  ensure(ctx.db);
  ownerOnly(ctx);
  const ask = <T>(module: string, input: Record<string, unknown>) => hook<T>(ctx, `${module}.fresh_start`, input);
  const { agents, named } = await everyAgent(ctx);
  const files = await ask<Files>("files", {
    agents: named,
  });
  return {
    space: ctx.space,
    agents: {
      go: agents.length,
      assistants: agents.filter((a) => a.kind === "assistant").length,
      inTrash: agents.filter((a) => a.deletedAt !== undefined).length,
    },
    chat: await ask<Chat>("chat", {}),
    memory: await ask<Memory>("memory", {}),
    computers: await ask<Computers>("terminal", {}),
    filesGo: files.go,
    files: files.files,
    backup: await hook<{ ready: boolean; at?: number }>(ctx, "backup.fresh_start_look", {}),
    ...(await lastFreshStart(ctx)),
  };
}

/** The newest fresh start and what it still has to take: what somebody made after the press is not counted, or it would never look finished. */
async function lastFreshStart(ctx: AgentsCtx) {
  const row = (ctx.db.all("SELECT * FROM agents_fresh_start ORDER BY at DESC LIMIT 1") as Record<string, unknown>[])[0];
  if (!row) return {};
  const startedAt = Number(row["at"]);
  const base = { startedAt, backupId: String(row["backupId"]) };
  if (row["doneAt"] !== null) return { last: { ...base, doneAt: Number(row["doneAt"]), agentsLeft: 0, chatsLeft: 0 } };
  const agents = ctx.db.all("SELECT COUNT(*) AS n FROM agents_agent WHERE createdAt <= ?", startedAt) as { n: number }[];
  const chats = await hook<{ left: number }>(ctx, "chat.fresh_start_left", { before: startedAt });
  return { last: { ...base, agentsLeft: agents[0]!.n, chatsLeft: chats.left } };
}

async function whoseFilesMove(ctx: AgentsCtx, before: number) {
  const { agents, named } = await everyAgent(ctx);
  // an agent made after the press stays, so its folder stays with it
  const goes = new Set(agents.filter((a) => a.createdAt <= before).map((a) => a.id));
  // an agent somebody is deleting for good right now takes its folder along, as that person was told
  const leaving = new Set((ctx.db.all(`SELECT "agentId" AS id FROM agents_erase`) as { id: string }[]).map((r) => r.id));
  return named.filter((a) => goes.has(a.agentId) && !leaving.has(a.agentId));
}

/** At the press: everything people kept is moved out, then the agents' folders are closed. A file saved between the two is moved in the next round. */
export async function freshStartEmptyFolders(ctx: AgentsCtx, at: number): Promise<void> {
  for (let round = 0; round < 5; round++) {
    await freshStartMoveFiles(ctx, at);
    if ((await hook<{ left: number }>(ctx, "files.fresh_start_close", { agents: await whoseFilesMove(ctx, at) })).left === 0) return;
  }
  raise(ctx, "validation.precondition_failed", "Files are still being saved in the agents' folders. No agent was deleted. Try again in a moment.");
}

/**
 * Moves what people kept in the agents' folders to one folder per person. Each step is saved by itself, so they go in an order where the same people can open the files after every one of them, and a
 * second call finishes what a stop left behind:
 * 1. the agent lets go of its folder, or the host would close or open it again after the next change (host/src/gateway/agent-homes.ts);
 * 2. access writes the folder's readers on the folder itself, and refuses if anybody would gain or lose;
 * 3. Files moves it, and only then takes the agent's mark off it.
 */
export async function freshStartMoveFiles(ctx: AgentsCtx, before = Number.POSITIVE_INFINITY): Promise<{ folders: number }> {
  ensure(ctx.db);
  ownerOnly(ctx);
  const named = await whoseFilesMove(ctx, before);
  const { moves } = await hook<{ moves: { agentId: string; folderId: string; into: string }[] }>(ctx, "files.fresh_start_plan", {
    agents: named,
  });
  let folders = 0;
  for (const m of moves) {
    const had = named.find((a) => a.agentId === m.agentId)?.folderId;
    const setFolder = (to: string | null) => ctx.db.run(`UPDATE agents_agent SET "folderId" = ? WHERE id = ?`, to, m.agentId);
    setFolder(null);
    let inProject: boolean;
    try {
      ({ inProject } = await hook<{ inProject: boolean }>(ctx, "access.fresh_start_move", m));
    } catch (e) {
      setFolder(had ?? null);
      throw e;
    }
    if ((await hook<{ moved: boolean }>(ctx, "files.fresh_start_move", { ...m, inProject })).moved) folders++;
  }
  return { folders };
}
