// Two chats with one agent ask for the same invitation. On a running Vyre; the model is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, pumped } from "./support/model-space.ts";
import { ANN, LINK, holds, invited, answered, ended, ask, cardOf, rowsOf } from "./support/invite-ask.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const states = (d: Daemon, threadId: string): string[] =>
  rowsOf(d, "SELECT state FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", threadId).map((r) => String(r["state"]));
const same = { ...ANN, idempotencyKey: "same-key-1" };

for (const press of ["approve", "reject"] as const)
  test(`one card, two chats, ${press}: the second goes on at once, the first after the press, and asking again in the second says how it went`, { timeout: 300_000 }, async () =>
    modelled(async (d, owner, lead, model) => {
      const one = await ask(d, owner, lead, model, same);
      const [card] = await cardOf(d, owner, model);
      await pumped(d, "the first chat to wait", async () => (states(d, one).at(-1) === "waiting" ? true : null));
      model.script.splice(0); // the first chat's last words: they come after the press
      const two = await ask(d, owner, lead, model, same);
      await ended(d, two);
      assert.equal(states(d, two).at(-1), "completed");
      assert.match(answered(model.requests), /asked_elsewhere/);
      assert.equal(states(d, one).at(-1), "waiting", "the first chat keeps its place");
      assert.equal((await holds(d, owner)).length, 1, "one card");
      assert.equal((await invited(d, owner)).length, 0);

      model.script.push({ text: "Done what I could." });
      await ok(d, owner.token, "tasks.act", { taskId: card!.taskId, action: press, ...(press === "reject" ? { note: "Not now." } : {}) });
      await ended(d, one);
      assert.deepEqual(states(d, one).at(-1), "completed", "the first chat goes on after the press");
      assert.equal((await invited(d, owner)).length, press === "approve" ? 1 : 0);

      model.script.push({ tool: { name: "tool_search", args: { query: "invite somebody to vyre" } } }, { tool: { name: "members_invites_create", args: same } }, { text: "Done what I could." });
      await ok(d, owner.token, "chat.post", { threadId: two, body: "and now?", mentions: [{ kind: "agent", id: lead }] });
      await pumped(d, "the second chat to go on", async () => (model.script.length === 0 ? true : null));
      await ended(d, two);
      assert.match(answered(model.requests), press === "approve" ? /allowed this already/ : /closed without a yes/);
      assert.deepEqual(await holds(d, owner), [], "no new card");
      assert.equal((await invited(d, owner)).length, press === "approve" ? 1 : 0);
      assert.doesNotMatch(model.requests.join("\n"), LINK);
    }),
  );

test("the same invitation under another name in the second chat: each chat has its own card, and both go on", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    const one = await ask(d, owner, lead, model, same);
    const [card] = await cardOf(d, owner, model);
    await pumped(d, "the first chat to wait", async () => (states(d, one).at(-1) === "waiting" ? true : null));
    model.script.splice(0);
    const two = await ask(d, owner, lead, model, { ...ANN, idempotencyKey: "other-key" });
    await pumped(d, "the second chat to wait", async () => (states(d, two).at(-1) === "waiting" ? true : null));
    const cards = await holds(d, owner);
    assert.equal(cards.length, 2);
    model.script.push({ text: "Done what I could." });
    await ok(d, owner.token, "tasks.act", { taskId: card!.taskId, action: "approve" });
    await ended(d, one);
    await ok(d, owner.token, "tasks.act", { taskId: cards.find((c) => c.taskId !== card!.taskId)!.taskId, action: "reject", note: "Once is enough." });
    await ended(d, two);
    assert.equal(states(d, one).at(-1), "completed");
    assert.equal(states(d, two).at(-1), "completed");
    assert.deepEqual(await holds(d, owner), []);
    assert.equal((await invited(d, owner)).length, 1);
  }),
);

test("the first chat is stopped while the card is open, and the second asks again: its agent hears that the question is closed, and nobody is invited", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    const one = await ask(d, owner, lead, model, same);
    await cardOf(d, owner, model);
    await pumped(d, "the first chat to wait", async () => (states(d, one).at(-1) === "waiting" ? true : null));
    model.script.splice(0);
    const two = await ask(d, owner, lead, model, same);
    await ended(d, two);
    await ok(d, owner.token, "engine.stop", { threadId: one, agentId: lead });
    await pumped(d, "the card to go back", async () => ((await holds(d, owner)).length === 0 ? true : null));
    model.script.push({ tool: { name: "members_invites_create", args: same } }, { text: "Done what I could." });
    await ok(d, owner.token, "chat.post", { threadId: two, body: "and now?", mentions: [{ kind: "agent", id: lead }] });
    await pumped(d, "the second chat to go on", async () => (model.script.length === 0 ? true : null));
    await ended(d, two);
    assert.doesNotMatch(answered(model.requests), /allowed this already/);
    assert.match(answered(model.requests), /closed without a yes: a person said no, or it was taken back/);
    assert.equal((await invited(d, owner)).length, 0);
  }),
);

test("a chat is stopped while its card is open, and the same thing is asked anew: there is a card a person can answer", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead, model) => {
    const one = await ask(d, owner, lead, model, same);
    const [first] = await cardOf(d, owner, model);
    const task = async (taskId: string): Promise<string> => ((await ok(d, owner.token, "tasks.get", { taskId })) as { task: { state: string } }).task.state;
    await pumped(d, "the first chat to wait", async () => (states(d, one).at(-1) === "waiting" ? true : null));
    model.script.splice(0);
    await ok(d, owner.token, "engine.stop", { threadId: one, agentId: lead });
    await pumped(d, "the card's task to close", async () => (["canceled", "done"].includes(await task(first!.taskId)) ? true : null));
    const two = await ask(d, owner, lead, model, { ...ANN, idempotencyKey: "asked-anew-after-stop" });
    await pumped(d, "the new request to wait or end", async () => (["waiting", "completed", "failed"].includes(states(d, two).at(-1) ?? "") ? true : null));
    const cards = await holds(d, owner);
    const seen = await Promise.all(cards.map(async (c) => ({ old: c.taskId === first!.taskId, task: await task(c.taskId) })));
    assert.ok(seen.some((c) => !c.old && !["canceled", "done"].includes(c.task)), "a card a person can answer");
  }),
);
