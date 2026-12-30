import test from "node:test";
import assert from "node:assert/strict";
import { createMaking, makingView } from "./make-project.ts";
import type { RoomState } from "./view.ts";

const list = { name: "Lisbon launch", goals: [{ title: "Site is live", done: "The address opens" }], tasks: ["Write the page"], files: ["site/index.html"] };

function room(acts: Record<string, (i: unknown) => unknown>) {
  const state = { view: { thread: { id: "t1", oldChat: "isc_1" } }, making: null } as unknown as RoomState;
  const sent: [string, unknown][] = [];
  const opened: unknown[] = [];
  const ctx = {
    data: {
      act: async (name: string, i: unknown) => (sent.push([name, i]), acts[name]!(i)),
      get: async () => ({ agentId: "agt_1", name: "Mira" }),
    },
    onOpen: (t: unknown) => void opened.push(t),
  } as never;
  const making = createMaking(() => ctx, state, () => {}, () => true);
  const shown = (): string => JSON.stringify(makingView(state));
  return { making, state, sent, opened, shown };
}

test("the list is shown first and nothing is made until the second press", async () => {
  const r = room({ "room.project.propose": () => list, "room.project.make": () => ({ projectId: "prj_1" }) });
  assert.match(r.shown(), /Make a project/);
  await r.making.press("propose");
  for (const words of ["Lisbon launch", "Site is live", "Write the page", "site/index.html", "Only you will see it", "Make the project"]) assert.ok(r.shown().includes(words), words);
  assert.deepEqual(r.sent.map((x) => x[0]), ["room.project.propose"]);
  await Promise.all([r.making.press("make"), r.making.press("make")]);
  assert.deepEqual(r.sent.map((x) => x[0]), ["room.project.propose", "room.project.make"]);
  assert.deepEqual(r.sent[1]![1], { conversationId: "isc_1", agentId: "agt_1", ...list });
  await r.making.press("open");
  assert.deepEqual(r.opened, [{ kind: "project", id: "prj_1", title: "Lisbon launch" }]);
});

test("a failed press keeps the list, says why, and can be pressed again", async () => {
  let fail = true;
  const r = room({ "room.project.propose": () => list, "room.project.make": () => (fail ? Promise.reject(Object.assign(new Error("x"), { sentence: "That did not work." })) : { projectId: "prj_1" }) });
  await r.making.press("propose");
  await r.making.press("make");
  assert.match(r.shown(), /That did not work\..*Make the project/);
  fail = false;
  await r.making.press("make");
  assert.match(r.shown(), /is a project now/);
});

test("a reading that fails says so and offers another try; a chat that is already a project offers to open it", async () => {
  let n = 0;
  const r = room({ "room.project.propose": () => (n++ ? { ...list, made: "prj_9" } : Promise.reject(new Error("down"))) });
  await r.making.press("propose");
  assert.match(r.shown(), /could not be read.*Try again/);
  await r.making.press("propose");
  assert.match(r.shown(), /Open the project/);
});
