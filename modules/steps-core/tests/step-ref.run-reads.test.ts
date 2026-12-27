// What a Run read goes along with every step of an automation an agent had a hand in, so a chat or a folder can hold what is made of it. The host hands over nothing when a person wrote every step (host/src/seams/runs.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { stepRef } from "../handlers/step-ref.ts";
import type { StepEnv, StepNode } from "../handlers/control.ts";

const rows = { id: "a2", key: "post_message", input: { threadId: "thr_1", text: "{{ steps.a1.out }}" } } as unknown as StepNode;
const fixed = { ...rows, input: { threadId: "thr_1", text: "Good morning" } } as unknown as StepNode;
const env = (run: Partial<StepEnv["run"]>): StepEnv => ({ ctx: {}, run: { id: "run_1", automation: "aut_1", defHash: "h", read: [{ type: "file", id: "fil_1", person: "usr_dana" }], ...run } }) as unknown as StepEnv;
const agent = { agentId: "agt_x", person: "usr_dana" };
const read = [{ person: "usr_dana", reads: [{ type: "file", id: "fil_1" }] }];

test("a step an agent wrote, or whose words an agent chose, brings what the run read", () => {
  assert.deepEqual(stepRef(env({ wrote: agent }), rows)?.read, read);
  assert.deepEqual(stepRef(env({ chosenBy: agent }), rows)?.read, read);
});
test("what the agent itself had read stands beside it", () => {
  const wrote = { ...agent, reads: [{ type: "record", id: "rec_1", person: "usr_dana" }] };
  assert.deepEqual(stepRef(env({ wrote }), rows)?.read, [{ person: "usr_dana", reads: [{ type: "record", id: "rec_1" }, { type: "file", id: "fil_1" }] }]);
});
test("fixed words bring it too, also in a step a person wrote: a rule of the agent may have chosen that they are said", () => {
  assert.deepEqual(stepRef(env({ wrote: agent }), fixed)?.read, read);
  assert.deepEqual(stepRef(env({}), fixed)?.read, read);
});
test("a run that read nothing yet says so, and one that only people made says nothing", () => {
  assert.deepEqual(stepRef(env({ read: [] }), rows)?.read, []);
  assert.equal(stepRef(env({ read: undefined } as never), rows)?.read, undefined);
});
test("a yes of the person the run read it as covers it", () => {
  assert.deepEqual(stepRef(env({ wrote: agent }), rows, "usr_dana")?.read, []);
  assert.deepEqual(stepRef(env({ wrote: agent }), rows, "usr_gus")?.read, read);
});
test("a record goes along with the fields that were read", () => {
  const rec = { type: "record", id: "rec_1", fields: ["phone"] };
  assert.deepEqual(stepRef(env({ read: [{ ...rec, person: "usr_dana" }] }), rows)?.read, [{ person: "usr_dana", reads: [rec] }]);
});
