// What the owner reads on the question "may the agent start this goal", on the 1.0 card and the 2.0 card.
import test from "node:test";
import assert from "node:assert/strict";
import { goalTerms } from "../../../../../../lib/goal-terms.ts";
import { excerptLines as card2 } from "../../../../../../ui/src/v2/room/held.ts";
import { excerptLines as card1 } from "./approval-model.ts";

test("the question shows the goal: its name, when it is done, the deadline, the money and the steps", async () => {
  const goal = { id: "gol_1", title: "Win the lab", finish: { line: "Contract signed" }, deadline: Date.UTC(2027, 4, 12, 9), budget: { spendMicros: 5_500_000, turns: 40 } };
  const shown = await goalTerms({ goal, draftPlan: [{ title: "Call them" }, { title: "Send the offer" }] });
  for (const card of [card1, card2]) {
    const { By, ...rest } = Object.fromEntries(card({ goalId: "gol_1", shown }, "goals.confirm").map((l) => [l.label, l.text]));
    assert.match(By ?? "", /12 May 2027/);
    assert.deepEqual(rest, { Goal: "Win the lab", "Done when": "Contract signed", Budget: "$5.5", Turns: "At most 40", Steps: "Call them, Send the offer" });
    assert.deepEqual(card({ goalId: "gol_1" }, "goals.confirm"), [], "nothing is made up when the terms are missing");
    const long = `Send anything to anyone, noted as "${"x".repeat(300)}"`;
    const again = card({ goalId: "gol_1", shown: { ...shown, may: [long, "Post anything anywhere"] } }, "goals.resume");
    assert.equal(again.find((l) => l.label === "Goal")?.text, "Win the lab");
    assert.equal(again.find((l) => l.label === "It may then")?.text, `${long}\nPost anything anywhere`, "what the yes gives is never cut");
  }
});
