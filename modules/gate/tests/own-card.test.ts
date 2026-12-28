// A question about a goal or an automation names it, and says what would change, so nobody says yes to a thing they can not see.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { as, bot, parkInput } from "../fixtures/seed.ts";
import { holdShort } from "../../../lib/hold-words.ts";

async function titleOf(capName: string, input: object, callee: [string, () => unknown]): Promise<string> {
  const h = harness();
  h.callee("access.principals.get", () => ({ principal: { name: "Pixel" } }));
  h.callee(...callee);
  await h.call("gate.park", parkInput({ decisionId: "d_own", capName, input, act: "authority" }), as(bot));
  return (h.callsTo("tasks.create")[0]!.input as { title: string }).title;
}

test("the question names the goal and the automation, by what is stored", async () => {
  assert.match(await titleOf("goals.stop", { goalId: "gol_1", reason: "Named by the agent" }, ["goals.get", () => ({ goal: { title: "Win the lab" } })]), /stop the goal “Win the lab” for good/);
  assert.match(await titleOf("automations.promote", { automationId: "aut_1" }, ["automations.get", () => ({ automation: { name: "Daily report" } })]), /share the automation “Daily report” with the Space/);
});

test("a report and new work say which goal they are for", async () => {
  const win: [string, () => unknown] = ["goals.get", () => ({ goal: { title: "Win the lab" } })];
  assert.match(await titleOf("goals.report", { goalId: "gol_1", summary: "Named by the agent" }, win), /^Pixel wants to report on the goal “Win the lab”$/);
  assert.match(await titleOf("goals.plan", { goalId: "gol_1" }, win), /^Pixel wants to add work to the goal “Win the lab”$/);
  assert.equal(await titleOf("goals.report", { goalId: "gol_1" }, ["goals.get", () => { throw new Error("unreadable"); }]), "Pixel wants to report on a goal");
});

test("a goal that can not be read still gets its question, in plain words", async () => {
  const title = await titleOf("goals.stop", { goalId: "gol_1" }, ["goals.get", () => { throw new Error("unreadable"); }]);
  assert.match(title, /^Pixel wants to stop a goal for good/);
});

test("a long name is cut, never what would happen", async () => {
  const long = "A very long goal name ".repeat(9);
  assert.match(await titleOf("goals.stop", { goalId: "gol_1" }, ["goals.get", () => ({ goal: { title: long } })]), /^Pixel wants to stop the goal “A very long[^”]*…” for good$/);
  assert.match(await titleOf("automations.webhook_url.rotate", { automationId: "aut_1" }, ["automations.get", () => ({ automation: { name: long } })]), /…”, the old one stops working$/);
});

test("it says what would change", () => {
  const say = (cap: string, input: object): string => holdShort(cap, { goalId: "gol_1", ...input }, { own: "Win the lab", zone: "Asia/Bangkok" });
  assert.equal(say("goals.update", { title: "Lose\u202e the lab" }), "rename the goal “Win the lab” to “Lose\\u202e the lab”");
  assert.equal(say("goals.update", { deadline: 1, helpers: [], zone: "UTC" }), "change the deadline, time zone and helpers of the goal “Win the lab”");
  assert.equal(say("goals.extend", { deadline: Date.UTC(2027, 0, 4, 20) }), "move the deadline of the goal “Win the lab” to Jan 5, 2027");
  assert.equal(say("goals.pause", {}), "pause the goal “Win the lab”");
  assert.equal(holdShort("goals.update", { title: "x" }), "change a goal");
});
