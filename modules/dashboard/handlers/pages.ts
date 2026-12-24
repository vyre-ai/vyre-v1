// Reading and changing the Dashboard page: a person's draft, and the company's page.
import { checkPage } from "./check.ts";
import { draftReader, ensure, managesSpace, requireMember, raise, requirePerson } from "../projections.ts";
import type { DashboardCtx, Db, Page } from "../projections.ts";
import { validZone } from "../../../lib/zones.ts";

const pageOf = (row: unknown): Page | undefined =>
  row ? (JSON.parse(String((row as { page: unknown }).page)) as Page) : undefined;
const draftOf = (db: Db, person: string): Page | undefined =>
  pageOf(db.all("SELECT page FROM dashboard_draft WHERE person = ?", person)[0]);

/** The company's time zone: a day on the Dashboard is its day. */
async function companyZone(ctx: DashboardCtx): Promise<string> {
  const got = (await ctx.call("spaces.get", {})) as { space?: { timezone?: unknown } } | undefined;
  const zone = got?.space?.timezone;
  return validZone(zone) ? zone : "UTC";
}

export async function get(ctx: DashboardCtx) {
  ensure(ctx.db);
  requireMember(ctx);
  const person = draftReader(ctx);
  const draft = person === undefined ? undefined : draftOf(ctx.db, person);
  const page = draft ?? pageOf(ctx.db.all("SELECT page FROM dashboard_shared ORDER BY version DESC LIMIT 1")[0]);
  return {
    ...(page ? { page } : {}),
    mine: draft !== undefined,
    canPublish: managesSpace(ctx),
    zone: await companyZone(ctx),
  };
}

export async function save(ctx: DashboardCtx, input: { page: Page }) {
  ensure(ctx.db);
  requireMember(ctx);
  requirePerson(ctx, "Only you can change your draft of the Dashboard.");
  const page = checkPage(ctx, input.page);
  ctx.db.run(
    "INSERT OR REPLACE INTO dashboard_draft (person, page, at) VALUES (?, ?, ?)",
    ctx.principal.id,
    JSON.stringify(page),
    ctx.now(),
  );
  return { ok: true };
}

export async function discard(ctx: DashboardCtx) {
  ensure(ctx.db);
  requireMember(ctx);
  requirePerson(ctx, "Only you can drop your draft of the Dashboard.");
  ctx.db.run("DELETE FROM dashboard_draft WHERE person = ?", ctx.principal.id);
  return { ok: true };
}

export async function publish(ctx: DashboardCtx) {
  ensure(ctx.db);
  requireMember(ctx);
  requirePerson(ctx, "Only you can publish your draft of the Dashboard.");
  if (!managesSpace(ctx))
    return raise(ctx, "permission.no_grant", "Only an admin can publish the Dashboard for everyone.");
  const draft = draftOf(ctx.db, ctx.principal.id);
  if (!draft)
    return raise(ctx, "validation.precondition_failed", "There is nothing to publish. Change the page first.");
  const last = ctx.db.all("SELECT MAX(version) AS version FROM dashboard_shared")[0] as { version: number | null };
  const version = Number(last.version ?? 0) + 1;
  ctx.db.run(
    "INSERT INTO dashboard_shared (version, page, by_id, at) VALUES (?, ?, ?, ?)",
    version,
    JSON.stringify(draft),
    ctx.principal.id,
    ctx.now(),
  );
  ctx.db.run("DELETE FROM dashboard_draft WHERE person = ?", ctx.principal.id);
  ctx.emit("dashboard.published", "dashboard", { page: "dashboard", version });
  return { ok: true };
}
