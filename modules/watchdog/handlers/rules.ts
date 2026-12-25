// Add, list and remove the rules people give the Watchdog in plain words. A narrower rule stands beside the wider ones; nothing here can loosen another rule.
import { mintId } from "../../../lib/ids.ts";
import { redact } from "../../../lib/secret-scrub.ts";
import { agentBound } from "../../../lib/redact.ts";
import { announce, may, placeOf, raise, ruleOut, writer } from "../projections.ts";
import type { Place, RuleRow, WatchdogCtx } from "../projections.ts";
import { CAN_CHECK, checkOf } from "../words.ts";

const MOST_RULES = 50;
interface Where {
  projectId?: string;
  threadId?: string;
}
const rulesOf = (ctx: WatchdogCtx, p: Place): RuleRow[] =>
  ctx.db.all("SELECT * FROM watchdog_rule WHERE scope = ? AND scope_id = ? ORDER BY created_at, id", p.scope, p.id) as RuleRow[];

export async function add(ctx: WatchdogCtx, input: Where & { text: string }) {
  const author = writer(ctx);
  const p = await placeOf(ctx, input);
  if (!may(ctx, p, "edit"))
    raise(ctx, "permission.no_grant", p.scope === "space" ? "Only an admin can add a rule for the whole Space." : "You need edit access to this project to add a rule.");
  const text = redact(input.text.trim()).text;
  const check = checkOf(text, p.scope);
  if (!check) return raise(ctx, "validation.bad_input", CAN_CHECK);
  if (rulesOf(ctx, p).length >= MOST_RULES) raise(ctx, "validation.precondition_failed", `There are ${MOST_RULES} rules here already. Remove one first.`);
  const at = ctx.now();
  const r: RuleRow = {
    id: mintId("wdr", at).replaceAll("-", ""),
    scope: p.scope,
    scope_id: p.id,
    project_id: p.projectId,
    text,
    check_json: JSON.stringify(check),
    author,
    created_at: at,
    state: "new",
    told_key: null,
    read_to: at,
  };
  ctx.db.run(
    "INSERT INTO watchdog_rule (id, scope, scope_id, project_id, text, check_json, author, created_at, state, read_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    r.id, r.scope, r.scope_id, r.project_id, r.text, r.check_json, r.author, r.created_at, r.state, r.read_to,
  );
  announce(ctx, "watchdog.rule_added", r);
  return { rule: ruleOut(r) };
}

/** The rules that hold in a place: its own, and those of the wider places the caller may see. */
export async function list(ctx: WatchdogCtx, input: Where) {
  const p = await placeOf(ctx, input);
  // what an agent reads goes where it is talking: a chat's own rule stays in that chat
  if (agentBound(ctx) && p.scope === "thread" && ctx.thread !== p.id) raise(ctx, "permission.no_grant", "An agent reads a chat's rules only from inside that chat.");
  if (!may(ctx, p, "view")) raise(ctx, "permission.no_grant", "You cannot see the rules here.");
  const wider: Place[] = [];
  if (p.scope !== "space") wider.push({ scope: "space", id: ctx.space, projectId: null });
  if (p.scope === "thread" && p.projectId) wider.push({ scope: "project", id: p.projectId, projectId: p.projectId });
  return { rules: [...wider.filter((w) => may(ctx, w, "view")), p].flatMap((x) => rulesOf(ctx, x)).map(ruleOut) };
}

/** Its writer still counts on a rule that someone else removed, so they are told. A notice that fails is logged: the rule is gone either way. */
async function tellWriter(ctx: WatchdogCtx, r: RuleRow): Promise<void> {
  try {
    const { principal } = (await ctx.call("access.principals.get", { principal: ctx.principal })) as { principal?: { name?: string } };
    await ctx.call("notifications.send", {
      to: r.author,
      kind: "rule.broken",
      ...(r.scope === "space" ? {} : { subject: { type: r.scope, id: r.scope_id } }),
      data: { title: `${principal?.name?.trim() || "Someone"} removed your rule` },
      body: `Your rule was: ${r.text}`,
      collapseKey: `rule.removed:${r.id}`,
    });
  } catch (e) {
    ctx.log?.warn("watchdog: a writer was not told that their rule was removed", { ruleId: r.id, cls: e instanceof Error ? e.name : "refused" });
  }
}

export async function remove(ctx: WatchdogCtx, input: { ruleId: string }) {
  const me = writer(ctx);
  const r = ctx.db.all("SELECT * FROM watchdog_rule WHERE id = ?", input.ruleId)[0] as RuleRow | undefined;
  const p: Place | undefined = r && { scope: r.scope, id: r.scope_id, projectId: r.project_id };
  // a chat's rule is its writer's: someone who is not in the chat must not learn of it from here
  const allowed = r && p && (r.author === me || (r.scope !== "thread" && may(ctx, p, "edit")));
  if (!allowed) return raise(ctx, "validation.not_found", "There is no such rule.");
  ctx.db.run("DELETE FROM watchdog_rule WHERE id = ?", r.id);
  announce(ctx, "watchdog.rule_removed", r);
  if (r.author !== me) await tellWriter(ctx, r);
  return { removed: true };
}
