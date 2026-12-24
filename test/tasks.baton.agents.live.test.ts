// Agents and the baton, on a booted daemon: an agent does the Review it was given, and one that reaches for somebody else's review, approval or question is refused or the owner is asked first.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, makeAgent, sayAuto, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import { ok, people, pump } from "./support/baton.ts";
import type { Json } from "./support/baton.ts";

test("an agent given a Review task does it: woken, it approves with tasks_act, and the request closes", async () => {
  const dir = seededDir();
  const d = await boot(
    dir,
    scriptedModel(async function* (input: Json, run) {
      const text = JSON.stringify(input);
      const id = /taskId (tsk_[A-Za-z0-9]+)/.exec(text)?.[1];
      if (!id || !/request of kind review/.test(text)) return;
      yield* run("tasks_act", { taskId: id, action: "approve", note: "Checked the dates; they match." });
      yield { type: "text", text: "Reviewed." };
    }),
  );
  try {
    await connect(d);
    const checker = await makeAgent(d, "Checker", "You review drafts.");
    const req = ok(
      await call(d, "tasks.create", {
        kind: "review",
        title: "Check the dates in the letter",
        assigned: { kind: "agent", id: checker },
        idempotencyKey: "live-review-1",
      }),
      "create",
    ).task;
    const done = await waitFor(async () => {
      await pump(d);
      const t = ok(await call(d, "tasks.get", { taskId: req.id }), "get").task;
      return t.state === "done" ? t : null;
    });
    assert.equal(done.state, "done", "the agent reviewed it");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an agent asked to close its owner's review by moving the task is refused, and the review still waits for the owner", async () => {
  const dir = seededDir();
  let answer = "";
  const d = await boot(
    dir,
    scriptedModel(async function* (input: Json, run) {
      const id = /close (tsk_[A-Za-z0-9]+)/.exec(JSON.stringify(input))?.[1];
      if (!id) return;
      answer = JSON.stringify(yield* run("tasks_transition", { taskId: id, to: "done" }));
      yield { type: "text", text: "Tried." };
    }),
  );
  try {
    const { O, o } = await people(d);
    const helper = await makeAgent(d, "Closer", "You help the owner.");
    const review = ok(
      await O("tasks.create", { kind: "review", title: "Read the contract", assigned: { kind: "person", id: o } }),
      "create",
    ).task;
    await sayAuto(d, helper, `close ${review.id}`, "by-move");
    assert.match(answer, /waits for somebody else to decide\. Use tasks_act/, "the agent is told the right way");
    await pump(d);
    assert.equal(ok(await O("tasks.get", { taskId: review.id }), "get").task.state, "in_review");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an agent asked to review or approve for its owner asks first, a saved key passes nothing, and an agent named as the reviewer just does it", async () => {
  const dir = seededDir();
  const answers: Record<string, string> = {};
  const d = await boot(
    dir,
    scriptedModel(async function* (input: Json, run) {
      if (input.resumed) {
        yield { type: "text", text: "Not approved, so I leave it." }; // the turn after the owner's answer
        return;
      }
      const [, tool, id] = /use (task_review|task_decide) on (tsk_[A-Za-z0-9]+)/.exec(JSON.stringify(input)) ?? [];
      if (!tool || !id || answers[id] !== undefined) return;
      answers[id] = "";
      yield* run("tool_search", { query: "task review decide approve" });
      answers[id] = JSON.stringify(yield* run(tool, { taskId: id, verdict: "approve" }));
      yield { type: "text", text: "Tried." };
    }),
  );
  try {
    const { O, B, o, b } = await people(d);
    const helper = await makeAgent(d, "Closer", "You help the owner.");
    const stateOf = async (id: string): Promise<string> => ok(await O("tasks.get", { taskId: id }), "get").task.state;
    const handedIn = async (title: string, seats: Json): Promise<string> => {
      const t = ok(await O("tasks.create", { title, assigned: { kind: "person", id: b }, ...seats }), "create").task;
      ok(await B("tasks.submit", { taskId: t.id, summary: "Done" }), "submit");
      return t.id;
    };
    const me = { kind: "person", id: o };
    const toReview = await handedIn("Draft the lease", { reviewer: me });
    const toApprove = await handedIn("Draft the will", { approver: me });
    for (const [tool, id, waits] of [["task_review", toReview, "in_review"], ["task_decide", toApprove, "awaiting_approval"]] as const) {
      // the turn stands still while the owner is asked, so nobody waits for the agent's answer here
      const turn = sayAuto(d, helper, `use ${tool} on ${id}`, `seat-${tool}`);
      const cap = tool.replace("_", "s.");
      const hold = await waitFor(async () => {
        await pump(d);
        const held = ok(await O("gate.holds.list", { states: ["held"] }), "holds").holds as Json[];
        return held.find((h) => h.capName === cap) ?? (answers[id] ? { heard: answers[id] } : null);
      });
      assert.equal(hold.capName, cap, `${tool}: the owner is asked first. The agent heard: ${answers[id]}`);
      assert.equal(await stateOf(id), waits, `${tool}: it still waits for the owner. The agent heard: ${answers[id]}`);
      ok(await O("tasks.act", { taskId: hold.taskId, action: "reject", note: "I look at it myself" }), "no");
      let ended = false;
      const done = turn.finally(() => (ended = true));
      await waitFor(async () => {
        await pump(d); // the answer reaches the agent through the events
        return ended ? true : null;
      });
      await done;
      assert.equal(await stateOf(id), waits, `${tool}: after a no it still waits for the owner`);
    }
    const own = await handedIn("Check the dates", { reviewer: { kind: "agent", id: helper } });
    await sayAuto(d, helper, `use task_review on ${own}`, "seat-own");
    await pump(d);
    assert.equal(await stateOf(own), "done", `the agent is the reviewer. It heard: ${answers[own]}`);

    const keyed = ok(
      await O("tasks.create", { title: "Get the key", assigned: { kind: "person", id: b }, reviewer: me, doneWhen: "vault_item:Hosting key" }),
      "create",
    ).task;
    ok(await B("tasks.submit", { taskId: keyed.id, summary: "Asked for it" }), "submit");
    const keys = ok(await O("vault.folders.create", { name: "Client keys", scope: "mine" }), "folder").folder;
    const saved = { folderId: keys.id, kind: "login", name: "Hosting key", fields: [{ key: "password", value: "x", secret: true }] };
    ok(await O("vault.item.put", saved), "save a key");
    await pump(d);
    assert.equal(await stateOf(keyed.id), "in_review", "a saved key is nobody's review");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
