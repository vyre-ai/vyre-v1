// After an update from 1.0, whose lock never matched a dotted tool name. An upgrade may take away, never give: "may not use" is written the new way at once, "only these" stays as it was
// until the agent's owner presses Done on one question. A name Vyre does not know opens nothing and its owner hears of it once.
import { isOldName, isToolName, meantToDo, newNames } from "../../../agent/src/tools/old-names.ts";
import { plainName } from "../../../agent/src/tools/access.ts";
import { agentBy, allAgents, ensure, parseToml, storeConfig, tolerant, tomlFor, writeConfig } from "../projections.ts";
import type { AgentConfig, AgentRec, AgentsCtx } from "../projections.ts";
import { saveRenamedToml } from "./crud.ts";

/** The note that marks the question; the tasks module lets only the person it is assigned to press Done on a task that has it. */
export const TURN_ON_NOTE = "agents.turn_on";

async function write(ctx: AgentsCtx, a: AgentRec, config: AgentConfig, reason: string): Promise<void> {
  const text = tomlFor(writeConfig(parseToml(a.tomlText).value, config));
  const versionId = a.tomlFileId === undefined ? undefined : (await saveRenamedToml(ctx, a, text, reason)).versionId;
  storeConfig(ctx.db, a.id, { name: a.name, text, config, versionId, at: ctx.now() });
  ctx.emit("agent.config_changed", a.id, { agentId: a.id, fields: ["toolsAllowed", "toolsDenied"], by: "service" });
}

const said = (ctx: AgentsCtx, key: string): string | undefined =>
  (ctx.db.all("SELECT taskId FROM agents_tool_ask WHERE key = ?", key)[0] as { taskId?: string } | undefined)?.taskId;

async function tell(ctx: AgentsCtx, key: string, owner: string, task: Record<string, unknown>): Promise<void> {
  if (said(ctx, key) !== undefined) return;
  const made = await tolerant<{ task?: { id?: string } }>(
    ctx,
    "tasks.create",
    { ...task, assigned: { kind: "person", id: owner }, due: ctx.now(), idempotencyKey: key },
    {},
  );
  if (made.task?.id) ctx.db.run("INSERT OR IGNORE INTO agents_tool_ask (key, ownerId, taskId, at) VALUES (?, ?, ?, ?)", key, owner, made.task.id, ctx.now());
}

type Listed = { agentId: string; names: string; answered: number };

const oldOnes = (a: AgentRec): string[] => a.config.toolsAllowed.filter(isOldName);

/** True while a question to the agent's owner of now, open or refused, already lists all of these: a new owner is asked anew. */
const asked = (ctx: AgentsCtx, a: AgentRec, names: string[]): boolean =>
  (ctx.db.all("SELECT names FROM agents_tool_listed WHERE agentId = ? AND ownerId = ? AND answered = 0", a.id, a.ownerId) as Listed[]).some((r) => {
    const had = new Set(r.names.split(" "));
    return names.every((n) => had.has(n));
  });

/** A question whose agents all have another owner now, or are gone, has nothing left to turn on: it closes, and counts as answered so a move back asks again. */
async function closeEmpty(ctx: AgentsCtx): Promise<void> {
  const rows = ctx.db.all("SELECT taskId, ownerId, agentId FROM agents_tool_listed WHERE answered = 0") as { taskId: string; ownerId: string; agentId: string }[];
  const kept = new Set(rows.filter((r) => agentBy(ctx.db, r.agentId)?.ownerId === r.ownerId).map((r) => r.taskId));
  for (const taskId of new Set(rows.map((r) => r.taskId))) {
    if (kept.has(taskId)) continue;
    // one its owner already said no to stays as it is: that answer is remembered
    const got = await tolerant<{ task?: { state?: string } }>(ctx, "tasks.get", { taskId }, {});
    if (!got.task || got.task.state === "done" || got.task.state === "canceled") continue;
    const closed = await tolerant<{ task?: { id?: string } }>(
      ctx,
      "tasks.transition",
      { taskId, to: "canceled", note: "These agents have another owner now.", idempotencyKey: `tools-on-closed:${taskId}` },
      {},
    );
    if (closed.task?.id) ctx.db.run("UPDATE agents_tool_listed SET answered = 1 WHERE taskId = ?", taskId);
  }
}

/** One question per owner for the agents no question covers yet: a later agent, or an older version brought back after a yes, is asked about too. */
export async function askToTurnOn(ctx: AgentsCtx): Promise<void> {
  ensure(ctx.db);
  await closeEmpty(ctx);
  const waiting = new Map<string, AgentRec[]>();
  for (const a of allAgents(ctx.db)) {
    if (meantToDo(a.config.toolsAllowed).length === 0 || asked(ctx, a, oldOnes(a))) continue;
    waiting.set(a.ownerId, [...(waiting.get(a.ownerId) ?? []), a]);
  }
  for (const [owner, agents] of waiting) {
    const items = agents.map((a) => `${a.id} ${oldOnes(a).join(" ")}`).sort();
    const before = ctx.db.all("SELECT taskId FROM agents_tool_listed WHERE ownerId = ? AND answered = 1", owner).length;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(items.join("\n")));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
    const made = await tolerant<{ task?: { id?: string } }>(
      ctx,
      "tasks.create",
      {
        kind: "unblock",
        title: "Turn on your agents' tools?",
        summary: `These agents were meant to use tools that did not work in 1.0.\n${agents.map((a) => `${a.name}: ${meantToDo(a.config.toolsAllowed).join(", ")}.`).join("\n")}\nPressing Done turns them on. Until then they stay off.`,
        // person.only: nobody but the owner rewords, cancels, hands on or answers it (modules/tasks)
        notes: { [TURN_ON_NOTE]: agents.map((a) => a.id).join(","), "person.only": "1" },
        assigned: { kind: "person", id: owner },
        due: ctx.now(),
        idempotencyKey: `tools-on:${owner}:${before}:${hex}`,
      },
      {},
    );
    if (!made.task?.id) continue;
    for (const a of agents)
      ctx.db.run("INSERT OR IGNORE INTO agents_tool_listed (taskId, ownerId, agentId, names, at) VALUES (?, ?, ?, ?, ?)", made.task.id, owner, a.id, oldOnes(a).join(" "), ctx.now());
  }
}

export async function readOldNames(ctx: AgentsCtx): Promise<string[]> {
  ensure(ctx.db);
  const agents = allAgents(ctx.db);
  for (const a of agents) {
    const { toolsAllowed: allowed, toolsDenied: denied } = a.config;
    for (const name of new Set([...allowed, ...denied])) {
      if (isToolName(name) || isOldName(name) || isToolName(plainName(name))) continue;
      await tell(ctx, `tool-unknown:${a.id}:${name}`, a.ownerId, {
        kind: "work",
        title: `${a.name} has a tool limit that does nothing`.slice(0, 300),
        summary: `Vyre has no tool called "${name}". It opens nothing and forbids nothing. You can change it in ${a.name}'s settings.`,
      });
    }
  }
  await askToTurnOn(ctx);
  // The rewrite comes last: a file that cannot be saved must not keep an owner from being asked. A block holds meanwhile, however it is spelled.
  const done: string[] = [];
  for (const a of agents.filter((x) => x.config.toolsDenied.some(isOldName))) {
    await write(ctx, a, { ...a.config, toolsDenied: newNames(a.config.toolsDenied) }, "Tool names written the new way");
    done.push(a.id);
  }
  return done;
}

/** The owner pressed Done on the question: the agents it listed get the names it listed, and no others. Any other task, or anybody else's press, turns on nothing. */
export async function turnOnFromCard(
  ctx: AgentsCtx,
  event: { name: string; payload: Record<string, unknown> },
): Promise<string[]> {
  ensure(ctx.db);
  const taskId = String(event.payload["taskId"] ?? "");
  const to = event.name === "task.completed" ? "done" : event.payload["to"];
  const rows = ctx.db.all("SELECT ownerId, agentId, names FROM agents_tool_listed WHERE taskId = ? AND answered = 0", taskId) as (Listed & { ownerId: string })[];
  const owner = rows[0]?.ownerId;
  if (!owner || to !== "done") return [];
  const by = (event.payload["movedBy"] ?? {}) as { id?: unknown; kind?: unknown; actingFor?: unknown; approvedBy?: unknown };
  if (!((by.kind === "person" && by.actingFor === undefined && by.id === owner) || by.approvedBy === owner)) return [];
  const turned: string[] = [];
  for (const row of rows) {
    const a = agentBy(ctx.db, row.agentId);
    if (!a || a.ownerId !== owner) continue;
    const listed = new Set(row.names.split(" "));
    const allowed = [...new Set(a.config.toolsAllowed.flatMap((n) => (listed.has(n) && isOldName(n) ? newNames([n]) : [n])))];
    if (allowed.join(" ") === a.config.toolsAllowed.join(" ")) continue;
    await write(ctx, a, { ...a.config, toolsAllowed: allowed }, "Turned on the tools it was meant to have");
    turned.push(a.id);
  }
  ctx.db.run("UPDATE agents_tool_listed SET answered = 1 WHERE taskId = ?", taskId);
  return turned;
}
