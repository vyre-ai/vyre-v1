// The live board of a project: a drawing its lead makes, shown beside the posts.
// It is kept by the project and is no page of its own. So it has no maker who keeps it, no link and no sharing: who sees the project sees it, and whoever leaves loses it.
import { call, clean, codeOf, emitP, ensure, isPerson, me, memberOf, raise, tolerant, visible } from "../projections.ts";
import type { Db, In, ProjectsCtx } from "../projections.ts";

export const BOARD_MAX = 60_000;
/** What an agent reads before it draws. Kept here so it costs nothing until a board is asked for. */
const HOW = "JavaScript with draw(facts), run again when the facts change. It returns h(tag, attrs, ...children): plain HTML and SVG tags, style as an object, colours only as var(--ink), ink2, ink3, line, tile, field, track, green, amber, red. No links, images, buttons or network. facts: project, goal {title, line, got, of, unit, endsOn, state}, working [{who, on, line}], waiting [{what, who, on}], threads, tasks [{title, state, who}], posts [{who, text, at}], money (missing if the person may not see it).";

interface Board {
  version: number;
  program: string | null;
  by: string;
  at: number;
  broke: string | null;
}
const newest = (db: Db, projectId: string): Board | undefined =>
  (db.all("SELECT version, program, by, at, broke FROM projects_board WHERE projectId = ? ORDER BY version DESC LIMIT 1", projectId) as Board[])[0];

/** A person who manages the project, or the agent that leads it. Another agent on the project is refused, also when it works for somebody who manages. */
function mayDraw(ctx: ProjectsCtx, projectId: string): string {
  if (isPerson(ctx)) return visible(ctx, projectId, "manage").projectId;
  const p = visible(ctx, projectId, "edit");
  if (ctx.principal.kind !== "agent" || memberOf(ctx.db, p.projectId, ctx.principal.id)?.role !== "lead")
    raise(ctx, "permission.no_grant", "Only the project's lead, or a person who manages it, can change the board.", { reason: "not_lead" });
  return p.projectId;
}

export async function boardSet(ctx: ProjectsCtx, input: In): Promise<unknown> {
  ensure(ctx.db);
  const projectId = mayDraw(ctx, String(input.projectId));
  const program = input.program as string | null;
  if (program !== null && program.trim() === "") raise(ctx, "validation.bad_input", "The board is empty. Give a program with draw(facts), or null to take the board off.");
  if (program !== null && program.length > BOARD_MAX) raise(ctx, "validation.too_large", `The board is too large. It can hold ${BOARD_MAX} characters.`);
  const now = newest(ctx.db, projectId);
  if ((now?.program ?? null) === program) return clean({ version: now?.program ? now.version : undefined });
  const version = (now?.version ?? 0) + 1;
  ctx.db.run("INSERT INTO projects_board (projectId, version, program, by, at) VALUES (?, ?, ?, ?, ?)", projectId, version, program, ctx.principal.id, ctx.now());
  // the event says that it changed, never what is on it
  emitP(ctx, "project.board_set", projectId, { version, shown: program !== null, by: me(ctx) });
  return clean({ version: program === null ? undefined : version });
}

export async function boardGet(ctx: ProjectsCtx, input: In): Promise<unknown> {
  const p = visible(ctx, String(input.projectId), "view");
  const b = newest(ctx.db, p.projectId);
  if (!b?.program) return { how: HOW };
  return { how: HOW, board: clean({ version: b.version, program: b.program, by: b.by, at: b.at, broke: b.broke ?? undefined }) };
}

// Fixed words only: the program saw facts that the lead may not be allowed to read, so nothing it said is passed on.
/** Somebody looked and the drawing broke. The first to say so for a version leaves Vyre's line in the project's channel, and the lead reads why from the board itself; after that nothing more is said about it. */
export async function boardBroke(ctx: ProjectsCtx, input: In): Promise<unknown> {
  const p = visible(ctx, String(input.projectId), "view");
  const b = newest(ctx.db, p.projectId);
  if (!isPerson(ctx) || !b?.program || b.version !== input.version || b.broke) return { told: false };
  const ch = p.channelId ? await tolerant<{ channel?: { mainThreadId?: string } }>(ctx, "channels.get", { channelId: p.channelId }, {}) : {};
  const threadId = ch.channel?.mainThreadId;
  if (!threadId) return { told: false };
  const why = String(input.why);
  ctx.db.run("UPDATE projects_board SET broke = ? WHERE projectId = ? AND version = ?", why, p.projectId, b.version);
  try {
    await call(ctx, "chat.board_line", { threadId }, { idempotencyKey: `board-broke:${p.projectId}:${b.version}` });
  } catch (e) {
    // not said: the next one who looks says it
    ctx.db.run("UPDATE projects_board SET broke = NULL WHERE projectId = ? AND version = ?", p.projectId, b.version);
    ctx.log.warn("projects: the line that the live board broke was not written", { project: p.projectId, error: codeOf(e) });
    return { told: false };
  }
  return { told: true };
}
