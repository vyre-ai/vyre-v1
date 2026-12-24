// An agent saves a routine in a chat set to Ask first: the person says yes once, and the routine and its clock both exist (guard apft9rbc: one yes covers the routine and its timer).
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type Hold = { capName: string; act: string; taskId?: string };
const holds = async (d: Daemon): Promise<Hold[]> =>
  ((await call(d, "gate.holds.list", { states: ["held"] })).data.holds as Hold[] | undefined) ?? [];
const routines = async (d: Daemon, agentId: string): Promise<Array<{ title: string; cron?: string; nextRunAt?: number }>> =>
  (await call(d, "agents.routines.list", { agentId })).data.routines;

async function askToSave(d: Daemon, agentId: string, key: string, cron = "0 9 * * 1", routineId?: string): Promise<Hold> {
  const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `${key}-start` })).data.thread.threadId as string;
  await call(d, "threads.set_mode", { threadId, mode: "ask" });
  const input = { agentId, routineId, title: "Morning numbers", cron, tz: "America/New_York", prompt: "Send the numbers.", idempotencyKey: key };
  await call(d, "chat.post", { threadId, body: `TOOL agents_routine_save ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: `${key}-post` });
  return waitFor(async () => {
    await d.hooks?.pump?.();
    return (await holds(d)).find((h) => h.capName === "agents.routine.save") ?? null;
  });
}

test("one yes saves the routine and sets its clock; before the yes there is neither", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const agent = await newAgent(d, "Keeper");
    const held = await askToSave(d, agent.id, "yes1");
    assert.deepEqual(await routines(d, agent.id), [], "nothing before the yes");
    const asked = (await call(d, "tasks.get", { taskId: held.taskId })).data.task.title as string;
    assert.match(asked, /^Keeper wants to save a routine that runs every Monday at 9 am Eastern Time \(next: Mon .* 9:00, Mon .* 9:00, Mon .* 9:00 Eastern Time\): Morning numbers$/);
    const decided = await call(d, "tasks.act", { taskId: held.taskId, action: "approve" });
    assert.equal(decided.status, 200, JSON.stringify(decided.data));
    const saved = await waitFor(async () => {
      await d.hooks?.pump?.();
      const rows = await routines(d, agent.id);
      return rows.length ? rows : null;
    }).catch(async (e) => {
      throw new Error(`${String(e)} holds=${JSON.stringify(await holds(d))}`);
    });
    assert.equal(saved[0]!.cron, "0 9 * * 1");
    assert.ok(saved[0]!.nextRunAt, "its clock is set");
    assert.deepEqual(await holds(d), [], "no second question");
  } finally {
    await d.stop();
  }
});

test("a no leaves neither routine nor clock, and a later change of time is asked about again and moves the clock on one yes", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const agent = await newAgent(d, "Keeper");
    const refused = await askToSave(d, agent.id, "no1");
    const no = await call(d, "tasks.act", { taskId: refused.taskId, action: "reject", note: "Not now." });
    assert.equal(no.status, 200, JSON.stringify(no.data));
    await d.hooks?.pump?.();
    assert.deepEqual(await routines(d, agent.id), []);
    assert.deepEqual(await holds(d), []);

    const first = await askToSave(d, agent.id, "yes2");
    assert.equal((await call(d, "tasks.act", { taskId: first.taskId, action: "approve" })).status, 200);
    const made = await waitFor(async () => {
      await d.hooks?.pump?.();
      const rows = await routines(d, agent.id);
      return rows[0]?.nextRunAt ? rows[0] : null;
    });

    const change = await askToSave(d, agent.id, "move1", "0 9 * * 2", (made as { routineId?: string }).routineId);
    assert.equal((await routines(d, agent.id))[0]!.cron, "0 9 * * 1", "unchanged until the yes");
    const yes = await call(d, "tasks.act", { taskId: change.taskId, action: "approve" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    const moved = await waitFor(async () => {
      await d.hooks?.pump?.();
      const rows = await routines(d, agent.id);
      return rows[0]?.cron === "0 9 * * 2" ? rows[0] : null;
    });
    assert.notEqual(moved.nextRunAt, made.nextRunAt, "the clock moved with it");
    assert.deepEqual(await holds(d), [], "no second question");
  } finally {
    await d.stop();
  }
});

test("one yes covers a routine for another agent, and the question names that agent", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const asker = await newAgent(d, "Ada");
    const other = await newAgent(d, "Keeper");
    const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [asker.id], idempotencyKey: "o-start" })).data.thread.threadId as string;
    await call(d, "threads.set_mode", { threadId, mode: "ask" });
    const input = { agentId: other.id, title: "Morning numbers", cron: "0 9 * * 1", tz: "America/New_York", prompt: "Send the numbers.", idempotencyKey: "o1" };
    await call(d, "chat.post", { threadId, body: `TOOL agents_routine_save ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: asker.id }], idempotencyKey: "o-post" });
    const held = await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await holds(d)).find((h) => h.capName === "agents.routine.save") ?? null;
    });
    const asked = (await call(d, "tasks.get", { taskId: held.taskId })).data.task.title as string;
    assert.match(asked, /^Ada wants to save a routine for Keeper that runs every Monday/);
    assert.equal((await call(d, "tasks.act", { taskId: held.taskId, action: "approve" })).status, 200);
    const made = await waitFor(async () => {
      await d.hooks?.pump?.();
      const rows = await routines(d, other.id);
      return rows[0]?.nextRunAt ? rows[0] : null;
    });
    assert.equal(made.cron, "0 9 * * 1");
    assert.deepEqual(await holds(d), [], "no second question");
  } finally {
    await d.stop();
  }
});

test("a schedule that does not say whose clock it is on is refused before anyone is asked", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const agent = await newAgent(d, "Keeper");
    const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: "z-start" })).data.thread.threadId as string;
    await call(d, "threads.set_mode", { threadId, mode: "ask" });
    const input = { agentId: agent.id, title: "Morning numbers", cron: "0 9 * * 1", prompt: "Send the numbers.", idempotencyKey: "z1" };
    await call(d, "chat.post", { threadId, body: `TOOL agents_routine_save ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: "z-post" });
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return JSON.stringify((await call(d, "chat.messages.list", { threadId })).data).includes("which time zone the hour is in") || null;
    });
    assert.deepEqual(await holds(d), [], "nobody was asked");
    assert.deepEqual(await routines(d, agent.id), []);
  } finally {
    await d.stop();
  }
});

test("a schedule that can never run is refused before anyone is asked", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const agent = await newAgent(d, "Keeper");
    const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: "n-start" })).data.thread.threadId as string;
    await call(d, "threads.set_mode", { threadId, mode: "ask" });
    const input = { agentId: agent.id, title: "Never", cron: "0 9 31 2 *", tz: "UTC", prompt: "Send the numbers.", idempotencyKey: "n1" };
    await call(d, "chat.post", { threadId, body: `TOOL agents_routine_save ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: "n-post" });
    const said = await waitFor(async () => {
      await d.hooks?.pump?.();
      const msgs = JSON.stringify((await call(d, "chat.messages.list", { threadId })).data);
      return msgs.includes("never comes round") ? msgs : null;
    });
    assert.ok(said);
    assert.deepEqual(await holds(d), [], "nobody was asked");
    assert.deepEqual(await routines(d, agent.id), []);
  } finally {
    await d.stop();
  }
});

test("saving a routine checks its clock itself, also when no question came first", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const agent = await newAgent(d, "Keeper");
    const res = await call(d, "agents.routine.save", { agentId: agent.id, title: "Never", cron: "0 9 31 2 *", prompt: "Send the numbers.", idempotencyKey: "direct1" });
    assert.equal(res.status, 422, JSON.stringify(res.data));
    assert.match(JSON.stringify(res.data), /never comes round/);
    assert.deepEqual(await routines(d, agent.id), []);
  } finally {
    await d.stop();
  }
});

test("the question names the channel a routine posts in, and never an invite-only one", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const agent = await newAgent(d, "Keeper");
    for (const [name, visibility, said] of [["open-news", "public", /and posts in #open-news \(next:/], ["pay-talk", "invite", /and posts in a private chat \(next:/]] as const) {
      const made = await call(d, "channels.create", { name, visibility, idempotencyKey: `${name}-new` });
      assert.equal(made.status, 200, JSON.stringify(made.data));
      const channelId = (made.data.channel?.channelId ?? made.data.channelId) as string;
      assert.equal((await call(d, "channels.agents.add", { channelId, agentId: agent.id, idempotencyKey: `${name}-in` })).status, 200);
      const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: `${name}-start` })).data.thread.threadId as string;
      await call(d, "threads.set_mode", { threadId, mode: "ask" });
      const input = { agentId: agent.id, title: name, cron: "0 9 * * 1", tz: "Asia/Bangkok", prompt: "Send the numbers.", channelId, idempotencyKey: `${name}-r` };
      await call(d, "chat.post", { threadId, body: `TOOL agents_routine_save ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: `${name}-post` });
      const held = await waitFor(async () => {
        await d.hooks?.pump?.();
        return (await holds(d)).find((h) => h.capName === "agents.routine.save") ?? null;
      });
      const asked = (await call(d, "tasks.get", { taskId: held.taskId })).data.task.title as string;
      assert.match(asked, said);
      if (visibility === "invite") assert.doesNotMatch(asked.replace(/: pay-talk$/, ""), /pay-talk/);
      assert.equal((await call(d, "tasks.act", { taskId: held.taskId, action: "reject", note: "No." })).status, 200);
    }
  } finally {
    await d.stop();
  }
});
