// An automation, a public form and a site are services too, but never the server: a goal they were not let into stays hidden and unchanged, also from inside another action. And a call the server makes in the
// owner's name (a personal automation, a turn) is not the owner's own press.
import test from "node:test";
import assert from "node:assert/strict";
import { OWNER, labGoal, world } from "../fixtures/world.ts";
import type { Caller, World } from "../fixtures/world.ts";

const outsiders: readonly (readonly [string, string])[] = [
  ["an automation", "svc_0123456789abcdef0123456789abcdef"],
  ["a public form", "svc_form_x"],
  ["a site", "svc_site_x"],
];
/** A project the caller may not open, so only being the server would let it in. */
const closed = async (): Promise<{ w: World; id: string }> => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_closed" }));
  w.state.theirs.add("prj_closed");
  return { w, id: goal.id as string };
};
const code = (e: unknown): string => String((e as { error?: { code?: string } }).error?.code);

test("the server itself, from inside another action, reads the goal", async () => {
  const { w, id } = await closed();
  const engine: Caller = { id: "svc_engine", kind: "service", depth: 1 };
  assert.equal((await w.call("goals.get", { goalId: id }, engine)).goal.id, id);
  assert.equal((await w.call("goals.count", { projectId: "prj_closed" }, engine)).count, 1);
});

for (const [what, id] of outsiders)
  for (const depth of [0, 1])
    test(`${what} is not the server ${depth ? "from inside another action" : "on its own"}: the goal stays hidden and unchanged`, async () => {
      const { w, id: goalId } = await closed();
      const who: Caller = { id, kind: "service", depth };
      // the owner may not open this project either (30 Dec), so the server reads it for the before and after
      const server: Caller = { id: "svc_engine", kind: "service", depth: 1 };
      const before = JSON.stringify((await w.call("goals.get", { goalId }, server)).goal);
      const hidden: [string, Record<string, unknown>][] = [
        ["goals.get", { goalId }],
        ["goals.activity", { goalId }],
        ["goals.update", { goalId, title: "Taken over" }],
        ["goals.pause", { goalId }],
        ["goals.stop", { goalId }],
        ["goals.finish", { goalId }],
        ["goals.count", { projectId: "prj_closed" }],
      ];
      for (const [cap, input] of hidden)
        await assert.rejects(w.call(cap, input, who), (e) => code(e) === "validation.not_found", cap);
      assert.deepEqual(await w.call("goals.quiet_until", { personId: OWNER, threadId: "thr_closed", taskId: "tsk_closed" }, who), {});
      const serverOnly: [string, Record<string, unknown>, string][] = [
        ["goals.project_budgets", { projectId: "prj_closed" }, "permission.no_grant"],
        ["goals.budget_card", { goalId, limitMicros: 1 }, "permission.no_grant"],
        ["goals.pending_raise", { taskId: "tsk_x" }, "permission.no_grant"],
        ["goals.wake_claim", { goalId, wakeId: "wak_x" }, "validation.precondition_failed"],
      ];
      for (const [cap, input, want] of serverOnly)
        await assert.rejects(w.call(cap, input, who), (e) => code(e) === want, cap);
      await assert.rejects(w.call("goals.create", labGoal({ owner: OWNER, idempotencyKey: "k2" }), who), (e) => code(e) === "validation.precondition_failed");
      assert.deepEqual((await w.call("goals.list", {}, who)).goals, []);
      assert.equal(JSON.stringify((await w.call("goals.get", { goalId }, server)).goal), before);
    });

const granted = (goal: { permissions: { granted: boolean }[] }): boolean[] => goal.permissions.map((p) => p.granted);
for (const origin of ["automation", "engine", "schedule", "host", "mcp"])
  test(`a call made in the owner's name by "${origin}" is not the owner's press`, async () => {
    const w = world({ count: 10 });
    const { goal } = await w.call("goals.create", labGoal({ start: false }));
    const permissions = [{ act: "send", target: "mail.send", label: "Send email" }];
    const r = await w.call("goals.update", { goalId: goal.id, permissions }, { id: OWNER, kind: "person", origin });
    assert.deepEqual(granted(r.goal), [false]);
  });

for (const origin of ["user", "sync"])
  test(`the owner's press in the app counts ("${origin}")`, async () => {
    const w = world({ count: 10 });
    const { goal } = await w.call("goals.create", labGoal({ start: false }));
    const permissions = [{ act: "send", target: "mail.send", label: "Send email" }];
    const r = await w.call("goals.update", { goalId: goal.id, permissions }, { id: OWNER, kind: "person", origin });
    assert.deepEqual(granted(r.goal), [true]);
  });

for (const [what, label] of [["blank", "  "], ["endless", "a".repeat(5000)]] as const)
  test(`a permission with ${what} words is turned down`, async () => {
    const w = world({ count: 10 });
    const permissions = [{ act: "send", target: "*", label }];
    await assert.rejects(w.call("goals.create", labGoal({ start: false, permissions })), (e) => code(e) === "validation.bad_input");
  });
