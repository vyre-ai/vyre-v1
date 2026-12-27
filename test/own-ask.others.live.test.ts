// An agent asks for a yes in a chat with more people. Only the person who asked gets the card: not a member, not an admin, and nobody else can say yes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { as, join, type Caller } from "./support/people.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { maps } from "../ui/src/v2/room/live.ts";
import type { ThreadView } from "../ui/src/v2/room/queries.ts";

const WORDS = "zebra-lantern closes on Friday";

test("what an agent asked in a shared chat is a card for the asker, and nothing for the others in it", { timeout: 180_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  const owner = as(d, d.token);
  const agent = await newAgent(d, "Starry");
  const people = [await join(d, owner, "Member", "ben", "Ben Cole"), await join(d, owner, "Admin", "cara", "Cara Diaz")];
  const started = await owner("chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: "others-start" });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  // a post asks nobody since 26 Dec 2026 (agents post without a card): a task for a colleague, in a chat that asks first, still does
  const dana = await join(d, owner, "Member", "dana", "Dana Reyes");
  assert.equal((await owner("threads.set_mode", { threadId: started.data.thread.threadId, mode: "ask" })).status, 200);
  const body = `TOOL tasks_create ${JSON.stringify({ title: WORDS, assigned: { kind: "person", id: dana.id } })}`;
  const posted = await owner("chat.post", { threadId: started.data.thread.threadId, body, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: "others-post" });
  assert.equal(posted.status, 200, JSON.stringify(posted.data));
  type Item = { task: { id: string; askThreadId?: string } };
  const mine = await waitFor(async () => {
    await d.hooks?.pump?.();
    return ((await owner("tasks.needs_you")).data.items as Item[]).find((i) => i.task.askThreadId) ?? null;
  }, 40_000, () => hostLog(d));
  const threadId = mine.task.askThreadId!;
  const taskId = mine.task.id;
  const task = (await owner("tasks.get", { taskId })).data.task;

  const cards = async (who: Caller): Promise<string[]> => {
    const ok = async (cap: string, input: unknown): Promise<unknown> => {
      const r = await who(cap, input as Record<string, unknown>);
      if (r.status !== 200) throw new Error(`${cap} ${r.status}`);
      return r.data;
    };
    const view = (await createLiveProvider({ call: ok } as never, maps, createTestClock()).get("room.thread", { thread: threadId })) as ThreadView;
    return view.messages.flatMap((m) => (m.k === "ask" && m.task ? [m.task] : []));
  };
  assert.deepEqual(await cards(owner), [taskId], "the asker has the card");

  for (const p of people) {
    const who = as(d, p.token);
    assert.equal((await who("threads.get", { threadId })).status === 200, false, "not in the chat yet");
    assert.deepEqual((await who("tasks.needs_you", { askedIn: threadId })).data, { items: [], total: 0 });
    const added = await owner("threads.members.add", { threadId, personId: p.id });
    assert.equal(added.status, 200, JSON.stringify(added.data));
    assert.equal((await who("threads.get", { threadId })).status, 200, "in the chat now");
    assert.deepEqual(await cards(who), [], "no card");
    // an admin may see that it waits, never what it says; following it changes nothing
    const follows = await who("tasks.followers.add", { taskId, follower: p.id });
    t.diagnostic(`${p.id} follows ${follows.status}`);
    const leaks: string[] = [];
    for (const [cap, input] of [
      ["tasks.needs_you", { askedIn: threadId }],
      ["tasks.needs_you", {}],
      ["tasks.get", { taskId }],
      ["tasks.list", { scope: "all" }],
      ["tasks.list", { scope: "following" }],
      ["tasks.history", { taskId }],
      ["tasks.changes", { since: 0 }],
      ["tasks.index", { scope: "everyone" }],
      ["tasks.index", { scope: "everyone", q: "zebra-lantern" }],
      ["search.query", { q: "zebra-lantern" }],
      ["events.list", { limit: 200 }],
      ["home.activity", {}],
      ["notifications.list", {}],
      ["gate.holds.get", { holdId: task.source.id }],
      ["gate.holds.list", {}],
      ["chat.messages.list", { threadId }],
      ["chat.messages.list", { threadId: task.threadId }],
    ] as const) {
      const r = await who(cap, input);
      const said = JSON.stringify(r.data);
      t.diagnostic(`${p.id} ${cap} ${JSON.stringify(input)} ${r.status}`);
      const at = said.indexOf(WORDS);
      if (at >= 0) leaks.push(`${cap} ${JSON.stringify(input)}: ${said.slice(Math.max(0, at - 160), at + 60)}`);
      if (cap === "tasks.index" && "q" in input && said.includes(taskId)) leaks.push("tasks.index finds it by its words");
      if (cap === "search.query" && said.includes(taskId)) leaks.push("search.query finds it by its words");
    }
    assert.deepEqual(leaks, [], "gives the words away");
    const thread = await who("threads.get", { threadId: task.threadId });
    // an admin can open the request's own chat: its title says nothing of what is asked
    if (thread.status === 200) assert.equal(thread.data.thread.title, "A request that waits for a yes");
    assert.notEqual((await who("tasks.assign", { taskId, slot: "approver", to: { kind: "person", id: p.id } })).status, 200, "and can not take it over");
    assert.equal((await who("tasks.get", { taskId })).status, 404, "nor an admin sees that it is there");
    assert.notEqual((await who("tasks.act", { taskId, action: "approve" })).status, 200, "and can not say yes");
  }
  assert.deepEqual(await cards(owner), [taskId], "it still waits for the asker");
  assert.ok(JSON.stringify((await owner("tasks.get", { taskId })).data).includes(WORDS), "who was asked still reads it");
});
