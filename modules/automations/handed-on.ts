// What happens to an automation when the person it belongs to is gone (removed, or left by themselves): it gets a new owner, and nothing starts working with that person's rights before they turn it on.
// The host does one automation at a time (host/src/seams/people.ts), in this order: `rest`, then who may open it, then `row`. A stop in between leaves it off, closed and still found under the one who left.
import type { Ctx } from "../../packages/contracts/src/ctx.ts";
import { emitAuto, findAutomation, touch } from "./projections.ts";
import type { AutoCtx, Automation, Definition } from "./projections.ts";
import { noteHandedOn } from "./handed-task.ts";

export const LEFT = "The person it belonged to left. Once it is on, it works with your access. Look it over, then turn it on.";

/** Does an AI step give its work to an agent? The agent is asked for the person the automation runs as. */
function namesAgent(def: Definition): boolean {
  return def.nodes.some((n) => {
    if (n.key !== "ai") return false;
    const cfg = { ...(n.input ?? {}), ...(n.ai ?? {}) } as Record<string, unknown>;
    if (typeof cfg["agentId"] === "string" && cfg["agentId"] !== "") return true;
    return ["assigned", "reviewer", "approver"].some((slot) => (cfg[slot] as { kind?: unknown } | undefined)?.kind === "agent");
  });
}

/** A Personal one does everything with its owner's rights. A Space one has rights of its own, and borrows a person's to read a list, to be handed a changed record and to ask an agent. */
function borrowsRights(a: Automation, gone: string): boolean {
  if (a.kind !== "space") return true;
  if (a.runsAs !== undefined && a.runsAs !== gone) return false; // somebody who is still here turned it on
  return (
    a.definition.nodes.some((n) => n.key === "records.find") ||
    a.definition.triggers.some((t) => t.key === "record_change") ||
    namesAgent(a.definition)
  );
}

/** One automation of the person who is gone. `held` is who its row names, when an earlier version already changed that (host/src/daemon/left-automations.ts). Answers how many it changed owner of: `rest` none, `row` one. */
export function handOn(raw: Ctx, i: { person: string; held?: string; to: string; id: string; step: "rest" | "row" }): number {
  const ctx = raw as unknown as AutoCtx;
  const a = findAutomation(ctx.db, i.id);
  const held = i.held ?? i.person;
  if (!a || a.ownerId !== held) return 0;
  if (i.step === "rest") {
    const before = `${a.status} ${a.runsAs ?? ""}`;
    if (a.status === "on" && borrowsRights(a, i.person)) {
      a.status = "paused";
      a.pausedReason = LEFT;
    }
    if (a.runsAs === i.person) delete a.runsAs;
    if (`${a.status} ${a.runsAs ?? ""}` !== before) touch(ctx, a);
    // what it did for them stays theirs: the host takes these runs out of it before anybody else may open it (host/src/gateway/resources.ts)
    const earlierRuns =
      a.kind === "personal"
        ? (ctx.db.all("SELECT run_id FROM automations_runs WHERE automation_id = ?", a.id) as { run_id: string }[]).map((r) => r.run_id)
        : [];
    emitAuto(ctx, "automation.updated", a.id, { version: a.version, fields: ["status"], ...(earlierRuns.length > 0 ? { earlierRuns } : {}) });
    return 0;
  }
  const swap = <T extends { kind: string; id: string }>(who: T): T => (who.id === i.person ? { ...who, id: i.to } : who);
  const seen = new Set<string>();
  a.ownerId = i.to;
  a.followers = a.followers.filter((f) => f !== i.person);
  a.alerts = {
    ...a.alerts,
    who: a.alerts.who.map(swap).filter((w) => !seen.has(w.id) && seen.add(w.id) !== undefined),
    escalation: a.alerts.escalation.map((e) => ({ ...e, to: swap(e.to) })),
  };
  // an UPDATE and not touch(): only the columns that change
  const changed = ctx.db.run(
    `UPDATE automations_defs SET "owner_id" = ?, "followers" = ?, "alerts" = ?, "updated_at" = ? WHERE "id" = ? AND "owner_id" = ?`,
    a.ownerId,
    JSON.stringify(a.followers),
    JSON.stringify(a.alerts),
    ctx.now(),
    a.id,
    held,
  ).changes;
  // what was already off or a draft asks nothing of them
  if (a.status === "on" || a.pausedReason === LEFT) noteHandedOn(ctx, a, i.person, i.to, a.status !== "on");
  emitAuto(ctx, "automation.updated", a.id, { version: a.version, fields: ["ownerId"] });
  return changed;
}
