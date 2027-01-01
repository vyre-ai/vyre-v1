// A step names what the agent is working on, and the line that says it is stuck shows those words to the chat's people. After the agent read something closed in a chat,
// keeping steps goes through the door's check for closed words: a chat that never asks refuses it, a chat that may ask holds it for its person with a warning first,
// and the same step works in a room where the agent read nothing closed.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { bodies, chat, key, letIn, order, turn, world } from "./support/words-world.ts";
import type { Call, World } from "./support/words-world.ts";

const REFUSED = /not_open_to_everyone|permission\.never_ask/;
const readClosed = (w: World): Call => ["tasks_get", { taskId: w.closed }];
const keep = (threadId: string, text: string): Call => ["steps_keep", { threadId, steps: [{ text, state: "open" }] }];
const rows = (w: World, threadId: string): string[] =>
  (w.d.db!.all("SELECT steps FROM engine_keep WHERE thread_id = ?", threadId) as Array<{ steps: string }>).map((r) => r.steps);
const holds = async (w: World): Promise<string[]> =>
  (await ok(w.d, w.owner.token, "gate.holds.list", { states: ["held"] })).holds.map((h) => h.taskId);
const spoke = async (w: World, threadId: string): Promise<string> => (await bodies(w, w.noah.token, threadId)).join("\n");
/** The calls of one order, and what its last tool call gave back, as the agent saw it. */
async function called(w: World, threadId: string, ...calls: Call[]): Promise<string> {
  const id = await order(w, threadId, ...calls);
  return pumped(w.d, `the result of order ${id}`, async () => w.gave.get(id) ?? null);
}

test("a chat that never asks refuses steps with closed words, and nobody there reads them", { timeout: 100_000 }, () =>
  world(async (w) => {
    const room = await chat(w);
    assert.match(await turn(w, room, readClosed(w)), /310k/, "the owner is alone and reads her own task");
    await letIn(w, room);
    assert.match(await called(w, room, keep(room, "Walk away at 310k")), REFUSED);
    assert.deepEqual(rows(w, room), [], "nothing is kept");
    assert.deepEqual(await holds(w), [], "a chat that never asks leaves no question on the list");
    assert.doesNotMatch(await spoke(w, room), /310k/, "Noah reads nothing with the closed words");
    const clean = await chat(w, true);
    assert.doesNotMatch(await called(w, clean, keep(clean, "Bring the plans")), /error|"open":0/);
    assert.match(rows(w, clean).join("\n"), /Bring the plans/, "the same room keeps a step when the agent read nothing closed");
  }),
);

test("a chat that may ask shows its person a warning first, keeps nothing until her yes, then keeps the step", { timeout: 100_000 }, () =>
  world(async (w) => {
    const room = await chat(w);
    assert.match(await turn(w, room, readClosed(w)), /310k/);
    await letIn(w, room);
    await ok(w.d, w.owner.token, "threads.set_mode", { threadId: room, mode: "ask" });
    const before = new Set(await holds(w));
    await order(w, room, keep(room, "Walk away at 310k"));
    const taskId = await pumped(w.d, "the question about the steps", async () => (await holds(w)).find((t) => !before.has(t)) ?? null);
    const { task } = await ok(w.d, w.owner.token, "tasks.get", { taskId });
    const card = JSON.stringify(task);
    assert.match(card, /read something private/, "the question warns what it may show others");
    assert.notEqual((await as(w.d, w.noah.token)("tasks.get", { taskId })).status, 200, "Noah does not see the question or the words on it");
    assert.deepEqual(rows(w, room), [], "nothing is kept before her yes");
    assert.doesNotMatch(await spoke(w, room), /310k/, "Noah reads nothing while the question waits");
    const yes = await as(w.d, w.owner.token)("tasks.act", { taskId, action: "approve", digest: task.digest, ...key() } as never);
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    await pumped(w.d, "the step kept after her yes", async () => (rows(w, room).some((s) => s.includes("Walk away at 310k")) ? true : null));
  }),
);

test("a chat only its owner reads keeps the step with no question, asking or not", { timeout: 100_000 }, () =>
  world(async (w) => {
    for (const mode of ["ask", "never"]) {
      const mine = await chat(w);
      await ok(w.d, w.owner.token, "threads.set_mode", { threadId: mine, mode });
      assert.match(await turn(w, mine, readClosed(w)), /310k/);
      const before = await holds(w);
      assert.doesNotMatch(await called(w, mine, keep(mine, "Walk away at 310k")), REFUSED);
      assert.match(rows(w, mine).join("\n"), /Walk away at 310k/, `${mode}: the step is kept`);
      assert.deepEqual(await holds(w), before, `${mode}: no question`);
      await letIn(w, mine);
      await pumped(w.d, "the list dropped when somebody joins", async () => (rows(w, mine).length === 0 ? true : null));
    }
  }),
);

test("a chat somebody else was once in keeps the question after they are gone", { timeout: 100_000 }, () =>
  world(async (w) => {
    const room = await chat(w, true);
    await ok(w.d, w.owner.token, "threads.members.remove", { threadId: room, personId: w.noah.id });
    await ok(w.d, w.owner.token, "threads.set_mode", { threadId: room, mode: "ask" });
    assert.match(await turn(w, room, readClosed(w)), /310k/);
    const before = new Set(await holds(w));
    await order(w, room, keep(room, "Walk away at 310k"));
    await pumped(w.d, "the question about the steps", async () => (await holds(w)).find((t) => !before.has(t)) ?? null);
    assert.deepEqual(rows(w, room), []);
  }),
);
