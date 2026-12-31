// Reading and changing the Dashboard page: a person's draft, and the company's page.
import { checkPage } from "./check.ts";
import { draftReader, ensure, managesSpace, requireMember, raise, requireAsker } from "../projections.ts";
import type { DashboardCtx, Db, Page } from "../projections.ts";
import { validZone } from "../../../lib/zones.ts";

const pageOf = (row: unknown): Page | undefined =>
  row ? (JSON.parse(String((row as { page: unknown }).page)) as Page) : undefined;
const draftOf = (db: Db, person: string): { page: Page; at: number } | undefined => {
  const row = db.all("SELECT page, at FROM dashboard_draft WHERE person = ?", person)[0] as { at: number } | undefined;
  return row ? { page: pageOf(row) as Page, at: Number(row.at) } : undefined;
};

/** The company's time zone: a day on the Dashboard is its day. */
async function companyZone(ctx: DashboardCtx): Promise<string> {
  const got = (await ctx.call("spaces.get", {})) as { space?: { timezone?: unknown } } | undefined;
  const zone = got?.space?.timezone;
  return validZone(zone) ? zone : "UTC";
}

/** Where things sit on the map names lists, so a person is handed only the places of lists they may open. */
async function seen(ctx: DashboardCtx, page: Page): Promise<Page> {
  if (!page.places?.length) return page;
  const got = (await ctx.call("schema.describe", {})) as { types?: Array<{ key: string }> } | undefined;
  const open = new Set((got?.types ?? []).map((d) => d.key));
  return { ...page, places: page.places.filter((p) => open.has(p.list)) };
}

export async function get(ctx: DashboardCtx) {
  ensure(ctx.db);
  requireMember(ctx);
  const person = (await draftReader(ctx));
  const draft = person === undefined ? undefined : draftOf(ctx.db, person);
  const page = draft?.page ?? pageOf(ctx.db.all("SELECT page FROM dashboard_shared ORDER BY version DESC LIMIT 1")[0]);
  const heard = person === undefined ? [] : ctx.db.all("SELECT connection FROM dashboard_heard WHERE person = ?", person).map((r) => String((r as { connection: unknown }).connection));
  return {
    ...(page ? { page: await seen(ctx, page) } : {}),
    mine: draft !== undefined,
    ...(heard.length ? { answered: heard } : {}),
    ...(draft ? { draftAt: draft.at } : {}),
    canPublish: managesSpace(ctx),
    zone: await companyZone(ctx),
  };
}

export async function save(ctx: DashboardCtx, input: { page: Page }) {
  ensure(ctx.db);
  requireMember(ctx);
  const person = await requireAsker(ctx, "Only you can change your draft of the Dashboard.");
  const page = checkPage(ctx, input.page);
  const draftAt = ctx.now();
  ctx.db.run(
    "INSERT OR REPLACE INTO dashboard_draft (person, page, at) VALUES (?, ?, ?)",
    person,
    JSON.stringify(page),
    draftAt,
  );
  if (ctx.principal.kind === "agent")
    ctx.db.run("INSERT OR REPLACE INTO dashboard_agent_draft (person, at) VALUES (?, ?)", person, draftAt);
  else ctx.db.run("DELETE FROM dashboard_agent_draft WHERE person = ?", person);
  return { ok: true, draftAt };
}

export async function discard(ctx: DashboardCtx) {
  ensure(ctx.db);
  requireMember(ctx);
  const person = await requireAsker(ctx, "Only you can drop your draft of the Dashboard.");
  ctx.db.run("DELETE FROM dashboard_draft WHERE person = ?", person);
  return { ok: true };
}

/** "Ask my agent" or "Not this one" about a connected app: either way it is not asked again. */
export async function answer(ctx: DashboardCtx, input: { connectionId: string }) {
  ensure(ctx.db);
  requireMember(ctx);
  const person = await requireAsker(ctx, "Only you can answer about your connected apps.");
  ctx.db.run("INSERT OR IGNORE INTO dashboard_heard (person, connection) VALUES (?, ?)", person, input.connectionId);
  return { ok: true };
}

export async function publish(ctx: DashboardCtx, input: { draftAt?: number } = {}) {
  ensure(ctx.db);
  requireMember(ctx);
  const person = await requireAsker(ctx, "Only you can publish your draft of the Dashboard.");
  if (!managesSpace(ctx))
    return raise(ctx, "permission.no_grant", "Only an admin can publish the Dashboard for everyone.");
  const draft = draftOf(ctx.db, person);
  if (!draft)
    return raise(ctx, "validation.precondition_failed", "There is nothing to publish. Change the page first.");
  // nobody publishes a draft they have not seen; an agent has to say which one it saw
  if ((ctx.principal.kind === "agent" || input.draftAt !== undefined) && input.draftAt !== draft.at)
    return raise(ctx, "validation.precondition_failed", "The page changed since it was last read. Read it again, then publish.");
  const last = ctx.db.all("SELECT MAX(version) AS version FROM dashboard_shared")[0] as { version: number | null };
  const version = Number(last.version ?? 0) + 1;
  ctx.db.run(
    "INSERT INTO dashboard_shared (version, page, by_id, at) VALUES (?, ?, ?, ?)",
    version,
    JSON.stringify(draft.page),
    person,
    ctx.now(),
  );
  ctx.db.run("DELETE FROM dashboard_draft WHERE person = ?", person);
  ctx.emit("dashboard.published", "dashboard", { page: "dashboard", version });
  return { ok: true };
}
