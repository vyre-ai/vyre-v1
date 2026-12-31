// Who counts as a reader of a goal, before and after Start, on a real server: a guest only when they may open that goal. An agent that has read what guests may not open changes the title.
import assert from "node:assert/strict";
import test from "node:test";
import { joinGuest } from "./guest-channel-kit.ts";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { chat, key, turn, world } from "./carried-words-kit.ts";
import type { Call, Channel } from "./carried-words-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

test("an agent that read company words renames a goal: it asks only when a guest may open the goal", { timeout: 400_000 }, () => world(async (w) => {
  const call = async (cap: string, i: object): Promise<Any> => ok(w.d, w.owner.token, cap as never, { ...key(), ...i } as never);
  const channel = async (name: string): Promise<Channel> => (await call("channels.create", { name, visibility: "public", memberIds: [w.noah.id], agentIds: [w.agent] })).channel;
  const [company, partners] = [await channel("company"), await channel("partners")];
  await call("chat.post", { threadId: company.mainThreadId, body: "sourcewords of the company" });
  const guest = await joinGuest(w.d, (await call("threads.invite_guest", { threadId: partners.mainThreadId, email: "gwen@example.com", level: "reply" })).link, "gwen", "Gwen");
  const g = as(w.d, guest.token);
  await pumped(w.d, "the guest is in", async () => ((await g("channels.get", { channelId: partners.channelId })).status === 200 ? true : null));
  assert.notEqual((await g("chat.messages.list", { threadId: company.mainThreadId })).status, 200, "the guest can not read the source");

  const projectId = /prj_[A-Za-z0-9-]+/.exec(JSON.stringify(await call("projects.create", { title: "Shared job", type: "project" })))?.[0] ?? "";
  assert.ok(projectId, "the project was made");
  await call("access.share", { resource: { type: "project", id: projectId }, subject: { kind: "person", id: guest.personId }, level: "view" });
  await call("access.share", { resource: { type: "project", id: projectId }, subject: { kind: "agent", id: w.agent }, level: "edit" });

  const goal = async (more: object): Promise<string> =>
    (await call("goals.create", { title: "Before", leadAgentId: w.agent, deadline: Date.now() + 90 * 86_400_000, finish: { kind: "owner", line: "done" }, start: false, ...more })).goal.id;
  const title = async (goalId: string): Promise<string> => (await call("goals.get", { goalId })).goal.title;
  const source: Call = ["chat_messages_list", { threadId: company.mainThreadId }];
  const secret: Call = ["tasks_get", { taskId: w.closed }];
  const helpers = [{ kind: "person", id: guest.personId }];
  // what a colleague's card says is the same for every colleague, and a guest is not shown it
  const card: Call = ["access_principals_get", { principal: { kind: "person", id: w.owner.id } }];

  for (const [what, more, read, asks] of [
    ["a draft only members can open", {}, source, false],
    ["a started goal only members can open", { start: true }, source, false],
    ["a draft in a project the guest can open", { projectId }, source, true],
    ["a draft in that project, after a list of all goals", { projectId }, ["goals_list", { scope: "all" }], true],
    ["a draft the guest helps with", { helpers }, source, true],
    ["a started goal the guest helps with", { helpers, start: true }, source, true],
    ["a draft, after something a colleague may not open", {}, secret, true],
    ["a started goal only members can open, after a look at who the owner is", { start: true }, card, false],
    ["a started goal in a project the guest can open, after a look at who the owner is", { projectId, start: true }, card, true],
  ] as Array<[string, object, Call, boolean]>) {
    const goalId = await goal(more);
    // the premise: the guest sees the goal exactly when they were let in
    assert.equal((await g("goals.get", { goalId })).status === 200, "projectId" in more || "helpers" in more, `${what}: who can open it`);
    const said = await turn(w, await chat(w), read, ["goals_update", { goalId, title: "After" }]);
    console.log(`GOAL ${what}: ${said.slice(0, 300)}`);
    assert.equal(await title(goalId), asks ? "Before" : "After", `${what}: ${said.slice(0, 400)}`);
    // the chat asks nothing, so what would wait for a yes is refused
    assert.equal(said.includes("permission.never_ask"), asks, `${what}: ${said.slice(0, 400)}`);
    if (!asks) continue;
    // the stop is for the words: without having read them, the same change goes through
    const clean = await turn(w, await chat(w), ["goals_update", { goalId, title: "Clean" }]);
    assert.equal(await title(goalId), "Clean", `${what}, nothing read: ${clean.slice(0, 400)}`);
  }

  // a step an agent starts is announced to nobody, and its title is shown on the goal: a stranger's words can come in with it
  await ok(w.d, guest.token, "chat.post", { threadId: partners.mainThreadId, body: "strangerwords", ...key() });
  const markedBy = async (goalId: string): Promise<boolean> => {
    const reader = await chat(w);
    assert.match(await turn(w, reader, ["goals_get", { goalId }]), /"goal"/, "the premise: the goal was opened");
    return w.d.db!.all("SELECT 1 FROM gate_taint WHERE thread_id = ?", reader).length > 0;
  };
  const step = async (goalId: string, ...before: Call[]): Promise<void> =>
    assert.match(await turn(w, await chat(w), ...before, ["goals_step", { goalId, stepId: "s1", title: "strangerwords" }]), /started/, "the premise: the step was started");
  const [own, strangers] = [await goal({}), await goal({})];
  await step(own);
  assert.equal(await markedBy(own), false, "a step in the agent's own words");
  await step(strangers, ["chat_messages_list", { threadId: partners.mainThreadId }]);
  assert.equal(await markedBy(strangers), true, "a step by an agent that had read a stranger's words");
  // a guest who only looks at how far a goal is wrote nothing on it
  const looked = await goal({ helpers });
  assert.equal((await g("goals.progress", { ...key(), goalId: looked })).status, 200, "the premise: the guest may look");
  assert.equal(await markedBy(looked), false, "a goal a guest only looked at");
  // a guest's own step: the warning stays on the goal when the guest is let into the team afterwards
  const guests = await goal({ helpers });
  assert.equal((await g("goals.step", { ...key(), goalId: guests, stepId: "s1", title: "strangerwords" })).status, 200, "the premise: the guest started a step");
  await call("access.roles.assign", { subject: { kind: "person", id: guest.personId }, roleId: "rol_member" });
  await pumped(w.d, "the guest is a member", async () => ((await g("chat.messages.list", { threadId: company.mainThreadId })).status === 200 ? true : null));
  assert.equal(await markedBy(guests), true, "a step a guest started before they became a member");
}));
