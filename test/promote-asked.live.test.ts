// Somebody asks that an agent remembers something, and the agent's owner is asked for a yes. Only the one who is asked says yes or passes it on: an admin sees that it waits, never what it says.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, seededDir } from "./memory-live-kit.ts";
import { looks, okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const [asker, owner, admin, colleague] = ["usr_noah", "usr_olivia", "usr_adam", "usr_mia"] as const;
const WORDS = "Dana likes quokkas";
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};

test("only the person a remember request waits on says yes to it or passes it on", { timeout: 170_000 }, async (t) => {
  const dir = seededDir();
  const d: Daemon = await boot(dir, looks, undefined, { providerFetch, session } as never);
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let n = 0;
  const key = (): string => `asked${++n}`;
  const hit = async (who: string, cap: string, input: Record<string, unknown>): Promise<{ ok: boolean; said: string }> => {
    try {
      return { ok: true, said: JSON.stringify(await okAs(d, who, cap, input)) };
    } catch (e) {
      return { ok: false, said: String(e) };
    }
  };
  const asked = async () => {
    const made = (await okAs(d, owner, "agents.create", { name: `Spark${++n}`, role: "You help the team.", idempotencyKey: key() })).agent;
    const { fact } = await okAs(d, asker, "memory.remember", { layer: "person", text: `${WORDS} ${n}` });
    const agentId = made.agentId ?? made.id;
    const p = await okAs(d, asker, "memory.promote", { factId: fact.factId, toLayer: "agent", agentId });
    assert.equal(p.promoted, false);
    const kept = (): number => d.db!.all("SELECT id FROM memory_facts WHERE agent_id = ? AND layer = 'agent' AND status = 'current'", agentId).length;
    const status = (): unknown => (d.db!.all("SELECT status FROM memory_promotions WHERE id = ?", p.promotionId)[0] as { status?: string }).status;
    return { factId: fact.factId as string, taskId: p.taskId as string, promotionId: p.promotionId as string, kept, status };
  };

  const r = await asked();
  const { taskId, promotionId } = r;
  const to = { kind: "person", id: admin };
  for (const [cap, input] of [
    ["tasks.assign", { taskId, slot: "assigned", to }],
    ["tasks.assign", { taskId, slot: "approver", to }],
    ["tasks.assign", { taskId, slot: "reviewer", to }],
    ["tasks.delegate", { taskId, to }],
    ["tasks.escalate", { taskId }],
    ["tasks.take", { taskId }],
    ["tasks.update", { taskId, title: "Something harmless" }],
    ["tasks.update", { taskId, summary: "Something harmless" }],
    ["access.grant", { resource: { type: "task", id: taskId }, subject: to, level: "manage" }],
    ["access.share", { resource: { type: "task", id: taskId }, subject: to, level: "manage" }],
    ["memory.promotion.approve", { promotionId }],
    ["memory.promotion.reject", { promotionId }],
    ["tasks.act", { taskId, action: "approve" }],
    ["tasks.act", { taskId, action: "reject" }],
    ["tasks.transition", { taskId, to: "done" }],
    ["tasks.transition", { taskId, to: "canceled", note: "Not needed" }],
  ] as const) {
    const got = await hit(admin, cap, { ...input, idempotencyKey: key() });
    if (!cap.startsWith("access.")) assert.equal(got.ok, false, `${cap} ${JSON.stringify(input)} went through`);
    assert.equal(got.said.includes(WORDS), false, `${cap} says the words`);
    for (const [read, i] of [["tasks.get", { taskId }], ["tasks.list", { scope: "all" }], ["tasks.needs_you", {}], ["tasks.index", { scope: "everyone", q: "quokkas" }], ["tasks.history", { taskId }]] as const)
      assert.equal((await hit(admin, read, i)).said.includes(WORDS), false, `${read} says the words after ${cap}`);
  }
  assert.deepEqual([r.status(), r.kept()], ["pending", 0], "nothing was decided");
  // who asked is not who decides
  assert.equal((await hit(asker, "tasks.assign", { taskId, slot: "approver", to: { kind: "person", id: asker }, idempotencyKey: key() })).ok, false);
  assert.ok((await hit(owner, "tasks.get", { taskId })).said.includes(WORDS), "the one who is asked reads it");

  // Allow on the card is the yes: the agent knows it from then on
  assert.deepEqual((await okAs(d, owner, "tasks.act", { taskId, action: "approve", idempotencyKey: key() })).task.state, "done");
  assert.deepEqual([r.status(), r.kept()], ["approved", 1]);

  const no = await asked();
  assert.equal((await okAs(d, owner, "tasks.act", { taskId: no.taskId, action: "reject", idempotencyKey: key() })).task.state, "canceled");
  assert.deepEqual([no.status(), no.kept()], ["rejected", 0]);

  // memory's own way decides the same request and closes the card
  const own = await asked();
  assert.equal((await hit(owner, "memory.promotion.approve", { promotionId: own.promotionId })).ok, true);
  assert.deepEqual([own.status(), own.kept()], ["approved", 1]);
  assert.equal((await okAs(d, owner, "tasks.get", { taskId: own.taskId })).task.state, "done");

  // who asked takes it back: the card goes with it
  const back = await asked();
  assert.equal((await hit(asker, "memory.promotion.reject", { promotionId: back.promotionId })).ok, true);
  assert.equal((await okAs(d, owner, "tasks.get", { taskId: back.taskId })).task.state, "canceled");

  // what was forgotten in the meantime is saved for nobody: the card is gone, and an old one still on a screen can not say yes
  for (const [cap, input] of [
    ["memory.facts.remove", (id: string) => ({ factIds: [id] })],
    ["memory.forget", (id: string) => ({ factIds: [id] })],
    ["memory.fact.correct", (factId: string) => ({ factId, text: "Dana likes nobody" })],
  ] as const) {
    const gone = await asked();
    const took = await hit(asker, cap, input(gone.factId));
    assert.equal(took.ok, true, `${cap}: ${took.said}`);
    assert.equal((await okAs(d, owner, "tasks.get", { taskId: gone.taskId })).task.state, "canceled", cap);
    assert.equal((await hit(owner, "tasks.act", { taskId: gone.taskId, action: "approve", idempotencyKey: key() })).ok, false);
    assert.equal((await hit(owner, "memory.promotion.approve", { promotionId: gone.promotionId })).ok, false);
    assert.deepEqual([gone.status(), gone.kept()], ["rejected", 0], cap);
  }

  // an admin who erases the fact, or deletes the place it came from, is not the one asked: the card goes all the same
  for (const way of ["erase", "place"] as const) await t.test(`an admin takes the fact away: ${way}`, async () => {
    const gone = await asked();
    if (way === "place") d.db!.run("UPDATE memory_facts SET place_kind = 'channel', place_id = ? WHERE id = ?", `chn_gone${n}`, gone.factId);
    const took =
      way === "erase"
        ? await hit(admin, "memory.erase", { factIds: [gone.factId] })
        : await hit(admin, "memory.place.archive", { placeKind: "channel", placeId: `chn_gone${n}`, action: "delete" });
    assert.equal(took.ok, true, `${way}: ${took.said}`);
    assert.equal(d.db!.all("SELECT id FROM memory_facts WHERE id = ?", gone.factId).length, 0, `${way} took the fact away`);
    assert.equal((await okAs(d, owner, "tasks.get", { taskId: gone.taskId })).task.state, "canceled", way);
    assert.equal((await hit(owner, "tasks.needs_you", {})).said.includes(gone.taskId), false, way);
    assert.equal(gone.kept(), 0, way);
    for (const [read, i] of [["tasks.get", { taskId: gone.taskId }], ["tasks.history", { taskId: gone.taskId }], ["tasks.list", { scope: "all" }]] as const)
      assert.equal((await hit(admin, read, i)).said.includes(WORDS), false, `${way}: the admin reads the words with ${read}`);
  });

  // a card left over from before, whose request is gone or already ended: Deny puts it away, for the one it asks and for the one who asked. Allow does not, and nobody else can
  for (const left of ["DELETE FROM memory_promotions WHERE id = ?", "UPDATE memory_promotions SET status = 'rejected' WHERE id = ?"]) for (const by of [owner, asker]) await t.test(`a card left over: ${left.slice(0, 6)}, put away by ${by}`, async () => {
    const old = await asked();
    d.db!.run(left, old.promotionId);
    assert.equal((await hit(owner, "tasks.act", { taskId: old.taskId, action: "approve", idempotencyKey: key() })).ok, false, left);
    for (const who of [admin, colleague]) assert.equal((await hit(who, "tasks.act", { taskId: old.taskId, action: "reject", idempotencyKey: key() })).ok, false, `${who} ${left}`);
    assert.equal((await okAs(d, by, "tasks.act", { taskId: old.taskId, action: "reject", idempotencyKey: key() })).task.state, "canceled", left);
    assert.equal(old.kept(), 0);
  });

  // a request that already got its yes is not turned into a no: the person hears it, and the card stays
  await t.test("a card whose request was already allowed", async () => {
    const yes = await asked();
    d.db!.run("UPDATE memory_promotions SET status = 'approved' WHERE id = ?", yes.promotionId);
    const said = await hit(owner, "tasks.act", { taskId: yes.taskId, action: "reject", idempotencyKey: key() });
    assert.equal(said.ok, false);
    assert.match(said.said, /already decided/);
    assert.equal((await okAs(d, owner, "tasks.get", { taskId: yes.taskId })).task.state, "awaiting_approval");
  });

  // a card that only names a request, dressed as something else, is refused: a yes to it would be a yes to the request
  const real = await asked();
  for (const who of [asker, admin]) {
    const forged = { title: "Lunch on Friday?", kind: "approve", assigned: { kind: "person", id: owner }, source: { kind: "manual", id: real.promotionId }, idempotencyKey: key() };
    assert.equal((await hit(who, "tasks.create", forged)).ok, false, `${who} made a card that stands for the request`);
  }
  assert.deepEqual([real.status(), real.kept()], ["pending", 0]);

  // the owner may pass it on; then it is the other one's to read
  const passed = await asked();
  const on = await hit(owner, "tasks.assign", { taskId: passed.taskId, slot: "approver", to: { kind: "person", id: colleague }, idempotencyKey: key() });
  assert.equal(on.ok, true, on.said);
  assert.ok((await hit(colleague, "tasks.get", { taskId: passed.taskId })).said.includes(WORDS));
});
