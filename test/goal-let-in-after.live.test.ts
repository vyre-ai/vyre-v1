// An agent opens a goal, and then somebody is let in, on a real server: what the agent saw may be gone from the goal, so it does not write it back without asking.
import assert from "node:assert/strict";
import test from "node:test";
import { chat, turn, world } from "./carried-words-kit.ts";
import { goals } from "./goal-rename-kit.ts";
import type { Any } from "./goal-rename-kit.ts";
import { as, join } from "./support/people.ts";

/** Done one by one, each time a tool has answered and before the model is asked how to go on. */
const steps: Array<() => Promise<unknown>> = [];
/** Runs `fn` with the calls to the model going past `steps`. Around the whole world: the engine keeps the way out it finds when it starts. */
async function betweenCalls(fn: () => Promise<void>): Promise<void> {
  const real = globalThis.fetch;
  globalThis.fetch = async (u, i) => {
    const asked = steps.length > 0 && typeof i?.body === "string" && i.body.includes('"messages"') ? (JSON.parse(i.body) as { messages?: Array<{ role: string; content?: unknown }> }).messages : undefined;
    // Vyre may put a note of its own after the answer of a tool: so not the last message, but any since the order
    const order = asked?.findLastIndex((m) => m.role === "user" && /Order \d+ please/.test(JSON.stringify(m.content)) && !JSON.stringify(m.content).includes("<vyre-operator")) ?? -1;
    if (steps.length > 0 && order >= 0 && asked!.slice(order).some((m) => m.role === "tool")) await steps.shift()!();
    return real(u, i);
  };
  try {
    await fn();
  } finally {
    globalThis.fetch = real;
  }
}

test("somebody let in after the agent opened the goal does not read the old words in what the agent writes there", { timeout: 600_000 }, () => betweenCalls(() => world(async (w) => {
  const { call, make, open, goes, stops } = goals(w);
  const project = async (title: string): Promise<string> => {
    const p = await call("projects.create", { type: "project", title });
    await call("access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
    return p.projectId;
  };
  const person = { kind: "person", id: w.noah.id };
  // Mia stays out of all of it, so Noah is never the last member who could not open it
  const mia = await join(w.d, as(w.d, w.owner.token), "Member", "mia", "Mia");
  const sees = async (token: string, goalId: string): Promise<boolean> => (await as(w.d, token)("goals.get", { goalId })).status === 200;
  /** The agent opens the goal, the owner takes the words out and does `then`. Noah could not open it before and can now, unless `noah` says he could all along. */
  const opened = async (more: object, then: (goalId: string) => Promise<unknown>, noah: [boolean, boolean] = [false, true]): Promise<[string, string]> => {
    const { id } = await make({ outcome: "The old words", ...more });
    const c = await chat(w);
    assert.equal(await sees(w.noah.token, id), noah[0], "the premise: before");
    await turn(w, c, open(id));
    await call("goals.update", { goalId: id, outcome: "Clean" });
    await then(id);
    assert.equal(await sees(w.noah.token, id), noah[1], "the premise: after");
    return [id, c];
  };

  const helper = await opened({}, (goalId) => call("goals.update", { goalId, helpers: [person] }));
  await stops("a new helper", ...helper);
  await stops("opened again now that he is in: the words may be from before", ...helper, open(helper[0]));
  await goes("a new chat, opened with him in it", helper[0], await chat(w), "Now", open(helper[0]));
  // a goal with no project is private: whoever hands it on stays on it as a helper, or could not open it again
  await stops("a new owner", ...await opened({}, (goalId) => call("goals.update", { goalId, owner: w.noah.id, helpers: [{ kind: "person", id: w.owner.id }] })));

  const [shut, wide] = [await project("Shut"), await project("Wide")];
  await call("projects.members.set", { projectId: wide, principal: w.noah.id, role: "member" });
  await stops("moved into a project he is in", ...await opened({}, (goalId) => call("goals.update", { goalId, projectId: wide })));
  await stops("moved there from a closed one", ...await opened({ projectId: shut }, (goalId) => call("goals.update", { goalId, projectId: wide })));
  await stops("he joins its project", ...await opened({ projectId: shut }, () => call("projects.members.set", { projectId: shut, principal: w.noah.id, role: "member" })));

  await goes("the same people", ...await opened({ helpers: [person] }, async () => undefined, [true, true]), "Same");
  await goes("fewer people", ...await opened({ projectId: wide }, () => call("projects.members.remove", { projectId: wide, principal: w.noah.id }), [true, false]), "Fewer");
  await call("projects.members.set", { projectId: wide, principal: w.noah.id, role: "member" });
  // a helper who is taken out stays in the goal's chat, where the wanted result does not show
  await goes("out as a helper, still in its chat", ...await opened({ helpers: [person] }, (goalId) => call("goals.update", { goalId, helpers: [] }), [true, false]), "Left");
  await goes("he was in the project, and helps now", ...await opened({ projectId: wide }, (goalId) => call("goals.update", { goalId, helpers: [person] }), [true, true]), "Helps");
  await stops("the draft was started: every colleague opens its task now", ...await opened({}, (goalId) => call("goals.confirm", { goalId }), [false, false]));

  // the answer to a change, or a list, shows the agent the goal again
  const later: Any = (goalId: string) => ["goals_update", { goalId, deadline: Date.now() + 80 * 86_400_000 }];
  const list = (): Any => ["goals_list", { scope: "mine" }];
  const outAndIn = async (first: boolean, meanwhile: (goalId: string) => Any): Promise<[string, string]> => {
    const { id } = await make({ outcome: "Clean", helpers: [person] });
    const c = await chat(w);
    if (first) await turn(w, c, open(id));
    await call("goals.update", { goalId: id, helpers: [], title: "Zebra 310k" });
    assert.equal(await sees(w.noah.token, id), false, "the premise: out");
    const said = await turn(w, c, meanwhile(id));
    assert.match(said, /Zebra 310k/, "the premise: the answer shows it");
    await call("goals.update", { goalId: id, helpers: [person], title: "Before" });
    assert.equal(await sees(w.noah.token, id), true, "the premise: in again");
    return [id, c];
  };
  await stops("out while the agent changed the goal, and in again", ...await outAndIn(true, later));
  await stops("out while the agent looked at the list of goals, and in again", ...await outAndIn(true, list));
  await stops("the agent never opened the goal, and saw it in the answer to its change", ...await outAndIn(false, later));
  // both while the agent is still answering: he is in when it wakes and when it is done, and out only while it reads the list
  const mid = await make({ outcome: "Clean", helpers: [person] });
  const midChat = await chat(w);
  await turn(w, midChat, open(mid.id));
  steps.push(() => call("goals.update", { goalId: mid.id, helpers: [], title: "Zebra 340k" }), () => call("goals.update", { goalId: mid.id, helpers: [person], title: "Before" }));
  const listed = await turn(w, midChat, list());
  assert.equal(steps.length, 0, "the premise: out and in again, both in one answer");
  assert.match(listed, /Zebra 340k/, "the premise: the list shows it");
  assert.equal(await sees(w.noah.token, mid.id), true, "the premise: in again at the end");
  await stops("out and in again while the agent was answering", mid.id, midChat);
  const changed = await make({ helpers: [person] });
  const own = await chat(w);
  await turn(w, own, later(changed.id));
  await goes("changed twice, with the same people", changed.id, own, "Twice");

  const admin = await opened({}, async () => {
    const { roles } = await call("access.roles.list", {});
    await call("access.roles.assign", { subject: person, roleId: (roles as Any[]).find((r) => r.name === "Admin").id });
  }, [false, false]);
  // a goal with no project is private: becoming an admin lets nobody in
  await goes("he became an admin", ...admin, "Admin");
  assert.equal(await sees(mia.token, admin[0]), false, "the premise: Mia is a member who opens none of it");
})));
