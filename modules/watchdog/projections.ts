// The Watchdog's rules: the row, the ctx the handlers use, and who may add, see and remove one.
import { fail } from "../../host/src/routes/errors.ts";
import { projectOfChat } from "../../lib/chat-project.ts";
import type { ChatScope } from "../../lib/chat-project.ts";
import { agentBound } from "../../lib/redact.ts";
import { checkWords } from "./words.ts";
import type { Check, Scope } from "./words.ts";

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}
/** The part of the host Ctx the handlers use. */
export interface WatchdogCtx {
  space: string;
  principal: { kind: string; id: string };
  origin?: string;
  forAgent?: string;
  trace: { traceId: string; spanId: string };
  now(): number;
  db: Db;
  authorize?(action: { perm: string | null; level: "view" | "edit" }, resource: { type: string; id: string | null }): { effect: string };
  emit(name: string, subject: string, payload: unknown, opts?: { vis?: string }): unknown;
  call(cap: string, input: unknown): Promise<unknown>;
  log?: { warn(msg: string, attrs?: Record<string, unknown>): void };
}
export type State = "new" | "ok" | "broken" | "unreadable";
export interface RuleRow {
  id: string;
  scope: Scope;
  scope_id: string;
  project_id: string | null;
  text: string;
  check_json: string;
  author: string;
  created_at: number;
  state: State;
  told_key: string | null;
  read_to: number;
}
export interface Place {
  scope: Scope;
  id: string;
  projectId: string | null;
}

type Code = Parameters<typeof fail>[0];
export function raise(ctx: WatchdogCtx, code: Code, message: string): never {
  throw fail(code, ctx.trace.traceId, { message });
}

/** A person at their own screen. An agent has no say in the rules that watch it, also not through its person's sign-in. */
export function writer(ctx: WatchdogCtx): string {
  if (ctx.principal.kind !== "person" || agentBound(ctx))
    raise(ctx, "permission.no_grant", "Only a person can change what Watchdog watches.");
  return ctx.principal.id;
}

export const may = (ctx: WatchdogCtx, p: Place, level: "view" | "edit"): boolean =>
  p.scope === "space"
    ? ctx.authorize?.({ perm: "console.access", level: "view" }, { type: "space", id: ctx.space }).effect === "allow"
    : p.projectId !== null && ctx.authorize?.({ perm: null, level }, { type: "project", id: p.projectId }).effect === "allow";

/** The project a chat's spending is counted under, by the same rule as the engine. */
export async function projectOf(read: (cap: string, input: unknown) => Promise<unknown>, threadId: string): Promise<string | null> {
  const { thread } = (await read("threads.get", { threadId })) as { thread: ChatScope };
  return projectOfChat(thread, {
    goal: async (goalId) => ((await read("goals.get", { goalId })) as { goal: { projectId?: string } }).goal,
    task: async (taskId) => (await read("goals.of_task", { taskId })) as { projectId?: string },
  });
}

/** The place a call names: one chat, one project, or the whole Space when it names neither. A chat is asked for as the caller, because only the chat knows who is in it. */
export async function placeOf(ctx: WatchdogCtx, input: { projectId?: string; threadId?: string }): Promise<Place> {
  if (input.projectId !== undefined && input.threadId !== undefined)
    raise(ctx, "validation.bad_input", "Name a project or a chat, not both.");
  if (input.threadId === undefined)
    return input.projectId === undefined
      ? { scope: "space", id: ctx.space, projectId: null }
      : { scope: "project", id: input.projectId, projectId: input.projectId };
  const projectId = await projectOf((cap, i) => ctx.call(cap, i), input.threadId);
  if (projectId === null) return raise(ctx, "validation.bad_input", "Watchdog works in the chats of a project. This chat is not in one.");
  return { scope: "thread", id: input.threadId, projectId };
}

export const ruleOut = (r: RuleRow) => ({
  ruleId: r.id,
  scope: r.scope,
  ...(r.project_id ? { projectId: r.project_id } : {}),
  ...(r.scope === "thread" ? { threadId: r.scope_id } : {}),
  text: r.text,
  checks: checkWords(JSON.parse(r.check_json) as Check, r.scope),
  by: r.author,
  state: r.state,
  createdAt: r.created_at,
});

/** Events carry ids only. A project's rule is announced to its people; the others only to the person who acts. */
export function announce(ctx: WatchdogCtx, name: "watchdog.rule_added" | "watchdog.rule_removed", r: RuleRow): void {
  const project = r.scope === "project";
  ctx.emit(
    name,
    project ? `project/${r.project_id}` : r.id,
    { ruleId: r.id, ...(project ? { projectId: r.project_id } : {}) },
    { vis: project ? "participants" : "private" },
  );
}
