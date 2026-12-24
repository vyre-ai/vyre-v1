// A goal at night on a booted daemon (the model is a stand-in): its agent works at any hour, and what it asks of a person rings nobody until the goal's morning.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { boot, call, clock, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { DriverEvent, EngineSession, OpenSession, TurnInput } from "../agent/src/turn-engine/types.ts";

const HOUR = 3_600_000;
interface Answer {
  goal: { id: string; zone: string; threadId?: string; createdAt?: number; nextCheckinAt: number };
  items: { task: { title: string } }[];
}
let keys = 0;
const ok = async (d: Daemon, cap: string, input: Record<string, unknown>): Promise<Answer> => {
  const r = await call(d, cap, { idempotencyKey: `gn-${cap}-${++keys}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data as Answer;
};

/** The lead: it checks in, and asks its owner a question first when it has one. */
function lead(): { open: OpenSession; ask: { decision: string } | { decision: null } } {
  const ask: { decision: string | null } = { decision: null };
  const open: OpenSession = async () => {
    const waiting = new Map<string, (r: { ok: boolean; content: unknown }) => void>();
    let n = 0;
    return {
      warm: true,
      async *send(input: TurnInput): AsyncGenerator<DriverEvent> {
        const goal = input.context?.sections.find((s) => s.id === "goal")?.text ?? "";
        const goalId = /goalId (gol_[a-z0-9]+)/.exec(goal)?.[1];
        const wakeId = /wakeId (\S+)\. End this turn/.exec(goal)?.[1];
        const calls: [string, Record<string, unknown>][] = [];
        if (goalId && ask.decision) calls.push(["goals_ask", { goalId, decision: ask.decision, question: "Email Lab 9 too?", options: ["Yes", "No"] }]);
        if (goalId && wakeId) calls.push(["goals_checkin_post", { goalId, wakeId, summary: "Checked." }]);
        ask.decision = null;
        for (const [name, args] of calls)
          for (const [tool, given] of [["tool_search", { query: name }], [name, args]] as const) {
            const id = `c${++n}`;
            const p = new Promise((r) => waiting.set(id, r));
            yield { type: "tool_call", id, name: tool, input: given };
            await p;
          }
        yield { type: "text", text: "Done for now." };
        yield { type: "done" };
      },
      sendToolResult(callId: string, result: { ok: boolean; content: unknown }) {
        waiting.get(callId)?.(result);
      },
      inject() {},
      async cancel() {},
      async close() {},
    } as EngineSession;
  };
  return { open, ask: ask as { decision: string } };
}

const rows = (d: Daemon, sql: string): Record<string, unknown>[] => new DatabaseSync(d.paths.modules, { readOnly: true }).prepare(sql).all() as Record<string, unknown>[];
const until = (d: Daemon, what: () => boolean | Promise<boolean>): Promise<true> => waitFor(async () => ((await what()) ? true : null), 40_000, () => hostLog(d));
/** As `until`, with the goal clock looking each time, as it does every minute on a real server. */
const tickUntil = (d: Daemon, what: () => boolean): Promise<true> =>
  until(d, async () => (await d.hooks!.runPeriodic("goals.clock"), what()));
const reported = (d: Daemon): number => rows(d, "SELECT id FROM goals_wake WHERE state = 'reported'").length;
const levels = (d: Daemon): string[] => rows(d, "SELECT level FROM notifications_items WHERE kind = 'answer.requested' ORDER BY at").map((r) => String(r.level));
const goalInput = (leadAgentId: string): Record<string, unknown> => ({
  title: "5 registrations for Lab 9",
  finish: { kind: "number", line: "Lab 9 registrations reach 5", target: 5, unit: "registrations", source: { kind: "records", type: "contact", label: "Lab 9 registrations" } },
  deadline: clock.t + 12 * 24 * HOUR,
  leadAgentId,
  rhythm: { every: "hours", hours: 4 },
  stuckAfter: 10,
  budget: { turns: 500 },
});

test("a goal started at 23:00 has its first turn within a minute; what its lead asks at 03:00 rings nobody and is there at 08:00", async (t) => {
  const day = new Date(clock.t);
  clock.t = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1, 23, 0);
  const l = lead();
  const d = await boot(seededDir(), l.open);
  const pumping = setInterval(() => void d.hooks?.pump?.(), 100);
  t.after(async () => {
    clearInterval(pumping);
    await d.stop();
  });
  await connect(d);
  const desk = await newAgent(d, "Dex");
  const { goal } = await ok(d, "goals.create", { ...goalInput(desk.id), zone: "UTC", quiet: { from: "22:00", to: "08:00" } });
  await until(d, () => reported(d) === 1);
  assert.ok(clock.t < goal.createdAt + 60_000 || goal.createdAt === undefined, "with the clock still at 23:00");

  // the owner may be rung at any hour, so only the goal's own hours can keep a question silent
  await ok(d, "notifications.rules.set", { workingHours: null });
  l.ask.decision = "lab9-email";
  const at = (await ok(d, "goals.get", { goalId: goal.id })).goal.nextCheckinAt;
  assert.equal(new Date(at).getUTCHours(), 3, "the check-in is due at 03:00, not in the morning");
  clock.t = at + 1_000;
  await tickUntil(d, () => reported(d) === 2);
  await until(d, () => levels(d).length > 0);
  assert.deepEqual(levels(d), ["digest"], "kept for the morning, without a sound");

  // by day the same question from the next check-in rings
  l.ask.decision = "lab9-by-day";
  clock.t = at + 8 * HOUR + 60_000;
  await tickUntil(d, () => reported(d) >= 3 && levels(d).length === 2);
  assert.deepEqual(levels(d), ["digest", "interrupt"]);
  const items = (await ok(d, "tasks.needs_you", {})).items;
  assert.ok(items.some((i) => i.task.title.includes("Email Lab 9 too?")), JSON.stringify(items.map((i) => i.task.title)));
});

test("an owner who writes in the goal's chat at night is awake: what the lead asks back rings at once", async (t) => {
  const day = new Date(clock.t);
  clock.t = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1, 23, 0);
  const l = lead();
  const d = await boot(seededDir(), l.open);
  const pumping = setInterval(() => void d.hooks?.pump?.(), 100);
  t.after(async () => {
    clearInterval(pumping);
    await d.stop();
  });
  await connect(d);
  const desk = await newAgent(d, "Dex");
  const { goal } = await ok(d, "goals.create", { ...goalInput(desk.id), zone: "UTC", quiet: { from: "22:00", to: "08:00" } });
  await until(d, () => reported(d) === 1);
  await ok(d, "notifications.rules.set", { workingHours: null });
  clock.t += 3 * HOUR; // 02:00, long after the goal was started
  const { threadId } = (await ok(d, "goals.get", { goalId: goal.id })).goal;
  l.ask.decision = "lab9-awake";
  await ok(d, "chat.post", { threadId, body: "Dex, how is it going?" });
  await until(d, () => levels(d).length > 0);
  assert.deepEqual(levels(d), ["interrupt"]);
});

test("a goal in a Space whose owner lives in California runs on California time", async (t) => {
  const l = lead();
  const d = await boot(seededDir(), l.open);
  t.after(() => d.stop());
  await connect(d);
  // the Space is read before the owner has a zone, as the app does on its way in
  await ok(d, "spaces.get", {});
  await ok(d, "settings.set", { key: "profile.timezone", value: "America/Los_Angeles" });
  const desk = await newAgent(d, "Dex");
  const { goal } = await ok(d, "goals.create", goalInput(desk.id));
  assert.equal(goal.zone, "America/Los_Angeles");
});
