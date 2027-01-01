// A helper starts helpers of its own, one level. The chat at the top hears of the first helper only when its own helper is done, sees it working until then, and Stop all reaches both.
import assert from "node:assert/strict";
import test from "node:test";
import { HELD, chat, turn, world, type World } from "./carried-words-kit.ts";
import { ok, pumped } from "./support/model-space.ts";

interface Row { threadId: string; title: string; state: string; step?: string }
const rows = async (w: World, threadId: string): Promise<Row[]> => ((await ok(w.d, w.owner.token, "engine.helpers.status" as never, { threadId } as never)) as unknown as { helpers: Row[] }).helpers;
const msgs = async (w: World, threadId: string): Promise<Array<{ body?: string; blocks?: Array<{ type?: string; data?: Record<string, unknown> }> }>> =>
  ((await ok(w.d, w.owner.token, "chat.messages.list", { threadId })) as unknown as { messages: Array<{ body?: string }> }).messages;
const reports = async (w: World, threadId: string): Promise<string[]> =>
  (await msgs(w, threadId)).flatMap((m) => m.blocks ?? []).filter((b) => b.type === "helper" && b.data?.["status"] === "done").map((b) => String(b.data?.["title"]));
const start = (title: string, order: number): [string, Record<string, unknown>] => ["sub_task_model", { threadId: "$ME", title, instruction: `Order ${order} please` }];

test("a helper starts its own helper, which starts no further, and both report upward", { timeout: 180_000 }, async () => {
  await world(async (w) => {
    const t = await chat(w);
    w.orders.set("902", [start("Grand", 903)]);
    w.orders.set("903", [start("Too deep", 904)]);
    await turn(w, t, start("Child", 902));
    await pumped(w.d, "the first helper reports", async () => ((await reports(w, t)).includes("Child") ? true : null));
    const child = (await rows(w, t)).find((r) => r.title === "Child")!;
    assert.equal(child.state, "done");
    const grand = (await rows(w, child.threadId)).find((r) => r.title === "Grand");
    assert.ok(grand, "the helper has a helper of its own");
    // the stand-in model repeats its order each time a report wakes it, so there may be more than one "Grand", until the budget of turns stops it
    const told = await reports(w, child.threadId);
    assert.ok(told.length >= 1 && told.every((x) => x === "Grand"), "which reported to it");
    assert.match((await msgs(w, child.threadId)).map((m) => m.body ?? "").join("\n"), /turns since a person wrote|TOOL RESULT/);
    // the chat at the top repeats its order too when a report wakes it: each "Child" it started reports once, never twice
    const from = (await msgs(w, t)).flatMap((m) => m.blocks ?? []).filter((b) => b.type === "helper" && b.data?.["status"] === "done").map((b) => String(b.data?.["threadId"]));
    assert.ok(from.length >= 1 && new Set(from).size === from.length, "each first helper reports upward once");
    assert.match((await msgs(w, grand.threadId)).map((m) => m.body ?? "").join("\n"), /cannot start a helper of its own/);
    assert.equal((await rows(w, grand.threadId)).length, 0);
  });
});

test("a helper is working while its own helper works, reports nothing yet, and Stop all stops both", { timeout: 180_000 }, async () => {
  await world(async (w) => {
    const t = await chat(w);
    w.orders.set("912", [start("Grand", 913)]);
    w.orders.set("913", [HELD]);
    await turn(w, t, start("Child", 912));
    const child = await pumped(w.d, "the grandchild is at work", async () => {
      const c = (await rows(w, t)).find((r) => r.title === "Child");
      if (!c || c.step !== "Waiting for its own helpers") return null;
      return (await msgs(w, c.threadId)).some((m) => (m.body ?? "").startsWith("TOOL RESULT")) ? c : null;
    });
    assert.equal(child.state, "working");
    assert.deepEqual(await reports(w, t), [], "nothing is reported while its helper works");
    await ok(w.d, w.owner.token, "engine.helpers.stop_all" as never, { threadId: t } as never);
    await pumped(w.d, "both stop", async () => ((await rows(w, child.threadId))[0]?.state === "stopped" && (await rows(w, t))[0]?.state !== "working" ? true : null));
  });
});

test("a person writing starts the count again, so a helper can start its own round after round", { timeout: 300_000 }, async () => {
  await world(async (w) => {
    await ok(w.d, w.owner.token, "settings.set_space", { key: "engine.agent_hops", value: 4 });
    const t = await chat(w);
    for (let i = 0; i < 5; i++) {
      w.orders.set(String(920 + i), [start(`Grand ${i}`, 930 + i)]);
      w.orders.set(String(930 + i), [HELD]);
      await turn(w, t, start(`Child ${i}`, 920 + i));
      await pumped(w.d, `round ${i}: the helper has a helper`, async () => {
        const c = (await rows(w, t)).find((r) => r.title === `Child ${i}`);
        return c && (await rows(w, c.threadId)).length ? true : null;
      });
      await ok(w.d, w.owner.token, "engine.helpers.stop_all" as never, { threadId: t } as never);
      await pumped(w.d, `round ${i}: all stop`, async () => ((await rows(w, t)).every((r) => r.state !== "working") ? true : null));
    }
  });
});

test("an agent's notes to its helper do not restart the count of agent turns", { timeout: 300_000 }, async () => {
  await world(async (w) => {
    await ok(w.d, w.owner.token, "settings.set_space", { key: "engine.agent_hops", value: 2 });
    const t = await chat(w);
    w.orders.set("700", [HELD]);
    await turn(w, t, start("H", 700));
    const h = await pumped(w.d, "H", async () => (await rows(w, t)).find((r) => r.title === "H") ?? null);
    // the turn ends when the agent has made every call, so what it was going to start is started
    await turn(w, t, ...Array.from({ length: 6 }, (_, i): [string, Record<string, unknown>][] => [start(`X${i}`, 700), ["chat_helper_steer", { threadId: h.threadId, body: "go" }]]).flat());
    assert.ok((await msgs(w, h.threadId)).some((m) => m.body === "go"), "the note reached the helper");
    const started = (await rows(w, t)).filter((r) => r.title.startsWith("X")).length;
    assert.ok(started <= 1, `limit 2 and one message from a person, yet ${started} more helpers started`);
  });
});
