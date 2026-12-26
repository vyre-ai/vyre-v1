// A create writes the agent's folder first and the agent last. A power cut between them leaves a folder that no agent owns and that refuses the name for good.
import { agentBy, call, raise, setMeta } from "../projections.ts";
import type { AgentsCtx, FolderOut } from "../projections.ts";

const making = new Set<string>();
const keyOf = (ctx: AgentsCtx, name: string): string => `${ctx.space}:${name.toLowerCase()}`;

/** Written down before the folder is made and taken out when the agent is there, so a create that was cut can be found again. */
const NOTE = "making:";
export const startsMaking = (ctx: AgentsCtx, agentId: string, name: string): void => setMeta(ctx.db, NOTE + agentId, name);
export const isMade = (ctx: AgentsCtx, agentId: string): void => {
  ctx.db.run("DELETE FROM agents_meta WHERE key = ?", NOTE + agentId);
};

/** One create of a name at a time, so a create that is still running is never mistaken for one that was cut. */
export async function oneAtATime<T>(ctx: AgentsCtx, name: string, run: () => Promise<T>): Promise<T> {
  const key = keyOf(ctx, name);
  if (making.has(key)) raise(ctx, "validation.duplicate", "An agent with that name is being made.", { name });
  making.add(key);
  try {
    return await run();
  } finally {
    making.delete(key);
  }
}

/** The folder in Agents with this name, when it carries an agent id. */
async function homeNamed(ctx: AgentsCtx, root: string, name: string): Promise<{ folderId: string; agentId: string } | undefined> {
  const found = await call<{ folders?: FolderOut[] }>(ctx, "files.folder.search", {
    q: name,
    scope: "folders",
    limit: 50,
  });
  const f = (found.folders ?? []).find((x) => x.parentId === root && x.name.toLowerCase() === name.toLowerCase());
  // an ordinary folder in Agents counts as an agent's too, but without an id
  return f?.subject?.kind === "agent" && f.subject.id !== undefined ? { folderId: f.folderId, agentId: f.subject.id } : undefined;
}

/** Puts the leftover of a cut create in the Trash. Only a folder that carries an agent id no agent ever had: a folder a person made carries none. */
export async function clearHalfMade(ctx: AgentsCtx, root: string, name: string): Promise<void> {
  const left = await homeNamed(ctx, root, name);
  if (left && !agentBy(ctx.db, left.agentId, true))
    await call(ctx, "files.folder.delete", { folderId: left.folderId });
}

/**
 * Puts every leftover in the Trash, run by the host at start and every few seconds. The folder of an agent that never came is its maker's alone, so nobody else who wants the name can see what blocks it, and
 * clearHalfMade as that person does not find it. The host finds it by the agent it was made for and removes it as the person it belongs to. A leftover that will not go keeps its note, and the next round tries again.
 */
export async function sweepHalfMade(ctx: AgentsCtx): Promise<void> {
  const host = ctx.halfMade;
  if (!host) return;
  const notes = ctx.db.all("SELECT key, value FROM agents_meta WHERE key LIKE 'making:%'") as { key: string; value: string }[];
  for (const { key, value: name } of notes) {
    if (making.has(keyOf(ctx, name))) continue;
    const agentId = key.slice(NOTE.length);
    try {
      const folderId = agentBy(ctx.db, agentId, true) ? undefined : host.folderOf(agentId);
      if (folderId !== undefined) {
        await host.trash(folderId);
        ctx.log.warn("agents: the folder of an agent that never came was put in the Trash", { agent: agentId });
      }
      isMade(ctx, agentId);
    } catch (e) {
      ctx.log.warn("agents: the folder of an agent that never came could not be put in the Trash", {
        agent: agentId,
        error: e instanceof Error ? e.message.slice(0, 200) : "error",
      });
    }
  }
}
