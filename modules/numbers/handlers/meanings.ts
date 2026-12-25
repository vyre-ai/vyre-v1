// Reading and changing what numbers mean.
import { checkRule } from "./check.ts";
import { mintId } from "../../../lib/ids.ts";
import {
  asker,
  ensure,
  inForce,
  insider,
  keyOf,
  managesSpace,
  meaningOf,
  one,
  opens,
  raise,
  requireAsker,
  seesMeanings,
} from "../projections.ts";
import type { Meaning, NumbersCtx, Row, Rule } from "../projections.ts";

async function view(ctx: NumbersCtx, key: string) {
  // a guest sees no suggestions and no company meaning, only their own
  const now = seesMeanings(ctx) ? inForce(ctx.db, key) : undefined;
  const waiting = insider(ctx)
    ? (ctx.db.all("SELECT * FROM numbers_suggestion WHERE key = ? ORDER BY at DESC, rowid DESC", key) as Row[])
    : [];
  const yours = one(ctx.db, "SELECT * FROM numbers_personal WHERE key = ? AND person = ?", key, asker(ctx));
  const named = now ?? waiting[0] ?? yours;
  if (!named) return undefined;
  const shown = async (row: Row) => ((await opens(ctx, meaningOf(row).rule)) ? meaningOf(row) : undefined);
  const meaning = now ? await shown(now) : undefined;
  const suggestions = [];
  for (const row of waiting) {
    const its = await shown(row);
    if (its) suggestions.push({ suggestionId: String(row["id"]), ...its, by: String(row["by_id"]), at: Number(row["at"]) });
  }
  return {
    name: String(named["name"] ?? key),
    version: now ? Number(now["version"]) : 0,
    ...(now && meaning ? { meaning, approvedBy: String(now["approved_by"]) } : {}),
    ...(suggestions.length ? { suggestions } : {}),
    ...(yours ? { yours: meaningOf(yours) } : {}),
  };
}

export async function listNumbers(ctx: NumbersCtx) {
  ensure(ctx.db);
  const keys = ctx.db.all(
    insider(ctx)
      ? "SELECT key FROM numbers_meaning UNION SELECT key FROM numbers_suggestion UNION SELECT key FROM numbers_personal WHERE person = ? ORDER BY key"
      : "SELECT key FROM numbers_meaning UNION SELECT key FROM numbers_personal WHERE person = ? ORDER BY key",
    asker(ctx),
  ) as Row[];
  const numbers = [];
  for (const r of keys) {
    const number = await view(ctx, String(r["key"]));
    if (number) numbers.push(number);
  }
  return { numbers };
}

export async function getNumber(ctx: NumbersCtx, input: { name: string }) {
  ensure(ctx.db);
  const number = await view(ctx, keyOf(input.name));
  return number ? { number } : {};
}

export async function suggest(ctx: NumbersCtx, input: Meaning & { name: string }) {
  ensure(ctx.db);
  if (!insider(ctx)) return raise(ctx, "permission.no_grant", "Only people in the company can suggest what a number means.");
  const key = keyOf(input.name);
  if (!key) return raise(ctx, "validation.precondition_failed", "Give the number a name.");
  if (!input.sentence.trim()) return raise(ctx, "validation.precondition_failed", "Say in words what the number means.");
  const rule = await checkRule(ctx, input.rule);
  // its own kind of id, with its time in it: a suggestion written after outside words is known by it (lib/text-from.ts)
  const id = mintId("nsg", ctx.now());
  const keeper = input.keeper ?? ctx.principal.id;
  ctx.db.run(
    "INSERT OR REPLACE INTO numbers_suggestion (key, id, name, sentence, rule, keeper, by_id, for_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    key,
    id,
    inForce(ctx.db, key)?.["name"] ?? input.name.trim(),
    input.sentence,
    JSON.stringify(rule),
    keeper,
    ctx.principal.id,
    asker(ctx),
    ctx.now(),
  );
  ctx.emit("numbers.suggested", key, { name: key });
  return { suggestionId: id };
}

/** The suggestion the person read, and no other: a newer one has a new id, so a swapped rule is never approved unseen. */
function waitingFor(ctx: NumbersCtx, input: { name: string; suggestionId: string }): Row {
  const s = one(ctx.db, "SELECT * FROM numbers_suggestion WHERE key = ? AND id = ?", keyOf(input.name), input.suggestionId);
  return s ?? raise(ctx, "validation.not_found", "That suggestion is no longer waiting. Look at the newest one.");
}

export async function approve(ctx: NumbersCtx, input: { name: string; suggestionId: string }) {
  ensure(ctx.db);
  const person = await requireAsker(ctx, "Only a person, or their agent when they ask, can approve what a number means.");
  if (!managesSpace(ctx)) return raise(ctx, "permission.no_grant", "Only an admin approves a meaning for the company.");
  const s = waitingFor(ctx, input);
  // what an agent proposed is never put in force by an agent: a person reads it and presses
  if (ctx.principal.kind !== "person" && !String(s["by_id"]).startsWith("usr_"))
    return raise(ctx, "permission.no_grant", "An agent suggested this, so a person approves it on the Dashboard.");
  const key = keyOf(input.name);
  const version = Number(inForce(ctx.db, key)?.["version"] ?? 0) + 1;
  ctx.db.run(
    "INSERT INTO numbers_meaning (key, version, name, sentence, rule, keeper, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    key,
    version,
    s["name"],
    s["sentence"],
    s["rule"],
    s["keeper"],
    person,
    ctx.now(),
  );
  ctx.db.run("DELETE FROM numbers_suggestion WHERE id = ?", input.suggestionId);
  ctx.emit("numbers.approved", key, { name: key, version });
  return { version };
}

export async function dismiss(ctx: NumbersCtx, input: { name: string; suggestionId: string }) {
  ensure(ctx.db);
  const s = waitingFor(ctx, input);
  // your own: made by you, for the same person
  if (s["by_id"] !== ctx.principal.id || s["for_id"] !== asker(ctx)) {
    await requireAsker(ctx, "Only a person can turn down someone else's suggestion.");
    if (!managesSpace(ctx)) return raise(ctx, "permission.no_grant", "Only an admin, or who suggested it, can turn it down.");
  }
  const key = keyOf(input.name);
  ctx.db.run("DELETE FROM numbers_suggestion WHERE id = ?", input.suggestionId);
  ctx.emit("numbers.dismissed", key, { name: key });
  return { ok: true };
}

export async function setMine(ctx: NumbersCtx, input: { name: string; sentence?: string; rule?: Rule }) {
  ensure(ctx.db);
  const person = await requireAsker(ctx, "Only you can set your own meaning.");
  const key = keyOf(input.name);
  if (input.sentence === undefined && input.rule === undefined) {
    ctx.db.run("DELETE FROM numbers_personal WHERE key = ? AND person = ?", key, person);
    return { ok: true };
  }
  if (!input.sentence?.trim() || input.rule === undefined)
    return raise(ctx, "validation.precondition_failed", "Your own meaning needs both the words and the rule.");
  const rule = await checkRule(ctx, input.rule);
  if (rule.kind === "typed")
    return raise(ctx, "validation.precondition_failed", "Your own meaning has to be counted from a list.");
  ctx.db.run(
    "INSERT OR REPLACE INTO numbers_personal (key, person, sentence, rule) VALUES (?, ?, ?, ?)",
    key,
    person,
    input.sentence,
    JSON.stringify(rule),
  );
  return { ok: true };
}
