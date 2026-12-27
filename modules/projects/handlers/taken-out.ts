// Taken out of a project is out: the person manages it no more, also when they made it, and it belongs to whoever took them out. As in a channel (modules/chat/handlers/taken-out.ts), leaving by yourself keeps
// what you have, so who made a project can come back to it.
import { call, me, membersOf } from "../projections.ts";
import type { Project, ProjectsCtx } from "../projections.ts";
import { madeByNow } from "./owned-things.ts";

/**
 * `by` takes `person` out. Their right to manage it ends before the role does, so a remove that stops half way never leaves somebody off the list and still in charge. It is `by`'s from then on only when they
 * lead it: who just runs its chat, or was lent the right to manage it, must not gain it by taking somebody out (guard, 27 Dec 2026). Otherwise another Lead has the project, else the first of its other people who
 * is no guest, else the owner of the company (modules/access/taken-out.ts). Safe to run again.
 */
export async function endManaging(ctx: ProjectsCtx, p: Project, person: string, by: string = me(ctx)): Promise<void> {
  if (by === person || !person.startsWith("usr_")) return;
  const others = membersOf(ctx.db, p.projectId).filter((m) => m.kind === "person" && m.role !== "guest");
  const leads = others.filter((m) => m.role === "lead").map((m) => m.principal);
  const line = [
    ...leads.filter((id) => id === by),
    ...leads,
    ...others.map((m) => m.principal).filter((id) => id !== by),
  ];
  const things = [
    { type: "record", id: p.recordId },
    ...(p.folderId ? [{ type: "folder", id: p.folderId }] : []),
    { type: "project", id: p.projectId },
  ];
  const { heir } = await call<{ heir?: string }>(ctx, "host.hook.call.access.project_taken_out", {
    input: { things, person, line: line.filter((id) => id.startsWith("usr_")) },
  });
  if (heir !== undefined) madeByNow(ctx, p.projectId, person, heir);
}
