// Who an agent is in the team: no two faces alike, one colour per team, what it was taught can be taken back, and a new one is drafted from a sentence without making anything.
import test from "node:test";
import { MADE_COLOURS, faceSeed, newFace } from "../../../lib/faces.ts";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { codeOf, contractErrors, harness, MAYA } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { recipeOf } from "../../../lib/faces.ts";
import { closeTo, parseDraft } from "../handlers/team.ts";

interface Agent { agentId: string; face: string; name: string; [field: string]: unknown }
interface Answer { agent: Agent; agents: Agent[]; drafted: boolean; role: string; similar: Agent[]; [field: string]: unknown }
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: unknown) => Promise<unknown>>;
let n = 0;
const call = async (hn: Harness, cap: string, input: Record<string, unknown>): Promise<Answer> => {
  const withKey = cap === "agents.create" ? { idempotencyKey: `t${++n}`, ...input } : input;
  assert.deepEqual(contractErrors(cap, "in", withKey), [], `${cap}: input`);
  const out = (await h[cap]!(hn.ctx, withKey)) as Answer;
  assert.deepEqual(contractErrors(cap, "out", out), [], `${cap}: output`);
  return out;
};
const make = async (hn: Harness, name: string, more: Record<string, unknown> = {}): Promise<Agent> => (await call(hn, "agents.create", { name, ...more })).agent;
const look = (face: string): string => JSON.stringify(recipeOf(face));

test("no two agents look the same, even when their names would give one face", async () => {
  const hn = harness();
  const faces: string[] = [];
  // enough names that two of them would have shared a face by chance alone
  for (let i = 0; i < 80; i++) faces.push((await make(hn, `Helper ${i}`)).face);
  assert.equal(new Set(faces.map(look)).size, 80);
});

test("agents on one team wear its colour, another team wears another, and moving keeps the shape", async () => {
  const hn = harness();
  const a = await make(hn, "Intake", { team: "Coders" });
  const b = await make(hn, "Reviewer", { team: "coders " });
  const c = await make(hn, "Writer", { team: "Marketing" });
  assert.equal(a.team, "Coders");
  assert.equal(recipeOf(b.face).colour, recipeOf(a.face).colour);
  assert.notEqual(recipeOf(c.face).colour, recipeOf(a.face).colour);
  const moved = (await call(hn, "agents.team.set", { agentId: c.agentId, team: "Coders" })).agent;
  assert.equal(recipeOf(moved.face).colour, recipeOf(a.face).colour);
  assert.equal(recipeOf(moved.face).shape, recipeOf(c.face).shape);
  assert.equal(recipeOf(moved.face).feature, recipeOf(c.face).feature);
  const left = (await call(hn, "agents.team.set", { agentId: c.agentId, team: "" })).agent;
  assert.equal(left.team, undefined);
  assert.equal(left.face, moved.face, "leaving a team changes nothing about the look");
  assert.equal((await call(hn, "agents.get", { agentId: a.agentId })).agent.team, "Coders");
});

test("a rename does not change the face", async () => {
  const hn = harness();
  const a = await make(hn, "Intake");
  const after = (await call(hn, "agents.update", { agentId: a.agentId, patch: { name: "Front desk" } })).agent;
  assert.equal(after.face, a.face);
});

test("what an agent was taught is listed and can be taken back, one line at a time", async () => {
  const hn = harness();
  const a = await make(hn, "Intake");
  await call(hn, "agents.instruction.append", { agentId: a.agentId, line: "Reply in two lines." });
  await call(hn, "agents.instruction.append", { agentId: a.agentId, line: "Never promise a date." });
  assert.deepEqual((await call(hn, "agents.instruction.list", { agentId: a.agentId })).lines, ["Reply in two lines.", "Never promise a date."]);
  const gone = await call(hn, "agents.instruction.remove", { agentId: a.agentId, line: "Reply in two lines." });
  assert.equal(gone.removed, true);
  assert.ok(gone.undoVersionId);
  assert.deepEqual((await call(hn, "agents.instruction.list", { agentId: a.agentId })).lines, ["Never promise a date."]);
  assert.equal((await call(hn, "agents.instruction.remove", { agentId: a.agentId, line: "not there" })).removed, false);
});

test("someone who may not edit an agent cannot move it or take lines out", async () => {
  const hn = harness();
  const a = await make(hn, "Intake");
  await call(hn, "agents.instruction.append", { agentId: a.agentId, line: "Reply in two lines." });
  hn.allowOnly(() => false);
  const other = hn.person(MAYA);
  for (const [cap, input] of [
    ["agents.team.set", { agentId: a.agentId, team: "Coders" }],
    ["agents.instruction.remove", { agentId: a.agentId, line: "Reply in two lines." }],
  ] as const)
    await assert.rejects(() => h[cap]!(other, input), (e) => ["permission.no_grant", "validation.not_found", "permission.not_found"].includes(codeOf(e)), cap);
});

test("a draft without an AI account uses the sentence, names no one, makes nothing, and points at a close agent", async () => {
  const hn = harness();
  await make(hn, "Developer", { role: "Developer who supports the dev team" });
  const before = (await call(hn, "agents.list", {})).agents.length;
  const d = await call(hn, "agents.draft", { sentence: "a developer to support the dev team" });
  assert.equal(d.drafted, false);
  assert.equal(d.role, "a developer to support the dev team");
  assert.deepEqual(d.similar.map((s) => s.name), ["Developer"]);
  assert.equal((await call(hn, "agents.list", {})).agents.length, before);
});

test("a model answer is read as plain lines, and nothing else in it counts", () => {
  assert.deepEqual(parseDraft("Sure!\nRole: Fix bugs.\nTeam: Coders\nDoes:\n- Read reports\n- Open a change\nName: Bob"), {
    role: "Fix bugs",
    team: "Coders",
    instructions: "- Read reports\n- Open a change",
  });
  assert.equal(parseDraft("I cannot help with that."), undefined);
  assert.deepEqual(closeTo("someone to run our channel", [{ agentId: "a", name: "Ledger", role: "Keeps the books" }]), []);
});

/** An AI account that answers every draft with `text`, and keeps what it was asked. */
const answering = (hn: Harness, text: string): { system: string } => {
  const asked = { system: "" };
  hn.world.handlers["engine.my_ai"] = () => ({ accounts: [{ ref: "#a", usable: true, kind: "subscription" }] });
  hn.world.handlers["engine.models.list"] = () => ({ models: [] });
  hn.world.handlers["engine.complete"] = (i) => ((asked.system = String(i["system"])), { text });
  return asked;
};

test("the job line of a draft says in plain words what the agent does, with no full stop to double", async () => {
  const hn = harness();
  const lines: [string, string][] = [
    ["Use when you need help with the rental flats..", "Helps with the rental flats"],
    ["Use this teammate when you need someone to chase late rent.", "Helps to chase late rent"],
    ["Use for recording repairs.", "Helps with recording repairs"],
    ["Use when a tenant writes in.", "Helps when a tenant writes in"],
    ["Looks after the rental flats.", "Looks after the rental flats"],
    ["Looks after the flats. Answers tenants.", "Looks after the flats; answers tenants"],
  ];
  for (const [said, shown] of lines) {
    answering(hn, `Role: ${said}\nTeam: Home`);
    assert.equal((await call(hn, "agents.draft", { sentence: "look after my flats" })).role, shown, said);
  }
});

test("the AI is asked what the agent does, and an answer with no job in it leaves the sentence, without its full stop", async () => {
  const hn = harness();
  const asked = answering(hn, "Role: Use when you need help...");
  const d = await call(hn, "agents.draft", { sentence: "Look after my rental flats." });
  assert.equal(d.role, "Look after my rental flats");
  assert.equal(d.drafted, false);
  assert.match(asked.system, /what this teammate does/);
  assert.doesNotMatch(asked.system, /when to use/);
});

test("a new agent without a team gets a colour nobody wears yet, while there is one", () => {
  const taken: string[] = [];
  for (const name of ["Clara", "Penny", "Scout", "Ada", "Milo", "June", "Otto", "Vera", "Hugo", "Lina", "Nils", "Pia"]) taken.push(faceSeed(newFace(name, taken)));
  assert.equal(new Set(taken.map((f) => recipeOf(f).colour)).size, MADE_COLOURS.length);
});

test("a face that another agent already wears is not given twice, also when the page sends it", async () => {
  const hn = harness();
  const first = await make(hn, "Ada");
  // the same face again: an agent this person can not see, or a second open tab
  const second = await make(hn, "Bo", { face: first.face });
  assert.notEqual(look(second.face), look(first.face));
  assert.equal(recipeOf(second.face).colour, recipeOf(first.face).colour);
  const free = faceSeed(newFace("Cy", [first.face, second.face]));
  assert.equal((await make(hn, "Cy", { face: free })).face, free, "a free face is kept as sent");
});
