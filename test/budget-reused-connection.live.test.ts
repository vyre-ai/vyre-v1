// One warm AI connection serves many chats (agent/src/pool/key.ts). The budget is the project's of the chat a step is written in, whichever chat opened the connection.
import assert from "node:assert/strict";
import test from "node:test";
import { modelled, ok, pumped } from "./support/model-space.ts";
import { as, join } from "./support/people.ts";

interface Turn {
  state: string;
  error?: { code?: string };
}

test("a project's budget stops its own chat on a connection another chat opened, and stops no other chat", { timeout: 110_000 }, () =>
  modelled(async (d, owner, lead, v) => {
    for (let i = 0; i < 14; i++) v.script.push({ text: "FINE" } as never);
    const turns = async (threadId: string): Promise<Turn[]> => ((await ok(d, owner.token, "engine.turns.list", { threadId })) as unknown as { turns: Turn[] }).turns;
    /** Posts, waits until this chat has `n` ended turns, and says how the newest ended and how often the model was asked with these words. */
    const say = async (threadId: string, body: string, n: number): Promise<{ how: string; asked: number }> => {
      await ok(d, owner.token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: lead }] });
      for (let i = 0; i < 150; i++) {
        await d.hooks?.pump?.();
        const t = await turns(threadId);
        if (t.length >= n && !t.some((x) => x.state === "queued" || x.state === "running")) return { how: t.map((x) => x.error?.code ?? x.state).sort().join(" "), asked: v.requests.filter((q) => q.includes(body)).length };
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error(`no answer in time: ${JSON.stringify(await turns(threadId))}`);
    };
    const chat = async (o: Record<string, unknown> = {}): Promise<string> => (await ok(d, owner.token, "chat.start", { kind: "chat", agentIds: [lead], ...o })).thread.threadId;

    const mine = await chat();
    assert.equal((await say(mine, "FIRSTWORD hello", 1)).how, "completed", "the private chat opens the connection");

    const made = await ok(d, owner.token, "projects.create", { type: "project", title: "Budgeted" });
    const projectId = made.project?.id ?? made.projectId ?? made.id;
    await ok(d, owner.token, "goals.create", { title: "Stay in budget", finish: { kind: "owner", line: "Done when I say" }, deadline: Date.now() + 4 * 86_400_000, leadAgentId: lead, projectId, budget: { spendMicros: 50_000 }, helpers: [], start: false, quiet: null, zone: "UTC" });
    const room = await chat({ scopeType: "project", scopeId: projectId });
    const refused = await say(room, "ROOMWORD go", 1);
    assert.equal(refused.asked, 0, "the project's work went to the model although its budget is too small");
    assert.equal(refused.how, "engine.goal_budget", "it says that the goal's budget is why");

    const after = await say(mine, "LASTWORD again", 2);
    assert.equal(after.how, "completed completed", "the project's budget does not stop the private chat");
    assert.ok(after.asked > 0);
  }));

test("a private chat never appears in a project's costs, neither its title nor its number, whoever opened the connection", { timeout: 110_000 }, () =>
  modelled(async (d, owner, lead, v) => {
    for (let i = 0; i < 14; i++) v.script.push({ text: "FINE" } as never);
    const me = as(d, owner.token);
    const good = async (who: typeof me, cap: string, input: Record<string, unknown> = {}) => {
      const r = await who(cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const ben = await join(d, me, "Member", "ben", "Ben");
    const made = await good(me, "projects.create", { type: "project", title: "Shared work" });
    const projectId = made.project?.id ?? made.projectId ?? made.id;
    await good(me, "projects.members.set", { projectId, principal: ben.id, role: "member" });
    const chat = async (o: Record<string, unknown>): Promise<string> => (await good(me, "chat.start", { kind: "chat", agentIds: [lead], ...o })).thread.threadId;
    /** Asks, waits for the end, and gives what the chat's turns have cost so far. */
    const say = async (threadId: string, body: string, n: number): Promise<number> => {
      await good(me, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: lead }] });
      for (let i = 0; i < 150; i++) {
        await d.hooks?.pump?.();
        const { turns } = (await good(me, "engine.turns.list", { threadId })) as { turns: { state: string; costMicros?: number }[] };
        if (turns.length >= n && turns.every((t) => t.state === "completed")) return turns.reduce((sum, t) => sum + (t.costMicros ?? 0), 0);
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error("no answer in time");
    };
    const room = await chat({ scopeType: "project", scopeId: projectId });
    await say(room, "ROOMWORD first", 1); // the project's chat opens the connection
    const mine = await chat({ title: "Secret salaries" });
    assert.ok((await say(mine, "PRIVATEWORD hello", 1)) > 0, "the private chat costs money");
    const cost = await say(room, "ROOMWORD second", 2);
    assert.ok(cost > 0);
    for (const [who, token] of [["the owner of the private chat", owner.token], ["somebody else in the project", ben.token]] as const) {
      const r = await good(as(d, token), "engine.spend.by_project", { projectId });
      assert.equal(r.totalMicros, cost, `${who} sees only what the project's own chat cost`);
      assert.ok(!JSON.stringify(r).includes("Secret salaries") && !JSON.stringify(r).includes(mine), `${who} sees nothing of the private chat`);
    }
  }));

test("work in the chat of a goal's task, and of a task under it, counts for the goal's budget; a task of no goal does not", { timeout: 110_000 }, () =>
  modelled(async (d, owner, lead, v) => {
    for (let i = 0; i < 14; i++) v.script.push({ text: "FINE" } as never);
    const good = (cap: string, input: Record<string, unknown>) => ok(d, owner.token, cap, input);
    const made = await good("projects.create", { type: "project", title: "Budgeted" });
    const projectId = made.project?.id ?? made.projectId ?? made.id;
    await good("goals.create", { title: "Stay in budget", finish: { kind: "owner", line: "Done when I say" }, deadline: Date.now() + 4 * 86_400_000, leadAgentId: lead, projectId, budget: { spendMicros: 50_000 }, helpers: [], start: true, quiet: null, zone: "UTC" });
    const root = await pumped(d, "the goal's own task", async () => (await good("tasks.list", { scope: "all" })).tasks.find((t) => t.title.includes("Stay in budget"))?.id ?? null);
    const task = async (title: string, parentTaskId?: string): Promise<string> => (await good("tasks.create", { title, kind: "work", assigned: { kind: "person", id: owner.id }, ...(parentTaskId ? { parentTaskId } : {}) })).task.id;
    const child = await task("Paint the fence", root);
    /** Asks in the task's own chat and says how the answer ended and whether the model was asked. */
    const say = async (taskId: string, body: string): Promise<{ how: string; asked: boolean }> => {
      const { threadId } = (await good("chat.start", { kind: "chat", agentIds: [lead], scopeType: "task", scopeId: taskId })).thread;
      await good("chat.post", { threadId, body, mentions: [{ kind: "agent", id: lead }] });
      return pumped(d, `the answer to ${body}`, async () => {
        const { turns } = (await good("engine.turns.list", { threadId })) as unknown as { turns: Turn[] };
        if (turns.length === 0 || turns.some((x) => x.state === "queued" || x.state === "running")) return null;
        return { how: turns.map((x) => x.error?.code ?? x.state).join(" "), asked: v.requests.some((q) => q.includes(body)) };
      });
    };
    assert.deepEqual(await say(await task("Buy milk"), "LOOSEWORD go"), { how: "completed", asked: true }, "a task of no goal is not stopped");
    assert.deepEqual(await say(child, "CHILDWORD go"), { how: "engine.goal_budget", asked: false }, "a task under the goal's task");
    assert.deepEqual(await say(await task("Buy paint", child), "DEEPWORD go"), { how: "engine.goal_budget", asked: false }, "a task two levels down");
  }));
