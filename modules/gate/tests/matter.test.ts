// One matter, one agent (ticket 630): what is held, what is not and why, and what the store answers. The door itself is tried on a real server in host/tests/matter.live.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { HELD_SENDS, NOT_HELD, PROVIDER_SENDS, addressKey, subjectKey } from "../../../lib/matter.ts";
import { OUTWARD_CAPS } from "../../../lib/outward.ts";
import { matterFree, matterLine, matterMove, matterSettle, matterTake } from "../handlers/matter.ts";
import { titleAgain } from "../handlers/hold.ts";
import { getHold } from "../projections.ts";
import { harness, reasonOf } from "../fixtures/db.ts";
import { alice, as, bob, bot, parkInput } from "../fixtures/seed.ts";
import { bindPayloadHash } from "../../../lib/payload-hasher.ts";
import type { GateCtx } from "../projections.ts";

const SENDING = /(^|[._])send(_|\.|$)|message_person|create_event|update_event|connectors\.run|mcp\.call/;

test("every way of sending something out is held for one agent, or says why it is not", () => {
  const found: string[] = [...OUTWARD_CAPS];
  const reg = JSON.parse(fs.readFileSync(new URL("../../../generated/registry.json", import.meta.url), "utf8")) as { capabilities: { name: string; effects?: string }[] };
  for (const c of reg.capabilities) if (c.effects === "outward" && SENDING.test(c.name)) found.push(c.name);
  assert.ok(found.includes("mail.send") && found.includes("resend.send_email"), "the manifests were read");
  // chat.post writes in a room of this company: no outside person gets it
  const open = [...new Set(found)].filter((n) => n !== "chat.post" && !HELD_SENDS.has(n) && !PROVIDER_SENDS.has(n) && NOT_HELD[n] === undefined);
  assert.deepEqual(open, [], "name each in HELD_SENDS, PROVIDER_SENDS or NOT_HELD (lib/matter.ts)");
});

test("two ways of writing one address or subject are one matter", () => {
  assert.equal(subjectKey("Re: Fwd:  Your   Visit"), "your visit");
  assert.equal(addressKey(" Ana@Example.com "), "ana@example.com");
  assert.equal(addressKey("ana@example.com."), "ana@example.com", "a dot at the end is the same address");
  assert.equal(addressKey("+1 (415) 555-0100"), "14155550100");
});

const person = (ctx: GateCtx, id: string, roles: string[] = []): GateCtx =>
  ({ ...ctx, principal: { kind: "person", id }, trace: { traceId: "t" }, call: async () => ({ roles }) }) as unknown as GateCtx;

function store() {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync(new URL("../migrations/0011_matter.sql", import.meta.url), "utf8"));
  db.exec("CREATE TABLE gate_holds (id TEXT, task_id TEXT, state TEXT, decided_at INTEGER)");
  const clock = { now: 1_000_000 };
  const ctx = {
    principal: { kind: "service", id: "svc_host" },
    trace: { traceId: "t" },
    now: () => clock.now,
    db: {
      run: (sql: string, ...a: (string | number | null)[]) => void db.prepare(sql).run(...a),
      all: (sql: string, ...a: (string | number | null)[]) => db.prepare(sql).all(...a),
    },
  } as unknown as GateCtx;
  const take = (agentId: string, more: { subject?: string; threadId?: string; yes?: boolean; person?: string; sendAt?: number } = {}) =>
    matterTake(ctx, { people: [["ana@example.com", "rec_ana"]], subjects: [more.subject ?? "visit"], agentId, ...(more.threadId ? { threadId: more.threadId } : {}), ...(more.yes ? { yes: true } : {}), ...(more.person ? { person: more.person } : {}), ...(more.sendAt ? { sendAt: more.sendAt } : {}) });
  return { ctx, clock, take, db };
}

test("the same subject is never written twice; another subject waits for a yes; after a day it is free", async () => {
  const { clock, take } = store();
  assert.equal((await take("agt_a")).result, "ok");
  assert.equal((await take("agt_b")).result, "taken");
  assert.equal((await take("agt_b", { yes: true })).result, "taken", "a yes does not send a second message");
  assert.equal((await take("agt_b", { subject: "invoice" })).result, "asks");
  assert.equal((await take("agt_b", { subject: "invoice", yes: true })).result, "ok");
  clock.now += 86_400_001;
  assert.equal((await take("agt_c")).result, "ok");
});

test("the same agent writing the same thing from another chat asks first", async () => {
  const { take } = store();
  await take("agt_a", { threadId: "thr_1" });
  assert.equal((await take("agt_a", { threadId: "thr_1" })).result, "ok", "its own chat goes on");
  assert.equal((await take("agt_a", { threadId: "thr_2" })).result, "asks");
});

test("a try that reached nobody, a card that was turned down, and a person can each let go", async () => {
  const { ctx, take, db } = store();
  const first = await take("agt_a");
  await matterSettle(ctx, { attempt: first.attempt!, outcome: "free" });
  const second = await take("agt_b");
  assert.equal(second.result, "ok");
  await matterSettle(ctx, { attempt: second.attempt!, outcome: "waiting", taskId: "tsk_1" });
  assert.equal((await take("agt_a")).result, "taken", "a waiting card holds it");
  db.prepare("INSERT INTO gate_holds (task_id, state) VALUES (?, ?)").run("tsk_1", "denied");
  assert.equal((await take("agt_a")).result, "ok");
  await assert.rejects(matterFree(ctx, { address: "ana@example.com" }), "only a person frees it");
  assert.ok((await matterFree(person(ctx, "usr_olivia", ["owner"]), { address: "Ana@Example.com" })).freed > 0);
  assert.equal((await take("agt_b")).result, "ok");
});

test("a card said yes to holds the person for a day after the yes, not for as long as the card could have waited", async () => {
  const { ctx, clock, take, db } = store();
  const first = await take("agt_a");
  await matterSettle(ctx, { attempt: first.attempt!, outcome: "waiting", taskId: "tsk_1" });
  clock.now += 2 * 86_400_000;
  db.prepare("INSERT INTO gate_holds (task_id, state, decided_at) VALUES (?, ?, ?)").run("tsk_1", "approved", clock.now);
  assert.equal((await take("agt_b")).result, "taken", "it has just been sent");
  clock.now += 86_400_001;
  assert.equal((await take("agt_b")).result, "ok");
});

test("a text has no subject, so a second agent's waits for a person's yes and writes nothing until then", async () => {
  const { take, db } = store();
  await take("agt_a", { subject: "" });
  assert.equal((await take("agt_b", { subject: "" })).result, "asks");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM gate_matter WHERE agent_id = 'agt_b'").get()!["n"], 0);
  assert.equal((await take("agt_b", { subject: "", yes: true })).result, "ok");
});

test("a message put off holds until a day after it is due", async () => {
  const { clock, take } = store();
  const day = 86_400_000;
  await take("agt_a", { sendAt: clock.now + 3 * day });
  clock.now += 3 * day + day / 2;
  assert.equal((await take("agt_b")).result, "taken");
  clock.now += day;
  assert.equal((await take("agt_b")).result, "ok");
});

test("only the server takes or settles, and a member frees only their own agent's", async () => {
  const { ctx, take } = store();
  const member = person(ctx, "usr_noah", ["member"]);
  await assert.rejects(matterTake(member, { people: [["ana@example.com"]], subjects: ["visit"], agentId: "agt_a" }));
  await assert.rejects(matterSettle(member, { attempt: "x", outcome: "free" }));
  await take("agt_a", { person: "usr_olivia" });
  assert.equal((await matterFree(member, { address: "ana@example.com" })).freed, 0, "and learns nothing of it");
  assert.equal((await take("agt_b")).result, "taken");
  assert.ok((await matterFree(person(ctx, "usr_boss", ["owner"]), { address: "ana@example.com" })).freed > 0);
  await take("agt_a", { person: "usr_noah" });
  assert.ok((await matterFree(member, { address: "ana@example.com" })).freed > 0);
});

test("a waiting email sent to somebody else holds the new person and lets the old one go", async () => {
  const { ctx, take } = store();
  const mail = (to: string) => ({ to: [{ address: to }], subject: "Visit" });
  const to = (address: string, agentId: string, yes = false) => matterTake(ctx, { people: [[address]], subjects: ["visit"], agentId, ...(yes ? { yes } : {}) });
  const first = await to("ana@example.com", "agt_a");
  await matterSettle(ctx, { attempt: first.attempt!, outcome: "waiting", taskId: "tsk_1" });
  const card = { taskId: "tsk_1", input: mail("ana@example.com") } as never;
  const back = await matterMove(ctx, card, mail("bob@example.com"));
  assert.equal((await to("bob@example.com", "agt_b")).result, "taken");
  assert.equal((await to("ana@example.com", "agt_b")).result, "ok");
  back();
  assert.equal((await to("bob@example.com", "agt_c")).result, "ok");
  // somebody else is on the new person already: the change is refused, nothing moves
  await assert.rejects(matterMove(ctx, card, mail("bob@example.com")), /already writing/);
  assert.equal((await to("ana@example.com", "agt_c")).result, "taken");
  void take;
});

/** An agent's email waiting on its card, holding the matter for the client. */
async function waiting(h: ReturnType<typeof harness>) {
  h.callee("tasks.held_revise", () => ({ ok: true }));
  const p = (await h.call("gate.park", parkInput(), as(bot))) as { holdId: string; taskId: string };
  const db = h.ctxFor(null, { id: alice.id, kind: "person" }).db;
  db.run(
    "INSERT INTO gate_matter (attempt, person_key, subject, agent_id, thread_id, person, state, task_id, until_at) VALUES ('att_1', 'client@example.com', 'retainer', ?, '', ?, 'waiting', ?, ?)",
    bot.id, bob.id, p.taskId, h.now() + 600_000,
  );
  const keys = () => (db.all("SELECT person_key FROM gate_matter ORDER BY person_key") as { person_key: string }[]).map((r) => r.person_key);
  const edit = () => h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "Hello", to: ["bob@acme.test"] }, { id: alice.id, kind: "person", device: "dev_1" });
  return { p, db, keys, edit };
}

test("a member who may not answer the waiting card can not lift its hold", async () => {
  const h = harness({ authorize: () => false });
  h.callee("identity.whoami", () => ({ roles: ["member"] }));
  const { keys } = await waiting(h);
  assert.deepEqual(await h.call("gate.matter.free", { address: "client@example.com" }, { id: bob.id, kind: "person", device: "dev_1" }), { freed: 0 });
  assert.deepEqual(keys(), ["client@example.com"]);
});

test("an edit refused because the send has started leaves the first person held", async () => {
  bindPayloadHash(() => "ph_2");
  try {
    const h = harness();
    const w = await waiting(h);
    h.callee("contacts.resolve", () => (w.db.run("UPDATE gate_holds SET sending_at = ? WHERE id = ?", h.now(), w.p.holdId), {}));
    await assert.rejects(w.edit(), (e) => reasonOf(e) === "sending");
    assert.deepEqual(w.keys(), ["client@example.com"]);
  } finally {
    bindPayloadHash(null);
  }
});

test("an edit that fails after it began leaves the first person held and the new one free", async () => {
  bindPayloadHash(() => "ph_2");
  try {
    const h = harness();
    const w = await waiting(h);
    h.callee("tasks.held_revise", () => {
      throw new Error("bad address");
    });
    await assert.rejects(w.edit(), /bad address/);
    assert.deepEqual(w.keys(), ["client@example.com"]);
  } finally {
    bindPayloadHash(null);
  }
});

test("a card drawn again names the other agent only to the person it writes for", async () => {
  const h = harness({ authorize: () => true });
  h.callee("contacts.resolve", () => ({}));
  h.callee("agents.get", () => ({ agent: { name: "Scout" } }));
  const w = await waiting(h);
  w.db.run("UPDATE gate_matter SET person = ?", bob.id);
  w.db.run(
    "INSERT INTO gate_matter (attempt, person_key, subject, agent_id, thread_id, person, state, task_id, until_at) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?)",
    "att_2", "client@example.com", "invoice", "agt_other", "", "sent", h.now() + 600_000,
  );
  const hold = getHold(h.ctxFor(null, { id: alice.id, kind: "person" }), w.p.holdId)!;
  const read = (id: string) => matterLine({ ...h.ctxFor(null, { id, kind: "person" }), principal: { kind: "person", id } }, hold);
  assert.match(await read(bob.id), /^Scout /);
  assert.match(await read(alice.id), /^Someone else here /);
});

test("a new card keeps the line about who else is writing when it has another warning too", async () => {
  const h = harness();
  const p = (await h.call("gate.park", parkInput({ note: "Scout is writing to them.", changed: true }), as(bot))) as { taskId: string };
  const made = h.callsTo("tasks.create").at(-1)!.input as { blocks: { data: { note?: string } }[] };
  assert.ok(p.taskId);
  const note = made.blocks[0]!.data.note ?? "";
  assert.match(note, /Scout is writing to them\./);
  assert.ok(note.split("\n").length > 1, note);
});

test("a card drawn again by someone who cannot see the agent keeps its title", async () => {
  const ctx = { now: () => 0, call: async () => Promise.reject(new Error("not yours to see")) } as unknown as GateCtx;
  const hold = { principal: { kind: "agent", id: "agt_gone" }, capName: "mail.send", input: {}, approver: { kind: "service", id: "s" } } as unknown as Parameters<typeof titleAgain>[1];
  assert.equal(await titleAgain(ctx, hold, { to: ["ana@acme.test"], subject: "Visit", text: "Hello" }), undefined);
});
