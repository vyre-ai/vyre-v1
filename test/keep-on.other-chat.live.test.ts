// On a booted server: an agent that works for a person in two chats at once can not leave an open step of one in the other, where it could be read by people who may not open the first.
import test from "node:test";
import assert from "node:assert/strict";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { HELD, chat, nextOrder, turn, world } from "./carried-words-kit.ts";
import type { Call, World } from "./carried-words-kit.ts";

const rows = (w: World, sql: string, ...a: unknown[]): Record<string, unknown>[] => w.d.db!.all(sql, ...(a as never[])) as Record<string, unknown>[];
const keep = (threadId: string, text: string): Call => ["steps_keep", { threadId, steps: [{ text, state: "open" }] }];
const lists = (w: World, t: string): number => rows(w, "SELECT 1 FROM engine_keep WHERE thread_id = ?", t).length;

test("a step is kept in the chat the agent works in and refused for any other, also while it works there too", { timeout: 200_000 }, () =>
  world(async (w) => {
    const mine = await chat(w);
    const room = await chat(w, true);
    // the agent is at work in the shared chat for the same person, for as long as this test needs it there
    const atWork = (): boolean => rows(w, "SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND state = 'running'", room).length > 0;
    const id = nextOrder();
    w.orders.set(id, [HELD]);
    await ok(w.d, w.owner.token, "chat.post", { threadId: room, body: `Order ${id} please`, mentions: [{ kind: "agent", id: w.agent }] });
    await pumped(w.d, "the turn in the shared chat", async () => (atWork() ? true : null));
    await turn(w, mine, keep(room, "Pay Mia 4000"));
    assert.ok(atWork(), "it was at work in the shared chat all the while");
    assert.equal(lists(w, room), 0, "nothing was kept in the shared chat");
    await turn(w, mine, keep(mine, "Pay Mia 4000"));
    assert.equal(lists(w, mine), 1, "in its own chat it keeps the list");
    await ok(w.d, w.owner.token, "engine.stop", { threadId: room });
    for (let i = 0; i < 12; i++) {
      await w.d.hooks!.pump();
      await w.d.hooks!.runPeriodic("engine.keep_on");
    }
    await pumped(w.d, "the shared chat settles", async () =>
      rows(w, "SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND state IN ('queued', 'running', 'stopping')", room).length === 0 ? true : null,
    );
    await w.d.hooks!.runPeriodic("engine.keep_on");
    const seen = JSON.stringify((await as(w.d, w.noah.token)("chat.messages.list", { threadId: room } as never)).data);
    assert.ok(seen.includes(id), "the other person can open the shared chat");
    assert.ok(!seen.includes("Pay Mia 4000"));
  }));
