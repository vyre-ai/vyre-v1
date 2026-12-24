// An Automation saved before Vyre kept who wrote it: a person says once that it is theirs, and never what an agent brought in back then.
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness } from "../fixtures/db.ts";
import { alice, bob, goodDefinition } from "../fixtures/seed.ts";
import { loadRunPlan } from "../handlers/triggers.ts";
import { type H, scout, save, nodesOf, made, edit, on, at, first, second, typed, withCode, calc } from "../fixtures/agent-wrote.ts";

const forget = (h: H, id: string): void => void h.db.run("UPDATE automations_versions SET authors = NULL WHERE automation_id = ?", id);
const old = async (h: H, ...nodes: unknown[]): Promise<string> => {
  const id = await made(h, alice, nodesOf(...nodes), null);
  forget(h, id);
  return id;
};
const get = (h: H, id: string): Promise<any> => h.call("automations.get", { automationId: id }, alice); // standard-ok: an answer read loosely, as a client would
const mine = async (h: H, id: string, who: unknown = alice, expectedVersion?: number): Promise<any> => // standard-ok: as above
  h.call("automations.confirm_mine", { automationId: id, expectedVersion: expectedVersion ?? (await get(h, id)).automation.version }, who as never);
const plan = async (h: H, id: string, who: unknown = alice): Promise<{ byPerson: boolean; unkept: boolean }> => {
  const p = loadRunPlan({ db: h.db }, (await h.call("automations.run", { automationId: id }, who as never)).runId)!;
  return { byPerson: p.byPerson, unkept: p.unkept === true };
};
const HERS = { byPerson: true, unkept: false };
const NOBODY_KEPT = { byPerson: false, unkept: true };
const AGENTS = { byPerson: false, unkept: false };

test("a person says an old automation is theirs: until then its Runs are nobody's, after it they are that person's", async () => {
  const h = harness();
  const id = await old(h, first, second);
  assert.equal((await get(h, id)).unkept, true);
  assert.deepEqual(await plan(h, id), NOBODY_KEPT);
  const said = await mine(h, id);
  assert.equal(said.unkept, undefined);
  assert.equal(said.automation.version, 1, "no new version: nothing in it changed");
  assert.deepEqual((await get(h, id)).authors, [{ stepId: "x", by: alice.id, person: true }, { stepId: "y", by: alice.id, person: true }]);
  assert.equal((await get(h, id)).unkept, undefined);
  assert.deepEqual(await plan(h, id), HERS);
  await mine(h, id);
  await edit(h, id, scout, { nodes: [first, typed] });
  assert.deepEqual(await plan(h, id), AGENTS, "what an agent changes later is the agent's");
  await mine(h, id);
  assert.deepEqual(await plan(h, id), AGENTS);
});

test("a person's later save keeps the question open for the parts nobody kept", async () => {
  const h = harness();
  const id = await old(h, first);
  await edit(h, id, alice, { nodes: [first, second] });
  assert.deepEqual(await plan(h, id), NOBODY_KEPT);
  await mine(h, id);
  assert.deepEqual(await plan(h, id), HERS);
});

test("only a person's own press says it: not an agent, an outside tool, a step of an automation, or somebody who may not change it", async () => {
  const h = harness();
  const id = await old(h, first);
  for (const who of [scout, { ...alice, origin: "mcp" }, { ...alice, origin: "engine" }, { ...alice, forwarded: true }, { ...alice, depth: 1 }])
    await assert.rejects(mine(h, id, who), (e: unknown) => codeOf(e) === "validation.precondition_failed", JSON.stringify(who));
  await assert.rejects(mine(h, id, bob));
  assert.deepEqual(await plan(h, id), NOBODY_KEPT);
});

test("it changed since the person looked: nothing is said", async () => {
  const h = harness();
  const id = await old(h, first);
  await edit(h, id, alice, { nodes: [first, second] });
  await assert.rejects(mine(h, id, alice, 1), (e: unknown) => codeOf(e) === "validation.version_conflict");
  assert.deepEqual(await plan(h, id), NOBODY_KEPT);
});

const tags = { key: "record_change", filter: { type: "contact", op: "deleted" } };
const byAgent: [string, object, object][] = [
  ["a step", { nodes: [first, typed] }, { nodes: [first, typed, save("z", "lee@acme.test")] }],
  ["the start", { nodes: [first], triggers: [tags] }, { nodes: [first, second], triggers: [tags] }],
  ["the order", { nodes: [at(second, "x"), at(first)] }, { nodes: [at(second, "x"), at(first), save("z", "lee@acme.test")] }],
];
for (const [what, agents, hers] of byAgent)
  test(`what an agent brought in before writers were kept can not be said to be a person's: ${what}, also in a copy`, async () => {
    const h = harness();
    const id = await old(h, ...(what === "the order" ? [at(first, "y"), at(second)] : [first]));
    await edit(h, id, scout, agents);
    await edit(h, id, alice, hers);
    forget(h, id);
    assert.equal((await get(h, id)).unkept, undefined);
    assert.deepEqual(await plan(h, id), AGENTS);
    await mine(h, id);
    assert.deepEqual(await plan(h, id), AGENTS);
    const pack = await h.call("automations.packages.export", { automationId: id } as never, alice);
    h.db.run("UPDATE automations_defs SET kind = 'space' WHERE id = ?", id); // only a Space one is copied to Personal
    const copies = [
      await h.call("automations.packages.import", { packageId: pack.package.id, name: "Packed" } as never, alice),
      await h.call("automations.create", { name: "Copy", copyOf: id, definition: goodDefinition(hers as never) } as never, alice),
      await h.call("automations.make_personal_copy", { automationId: id, name: "Mine" } as never, alice),
    ];
    for (const c of copies) {
      await mine(h, c.automation.id);
      assert.deepEqual(await plan(h, c.automation.id), AGENTS, "a copy");
    }
  });

test("a person took the agent's old step out again: the rest can be theirs", async () => {
  const h = harness();
  const id = await old(h, first);
  await edit(h, id, scout, { nodes: [first, typed] });
  await edit(h, id, alice, { nodes: [first] });
  forget(h, id);
  await mine(h, id);
  assert.deepEqual(await plan(h, id), HERS);
});

test("a step a person changed, but whose answer can still be an old agent's, can not be said to be theirs", async () => {
  const h = withCode();
  const source = (text: string): object => ({ ...calc, input: { ...calc.input, source: text } });
  const id = await old(h, first, source("return 1;"));
  await edit(h, id, scout, { nodes: [first, source("return 2;")] });
  await edit(h, id, alice, { nodes: [first, source("return 3;")] });
  forget(h, id);
  await mine(h, id);
  assert.deepEqual(await plan(h, id), AGENTS);
});

test("a person took the agent's old step out and put it back later: it is still the agent's", async () => {
  const h = harness();
  const id = await old(h, first);
  await edit(h, id, scout, { nodes: [first, typed] });
  await edit(h, id, alice, { nodes: [first] });
  await edit(h, id, alice, { nodes: [first, typed] });
  forget(h, id);
  await mine(h, id);
  assert.deepEqual(await plan(h, id), AGENTS);
});

test("a Run an agent started, or of a draft, is not told that a person can settle it", async () => {
  const h = harness();
  const id = await old(h, first);
  await on(h, id);
  assert.deepEqual(await plan(h, id, scout), AGENTS);
  const run = (await h.call("automations.run", { automationId: id }, alice)).runId;
  h.db.run("UPDATE automations_runs SET draft_definition = ? WHERE run_id = ?", JSON.stringify(goodDefinition()), run);
  assert.equal(loadRunPlan({ db: h.db }, run)!.unkept, undefined);
});

for (const by of ["an agent", "an outside tool working as the person"])
  test(`a proposal from before writers were kept that still waits is not a person's once they accept it: ${by}`, async () => {
    const h = harness();
    const id = await old(h, first);
    const who = by === "an agent" ? scout : { ...alice, origin: "mcp" };
    await h.call("automations.draft.propose", { automationId: id, definition: goodDefinition({ nodes: [first, typed] } as never), summary: "Adds a step" } as never, who as never);
    h.db.run("UPDATE automations_proposals SET authors = NULL WHERE automation_id = ?", id);
    await h.call("automations.proposal.accept", { automationId: id }, alice);
    await mine(h, id);
    assert.deepEqual(await plan(h, id), AGENTS);
  });

for (const press of ["makes it live", "saves it with a step of their own"])
  test(`a draft from before writers were kept does not say whose it is, so it is nobody's when a person ${press}, until they say it is theirs`, async () => {
    const h = harness();
    const id = await old(h, first);
    await on(h, id);
    const draft = (nodes: unknown[], more: object, who: unknown): Promise<unknown> =>
      h.call("automations.draft.save", { automationId: id, definition: goodDefinition({ nodes } as never), ...more } as never, who as never);
    const { version } = (await get(h, id)).automation;
    await draft([first, typed], { expectedVersion: version }, scout);
    forget(h, id);
    h.db.run("UPDATE automations_drafts SET authors = NULL WHERE automation_id = ?", id);
    if (press !== "makes it live") await draft([first, typed, save("z", "lee@acme.test")], { expectedVersion: version, expectedRev: 1 }, alice);
    await h.call("automations.make_live", { automationId: id } as never, alice);
    assert.deepEqual(await plan(h, id), NOBODY_KEPT);
    await mine(h, id);
    assert.deepEqual(await plan(h, id), HERS);
  });

test("a package from before writers were kept: what an agent brought into the automation it came from stays the agent's, the rest can be a person's", async () => {
  const h = harness();
  const bring = async (id: string): Promise<string> => {
    const pack = await h.call("automations.packages.export", { automationId: id } as never, alice);
    forget(h, id);
    h.db.run("UPDATE automations_packages SET authors = NULL WHERE id = ?", pack.package.id);
    return (await h.call("automations.packages.import", { packageId: pack.package.id, name: "Packed" } as never, alice)).automation.id;
  };
  const hers = await bring(await old(h, first));
  await mine(h, hers);
  assert.deepEqual(await plan(h, hers), HERS);
  const id = await old(h, first);
  await edit(h, id, scout, { nodes: [first, typed] });
  await edit(h, id, alice, { nodes: [first, typed, save("z", "lee@acme.test")] });
  const agents = await bring(id);
  await mine(h, agents);
  assert.deepEqual(await plan(h, agents), AGENTS);
});

const copied = async (h: H, id: string): Promise<string> => {
  h.db.run("UPDATE automations_defs SET kind = 'space' WHERE id = ?", id);
  const copy = (await h.call("automations.make_personal_copy", { automationId: id, name: "Mine" } as never, alice)).automation.id;
  forget(h, id);
  forget(h, copy);
  return copy;
};

test("a copy from before writers were kept: an agent's step in the original stays the agent's, also when the original was renamed and changed since, or the copy was copied", async () => {
  const h = harness();
  const id = await old(h, first);
  await edit(h, id, scout, { nodes: [first, typed] });
  await edit(h, id, alice, { nodes: [first, second, typed] });
  const copy = await copied(h, id);
  const again = await copied(h, copy);
  await edit(h, id, alice, { nodes: [first] });
  h.db.run("UPDATE automations_defs SET name = 'Other' WHERE id = ?", id);
  for (const one of [copy, again]) {
    await mine(h, one);
    assert.deepEqual(await plan(h, one), AGENTS);
  }
});

test("a copy from before writers were kept, with nothing of an agent in it, can be a person's", async () => {
  const h = harness();
  const id = await old(h, first, second);
  const copy = await copied(h, id);
  await mine(h, copy);
  assert.deepEqual(await plan(h, copy), HERS);
});

test("an agent that copied a person's old automation later takes nothing from that person", async () => {
  const h = harness();
  const id = await old(h, first);
  const later = await copied(h, id);
  h.db.run("UPDATE automations_versions SET by_who = ?, at = at + 1 WHERE automation_id = ?", scout.id, later);
  // a change after the copy, so the original is worked out again with the copy there
  await edit(h, id, alice, { nodes: [first, second] });
  forget(h, id);
  await mine(h, id);
  assert.deepEqual(await plan(h, id), HERS);
});

const begun = async (h: H, who: unknown, how: string): Promise<string> => {
  const a = how === "empty" ? h.call("automations.create", { name: "New automation" }, who as never) : h.call("automations.templates.use", { templateKey: "form_to_record_notify" } as never, who as never);
  const { automation } = await a;
  forget(h, automation.id);
  return automation.id;
};
const bobsAgent = { id: "agt_bobs", kind: "agent", actingFor: bob.id, thread: "thr_2" };
for (const how of ["empty", "from a template"])
  test(`an old automation begun ${how} is no copy of one an agent began the same way: a person can say it is theirs`, async () => {
    const h = harness();
    await begun(h, scout, how);
    await begun(h, bobsAgent, how);
    const id = await begun(h, alice, how);
    if (how === "empty") await edit(h, id, alice, { triggers: [{ key: "manual" }], nodes: [first] });
    forget(h, id);
    await mine(h, id);
    assert.deepEqual(await plan(h, id), HERS);
  });

test("an old automation without steps, but with a start an agent chose, is not begun empty: a copy of it keeps that start the agent's", async () => {
  const h = harness();
  const id = await begun(h, alice, "empty");
  await edit(h, id, scout, { nodes: [] });
  const copy = await copied(h, id);
  await edit(h, copy, alice, { nodes: [first] });
  forget(h, copy);
  await mine(h, copy);
  assert.deepEqual(await plan(h, copy), AGENTS);
});

test("the server's clock was set back between an old automation and its copy: an agent's step stays the agent's", async () => {
  for (const when of ["1000 - n", "CASE n WHEN 3 THEN 1000 ELSE n END"]) {
    const h = harness();
    const id = await old(h, first);
    await edit(h, id, scout, { nodes: [first, typed] });
    await edit(h, id, alice, { nodes: [first, second, typed] });
    const copy = await copied(h, id);
    h.db.run(`UPDATE automations_versions SET at = ${when} WHERE automation_id = ?`, id);
    h.db.run("UPDATE automations_versions SET at = 998 WHERE automation_id = ?", copy);
    await mine(h, copy);
    assert.deepEqual(await plan(h, copy), AGENTS, when);
  }
});

/** Versions as 1.0 left them, straight in the table: They are older than all others. */
let olderRow = -1_000_000;
const oldVersions = (h: H, id: string, who: (n: number) => string, definitions: string[]): void =>
  definitions.forEach((d, i) =>
    h.db.run("INSERT INTO automations_versions (rowid, version_id, automation_id, n, by_who, at, definition) VALUES (?, ?, ?, ?, ?, 1, ?)", olderRow++, `ver_${id}_${i + 1}`, id, i + 1, who(i + 1), d));
const definitionOf = (h: H, id: string): string => (h.db.all("SELECT definition FROM automations_versions WHERE automation_id = ? AND n = 1", id)[0] as { definition: string }).definition;

test("thousands of old automations with the same steps: saying one is theirs still works, and an agent's one among them still counts", async () => {
  for (const [agents, want] of [[false, HERS], [true, AGENTS]] as const) {
    const h = harness();
    const id = await old(h, first, typed);
    const same = definitionOf(h, id);
    const less = JSON.stringify(goodDefinition({ nodes: [first] } as never));
    if (agents) oldVersions(h, "aut_first", (n) => (n === 2 ? scout.id : alice.id), [less, same]);
    for (let i = 0; i < 3000; i++) oldVersions(h, `aut_z${i}`, () => alice.id, [same]);
    await mine(h, id);
    assert.deepEqual(await plan(h, id), want);
  }
});

test("a copy of an old automation that went back and forth goes through each of its versions once", async () => {
  const h = harness();
  const id = await old(h, first, second);
  const both = definitionOf(h, id);
  const one = JSON.stringify(goodDefinition({ nodes: [first] } as never));
  oldVersions(h, "aut_back", () => alice.id, Array.from({ length: 200 }, (_, i) => (i % 2 ? one : both)));
  const all = h.db.all.bind(h.db);
  let rows = 0;
  h.db.all = ((sql: string, ...p: never[]) => ((got) => ((rows += /FROM automations_versions/.test(sql) ? got.length : 0), got))(all(sql, ...p))) as never;
  await mine(h, id);
  h.db.all = all as never;
  assert.ok(rows < 1000, `${rows} versions read`);
  assert.deepEqual(await plan(h, id), HERS);
});

test("somebody who may see a Space automation but not change it can not say its steps are theirs", async () => {
  const h = harness({ authorize: (who, a) => who.id !== bob.id || a.level === "view" });
  const id = await old(h, first);
  h.db.run("UPDATE automations_defs SET kind = 'space' WHERE id = ?", id);
  await h.call("automations.get", { automationId: id }, bob);
  await assert.rejects(mine(h, id, bob), (e: unknown) => codeOf(e) === "permission.role_lacks_permission");
  assert.equal((await get(h, id)).unkept, true);
});

test("an agent's step that stood only in a draft is still the agent's when it comes back after a person said the rest is theirs", async () => {
  const h = harness();
  const id = await old(h, first);
  const draft = (nodes: unknown[], who: unknown, expectedRev?: number): Promise<unknown> =>
    h.call("automations.draft.save", { automationId: id, definition: goodDefinition({ nodes } as never), expectedVersion: 1, ...(expectedRev ? { expectedRev } : {}) } as never, who as never);
  await on(h, id);
  await draft([first, typed], scout);
  await h.call("automations.draft.discard", { automationId: id } as never, alice);
  await mine(h, id);
  assert.deepEqual(await plan(h, id), HERS);
  await edit(h, id, alice, { nodes: [first, typed] });
  assert.deepEqual(await plan(h, id), AGENTS);
});

test("a copy keeps that a step's answer can still be an old agent's", async () => {
  const h = withCode();
  const source = (text: string): object => ({ ...calc, input: { ...calc.input, source: text } });
  const id = await old(h, first, source("return 1;"));
  await edit(h, id, scout, { nodes: [first, source("return 2;")] });
  await edit(h, id, alice, { nodes: [first, source("return 3;")] });
  forget(h, id);
  h.db.run("UPDATE automations_defs SET kind = 'space' WHERE id = ?", id);
  const copy = (await h.call("automations.make_personal_copy", { automationId: id, name: "Mine" } as never, alice)).automation.id;
  await mine(h, copy);
  assert.deepEqual(await plan(h, copy), AGENTS);
});

test("the page of an older version does not ask whose the steps are", async () => {
  const h = harness();
  const id = await old(h, first);
  await edit(h, id, alice, { nodes: [first, second] });
  forget(h, id);
  assert.equal((await get(h, id)).unkept, true);
  assert.equal(((await h.call("automations.get", { automationId: id, version: 1 } as never, alice)) as { unkept?: true }).unkept, undefined);
});
