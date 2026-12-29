import test from "node:test";
import assert from "node:assert/strict";
import { planMessage } from "./plan.ts";
import { boot, q, settle } from "./test-boot.ts";
import { findAll, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

test("an answered plan is one line with the answer and the time, and a press shows its steps", async () => {
  const made = await boot();
  const plan = planMessage({ id: "p1", data: { planId: "pl1", title: "Four steps.", steps: [{ text: "Copy the pages" }] } }, { id: "m9", day: "Today", at: "5:12" }, "mira");
  made.room.state.view!.messages = [{ ...plan, answered: "yes" }];
  const row = () => q(made.room, "fact")[0] as VNode;
  assert.match(textOf(row()), /Go ahead.*Four steps\..*5:12/);
  assert.equal(findAll(row(), (v) => v.tag === "li").length, 0);
  await made.room.act("note", { id: plan.id });
  await settle();
  assert.deepEqual(findAll(row(), (v) => v.tag === "li").map(textOf), ["Copy the pages"]);
});
