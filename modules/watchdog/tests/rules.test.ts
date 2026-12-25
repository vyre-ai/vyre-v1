// Who may give, see and take away a rule.
import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN, ALINA, CALLS, CHAT, failed, harness, ME } from "../fixtures/harness.ts";

const RULE = "Tell me if spending passes $300 in a day";
const here = { projectId: CALLS };
const add = "watchdog.rules.add",
  list = "watchdog.rules.list",
  remove = "watchdog.rules.remove";

test("a rule comes back with what Vyre understood", async () => {
  const w = harness();
  const { rule } = await w.call(add, { text: `  ${RULE} `, ...here });
  assert.equal(rule.text, RULE);
  assert.equal(rule.checks, "Spending in this project is more than $300 in one day");
  assert.equal(rule.state, "new");
  assert.deepEqual((await w.call(list, here, ALINA)).rules, [rule], "everyone in the project sees it");
});

test("a rule Vyre cannot check is refused, not saved", async () => {
  const w = harness();
  assert.equal(await failed(w.call(add, { text: "Tell me if a client is angry", ...here })), "validation.bad_input");
  assert.deepEqual((await w.call(list, here)).rules, []);
});

test("an agent or a program cannot add or remove a rule, also not through its person's sign-in", async () => {
  const w = harness();
  const { rule } = await w.call(add, { text: RULE, ...here });
  for (const who of [{ id: "agt_rook", kind: "agent" }, { id: ME, forAgent: "agt_rook" }, { id: "system", kind: "system" }]) {
    assert.equal(await failed(w.call(add, { text: RULE, ...here }, who)), "permission.no_grant");
    assert.equal(await failed(w.call(remove, { ruleId: rule.ruleId }, who)), "permission.no_grant");
  }
  assert.equal((await w.call(list, here)).rules.length, 1);
});

test("a project's rule needs edit access, the whole Space's an admin", async () => {
  const w = harness();
  assert.equal(await failed(w.call(add, { text: RULE, ...here }, ALINA)), "permission.no_grant");
  assert.equal(await failed(w.call(add, { text: RULE })), "permission.no_grant");
  const { rule } = await w.call(add, { text: RULE }, ADMIN);
  assert.equal(rule.scope, "space");
  assert.equal(await failed(w.call(list, {}, ME)), "permission.no_grant");
  assert.equal(await failed(w.call(remove, { ruleId: rule.ruleId }, ME)), "validation.not_found");
  assert.equal(await failed(w.call(list, here, "usr_stranger")), "permission.no_grant");
});

test("a project shows the Space's rules only to who may see them", async () => {
  const w = harness();
  await w.call(add, { text: RULE }, ADMIN);
  await w.call(add, { text: "Never spend more than $9 a day", ...here });
  assert.deepEqual((await w.call(list, here, ADMIN)).rules.map((r: { scope: string }) => r.scope), ["space", "project"]);
  assert.deepEqual((await w.call(list, here, ME)).rules.map((r: { scope: string }) => r.scope), ["project"]);
});

test("a chat's rule belongs to the chat: who is not in it cannot see, add or remove one", async () => {
  const w = harness();
  const { rule } = await w.call(add, { text: RULE, threadId: CHAT });
  assert.equal(rule.projectId, CALLS);
  for (const [cap, input] of [[add, { text: RULE, threadId: CHAT }], [list, { threadId: CHAT }]] as const) assert.ok(await failed(w.call(cap, input, ADMIN)));
  assert.equal(await failed(w.call(remove, { ruleId: rule.ruleId }, ADMIN)), "validation.not_found", "an editor of the project who is not in the chat");
  assert.equal(await failed(w.call(add, { text: RULE, threadId: "thr_own" })), "validation.bad_input", "a chat outside projects");
  assert.equal(await failed(w.call(add, { text: RULE, threadId: CHAT, ...here })), "validation.bad_input", "two places at once");
  assert.equal((await w.call(remove, { ruleId: rule.ruleId })).removed, true);
});

test("an agent reads a chat's rules only from inside that chat, so another chat's people are not told", async () => {
  const w = harness();
  await w.call(add, { text: RULE, threadId: CHAT });
  const agent = { id: ME, forAgent: "agt_rook" };
  assert.equal(await failed(w.call(list, { threadId: CHAT }, { ...agent, thread: "thr_own" })), "permission.no_grant");
  assert.equal((await w.call(list, { threadId: CHAT }, { ...agent, thread: CHAT })).rules.length, 1);
});

test("news of a rule goes to the project's people, and of a chat's or the Space's rule to nobody else", async () => {
  const w = harness();
  await w.call(add, { text: RULE, ...here });
  assert.equal(w.events[0]?.opts?.vis, "participants");
  await w.call(add, { text: RULE, threadId: CHAT });
  assert.equal(w.events[0]?.opts?.vis, "private");
  await w.call(add, { text: RULE }, ADMIN);
  assert.equal(w.events[0]?.opts?.vis, "private");
});

test("there is an end to how many rules a place holds", async () => {
  const w = harness();
  for (let i = 0; i < 50; i++) await w.call(add, { text: RULE, ...here });
  assert.equal(await failed(w.call(add, { text: RULE, ...here })), "validation.precondition_failed");
});

test("a chat that only names its project takes a rule, as a project's main chat does", async () => {
  const w = harness();
  w.world.chatScope = {};
  const { rule } = await w.call(add, { text: RULE, threadId: CHAT });
  assert.equal(rule.projectId, CALLS);
});

test("a writer hears that someone else removed their rule, and nothing when they did it themselves", async () => {
  const w = harness();
  const mine = async (): Promise<string> => (await w.call(add, { text: RULE, ...here })).rule.ruleId;
  await w.call(remove, { ruleId: await mine() });
  assert.equal(w.world.notices.length, 0);
  await w.call(remove, { ruleId: await mine() }, ADMIN);
  assert.equal(w.world.notices.length, 1);
  const n = w.world.notices[0]!;
  assert.deepEqual([n.to, n.data.title, n.body], [ME, "Dana removed your rule", `Your rule was: ${RULE}`]);
  w.world.noticesFail = true;
  assert.equal((await w.call(remove, { ruleId: await mine() }, ADMIN)).removed, true, "a notice that fails does not keep the rule");
});
