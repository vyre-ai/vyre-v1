// A create writes the agent's folder first and the agent last. A power cut between them leaves a folder that no agent owns and that refuses the name for good.
import { agentBy, call, raise } from "../projections.ts";
import type { AgentsCtx, FolderOut } from "../projections.ts";

const making = new Set<string>();

/** One create of a name at a time, so a create that is still running is never mistaken for one that was cut. */
export async function oneAtATime<T>(ctx: AgentsCtx, name: string, run: () => Promise<T>): Promise<T> {
  const key = `${ctx.space}:${name.toLowerCase()}`;
  if (making.has(key)) raise(ctx, "validation.duplicate", "An agent with that name is being made.", { name });
  making.add(key);
  try {
    return await run();
  } finally {
    making.delete(key);
  }
}

/** Puts the leftover of a cut create in the Trash. Only a folder that carries an agent id no agent ever had: a folder a person made carries none. */
export async function clearHalfMade(ctx: AgentsCtx, root: string, name: string): Promise<void> {
  const found = await call<{ folders?: FolderOut[] }>(ctx, "files.folder.search", {
    q: name,
    scope: "folders",
    limit: 50,
  });
  const left = (found.folders ?? []).find(
    (f) => f.parentId === root && f.name.toLowerCase() === name.toLowerCase(),
  );
  const id = left?.subject?.kind === "agent" ? left.subject.id : undefined;
  if (left && id !== undefined && !agentBy(ctx.db, id, true))
    await call(ctx, "files.folder.delete", { folderId: left.folderId });
}
