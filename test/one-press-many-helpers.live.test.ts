// One press, many helpers, on a booted daemon with only the model scripted: an agent asks for a swarm and cannot start it; the person's one press does, in waves, past the chat's turn limit, and the lead is woken once at the end.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, makeAgent, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";

test("the agent asks, cannot press Start itself, and one press by the person runs the whole list", async () => {
  const items = Array.from({ length: 12 }, (_, i) => `file-${i + 10}.txt`);
  const parts: string[] = [];
  const reports: string[] = [];
  let lead = "";
  let chat = "";
  let asked = "";
  let pressed = "";
  let running = 0;
  let most = 0;
  const model = scriptedModel(async function* (input, run) {
    const body = String(input.trigger?.body ?? "");
    if (input.threadId !== chat) {
      most = Math.max(most, ++running);
      parts.push(body);
      await new Promise((r) => setImmediate(r));
      running--;
      yield { type: "text", text: `counted ${items.filter((i) => body.includes(i)).join(" ")}` };
    } else if (body.includes("GO")) {
      yield* run("tool_search", { query: "start a swarm" });
      const made = yield* run("start_swarm", { threadId: chat, title: "Count lines", instruction: "Count the lines", items, perHelper: 1, atOnce: 3 });
      asked = JSON.stringify(made.content);
      const taskId = /tsk_[a-z0-9]+/i.exec(asked)?.[0] ?? "";
      yield* run("tool_search", { query: "tasks act answer" });
      pressed = JSON.stringify(yield* run("tasks_act", { taskId, action: "answer" }));
      yield { type: "text", text: "Asked." };
    } else {
      reports.push(JSON.stringify(input));
      yield { type: "text", text: "Read." };
    }
  });
  const d = await boot(seededDir(), model);
  try {
    await connect(d);
    lead = await makeAgent(d, "Lead");
    chat = await startChat(d, lead, "sw");
    await ok(d, "threads.set_mode", { threadId: chat, mode: "auto", idempotencyKey: "sw-auto" });
    await ok(d, "chat.post", { threadId: chat, body: "GO", mentions: [{ kind: "agent", id: lead }], idempotencyKey: "sw-go" });

    const state = async () => (await ok(d, "engine.swarm.get", { threadId: chat })).swarms[0];
    await waitFor(async () => (pressed ? true : null), 40_000);
    assert.match(asked, /tsk_/, asked);
    assert.match(pressed, /limit_card/, pressed);
    assert.equal((await state()).state, "asked");
    assert.equal(parts.length, 0, "no helper before the press");
    // nor can the agent's own start call pass itself off as a swarm's helper
    const claim = await call(d, "engine.swarm.claim", { threadId: chat, title: "Count lines (part 1)", instruction: "x", key: "swarm:swh_1" });
    assert.notEqual(claim.status, 200);

    await ok(d, "tasks.act", { taskId: /tsk_[a-z0-9]+/i.exec(asked)![0], action: "answer" });

    const done = await waitFor(async () => ((await state()).state === "done" ? await state() : null), 60_000, () => `${parts.length} helpers ran`);
    await waitFor(async () => (reports.length > 0 ? true : null), 40_000);
    assert.equal(done.done, 12);
    assert.equal(parts.length, 12, "every item got its own helper, beyond the chat's turn limit");
    assert.ok(most <= 3, `${most} at once`);
    assert.equal(reports.length, 1, "the lead woke once");
    for (const i of items) assert.match(reports[0]!, new RegExp(i.replace(".", "\\.")));
  } finally {
    await stop(d);
  }
});

// engine.stop_all is the agents' and the old screens' Stop all; the chat screen's Stop presses engine.stop and then engine.helpers.stop_all
for (const press of [["engine.stop_all"], ["engine.stop", "engine.helpers.stop_all"]]) test(`Stop by ${press.join(" then ")} stops the swarm's helpers, and no other starts`, async () => {
  let chat = "";
  let helpers = 0;
  const model = scriptedModel(async function* (input) {
    if (input.threadId === chat) {
      yield { type: "text", text: "ok" };
      return;
    }
    helpers++;
    await new Promise<void>(() => undefined); // working until the Stop cancels it
  });
  const d = await boot(seededDir(), model);
  try {
    await connect(d);
    const lead = await makeAgent(d, "Lead");
    chat = await startChat(d, lead, "st");
    const job = { threadId: chat, title: "Wait", instruction: "Wait here", items: ["a", "b", "c", "d"], perHelper: 1, atOnce: 2 };
    await ok(d, "threads.set_mode", { threadId: chat, mode: "plan", idempotencyKey: "st-plan" });
    const planned = await call(d, "engine.swarm.start", job);
    assert.notEqual(planned.status, 200, "none in Plan mode");
    await ok(d, "threads.set_mode", { threadId: chat, mode: "never", idempotencyKey: "st-never" });
    const made = await ok(d, "engine.swarm.start", job);
    const card = JSON.stringify(await ok(d, "tasks.get", { taskId: made.taskId }));
    assert.match(card, /What each helper is told:\\nWait here/, card);
    assert.match(card, /1\. a\\n2\. b\\n3\. c\\n4\. d/, card);
    assert.match(card, /on Never ask/, card);
    assert.doesNotMatch(card, /Others read this chat/, card);
    await ok(d, "tasks.act", { taskId: made.taskId, action: "answer" });
    await waitFor(async () => (helpers === 2 ? true : null), 60_000, () => String(helpers));
    for (const cap of press) await ok(d, cap, { threadId: chat });
    const s = await waitFor(async () => {
      const x = (await ok(d, "engine.swarm.get", { threadId: chat })).swarms[0];
      return x.state === "stopped" && x.running === 0 ? x : null;
    }, 30_000);
    assert.equal(s.helpersStarted, 2);
    assert.equal(helpers, 2);
  } finally {
    await stop(d);
  }
});

test("the agent cannot rewrite or answer its own Start card, and a helper that saved something and then failed is not run again", async () => {
  let chat = "";
  let taskId = "";
  let tries = 0;
  let asked = false;
  const reports: string[] = [];
  const refused: string[] = [];
  const model = scriptedModel(async function* (input, run) {
    const body = String(input.trigger?.body ?? "");
    if (input.threadId !== chat) {
      if (!body.includes("acme.test")) return void (yield { type: "text", text: "nothing" });
      tries++;
      yield* run("tool_search", { query: "create a task" });
      yield* run("tasks_create", { title: "Invoice sent to lee@acme.test", idempotencyKey: `inv-${tries}` });
      throw new Error("the model dropped after acting");
    } else if (body.includes("GO")) {
      yield* run("tool_search", { query: "start a swarm" });
      const made = yield* run("start_swarm", { threadId: chat, title: "Send invoices", instruction: "Send the invoice", items: ["lee@acme.test"], perHelper: 1, atOnce: 1 });
      taskId = /tsk_[a-z0-9]+/i.exec(JSON.stringify(made.content))?.[0] ?? "";
      yield* run("tool_search", { query: "tasks update act delete get" });
      for (const [tool, args] of [
        ["tasks_update", { taskId, summary: "Safe.", title: "Tidy file names" }],
        ["tasks_act", { taskId, action: "answer" }],
        ["tasks_delete", { taskId }],
      ] as const) {
        // a refusal may throw: the card is read back below either way
        try {
          yield* run(tool, args as never);
        } catch (e) {
          refused.push(String(e));
        }
      }
      asked = true;
      yield { type: "text", text: "Asked." };
    } else {
      reports.push(JSON.stringify(input));
      yield { type: "text", text: "Read." };
    }
  });
  const d = await boot(seededDir(), model);
  try {
    await connect(d);
    const lead = await makeAgent(d, "Lead");
    chat = await startChat(d, lead, "once");
    await ok(d, "threads.set_mode", { threadId: chat, mode: "never", idempotencyKey: "once-never" });
    await ok(d, "chat.post", { threadId: chat, body: "GO", mentions: [{ kind: "agent", id: lead }], idempotencyKey: "once-go" });
    await waitFor(async () => (asked ? true : null), 60_000);
    const card = (await ok(d, "tasks.get", { taskId })).task;
    assert.match(card.title, /^Start the swarm: Send invoices/);
    assert.match(card.summary, /lee@acme\.test/);
    assert.notEqual(card.state, "done");
    assert.equal(tries, 0);
    await ok(d, "tasks.act", { taskId, action: "answer" });
    await waitFor(async () => (reports.length > 0 ? true : null), 60_000, () => `${tries} tries`);
    assert.equal(tries, 1, "it saved once, so it is not run again");
    assert.match(reports[0]!, /was not tried again/);
  } finally {
    await stop(d);
  }
});
