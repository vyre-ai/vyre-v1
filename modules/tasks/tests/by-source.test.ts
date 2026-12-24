// "Do I already have one?" is asked about that one item, so it holds however many others are open.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { connectionNeedsYou, connectionWorks } from "../../../lib/needs-you.ts";

const admin = { id: "usr_admin" };
const to = { kind: "person" as const, id: admin.id };

test("a failing connection keeps one item and closes it when it works, with sixty other items open", async () => {
  const h = harness();
  const call = (cap: string, input: unknown) => h.call(cap, input as object, admin);
  for (let i = 0; i < 60; i++) await connectionNeedsYou(call, { id: `con_other${i}`, title: `Other ${i}`, to });
  const mine = async () => ((await call("tasks.list", { scope: "all", sourceId: "connection:con_mine" })) as { tasks: { state: string }[] }).tasks;
  await connectionNeedsYou(call, { id: "con_mine", title: "Replace the key", to });
  await connectionNeedsYou(call, { id: "con_mine", title: "Replace the key", to });
  assert.equal((await mine()).length, 1, "one, however often it fails");
  await connectionWorks(call, "con_mine");
  assert.deepEqual((await mine()).map((t) => t.state), ["canceled"]);
});
