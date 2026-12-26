// numbers (lane L3): the tables, the part of the host Ctx the handlers use, and who may change what.
import { readFileSync } from "node:fs";
import { fail } from "../../host/src/routes/errors.ts";
import { pressedOrAsked } from "../../lib/owner-asked.ts";

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}
export interface NumbersCtx {
  approvedBy?: string | undefined;
  thread?: string | undefined;
  mayAll?(people: string[], action: { perm: string | null; level: "view" | "manage" }, resource: { type: string; id: string }): boolean;
  space: string;
  principal: { kind: string; id: string };
  actingFor?: string | undefined;
  origin?: string | undefined;
  trace: { traceId: string };
  now(): number;
  db: Db;
  emit(name: string, subject: string, payload: unknown): unknown;
  call(cap: string, input: unknown): Promise<unknown>;
  authorize(action: { perm: string | null; level: string; cap?: string }, resource: { type: string; id: string }): { effect: string };
}

export interface Rule {
  kind: "records" | "typed" | "tasks";
  type?: string;
  filter?: unknown;
  by?: string;
  sum?: string;
}
export interface Meaning {
  sentence: string;
  rule: Rule;
  keeper?: string;
}

const SCHEMA = readFileSync(new URL("./migrations/0001_numbers.sql", import.meta.url), "utf8")
  .split(/;\s*\n/)
  .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
  .filter((s) => s.length > 0);
const ready = new WeakSet<object>();
export function ensure(db: Db): void {
  if (ready.has(db)) return;
  try {
    db.all("SELECT day FROM numbers_review WHERE day = ?", "probe");
  } catch {
    for (const s of SCHEMA) db.run(s);
  }
  ready.add(db);
}

/** One number, however it was typed: "Booked  call" and "booked call" are the same, and so are names that only differ by a character nobody can see or by full-width letters. Only those two: folding more ("m²" into "m2") would lose numbers already stored. */
export const keyOf = (name: string): string =>
  name
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

export type Row = Record<string, unknown>;
export const one = (db: Db, sql: string, ...args: unknown[]): Row | undefined => db.all(sql, ...args)[0] as Row | undefined;
export const meaningOf = (r: Row): Meaning => ({
  sentence: String(r["sentence"]),
  rule: JSON.parse(String(r["rule"])) as Rule,
  ...(typeof r["keeper"] === "string" ? { keeper: r["keeper"] } : {}),
});
export const inForce = (db: Db, key: string): Row | undefined =>
  one(db, "SELECT * FROM numbers_meaning WHERE key = ? ORDER BY version DESC LIMIT 1", key);

type Code = Parameters<typeof fail>[0];
export function raise(ctx: NumbersCtx, code: Code, message: string): never {
  throw fail(code, ctx.trace.traceId, { message });
}
const MANAGE = { perm: "policy.manage", level: "manage" } as const;
/** An agent is asked about by its person, so it manages what they manage and nothing else. */
export const managesSpace = (ctx: NumbersCtx): boolean => {
  const space = { type: "space", id: ctx.space } as const;
  if (ctx.principal.kind !== "agent") return ctx.authorize(MANAGE, space).effect === "allow";
  return ctx.actingFor !== undefined && ctx.mayAll?.([ctx.actingFor], MANAGE, space) === true;
};
/** Who asked: the person pressing, or the person their agent does this for. */
export async function requireAsker(ctx: NumbersCtx, message: string): Promise<string> {
  return (await pressedOrAsked(ctx)) ?? raise(ctx, "permission.no_grant", message);
}
export const asker = (ctx: NumbersCtx): string => ctx.actingFor ?? ctx.principal.id;

/** A member of the company, or an agent acting for one. A guest sees no more of the Space than what they were given. */
export const insider = (ctx: NumbersCtx): boolean =>
  ctx.authorize({ perm: null, level: "view" }, { type: "space", id: ctx.space }).effect === "allow";

/** Who the company's meanings are for: people in it, their agents, and a service let in to show them (a TV). Not a guest. */
export const seesMeanings = (ctx: NumbersCtx): boolean => ctx.principal.kind === "service" || insider(ctx);

export const codeOf = (e: unknown): string =>
  (e as { error?: { code?: string } } | null)?.error?.code ?? (e as { code?: string } | null)?.code ?? "";

/** The fields a rule names, wherever it names them. */
function namedIn(rule: Rule): string[] {
  const inFilter = (f: unknown): string[] => {
    const x = (f ?? {}) as { field?: unknown; and?: unknown[]; or?: unknown[]; not?: unknown };
    return [
      ...(typeof x.field === "string" ? [x.field.split(".")[0]!] : []),
      ...[...(x.and ?? []), ...(x.or ?? []), ...(x.not === undefined ? [] : [x.not])].flatMap(inFilter),
    ];
  };
  return [...(rule.by === undefined ? [] : [rule.by]), ...(rule.sum === undefined ? [] : [rule.sum]), ...inFilter(rule.filter)];
}
const ALWAYS_THERE = new Set(["id", "version", "created_at", "updated_at", "type"]);

/** Is the list, or a field this rule names, no longer there? Who could open a list that is gone can not be known, so only an admin is told about that. */
export async function removed(ctx: NumbersCtx, rule: Rule): Promise<boolean> {
  if (rule.kind !== "records") return false;
  try {
    const detail = (await ctx.call("schema.types.get", { type: rule.type })) as { type: { fields: Array<{ key: string }> } };
    const there = new Set(detail.type.fields.map((f) => f.key));
    return namedIn(rule).some((field) => !ALWAYS_THERE.has(field) && !there.has(field));
  } catch (e) {
    if (codeOf(e).startsWith("validation.")) return managesSpace(ctx);
    if (codeOf(e).startsWith("permission.")) return false;
    throw e;
  }
}

/** May the caller open the list a rule counts from, with the fields it names? If not, they get the number's name and nothing of its rule or words. */
export async function opens(ctx: NumbersCtx, rule: Rule): Promise<boolean> {
  if (rule.kind !== "records") return true;
  const named = [rule.by, rule.sum].flatMap((field) => (field === undefined ? [] : [{ field, op: "notempty" }]));
  const parts = [...(rule.filter === undefined ? [] : [rule.filter]), ...named];
  try {
    await ctx.call("records.query", {
      type: rule.type,
      limit: 1,
      ...(parts.length ? { filter: parts.length === 1 ? parts[0] : { and: parts } } : {}),
    });
    return true;
  } catch (e) {
    // a list or field that has since changed is still theirs to read about, and to put right
    if (codeOf(e).startsWith("validation.")) return true;
    // a list or field that is gone is refused the same way: an admin still reads the rule, to put it right
    if (codeOf(e).startsWith("permission.")) return managesSpace(ctx) && (await removed(ctx, rule));
    throw e;
  }
}
