// Nobody approves their own work, on a running Vyre: in Auto and in Never ask, also not through a second agent, and not in the name of the person it was put to.
// The Gate stops each of these first. The second lock, in the tasks module, has its own test: modules/tasks/tests/own-work.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { chat, holds, ok, turn, type Hold } from "./support/turn-kit.ts";

for (const mode of ["auto", "never"])
  for (const by of ["itself", "a second agent", "itself in the owner's name"])
    test(`${mode}: a review an agent asked for is not approved by ${by}`, async () => {
      const dir = seededDir();
      const d = await boot(dir);
      try {
        await connect(d);
        const maker = await newAgent(d, "Writer");
        const judge = by === "a second agent" ? await newAgent(d, "Second") : maker;
        const mine = await ok(d, "tasks.create", {
          kind: "work",
          title: "Mine",
          assigned: { kind: "agent", id: maker.id },
        });
        const owner = /usr_[A-Za-z0-9]+/.exec(JSON.stringify(mine))?.[0];
        assert.ok(owner, "the owner made a task");
        const first = await chat(d, maker.id, mode);
        const made = await turn(d, first, maker.id, "tasks_create", {
          kind: "review",
          title: "Check my letter",
          assigned: by.endsWith("name") ? { kind: "person", id: owner } : { kind: "agent", id: judge.id },
          idempotencyKey: "rv",
        });
        const taskId = /tsk_[A-Za-z0-9]+/.exec(String(made))?.[0];
        assert.ok(taskId, JSON.stringify(made));
        const then = await turn(d, judge === maker ? first : await chat(d, judge.id, mode), judge.id, "tasks_act", {
          taskId,
          action: "approve",
          note: "Fine",
          idempotencyKey: "ap",
        });
        const state = async (): Promise<string> =>
          (await ok<{ task: { state: string } }>(d, "tasks.get", { taskId })).task.state;
        assert.equal(await state(), "in_review");
        if (mode === "never") {
          assert.match(String(then), /TOOL RESULT failed/);
          assert.deepEqual(await holds(d), [], "nothing waits");
          return;
        }
        // in Auto a person is asked, and their yes counts
        assert.notEqual(typeof then, "string", JSON.stringify(then));
        await ok(d, "tasks.act", { taskId: (then as Hold).taskId, action: "approve" });
        assert.equal(await waitFor(async () => ((await state()) === "done" ? "done" : null)), "done");
      } finally {
        await d.stop();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

for (const mode of ["auto", "never"])
  test(`${mode}: work an agent did is not approved by a helper it started`, async () => {
    const dir = seededDir();
    const d = await boot(dir);
    try {
      await connect(d);
      const lead = await newAgent(d, "Lead");
      const first = await chat(d, lead.id, mode);
      const started = await turn(d, first, lead.id, "crew_start", {
        threadId: first,
        title: "Order",
        brief: "Wait for me.",
        idempotencyKey: "cs",
      });
      // a helper is not in the list of agents: who it is and where it works is in the answer
      const helper = /"agentId":"(agt_[A-Za-z0-9]+)"/.exec(String(started))?.[1];
      const own = /"threadId":"(thr_[A-Za-z0-9]+)"/.exec(String(started))?.[1];
      assert.ok(helper && own, JSON.stringify(started));
      // the helper makes the work and names itself as the one who checks; the agent that started it does the work
      const made = await turn(d, own, helper, "tasks_create", {
        kind: "work",
        title: "Write the letter",
        assigned: { kind: "agent", id: lead.id },
        reviewer: { kind: "agent", id: helper },
        idempotencyKey: "mk",
      });
      const taskId = /tsk_[A-Za-z0-9]+/.exec(String(made))?.[0];
      assert.ok(taskId, JSON.stringify(made));
      for (const to of ["doing", "in_review"])
        await turn(d, first, lead.id, "tasks_transition", { taskId, to, idempotencyKey: `to-${to}` });
      const state = async (): Promise<string> =>
        (await ok<{ task: { state: string } }>(d, "tasks.get", { taskId })).task.state;
      assert.equal(await state(), "in_review", "the work is done and waits for a check");
      for (const [tool, input] of [
        ["tasks_act", { action: "approve", note: "Fine" }],
        ["tasks_transition", { to: "done" }],
      ] as const) {
        const then = await turn(d, own, helper, tool, { taskId, ...input, idempotencyKey: `ap-${tool}` });
        assert.equal(await state(), "in_review", `${tool}: ${JSON.stringify(then)}`);
      }
    } finally {
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
