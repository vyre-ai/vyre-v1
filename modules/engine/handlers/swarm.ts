// engine.swarm.*: one job over a list. The agent or a person only asks (start); nothing runs until the asker presses Start on the card. The work is in ../swarm.ts.
import { mintId } from "../../../lib/ids.ts";
import { isForwarded, isHostOwnService, isSystemCall } from "../../../lib/trust.ts";
import { actorOf, ensure, raise } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { engineHost } from "../runtime.ts";
import { batchCount, batchesOf, claim, findSwarm, helperCap, helpersOf, payer, stopSwarm, swarmsOf, type Swarm, type SwarmDeps } from "../swarm.ts";
import { metered } from "../swarm-meter.ts";
import { swarmDeps } from "../swarm-deps.ts";

function deps(ctx: EngineCtx): SwarmDeps {
  ensure(ctx.db);
  const host = engineHost();
  if (!host) raise(ctx, "internal.unavailable", "The engine is not running on this host.");
  return swarmDeps(ctx.db, host!, () => ctx.now());
}
const bad = (ctx: EngineCtx, message: string): never => raise(ctx, "validation.bad_input", message);

/** Only the person who pressed Start, or an admin, in their own name. */
export async function mayStop(ctx: EngineCtx, s: Swarm): Promise<boolean> {
  if (ctx.principal.kind !== "person" || ctx.actingFor !== undefined) return false;
  if (ctx.principal.id === s.asker) return true;
  return (await ctx.authorize({ perm: "policy.manage", level: "manage" }, { type: "space", id: ctx.space })).effect === "allow";
}

interface Thread {
  thread: { kind: string; mode?: string; planMode?: boolean; reach?: string; channelId?: string; projectId?: string; scopeType?: string; starter?: string; members?: Array<{ kind: string; id: string }>; agents: Array<{ agentId: string; mode?: string }> };
}

/** After a usage row. Not awaited: stopping a turn while its own usage is being recorded would wait on itself. */
export function swarmMeter(ctx: EngineCtx): void {
  const host = engineHost();
  if (!host) return;
  const d = swarmDeps(ctx.db, host, () => ctx.now());
  void metered(d).catch((e: unknown) => d.log?.("a swarm's limits could not be checked", { error: e instanceof Error ? e.message : String(e) }));
}

export interface StartInput {
  threadId: string;
  title: string;
  instruction: string;
  items: string[];
  perHelper?: number;
  atOnce?: number;
  maxUsd?: number;
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

export async function swarmStart(ctx: EngineCtx, input: StartInput): Promise<{ swarmId: string; taskId: string; helpers: number }> {
  const d = deps(ctx);
  const asker = actorOf(ctx);
  if (!asker.startsWith("usr_")) bad(ctx, "A swarm is asked for on behalf of a person.");
  const title = input.title.trim();
  const instruction = input.instruction.trim();
  const items = input.items.map((i) => i.replace(/\s+/g, " ").trim()).filter((i) => i !== "");
  const perHelper = input.perHelper ?? 10;
  const atOnce = input.atOnce ?? 5;
  if (title === "" || title.length > 80) bad(ctx, "A swarm needs a title of up to 80 characters.");
  if (instruction === "" || instruction.length > 20_000) bad(ctx, "Say what to do with each item, in up to 20,000 characters.");
  if (items.length < 1 || items.length > 500 || items.some((i) => i.length > 500)) bad(ctx, "A swarm takes 1 to 500 items of up to 500 characters each.");
  if (!Number.isInteger(perHelper) || perHelper < 1 || perHelper > 50) bad(ctx, "perHelper is 1 to 50.");
  if (!Number.isInteger(atOnce) || atOnce < 1 || atOnce > 10) bad(ctx, "atOnce is 1 to 10.");
  if (input.maxUsd !== undefined && !(input.maxUsd > 0)) bad(ctx, "maxUsd is more than zero.");
  // a swarm is asked for from a chat: a helper, and so a swarm's own member, may not
  for (const threadId of new Set([input.threadId, ctx.thread ?? input.threadId])) {
    const { thread } = (await ctx.call("threads.get", { threadId })) as Thread;
    if (thread.kind === "helper") bad(ctx, "A helper cannot start a swarm. Do the work yourself, or tell the agent that started you.");
  }
  if (swarmsOf(ctx.db, input.threadId).some((s) => s.state === "asked" || s.state === "running")) bad(ctx, "This chat already has a swarm. Wait for it to end, or stop it.");
  const { thread } = (await ctx.call("threads.get", { threadId: input.threadId })) as Thread;
  const agentId = ctx.principal.kind === "agent" ? ctx.principal.id : (thread.agents.find((a) => a.mode === "lead") ?? thread.agents[0])?.agentId;
  if (!agentId) bad(ctx, "This chat has no agent to do the work.");

  if (thread.mode === "plan" || thread.planMode) bad(ctx, "This chat is in Plan mode. Approve the plan or change the mode first.");
  const account = await payer(d, input.threadId, agentId!, asker);
  // without a plan, money is what bounds it: no ceiling, no swarm. An account that cannot be told counts as paid.
  if (!account?.plan && input.maxUsd === undefined) bad(ctx, "This account pays by use, so say the most it may spend: maxUsd.");

  const id = mintId("swm", ctx.now());
  const helpers = batchCount(items.length, perHelper);
  const max = helperCap(items.length, perHelper);
  const maxMicros = input.maxUsd === undefined ? null : Math.round(input.maxUsd * 1_000_000);
  ctx.db.run(
    `INSERT INTO engine_swarm (id, thread_id, agent_id, asker, title, instruction, items_json, per_helper, at_once, max_micros, max_helpers, state, reported, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'asked', 0, ?)`,
    id, input.threadId, agentId!, asker, title, instruction, JSON.stringify(items), perHelper, atOnce, maxMicros, max, ctx.now(),
  );
  const money = account?.plan
    ? "Your plan does not measure money, so the limit is the number of helpers."
    : `It stops once it has spent $${((maxMicros ?? 0) / 1_000_000).toFixed(2)}, its working helpers too. It can end a little over.`;
  // the reviewer's rule for a chat that is only yours (chat/handlers/reviewer-call.ts)
  const shared =
    thread.kind === "channel" || thread.channelId !== undefined || (thread.reach === "project" && thread.projectId !== undefined) || thread.scopeType === "task" || thread.scopeType === "goal" ||
    (thread.starter !== undefined && thread.starter !== asker) || (thread.members ?? []).some((m) => m.kind !== "agent" && m.id !== asker);
  // the whole job, as stored: an agent that a web page lied to writes the instruction, so the person reads it before the press
  const summary = [
    [
      `${plural(items.length, "item")}, ${plural(helpers, "helper")}, ${atOnce} at a time.`,
      `Never more than ${max} helpers in all, counting second tries and the helpers they start.`,
      "A part that fails is tried once more, unless it had already changed or sent something.",
      money,
      ...(account ? [`Paid by: ${account.name}.`] : []),
    ].join(" "),
    ...(shared ? ["Others read this chat. The report can show them things only you may read."] : []),
    ...(thread.mode === "never" ? ["This chat is on Never ask. The helpers will not ask either: emails and messages can go out by themselves."] : []),
    `What each helper is told:\n${instruction}`,
    `The list:\n${items.map((i, n) => `${n + 1}. ${i}`).join("\n")}`,
  ].join("\n\n");
  try {
    const made = (await d.call("tasks.create", {
      kind: "answer",
      title: `Start the swarm: ${title}`,
      summary,
      why: "Many helpers cost more than one answer, so you say yes first.",
      assigned: { kind: "person", id: asker },
      source: { kind: "chat", id: input.threadId },
      priority: "normal",
      // tasks takes only the person's own press on a card with this note: no agent may finish, rewrite or dismiss it
      notes: { "engine.limit": `swarm:${id}` },
      actions: [{ key: "answer", label: "Start" }, { key: "dismiss", label: "Not now" }],
      idempotencyKey: `swarm:${id}`,
    })) as { task: { id: string } };
    ctx.db.run("UPDATE engine_swarm SET task_id = ? WHERE id = ?", made.task.id, id);
    return { swarmId: id, taskId: made.task.id, helpers };
  } catch (e) {
    ctx.db.run("DELETE FROM engine_swarm WHERE id = ?", id);
    throw e;
  }
}

export async function swarmStopCall(ctx: EngineCtx, input: { swarmId: string }): Promise<{ stopped: boolean }> {
  const d = deps(ctx);
  const s = findSwarm(ctx.db, input.swarmId);
  if (!s || !(await mayStop(ctx, s))) raise(ctx, "validation.not_found", "There is no swarm you may stop.");
  return { stopped: await stopSwarm(d, s!.id) };
}

/** The chat's Stop all stops its swarms too, for whoever may stop them. First, so that no next helper starts while the turns end. */
export const withSwarms =
  <I extends { threadId: string; reason?: unknown }, O>(run: (ctx: EngineCtx, input: I) => O) =>
  async (ctx: EngineCtx, input: I): Promise<Awaited<O>> => {
    ensure(ctx.db);
    if (input.reason === undefined)
      for (const s of swarmsOf(ctx.db, input.threadId))
        if (isSystemCall(ctx) || (await mayStop(ctx, s))) await stopSwarm(deps(ctx), s.id);
    return await run(ctx, input);
  };

export function swarmGet(ctx: EngineCtx, input: { threadId: string }) {
  ensure(ctx.db);
  return {
    swarms: swarmsOf(ctx.db, input.threadId).map((s) => {
      const parts = batchesOf(s, helpersOf(ctx.db, s.id));
      const count = (k: string): number => parts.filter((p) => p === k).length;
      return {
        swarmId: s.id,
        title: s.title,
        state: s.state,
        ...(s.why ? { why: s.why } : {}),
        items: s.items.length,
        parts: parts.length,
        done: count("done"),
        running: count("busy"),
        failed: count("gone"),
        helpersStarted: helpersOf(ctx.db, s.id).length,
        maxHelpers: s.maxHelpers,
        atOnce: s.atOnce,
        ...(s.maxMicros === null ? {} : { maxUsd: s.maxMicros / 1_000_000 }),
      };
    }),
  };
}

/** For chat.helper.start alone: may this start go past the chat's turn limit? Never a person's or an agent's own call. */
export async function swarmClaim(ctx: EngineCtx, input: { threadId: string; title: string; instruction: string; key?: string }): Promise<{ covered: boolean; refused?: string }> {
  if (!isHostOwnService(ctx.principal) && !(!isForwarded(ctx) && (ctx.depth ?? 0) > 0 && ctx.callerCap === "chat.helper.start"))
    raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });
  return claim(deps(ctx), input);
}
