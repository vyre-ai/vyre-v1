// Agents and the baton, on a booted daemon: an agent can not take over or clear away a question that waits for its owner without the owner being asked first.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, makeAgent, sayAuto, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import { needs, ok, people, pump } from "./support/baton.ts";
import type { Json } from "./support/baton.ts";

test("an agent can not take over a question put to its owner by handing it to itself: the owner is asked first", async () => {
  const dir = seededDir();
  let heard = "";
  const d = await boot(
    dir,
    scriptedModel(async function* (input: Json, run) {
      const [, id, me] = /take over (tsk_[A-Za-z0-9]+) as (agt_[A-Za-z0-9]+)/.exec(JSON.stringify(input)) ?? [];
      if (input.resumed) {
        yield { type: "text", text: "I leave it to you." }; // the chat waits for a reply
        return;
      }
      if (!id || heard) return;
      yield* run("tool_search", { query: "tasks_delegate" });
      heard = JSON.stringify(yield* run("tasks_delegate", { taskId: id, to: { kind: "agent", id: me } }));
      heard += JSON.stringify(yield* run("tasks_act", { taskId: id, action: "answer", note: "Yes, sign it." }));
      yield { type: "text", text: "Tried." };
    }),
  );
  try {
    const { O, o } = await people(d);
    const helper = await makeAgent(d, "Closer", "You help the owner.");
    const question = ok(
      await O("tasks.create", { kind: "answer", title: "Shall we sign the contract?", assigned: { kind: "person", id: o } }),
      "create",
    ).task;
    const turn = sayAuto(d, helper, `take over ${question.id} as ${helper}`, "hand-self").catch(() => null);
    const asked = await waitFor(async () => {
      await pump(d);
      const held = ok(await O("gate.holds.list", { states: ["held"] }), "holds").holds as Json[];
      return held[0] ?? (heard ? { heard } : null);
    });
    assert.equal(asked.capName, "tasks.delegate", `the owner is asked first. The agent heard: ${heard}`);
    ok(await O("tasks.act", { taskId: asked.taskId, action: "reject", note: "I answer it myself" }), "no");
    let ended = false;
    void turn.finally(() => (ended = true));
    await waitFor(async () => {
      await pump(d);
      return ended ? true : null;
    });
    const after = ok(await O("tasks.get", { taskId: question.id }), "get").task;
    assert.equal(after.state, "todo");
    assert.deepEqual([after.assigned.kind, after.assigned.id], ["person", o], "it is still the owner's to answer");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an agent can not take a question off its owner's list: deleting, putting away or cancelling it asks the owner first", async () => {
  const dir = seededDir();
  const heard: Record<string, string> = {};
  const d = await boot(
    dir,
    scriptedModel(async function* (input: Json, run) {
      const [, how, id] = /clear (delete|archive|transition) (tsk_[A-Za-z0-9]+)/.exec(JSON.stringify(input)) ?? [];
      if (input.resumed) {
        yield { type: "text", text: "I leave it to you." }; // the chat waits for a reply
        return;
      }
      if (!how || !id || heard[how]) return;
      yield* run("tool_search", { query: `tasks_${how}` });
      heard[how] = JSON.stringify(yield* run(`tasks_${how}`, { taskId: id, ...(how === "transition" ? { to: "canceled" } : {}) }));
      yield { type: "text", text: "Tried." };
    }),
  );
  try {
    const { O, o } = await people(d);
    const helper = await makeAgent(d, "Closer", "You help the owner.");
    for (const how of ["delete", "archive", "transition"]) {
      const question = ok(
        await O("tasks.create", { kind: "answer", title: `Shall we sign (${how})?`, assigned: { kind: "person", id: o } }),
        "create",
      ).task;
      let ended = false;
      void sayAuto(d, helper, `clear ${how} ${question.id}`, `clear-${how}`)
        .catch(() => null)
        .finally(() => (ended = true));
      const asked = await waitFor(async () => {
        await pump(d);
        const held = ok(await O("gate.holds.list", { states: ["held"] }), "holds").holds as Json[];
        return held[0] ?? (heard[how] ? { heard: heard[how] } : null);
      });
      assert.equal(asked.capName, `tasks.${how}`, `the owner is asked first. The agent heard: ${heard[how]}`);
      const card = ok(await O("tasks.get", { taskId: asked.taskId }), "card").task;
      assert.match(card.title, /Shall we sign/, "the card says which question it is about");
      ok(await O("tasks.act", { taskId: asked.taskId, action: "reject", note: "Leave it" }), "no");
      await waitFor(async () => {
        await pump(d);
        return ended ? true : null;
      });
      assert.ok((await needs(O)).some((i) => i.task.id === question.id), `${how}: it is still on the owner's list`);
    }
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
