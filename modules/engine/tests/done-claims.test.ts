// What counts as "I made it" in an agent's answer. The silent half matters most: a false alarm sends an agent back to do a thing twice.
import test from "node:test";
import assert from "node:assert/strict";
import { claimsIn } from "../done-claims.ts";

const said = (reply: string): string[] => claimsIn(reply).map((c) => (c.kind === "member" ? `${c.name} on ${c.project}` : `${c.kind} ${c.name}`));

const SAYS: Array<[string, string[]]> = [
  ["Done. I created the Garden project.", ["project Garden"]],
  ["I've created a project called \"Garden 2027\" for you.", ["project Garden 2027"]],
  ["I set up a new project named **Harbor**, with three tasks.", ["project Harbor"]],
  ["Created the project `Harbor`.", ["project Harbor"]],
  ["I made the project [Harbor](/projects/prj_1).", ["project Harbor"]],
  ["The **Harbor** project is ready.", ["project Harbor"]],
  ["The Harbor project has been created.", ["project Harbor"]],
  ["Project created: Harbor.", ["project Harbor"]],
  ["I created an agent called Scout.", ["agent Scout"]],
  ["I've added a new teammate named **Scout** to help you.", ["agent Scout"]],
  ["I created the agent \"Dr. Scout\".", ["agent Dr. Scout"]],
  ["I created the Garden project and added Scout to it.", ["project Garden", "Scout on Garden"]],
  ["I created the **Garden** project. I also added **Scout** and **Mila** to the project.", ["project Garden", "Scout on Garden", "Mila on Garden"]],
  ["Scout is now a member of the Garden project.", ["Scout on Garden"]],
  ["I added Scout to the project **Garden** as lead.", ["Scout on Garden"]],
  ["- Created the project **Garden**\n- Added **Scout** to **Garden**", ["project Garden", "Scout on Garden"]],
];
test("a plain statement of something made is read, however the name is marked", () => {
  for (const [reply, want] of SAYS) assert.deepEqual(said(reply), want, reply);
});

const SILENT = [
  "Shall I create the Garden project?",
  "I created the Garden project, right?",
  "I will create the project Garden next.",
  "I could not create the project Garden.",
  "I haven't created the project **Garden** yet.",
  "Creating the project **Garden** waits for your approval.",
  "I created the project **Garden** as a draft, it is waiting for your yes.",
  "If I created the project Garden, Scout would join.",
  "Once I've created the project **Garden**, I add Scout.",
  "Last week I created the project **Garden**.",
  "I created the GitHub project **Garden**.",
  "I created the project **Garden** in Asana.",
  "> I created the project **Garden**",
  "```\nI created the project Garden.\n```",
  "I created a project plan for you.",
  "I created a new project for the garden.",
  "I created the project you asked for.",
  "I created the project brief and the agent notes.",
  "I added three tasks to the project **Garden**.",
  "I added a note to **Garden**.",
  "I added Scout to this project.",
  "I added Scout to it.",
  "You created the project **Garden**.",
  "Dana created the project **Garden**.",
  "I opened the file **plan.md** in the project.",
  "The project **Garden** has two members.",
  "I deleted the project **Garden** and created a report.",
  "",
];
test("a question, a plan, a refusal, another product or a sentence that can be read another way says nothing", () => {
  for (const reply of SILENT) assert.deepEqual(said(reply), [], reply);
});

test("a long answer is read quickly and gives at most five", () => {
  const many = Array.from({ length: 40 }, (_x, i) => `I created the project **Plan ${i}**.`).join("\n");
  assert.equal(claimsIn(many).length, 5);
  const t0 = performance.now();
  for (const c of ["A ", "I created the ", "**", "\"a ", "Added Scout, and ", "[x "]) {
    claimsIn(c.repeat(100_000));
    claimsIn(`${c.repeat(Math.floor(250 / c.length))}.\n`.repeat(100));
  }
  assert.ok(performance.now() - t0 < 3000, "no answer makes the reader slow");
});
