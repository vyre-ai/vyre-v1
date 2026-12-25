// tv (lane L3): the table, the part of the host Ctx the handlers use, and who may read and change the slides.
import { readFileSync } from "node:fs";
import { fail } from "../../host/src/routes/errors.ts";
import { pressedOrAsked } from "../../lib/owner-asked.ts";
import { isOwnPress } from "../../lib/trust.ts";

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}
export interface TvCtx {
  approvedBy?: string | undefined;
  thread?: string | undefined;
  space: string;
  principal: { kind: string; id: string };
  actingFor?: string | undefined;
  origin?: string | undefined;
  trace: { traceId: string };
  now(): number;
  db: Db;
  emit(name: string, subject: string, payload: unknown): unknown;
  call(cap: string, input: unknown): Promise<unknown>;
  authorize(action: { perm: string; level: string }, resource: { type: string; id: string }): { effect: string };
  mayAll?(people: string[], action: { perm: string | null; level: "view" | "manage" }, resource: { type: string; id: string }): boolean;
}

export type Kind = "number" | "text" | "clock" | "countdown";
export interface Slide {
  kind: Kind;
  number?: string;
  period?: "today" | "week" | "month" | "quarter" | "year";
  as?: "number" | "bar" | "places";
  goal?: number;
  by?: string;
  title?: string;
  text?: string;
  date?: string;
  colour?: string;
  seconds?: number;
}

const SCHEMA = readFileSync(new URL("./migrations/0001_tv.sql", import.meta.url), "utf8")
  .split(/;\s*\n/)
  .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
  .filter((s) => s.length > 0);
const ready = new WeakSet<object>();
export function ensure(db: Db): void {
  if (ready.has(db)) return;
  for (const s of SCHEMA) db.run(s);
  ready.add(db);
}

type Code = Parameters<typeof fail>[0];
export function raise(ctx: TvCtx, code: Code, message: string): never {
  throw fail(code, ctx.trace.traceId, { message });
}
const MANAGE = { perm: "policy.manage", level: "manage" } as const;
/** An agent is asked about by its person, so it manages what they manage and nothing else. */
export const managesSpace = (ctx: TvCtx): boolean => {
  const space = { type: "space", id: ctx.space } as const;
  if (ctx.principal.kind !== "agent") return ctx.authorize(MANAGE, space).effect === "allow";
  return ctx.actingFor !== undefined && ctx.mayAll?.([ctx.actingFor], MANAGE, space) === true;
};
/** The TV is the company's: a guest, or an agent working for one, has none. */
export function requireMember(ctx: TvCtx): void {
  const person = ctx.principal.kind === "person" ? ctx.principal.id : ctx.actingFor;
  if (!person || ctx.mayAll?.([person], { perm: null, level: "view" }, { type: "space", id: ctx.space }) !== true)
    raise(ctx, "permission.no_grant", "The TV is for the people who work here.");
}
/** Letting a new screen in: only the person themself, and only who manages the Space. */
export function requireAdminPress(ctx: TvCtx): void {
  if (!isOwnPress(ctx) || !managesSpace(ctx))
    raise(ctx, "permission.no_grant", "Only an admin can change what the TV shows.");
}
/** The slides and turning a TV off: an admin, or their agent at their asking. */
export async function requireAdmin(ctx: TvCtx): Promise<void> {
  if (!(await pressedOrAsked(ctx)) || !managesSpace(ctx))
    raise(ctx, "permission.no_grant", "Only an admin can change what the TV shows.");
}
