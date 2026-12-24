// dashboard (lane L3): the tables, the part of the host Ctx the handlers use, and who may change what.
import { readFileSync } from "node:fs";
import { fail } from "../../host/src/routes/errors.ts";
import { isOwnPress } from "../../lib/trust.ts";

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}
export interface DashboardCtx {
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
  mayAll?(people: string[], action: { perm: string | null; level: "view" }, resource: { type: string; id: string }): boolean;
}

export interface Item {
  name: string;
  x: number;
  y: number;
  size: number;
}
export interface Link {
  from: string;
  to: string;
  verb: string;
}
export interface Page {
  items: Item[];
  links: Link[];
}

const SCHEMA = readFileSync(new URL("./migrations/0001_dashboard.sql", import.meta.url), "utf8")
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
export function raise(ctx: DashboardCtx, code: Code, message: string): never {
  throw fail(code, ctx.trace.traceId, { message });
}
export const managesSpace = (ctx: DashboardCtx): boolean =>
  ctx.authorize({ perm: "policy.manage", level: "manage" }, { type: "space", id: ctx.space }).effect === "allow";
/** The person themself, in the app or the API: not an agent, a schedule or an outside tool speaking as them. */
export function requirePerson(ctx: DashboardCtx, message: string): void {
  if (!isOwnPress(ctx)) raise(ctx, "permission.no_grant", message);
}
/** The Dashboard is the company's: a guest, or an agent working for one, has none. Asked about the person, so their agent gets no more than they do. */
export function requireMember(ctx: DashboardCtx): void {
  const person = ctx.principal.kind === "person" ? ctx.principal.id : ctx.actingFor;
  if (person && ctx.mayAll?.([person], { perm: null, level: "view" }, { type: "space", id: ctx.space }) !== true)
    raise(ctx, "permission.no_grant", "The Dashboard is for the people who work here.");
}
/** Whose draft this caller may read: a person's own, never through an agent or anyone else speaking for someone. */
export const draftReader = (ctx: DashboardCtx): string | undefined =>
  ctx.principal.kind === "person" && ctx.actingFor === undefined ? ctx.principal.id : undefined;
