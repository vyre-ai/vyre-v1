// An Automation is read by everyone who may open it. So an agent does not write in one, bring somebody to one, or save one as a template for all, when what it read is closed to one of them.
import test from "node:test";
import assert from "node:assert/strict";
import { forgetRead } from "../../../host/src/seams/answer-kept.ts";
import { clearReads, noteRead } from "../../../host/src/seams/answer-reads.ts";
import { harness, reasonOf } from "../fixtures/db.ts";
import { admin, alice, bob, goodDefinition } from "../fixtures/seed.ts";
import { calc, edit, type H, made, nodesOf, on, save, scout, typed } from "../fixtures/agent-wrote.ts";

type T = { after: (f: () => void) => void };
const task = { type: "task", id: "tsk_closed" };
const newChat = { ...(scout as object), thread: "thr_9" } as never;
const changed = save("a", "310k@acme.test");
const members = { authorize: () => true };
const notFor = (...who: string[]) => ({ closed: (id: string, r: { type: string }) => r.type === "task" && who.includes(id) });

function reads(t: T, asker: string = alice.id, resource: { type: string; id: string } = task): () => void {
  const forget = (): void => {
    clearReads("thr_1", "agt_scout", asker);
    forgetRead("thr_1", "agt_scout", resource);
  };
  noteRead({ thread: "thr_1", agent: "agt_scout", asker, resource });
  t.after(forget);
  return forget;
}
const refused = (p: Promise<unknown>, why?: string): Promise<void> => assert.rejects(p, (e) => reasonOf(e) === "not_open_to_everyone", why);
const spaces = async (h: H): Promise<string> => {
  const id = await made(h, alice, nodesOf(typed), null);
  await h.call("automations.promote", { automationId: id, confirm: true }, alice);
  return id;
};
const holds = (h: H, words: string): boolean =>
  ["automations_defs", "automations_drafts", "automations_proposals", "automations_versions"].some((x) => JSON.stringify(h.db.all(`SELECT * FROM ${x}`)).includes(words));
const change = (h: H, id: string, who: unknown = scout) => h.call("automations.update", { automationId: id, definition: goodDefinition({ nodes: [changed] }) } as never, who as never);
const openForTemplate = (h: H, id: string, who: unknown) => h.call("automations.get", { automationId: id }, { ...(who as object), callerCap: "templates.save" } as never);

test("an agent does not make an Automation for somebody from what it read for another person", async (t) => {
  reads(t, admin.id);
  const h = harness(notFor(alice.id));
  await refused(made(h, scout, nodesOf(changed), null));
  await refused(h.call("automations.draft.propose", { name: "Mail", summary: "310k", definition: goodDefinition({ nodes: [changed] }) } as never, scout));
  assert.equal(holds(h, "310k"), false);
});

test("an agent makes one from what the person it works for may open", async (t) => {
  reads(t);
  const h = harness(notFor(bob.id));
  await made(h, scout, nodesOf(changed), null);
  assert.equal(holds(h, "310k"), true);
});

test("an agent does not write in a Space Automation that somebody can open who may not open what it read", async (t) => {
  const h = harness({ ...members, ...notFor(bob.id) });
  const id = await spaces(h);
  reads(t);
  const definition = goodDefinition({ nodes: [changed] });
  await refused(change(h, id));
  await refused(h.call("automations.update", { automationId: id, name: "310k" } as never, scout), "a name is read by all of them too");
  await refused(h.call("automations.draft.propose", { automationId: id, summary: "310k", definition } as never, scout));
  await on(h, id);
  await refused(h.call("automations.draft.save", { automationId: id, definition } as never, scout));
  assert.equal(holds(h, "310k"), false);
});

test("an agent writes in it when everyone who can open it may open what it read, and a person always may", async (t) => {
  reads(t);
  const open = harness(members);
  await change(open, await spaces(open));
  assert.equal(holds(open, "310k"), true);
  const h = harness({ ...members, ...notFor(bob.id) });
  await change(h, await spaces(h), alice);
  assert.equal(holds(h, "310k"), true);
  const elsewhere = harness({ ...members, ...notFor(bob.id) });
  await change(elsewhere, await spaces(elsewhere), newChat);
  assert.equal(holds(elsewhere, "310k"), true, "a new chat starts clean");
});

test("while nobody can say who is in the company, an agent that read something does not write in a Space Automation", async (t) => {
  let known = true;
  const everyone = (): string[] => {
    if (!known) throw new Error("access is being read again");
    return ["usr_alice"];
  };
  const h = harness({ ...members, everyone });
  const id = await spaces(h);
  known = false;
  await change(h, id, newChat);
  reads(t);
  await refused(change(h, id));
});

test("having opened the Automation itself holds nothing back", async (t) => {
  const h = harness();
  const id = await made(h, alice, nodesOf(typed), null);
  await h.call("automations.followers.add", { automationId: id, follower: bob.id }, alice);
  reads(t, alice.id, { type: "automation", id });
  await change(h, id);
});

test("an agent does not bring somebody to what it wrote from something closed to them, also from a new chat", async (t) => {
  const forget = reads(t);
  const h = harness(notFor(bob.id));
  const id = await made(h, scout, nodesOf(changed), null);
  forget();
  const follow = (who: unknown, follower: string) => h.call("automations.followers.add", { automationId: id, follower }, who as never);
  await refused(follow(newChat, bob.id));
  assert.equal(h.calls.some((c) => c.cap === "access.share"), false);
  await refused(follow(newChat, "grp_sales"), "nobody can say who is in a group, now or later");
  await follow(newChat, admin.id);
  await follow(alice, bob.id);
});

test("an agent does not hand a Space Automation to somebody who may not open what stands in it", async (t) => {
  const forget = reads(t);
  const h = harness({ ...members, ...notFor(bob.id) });
  const id = await made(h, scout, nodesOf(changed), null);
  await h.call("automations.promote", { automationId: id, confirm: true }, alice);
  forget();
  const hand = (who: unknown, ownerId: string) => h.call("automations.set_owner", { automationId: id, ownerId }, who as never);
  await refused(hand(newChat, bob.id));
  await hand(alice, bob.id);
});

test("an agent does not move an Automation to the Space when what stands in it was read from something closed to anyone there", async (t) => {
  const forget = reads(t);
  const calls = { "engine.turn.asked_by": () => ({ askedBy: { person: alice.id, messageIds: ["msg_1"], at: 1 } }) };
  const h = harness({ ...members, ...notFor(bob.id), calls });
  const id = await made(h, scout, nodesOf(changed), null);
  forget();
  const move = (who: unknown) => h.call("automations.promote", { automationId: id, confirm: true }, who as never);
  await refused(move(newChat));
  await move(alice);
});

test("an agent does not save as a template what it wrote from something closed to anyone, until the person it read it for said yes", async (t) => {
  const forget = reads(t);
  const h = harness(notFor(bob.id));
  const id = await made(h, scout, nodesOf(changed), null);
  forget();
  await refused(openForTemplate(h, id, newChat));
  await h.call("automations.get", { automationId: id }, newChat);
  await openForTemplate(h, id, alice);
  await on(h, id);
  await openForTemplate(h, id, newChat);
});

test("a step a person changed only partly still holds what the agent had read for somebody else", async (t) => {
  let shut = false;
  const h = harness({ ...members, closed: (id, r) => shut && r.type === "task" && id === bob.id });
  const id = await made(h, alice, nodesOf(calc), null);
  await h.call("automations.promote", { automationId: id, confirm: true }, alice);
  const lines = (more: string): object => ({ nodes: [{ ...calc, input: { ...calc.input, source: `const at = ['eve','310k.test'].join('@');\nreturn { email: at${more} };` } }] });
  const forget = reads(t);
  await edit(h, id, scout, lines(""));
  forget();
  await edit(h, id, admin, lines(", mine: 1"));
  shut = true;
  await refused(h.call("automations.set_owner", { automationId: id, ownerId: bob.id }, newChat));
});

test("the name of a folder is read by the whole company: an agent does not make it from what one of them may not open", async (t) => {
  const h = harness({ ...members, ...notFor(bob.id) });
  const folders = (): string => JSON.stringify(h.db.all("SELECT name FROM automations_groups"));
  const { group } = await h.call("automations.groups.create", { name: "Mail" } as never, scout);
  reads(t);
  const rename = (who: unknown) => h.call("automations.groups.rename", { groupId: group.id ?? group.groupId, name: "310k at most" } as never, who as never);
  await refused(h.call("automations.groups.create", { name: "310k" } as never, scout));
  await refused(rename(scout));
  assert.doesNotMatch(folders(), /310k/);
  await rename({ ...(scout as object), thread: "thr_folder" });
  assert.match(folders(), /310k/, "a new chat starts clean");
});
