// dashboard (lane L3): the tables, the part of the host Ctx the handlers use, and who may change what.
import { readFileSync } from "node:fs";
import { fail } from "../../host/src/routes/errors.ts";
import { pressedOrAsked } from "../../lib/owner-asked.ts";

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}
export interface DashboardCtx {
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
  places?: Array<{ list: string; x: number; y: number }>;
  items: Item[];
  links: Link[];
}

const SCHEMA = ["0001_dashboard", "0002_heard"]
  .map((f) => readFileSync(new URL(`./migrations/${f}.sql`, import.meta.url), "utf8"))
  .join("\n")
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
const MANAGE = { perm: "policy.manage", level: "manage" } as const;
/** An agent is asked about by its person, so it manages what they manage and nothing else. */
export const managesSpace = (ctx: DashboardCtx): boolean => {
  const space = { type: "space", id: ctx.space } as const;
  if (ctx.principal.kind !== "agent") return ctx.authorize(MANAGE, space).effect === "allow";
  return ctx.actingFor !== undefined && ctx.mayAll?.([ctx.actingFor], MANAGE, space) === true;
};
/** Who asked: the person pressing, or the person their agent does this for. */
export async function requireAsker(ctx: DashboardCtx, message: string): Promise<string> {
  return (await pressedOrAsked(ctx)) ?? raise(ctx, "permission.no_grant", message);
}
/** The Dashboard is the company's: a guest, or an agent working for one, has none. Asked about the person, so their agent gets no more than they do. */
export function requireMember(ctx: DashboardCtx): void {
  const person = ctx.principal.kind === "person" ? ctx.principal.id : ctx.actingFor;
  if (person && ctx.mayAll?.([person], { perm: null, level: "view" }, { type: "space", id: ctx.space }) !== true)
    raise(ctx, "permission.no_grant", "The Dashboard is for the people who work here.");
}
/** Whose draft this caller may read: a person's own, directly or through their agent at their asking. In a chat where somebody else can read, the agent reads none, so it is not repeated to them. */
export async function draftReader(ctx: DashboardCtx): Promise<string | undefined> {
  if (ctx.principal.kind === "person") return ctx.actingFor === undefined ? ctx.principal.id : undefined;
  const person = await pressedOrAsked(ctx);
  if (!person || !ctx.thread) return undefined;
  const got = (await ctx.call("threads.get", { threadId: ctx.thread })) as { thread?: { members?: Array<{ kind: string; id: string }> } };
  const others = (got.thread?.members ?? []).some((m) => m.id.startsWith("usr_") && m.id !== person);
  return got.thread?.members && !others ? person : undefined;
}
