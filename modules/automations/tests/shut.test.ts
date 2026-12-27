// Somebody who may not open what an agent had read for the words in an Automation does not get to read those words: not by opening it, and not from a list. They can still stop it.
import test from "node:test";
import assert from "node:assert/strict";
import { forgetRead, keepReadsIn } from "../../../host/src/seams/answer-kept.ts";
import { clearReads, noteRead, peekReads } from "../../../host/src/seams/answer-reads.ts";
import { registry } from "../../../generated/registry.ts";
import { handlers } from "../impl.ts";
import { getAutomation } from "../projections.ts";
import { noteMissed } from "../schedule/missed.ts";
import { STILL_OPEN } from "../shut.ts";
import { withReads } from "../authors.ts";
import { harness, reasonOf } from "../fixtures/db.ts";
import { admin, alice, bob, engine, goodDefinition } from "../fixtures/seed.ts";
import { type H, made, nodesOf, on, save, scout } from "../fixtures/agent-wrote.ts";

type T = { after: (f: () => void) => void };
const task = { type: "task", id: "tsk_closed" };
const secret = "310k@acme.test";
const changed = { ...(save("a", secret) as object), title: "Write 310k" };
const forBob = { id: "agt_scout", kind: "agent", actingFor: bob.id, thread: "thr_bob" } as never;

/** An agent made it for Alice from her task; everybody could open that then. Later the task is closed to Bob. */
async function world(t: T, calls = {}): Promise<{ h: H; id: string; shut: (v: boolean) => void }> {
  let closed = false;
  const h = harness({ authorize: () => true, closed: (id, r) => closed && r.type === "task" && id === bob.id, calls });
  const forget = (): void => {
    for (const [thread, who] of [["thr_1", alice.id], ["thr_bob", bob.id]] as const) {
      clearReads(thread, "agt_scout", who);
      forgetRead(thread, "agt_scout", task);
    }
  };
  t.after(forget);
  noteRead({ thread: "thr_1", agent: "agt_scout", asker: alice.id, resource: task });
  const id = await made(h, scout, { ...nodesOf(changed), name: "Pay 310k" }, null);
  await h.call("automations.promote", { automationId: id, confirm: true }, alice);
  forget();
  closed = true;
  return { h, id, shut: (v) => void (closed = v) };
}
const shutFor = (p: Promise<unknown>, why?: string): Promise<void> => assert.rejects(p, (e) => reasonOf(e) === "source_not_open", why);
const quiet = (x: unknown, why?: string): void => assert.equal(JSON.stringify(x).includes("310k"), false, why ?? "the words are in it");
const raw = handlers as unknown as Record<string, (ctx: unknown, input: unknown) => Promise<unknown>>;
const takes = (input: unknown): boolean => {
  const { $ref } = (input ?? {}) as { $ref?: string };
  const defs = (registry as unknown as { $defs?: Record<string, unknown> }).$defs ?? {};
  return JSON.stringify($ref ? (defs[$ref.split("/").pop()!] ?? {}) : (input ?? {})).includes('"automationId"');
};
const NAMING = registry.capabilities.filter(
  (c) => c.module === "automations" && ((c.resource as { id?: string } | undefined)?.id === "/automationId" || takes(c.input)),
);

test("every call that names an Automation is refused to whoever may not open its source, but for the ones that stop it", async (t) => {
  assert.ok(NAMING.length > 30, "the calls were found");
  for (const c of NAMING) {
    if (STILL_OPEN.has(c.name)) continue;
    const { h, id } = await world(t);
    await shutFor(raw[c.name]!(h.ctxFor(c.name, bob), { automationId: id, enabled: true }), c.name);
  }
});

test("who may open the source opens it, and so does everybody once the person it was read for turned it on", async (t) => {
  const { h, id } = await world(t);
  await h.call("automations.get", { automationId: id }, admin);
  await h.call("automations.get", { automationId: id }, alice);
  await on(h, id);
  assert.equal(JSON.stringify(await h.call("automations.get", { automationId: id }, bob)).includes(secret), true);
});

test("somebody else's yes does not open what was read for Alice", async (t) => {
  const { h, id } = await world(t);
  await on(h, id, admin);
  await shutFor(h.call("automations.get", { automationId: id }, bob));
});

test("they turn it off and delete it, and the answer holds none of it", async (t) => {
  const { h, id } = await world(t);
  await on(h, id, admin);
  quiet(await h.call("automations.set_enabled", { automationId: id, enabled: false }, bob));
  assert.equal((await h.call("automations.get", { automationId: id }, alice)).automation.status, "off");
  await h.call("automations.delete", { automationId: id }, bob);
  await assert.rejects(h.call("automations.get", { automationId: id }, alice));
});

test("no copy, and no old version of it", async (t) => {
  const { h, id } = await world(t);
  await shutFor(h.call("automations.create", { name: "Mine", copyOf: id, definition: goodDefinition({ nodes: [] }) }, bob));
  await h.call("automations.update", { automationId: id, name: "Pay", definition: goodDefinition({ nodes: [save("b", "x@acme.test")] as never }) }, alice);
  await on(h, id);
  await h.call("automations.get", { automationId: id }, bob);
  quiet((await h.call("automations.versions", { automationId: id }, bob)).versions, "nor the name an old version had");
  await shutFor(h.call("automations.get", { automationId: id, version: 1 }, bob));
  const { versions } = await h.call("automations.versions", { automationId: id }, alice);
  const first = versions.find((v: { n: number }) => v.n === 1);
  await shutFor(h.call("automations.restore_version", { automationId: id, versionId: first.versionId }, bob));
});

test("lists hide its name and what it does from them alone", async (t) => {
  const { h, id } = await world(t, {
    "records.types.list": () => ({ types: [] }),
    "connections.list": () => ({ connections: [] }),
  });
  for (const cap of ["automations.list", "automations.home", "automations.dependencies", "automations.readiness"]) {
    const theirs = await h.call(cap, {}, bob);
    quiet(theirs, cap);
    if (cap !== "automations.readiness") quiet(await h.call(cap, {}, forBob), `${cap}, by an agent working for them`);
  }
  const row = (await h.call("automations.list", {}, bob)).automations[0];
  assert.deepEqual([row.id, row.name, row.sentence, row.does], [id, "Name hidden", undefined, undefined]);
  assert.equal((await h.call("automations.list", { q: "310k" }, bob)).automations.length, 0, "a search does not give the name away");
  assert.equal((await h.call("automations.list", { q: "310k" }, alice)).automations[0].name, "Pay 310k");
});

test("a list does not say which planned times it missed to who may not know when it runs", async (t) => {
  const { h, id, shut } = await world(t);
  await on(h, id, admin);
  await h.consumer(engine, async (ctx) => noteMissed(ctx, getAutomation(ctx, id), [{ plan: "p", times: [h.now()], reason: "late" }]));
  const missed = async (): Promise<unknown> => (await h.call("automations.list", {}, bob)).automations[0].missed;
  assert.equal(await missed(), undefined);
  shut(false);
  assert.equal(((await missed()) as { count: number }).count, 1);
});

test("search and the line on an approval, which ask as the server, do not get the name", async (t) => {
  const { h, id } = await world(t);
  const as = (callerCap: string) => ({ ...(engine as object), callerCap }) as never;
  quiet(await h.call("automations.list", {}, as("search.reindex")));
  quiet(await h.call("automations.get", { automationId: id }, as("search.reindex")));
  quiet(await h.call("automations.get", { automationId: id }, as("gate.hold")));
});

test("an agent that opens it carries its sources along, one that is refused does not get in", async (t) => {
  const { h, id, shut } = await world(t);
  await shutFor(h.call("automations.get", { automationId: id }, forBob));
  shut(false);
  await h.call("automations.get", { automationId: id }, forBob);
  assert.deepEqual(peekReads("thr_bob", "agt_scout", bob.id).filter((r) => r.type === "task"), [task]);
});

const clean = async (h: H): Promise<string> => {
  const id = await made(h, alice, nodesOf(save("a", "x@acme.test")));
  await h.call("automations.promote", { automationId: id, confirm: true }, alice);
  return id;
};
const rename = (h: H, automationId: string, over: object, who: unknown): Promise<unknown> => h.call("automations.update", { automationId, ...over } as never, who as never);

test("a name or a description an agent wrote from it is closed too, until the person it was read for says yes or it is gone", async (t) => {
  for (const over of [{ name: "Pay 310k" }, { description: "Sends 310k" }]) {
    const { h, shut } = await world(t);
    shut(false);
    const id = await clean(h);
    noteRead({ thread: "thr_1", agent: "agt_scout", asker: alice.id, resource: task });
    await rename(h, id, over, scout);
    shut(true);
    const get = () => h.call("automations.get", { automationId: id }, bob);
    await shutFor(get(), "just written");
    const part = Object.fromEntries(Object.keys(over).map((k) => [k, "310k for Acme"]));
    await rename(h, id, part, admin);
    await shutFor(get(), "somebody else left some of it standing");
    await on(h, id);
    await get();
    noteRead({ thread: "thr_1", agent: "agt_scout", asker: alice.id, resource: task });
    shut(false);
    await rename(h, id, over, scout);
    shut(true);
    await shutFor(get(), "written again after the yes");
    await rename(h, id, Object.fromEntries(Object.keys(over).map((k) => [k, "Weekly letter"])), admin);
    quiet(await get(), "all of it was replaced");
    quiet((await h.call("automations.versions", { automationId: id }, bob)).versions, "nor does its version keep the old name");
  }
});

test("the line that explains a proposal is closed with the proposal, and the rest stays open", async (t) => {
  const { h, shut } = await world(t);
  shut(false);
  const id = await clean(h);
  const { definition } = (await h.call("automations.get", { automationId: id }, alice)).automation;
  noteRead({ thread: "thr_1", agent: "agt_scout", asker: alice.id, resource: task });
  await h.call("automations.draft.propose", { automationId: id, definition, summary: "Pays 310k" }, scout);
  shut(true);
  const theirs = await h.call("automations.get", { automationId: id }, bob);
  assert.equal(theirs.proposal, undefined);
  quiet(theirs);
  assert.equal((await h.call("automations.get", { automationId: id }, alice)).proposal?.summary, "Pays 310k");
});

/** A record whose field "pay" can be hidden from people. Asked the way the server asks: did the agent know a field that this person does not see? */
function payHidden(t: { after(f: () => void): void }) {
  const from = new Set<string>();
  const hides = (p: string): string[] => (from.has(p) ? ["pay"] : []);
  keepReadsIn(null, null, { unseenBy: hides, seesAll: () => true });
  t.after(() => keepReadsIn(null));
  const nothingMissing = (people: readonly string[], r: { type: string; id: string | null; unseen?: Readonly<Record<string, readonly string[]>> }, askers: readonly string[]): boolean =>
    askers.some((a) => (r.unseen?.[a] ?? hides(a)).includes("pay")) || !people.some((p) => from.has(p));
  return { from, nothingMissing };
}

const pay = { type: "record", id: "rec_pay" };
/** An agent makes one from the record for Alice, each time in a new chat. Whoever is in `hidden` does not see the field then. */
async function fromRecord(t: T, times: readonly (readonly string[])[]) {
  const { from, nothingMissing } = payHidden(t);
  const h = harness({ authorize: () => true, nothingMissing });
  t.after(() => { for (const who of [alice.id, bob.id]) for (const thr of ["thr_1", "thr_bob"]) { clearReads(thr, "agt_scout", who); forgetRead(thr, "agt_scout", pay); } });
  const make = async (hidden: readonly string[]): Promise<string> => {
    from.clear();
    for (const p of hidden) from.add(p);
    clearReads("thr_1", "agt_scout", alice.id);
    forgetRead("thr_1", "agt_scout", pay);
    noteRead({ thread: "thr_1", agent: "agt_scout", asker: alice.id, resource: pay });
    const id = await made(h, scout, { ...nodesOf(changed), name: "Pay 310k" }, null);
    await h.call("automations.promote", { automationId: id, confirm: true }, alice);
    return id;
  };
  const ids: string[] = [];
  for (const hidden of times) ids.push(await make(hidden));
  for (const p of [alice.id, bob.id]) from.add(p);
  return { h, ids, from };
}

test("a field that Alice and Bob both lose later is still one the agent knew when it made the Automation", async (t) => {
  const { h, ids } = await fromRecord(t, [[]]);
  await shutFor(h.call("automations.get", { automationId: ids[0]! }, bob));
});

test("a field Alice did not see when the agent read it closes nothing, and the agent that opens it for Bob knows that too", async (t) => {
  const { h, ids } = await fromRecord(t, [[alice.id]]);
  await h.call("automations.get", { automationId: ids[0]! }, forBob);
  assert.deepEqual(peekReads("thr_bob", "agt_scout", bob.id).filter((r) => r.type === "record").map((r) => r.unseen), [{ [bob.id]: ["pay"] }]);
});

test("the agent that opens it for Bob, who sees the field, does not count it as read: Alice did not see it", async (t) => {
  const { h, ids, from } = await fromRecord(t, [[alice.id]]);
  from.delete(bob.id);
  await h.call("automations.get", { automationId: ids[0]! }, forBob);
  assert.deepEqual(peekReads("thr_bob", "agt_scout", bob.id).filter((r) => r.type === "record").map((r) => r.unseen), [{ [bob.id]: ["pay"] }]);
});

test("a list with two made from one record, read with the field and without it, hides only the first", async (t) => {
  for (const times of [[[], [alice.id]], [[alice.id], []]]) {
    const { h, ids } = await fromRecord(t, times);
    const names = (await h.call("automations.list", {}, bob)).automations.map((a: { id: string; name: string }) => [a.id, a.name]);
    for (const [i, hidden] of times.entries()) assert.equal(Object.fromEntries(names)[ids[i]!], hidden.length > 0 ? "Pay 310k" : "Name hidden");
  }
});

test("words from two reads for one person: only a field they did not see either time was never read", () => {
  const read = (unseen?: string[]) => ({ agentId: "agt_scout", person: alice.id, threadId: "thr_1", reads: [{ ...pay, person: alice.id, ...(unseen ? { unseen: { [alice.id]: unseen } } : {}) }] });
  const left = (...all: (string[] | undefined)[]) => withReads({ ...read(), reads: [] } as never, all.map(read) as never).reads?.map((r) => r.unseen?.[alice.id]);
  assert.deepEqual(left(["pay", "notes"], ["pay"]), [["pay"]]);
  assert.deepEqual(left(["pay"], []), [[]]);
  assert.deepEqual(left(["pay"], undefined), [[]], "not known the second time");
  assert.deepEqual(left(undefined, ["pay"]), [[]], "nor the first");
});
