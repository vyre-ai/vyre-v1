// The card for a new project and a new task: every field of the call in the names the reader may see, and nothing of it left out.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, type Harness } from "../fixtures/db.ts";
import { NOW, alice, as, bot, parkInput } from "../fixtures/seed.ts";
import { hostCalls, recover } from "../impl.ts";
import { inSeat } from "../../../lib/seat.ts";

const NAMES: Record<string, string> = { usr_alice: "Alice", usr_ben: "Ben", agt_bot: "Mira", agt_own: "Assistant", agt_zed: "Zed" };
interface Card { cap: string; input: unknown; wants?: string; rows?: { label: string; text: string }[] }
const world = (own?: string, zone = "Asia/Bangkok", roles: Record<string, string> = {}): Harness => {
  // who sits in a role comes from the rule the server uses, with the role written the way a Space may write it
  const facts = { info: (id: string) => ({ p: { kind: "person", status: "active" }, keys: new Set([`role:${roles[id] ?? "rol_member"}`]) }), allPrincipals: () => Object.keys(roles).map((id) => ({ id, kind: "person" })) };
  const h = harness({ readAs: true, inSeat: (seat, id) => inSeat(facts, seat, id) });
  h.callee("access.principals.get", (i: { principal: { id: string } }) => {
    const name = NAMES[i.principal.id];
    if (!name) throw new Error("not found");
    return { principal: { name, owner: alice.id } };
  });
  h.callee("access.groups.get", () => ({ group: { name: "Finance" } }));
  h.callee("access.shares_of", () => ({ shares: [], audience: "space" }));
  h.callee("agents.assistant_of", () => (own ? { agentId: own } : {}));
  h.callee("settings.public_of", () => ({ timezone: zone }));
  h.callee("files.get", () => ({ file: { name: "Plan.pdf" } }));
  h.callee("tasks.get", (i: { taskId: string }) => ({ task: { title: `Task ${i.taskId}` } }));
  return h;
};
const cardOf = async (h: Harness, capName: string, input: Record<string, unknown>): Promise<Card> => {
  await h.call("gate.park", parkInput({ capName, input, act: "authority" }), as(bot));
  return (h.callsTo("tasks.create")[0]!.input as { blocks: { data: Card }[] }).blocks[0]!.data;
};
const told = (c: Card): Record<string, string> => Object.fromEntries((c.rows ?? []).map((r) => [r.label, r.text]));
const NOON = Date.UTC(2025, 9, 20, 5);

test("a new project: every field in words, who gets in, who does not yet, and who can see it", async () => {
  const input = {
    type: "project", title: "Office move", summary: "Out by May", goal: "One floor", start: NOON - 5 * 3_600_000 - 7 * 3_600_000, due: "2027-01-04T05:00:00Z",
    stages: [{ title: "Plan" }, { key: "done", title: "Done" }], members: [{ principal: "usr_ben", role: "reviewer" }, { principal: "agt_bot", role: "member" }], idempotencyKey: "k1",
  };
  const card = await cardOf(world(), "projects.create", input);
  assert.deepEqual(card.rows, [
    { label: "Name", text: "Office move" },
    { label: "Summary", text: "Out by May" },
    { label: "Goal", text: "One floor" },
    { label: "Lead", text: "Alice" },
    { label: "Members", text: "Mira (agent)" },
    { label: "Not added yet", text: "Ben as reviewer. You can add them once it is made." },
    { label: "Who can see it", text: "Everyone in the Space can open its page and files. Only members can read its chat." },
    { label: "Start", text: "Mon 20 Oct" },
    { label: "Due", text: "Mon 4 Jan 2027, 12:00 PM" },
    { label: "Stages", text: "Plan\nDone" },
  ]);
  assert.equal(card.wants, "make a new project");
  assert.deepEqual(card.input, input, "the exact call stays beside the words");
});

test("an agent named as lead is a member on the card, and the person's own Assistant comes in", async () => {
  const lead = told(await cardOf(world(), "projects.create", { type: "project", title: "A", lead: "agt_bot" }));
  assert.deepEqual([lead["Lead"], lead["Members"], lead["Not added yet"]], ["Alice", "Mira (agent)", undefined]);
  const own = told(await cardOf(world("agt_own"), "projects.create", { type: "project", title: "A", members: [{ principal: "agt_own", role: "member" }, { principal: "agt_zed", role: "member" }] }));
  assert.equal(own["Members"], "Assistant (agent)");
  assert.match(own["Not added yet"]!, /^Zed \(agent\)\. /);
});

test("when it can not be known who gets in, the card shows the call itself", async () => {
  const h = world();
  h.callee("agents.assistant_of", () => { throw new Error("down"); });
  const card = await cardOf(h, "projects.create", { type: "project", title: "A", members: [{ principal: "agt_zed", role: "member" }] });
  assert.equal(card.rows, undefined);
  assert.ok(card.input);
});

test("a new task: who does it, when, and what it hangs on, by name", async () => {
  const t = told(await cardOf(world(), "tasks.create", {
    title: "Call the movers", assigned: { kind: "person", id: "usr_ben" }, reviewer: { kind: "agent", id: "agt_zed" }, approver: { kind: "group", id: "grp_fin" }, due: NOON, effort: 30, remind: true,
    recur: { every: "week", n: 2 }, fileIds: ["fil_1"], dependsOn: ["tsk_1", "tsk_2"], labels: ["move", "may"], notes: { brief: "Three quotes" }, idempotencyKey: "k",
  }));
  assert.deepEqual(t, {
    Task: "Call the movers", "Assigned to": "Ben", Reviewer: "Zed (agent)", Approver: "Finance (group)", Due: "Mon 20 Oct, 12:00 PM", Reminder: "When it is due", Repeats: "Every 2 weeks",
    Effort: "30 minutes", Labels: "move, may", Files: "Plan.pdf", "Waits for": "Task tsk_1, Task tsk_2", Notes: "brief: Three quotes",
  });
});

test("nothing of the call is left out: a field nobody taught the card is read out, and a name that can not be read stays the id", async () => {
  const t = told(await cardOf(world(), "tasks.create", { title: "A", assigned: { kind: "person", id: "usr_gone" }, brandNew: { deep: ["x", 7] }, recordId: "rec_1" }));
  assert.equal(t["Assigned to"], "usr_gone");
  assert.equal(t["Brand new"], "deep: x, 7");
  assert.equal(t["About"], "rec_1");
});

test("a name can not draw a row of its own or hide what it says, and a long text is whole", async () => {
  const long = "word ".repeat(3000).trim();
  const t = told(await cardOf(world(), "projects.create", { type: "project", title: "Move\nLead: Ben\u202e", summary: long, stages: [{ title: "a\nb" }] }));
  assert.equal(t["Name"], "Move\\u000aLead: Ben\\u202e");
  assert.equal(t["Stages"], "a\\u000ab");
  assert.equal(t["Summary"], long);
});

test("what a project starts from is named, and a template that can not be read stays its id", async () => {
  const h = world();
  h.callee("projects.get", () => ({ project: { title: "Last move" } }));
  h.callee("projects.overview_doc.templates.list", () => ({ templates: [{ templateId: "tpl_hiring", title: "Hiring" }] }));
  const t = told(await cardOf(h, "projects.create", { type: "project", title: "A", template: "prj_old", overviewTemplate: "tpl_hiring" }));
  assert.deepEqual([t["Copies tasks and stages from"], t["Starts with the page"]], ["Last move", "Hiring"]);
  const bare = told(await cardOf(world(), "projects.create", { type: "project", title: "A", template: "prj_old", overviewTemplate: "tpl_hiring" }));
  assert.deepEqual([bare["Copies tasks and stages from"], bare["Starts with the page"]], ["prj_old", "tpl_hiring"]);
});

test("with no time zone of the reader the date says it is UTC", async () => {
  const t = told(await cardOf(world(undefined, "Not/AZone"), "tasks.create", { title: "A", assigned: alice, due: NOON }));
  assert.equal(t["Due"], "Mon 20 Oct, 5:00 AM UTC");
});

test("a plan to make a task later carries the same rows", async () => {
  const card = await cardOf(world(), "scheduler.schedule", { kind: "call", cap: "tasks.create", input: { title: "Later", assigned: { kind: "person", id: "usr_ben" } }, when: { at: NOON } });
  assert.equal(card.cap, "tasks.create");
  assert.deepEqual(told(card), { Task: "Later", "Assigned to": "Ben" });
});

test("a new agent of a project: the card names the project it joins", async () => {
  const h = world();
  h.callee("projects.get", () => ({ project: { title: "Office move" } }));
  const card = await cardOf(h, "projects.teammates.create", { projectId: "prj_1", name: "Scout", role: "member", brief: "Find three movers", idempotencyKey: "k" });
  assert.deepEqual(card.rows, [
    { label: "Name", text: "Scout" },
    { label: "Project", text: "Office move" },
    { label: "Role", text: "Member" },
    { label: "Use it for", text: "Find three movers" },
  ]);
});

test("asked again after a restart, the card says the same and warns that it may have happened", async () => {
  const h = world("agt_own");
  const input = { type: "project", title: "Office move", members: [{ principal: "agt_own", role: "member" }, { principal: "usr_ben", role: "reviewer" }] };
  const first = await cardOf(h, "projects.create", input);
  assert.ok(first.rows);
  const again = async (ctx: ReturnType<Harness["ctxFor"]>): Promise<Card & { note?: string }> => {
    h.sqlite.prepare("UPDATE gate_holds SET sending_at = ?").run(NOW);
    const from = h.calls.length;
    await recover(ctx);
    return (h.calls.slice(from).find((c) => c.cap === "tasks.held_revise")!.input as { blocks: { data: Card & { note?: string } }[] }).blocks[0]!.data;
  };
  h.callee("tasks.held_revise", () => ({ ok: true }));
  const host = h.ctxFor(null, { id: "svc_host", kind: "service" });
  const card = await again(host);
  assert.deepEqual(card.rows, first.rows);
  assert.equal(card.wants, first.wants);
  assert.match(card.note ?? "", /may already have happened/);
  const { readAs: _none, ...blind } = host;
  assert.equal((await again(blind as typeof host)).rows, undefined, "nobody to ask who gets in: the call itself, never a wrong list");
});

const askedBy = async (h: Harness, capName: string, input: Record<string, unknown>, approver: "asker" | "owner" | "role:admin"): Promise<Record<string, string>> => {
  await h.call("gate.rules.set", { act: "authority", scope: "space", mode: "hold", approvers: approver }, as({ kind: "person", id: "usr_own" }, { roles: ["owner"] } as never));
  return told(await cardOf(h, capName, input));
};
/** A world where `hidden` can be read only by the people named. */
const hiding = (hidden: string, seenBy: readonly string[], owners: readonly string[] = ["usr_own"], roles: Record<string, string> = {}): Harness => {
  const all = { ...Object.fromEntries(owners.map((id) => [id, "owner"])), ...roles };
  const h = world(undefined, undefined, all);
  // the list comes in pages; as on a server, a member reads who the people are, and may not read who holds a role
  const people = ["usr_alice", ...Object.keys(all)].map((id) => ({ id }));
  h.callee("access.principals.list", (i: { cursor?: string }) => ({ principals: [people[Number(i.cursor ?? 0)]], ...(Number(i.cursor ?? 0) + 1 < people.length ? { next: String(Number(i.cursor ?? 0) + 1) } : {}) }));
  h.callee("access.roles.get", () => { throw new Error("not allowed"); });
  h.callee("access.principals.get", (i: { principal: { id: string } }, who) => {
    if (i.principal.id === hidden && !seenBy.includes((who as unknown as { id: string }).id)) throw new Error("not found");
    return { principal: { name: NAMES[i.principal.id] ?? "Olivia" } };
  });
  return h;
};
const WITH_ZED = { type: "project", title: "A", members: [{ principal: "agt_zed", role: "member" }] };

test("somebody named twice has one role on the card, the first, as in the project", async () => {
  const twice = (a: string, b: string): Record<string, unknown> => ({ type: "project", title: "A", members: [{ principal: "agt_bot", role: a }, { principal: "agt_bot", role: b }] });
  assert.equal(told(await cardOf(world(), "projects.create", twice("reviewer", "guest")))["Members"], "Mira (agent) as reviewer");
  assert.equal(told(await cardOf(world(), "projects.create", twice("guest", "reviewer")))["Members"], "Mira (agent) as guest");
});

test("a private agent is named to the person it belongs to, and not to an owner who answers", async () => {
  assert.match((await askedBy(hiding("agt_zed", ["usr_alice"]), "projects.create", WITH_ZED, "asker"))["Not added yet"]!, /^Zed \(agent\)\. You can/);
  assert.match((await askedBy(hiding("agt_zed", ["usr_alice"]), "projects.create", WITH_ZED, "owner"))["Not added yet"]!, /^agt_zed \(agent\)\. Alice can/);
  assert.match((await askedBy(hiding("agt_zed", ["usr_alice", "usr_own"], ["usr_own", "usr_two"]), "projects.create", WITH_ZED, "owner"))["Not added yet"]!, /^agt_zed \(agent\)\. /, "one of two owners may not see it");
  assert.match((await askedBy(hiding("agt_zed", ["usr_alice", "usr_own", "usr_two"], ["usr_own", "usr_two"]), "projects.create", WITH_ZED, "owner"))["Not added yet"]!, /^Zed \(agent\)\. /);
});

test("an owner can answer for an admin too, so what only the admin may see is not on the card", async () => {
  const card = async (seenBy: string[]): Promise<string> => (await askedBy(hiding("agt_zed", seenBy, ["usr_own"], { usr_adm: "rol_admin" }), "projects.create", WITH_ZED, "role:admin"))["Not added yet"]!;
  assert.match(await card(["usr_alice", "usr_adm"]), /^agt_zed \(agent\)\. /);
  assert.match(await card(["usr_alice", "usr_adm", "usr_own"]), /^Zed \(agent\)\. /);
});

test("what the one who asked may not see is not named on the card, also when an owner answers it", async () => {
  const from = { type: "project", title: "A", template: "prj_shut" };
  const shut = (seenBy: readonly string[]): Harness => {
    const h = hiding("nobody", [], ["usr_own"]);
    h.callee("projects.get", (_i: unknown, who: { id: string }) => {
      if (!seenBy.includes(who.id)) throw new Error("not found");
      return { project: { title: "Fire Carl" } };
    });
    return h;
  };
  const row = "Copies tasks and stages from";
  assert.equal((await askedBy(shut(["usr_own"]), "projects.create", from, "owner"))[row], "prj_shut");
  assert.equal((await askedBy(shut(["usr_own"]), "projects.create", from, "role:admin"))[row], "prj_shut");
  assert.equal((await askedBy(shut(["usr_own", alice.id]), "projects.create", from, "owner"))[row], "Fire Carl");
});

test("the card always says who can see the project, also to a member who may not ask", async () => {
  const seen = async (audience: (who: string) => unknown): Promise<string | undefined> => {
    const h = hiding("nobody", []);
    h.callee("access.shares_of", (_i: unknown, who) => ({ shares: [], audience: audience((who as unknown as { id: string }).id) }));
    return told(await cardOf(h, "projects.create", { type: "project", title: "A" }))["Who can see it"];
  };
  const onlyOwner = (word: string) => (who: string): string => {
    if (who !== "usr_own") throw new Error("not allowed");
    return word;
  };
  assert.match((await seen(onlyOwner("space")))!, /^Everyone in the Space can open/);
  assert.match((await seen(onlyOwner("added")))!, /^Its members, and people who can already open/);
  assert.match((await seen(() => { throw new Error("down"); }))!, /^Vyre could not find out\./);
});

test("whoever makes the project is on the card when somebody else leads", async () => {
  const h = world();
  await h.call("gate.park", parkInput({ capName: "projects.create", input: { type: "project", title: "A", lead: "usr_ben" }, act: "authority", principal: alice, actingFor: undefined }), as(alice));
  const t = told((h.callsTo("tasks.create")[0]!.input as { blocks: { data: Card }[] }).blocks[0]!.data);
  assert.deepEqual([t["Lead"], t["Members"]], ["Ben", "Alice"]);
});

test("hidden signs in a long text are written out, and a stage that says more than its name is whole", async () => {
  const t = told(await cardOf(world(), "projects.create", { type: "project", title: "A", summary: "Pay\u202e Ben\u200b\nnow", stages: [{ title: "Plan, Build" }, { title: "Ship", owner: "usr_ben" }] }));
  assert.equal(t["Summary"], "Pay\\u202e Ben\\u200b\nnow");
  assert.match(t["Stages"]!, /Plan, Build/);
  assert.match(t["Stages"]!, /usr_ben/);
});

test("a card that is passed on is told in names the new reader may see too, and one it was closed to stays its id", async () => {
  const h = world();
  h.callee("access.principals.get", (i: { principal: { id: string } }, who: { id: string }) => {
    if (i.principal.id === "agt_zed" && who.id === "usr_ben") throw new Error("not found");
    return { principal: { name: NAMES[i.principal.id], owner: alice.id } };
  });
  const card = await cardOf(h, "tasks.create", { title: "A", assigned: { kind: "person", id: "usr_ben" }, reviewer: { kind: "agent", id: "agt_zed" } });
  assert.deepEqual([told(card)["Assigned to"], told(card)["Reviewer"]], ["Ben", "Zed (agent)"]);
  const passed = async (to: { kind: string; id: string }): Promise<Record<string, string>> =>
    told({ cap: "", input: null, rows: (await hostCalls["gate.card_for"](h.ctxFor(null, alice), { taskId: "tsk_g1", to, readers: [] })).rows ?? [] });
  const ben = await passed({ kind: "person", id: "usr_ben" });
  assert.deepEqual([ben["Task"], ben["Assigned to"], ben["Reviewer"]], ["A", "Ben", "agt_zed (agent)"]);
  assert.equal((await passed({ kind: "group", id: "grp_fin" }))["Assigned to"], "usr_ben", "nobody known to answer: no name at all");
  assert.deepEqual(await hostCalls["gate.card_for"](h.ctxFor(null, alice), { taskId: "tsk_other", to: alice, readers: [] }), {}, "a task that is no held act is left as it is");
});

test("a card that adds somebody to a project says who, to which project and as what, in names; a name one reader may not see stays its id", async () => {
  const h = world();
  h.callee("projects.get", () => ({ project: { projectId: "prj_1", title: "Office move" } }));
  const t = told(await cardOf(h, "projects.members.set", { projectId: "prj_1", principal: "agt_zed", role: "lead", idempotencyKey: "k", odd: "kept" }));
  assert.deepEqual(t, { Who: "Zed (agent)", Project: "Office move", Role: "Lead", Odd: "kept" });
  const shut = world();
  shut.callee("access.principals.get", () => { throw new Error("not found"); });
  assert.equal(told(await cardOf(shut, "projects.members.set", { projectId: "prj_1", principal: "agt_zed", role: "member" }))["Who"], "agt_zed (agent)");
});
