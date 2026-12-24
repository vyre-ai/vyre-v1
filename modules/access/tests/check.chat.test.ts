// access.check on a chat: grants are role wide, so the chat's own answer is asked as well, as the principal that is checked. Both must say yes.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { check } from "../handlers/check.ts";
import { putPrincipal, rolesAssign } from "../handlers/roles.ts";
import { storeOf } from "../projections.ts";
import type { ChatAsker } from "../projections.ts";

const MIA = { kind: "person", id: "usr_mia" } as const;

async function setup(answer?: (who: ChatAsker) => Promise<boolean>) {
  const h = harness();
  const store = storeOf(h.ctx);
  for (const id of ["usr_admin", "usr_mia"]) putPrincipal(store, { id, kind: "person", name: id.slice(4) });
  putPrincipal(store, { id: "agt_mira", kind: "agent", name: "Mira", owner: "usr_mia" });
  store.resources.set("spc_test", { id: "spc_test", type: "space", parentId: null, label: "internal", ownerId: null, holds: 0 });
  for (const [id, type] of [["thr_pay", "thread"], ["chn_pay", "channel"], ["rec_1", "record"]] as const)
    store.resources.set(id, { id, type, parentId: "spc_test", label: "internal", ownerId: null, holds: 0 });
  await rolesAssign(h.ctx, { subject: MIA, roleId: "rol_member" });
  await rolesAssign(h.ctx, { subject: { kind: "agent", id: "agt_mira" }, roleId: "rol_member" });
  const asked: Array<[ChatAsker, unknown]> = [];
  if (answer)
    h.ctx.chatLetsIn = async (who, r) => {
      asked.push([who, r]);
      return answer(who);
    };
  const ask = async (type: string, id: string, more: object = {}) =>
    (await check(h.ctx, { principal: MIA, action: { level: "use" }, resource: { type, id }, ...more })).decision;
  const grant = (id: string) => {
    store.resources.get("thr_pay")!.ownerId = id;
    store.bump();
  };
  return { ask, asked, grant };
}

test("a member the chat does not let in gets a no, whatever word is used for the chat", async () => {
  const { ask } = await setup(async () => false);
  for (const [type, id] of [["thread", "thr_pay"], ["chat", "thr_pay"], ["channel", "chn_pay"]] as const) {
    const d = await ask(type, id);
    assert.equal(d.effect, "deny", type);
    assert.equal(d.reason, "no_grant");
    assert.deepEqual(d.steps.at(-1), { ok: false, text: "mia is not in this chat" });
  }
});

test("a member the chat lets in gets a yes, and the chat was asked about that person", async () => {
  const { ask, asked } = await setup(async () => true);
  assert.equal((await ask("thread", "thr_pay")).effect, "allow");
  assert.deepEqual(asked, [[MIA, { type: "thread", id: "thr_pay" }]]);
});

test("the chat's yes gives nobody more than their grants, and is not asked when they already say no", async () => {
  const { ask, asked } = await setup(async () => true);
  const d = await ask("thread", "thr_pay", { principal: { kind: "person", id: "usr_stranger" } });
  assert.equal(d.effect, "deny");
  assert.deepEqual(asked, []);
});

test("with no chat to ask the answer is no, and a failure is never a yes", async () => {
  assert.equal((await (await setup()).ask("thread", "thr_pay")).effect, "deny");
  const broken = await setup(async () => {
    throw new Error("chat is down");
  });
  await assert.rejects(broken.ask("thread", "thr_pay"), /chat is down/);
});

test("an agent is asked for as the person it acts for, and a person called an agent is still asked for as a person", async () => {
  const { ask, asked, grant } = await setup(async () => true);
  await ask("thread", "thr_pay", { principal: { kind: "agent", id: "usr_mia" } });
  grant("agt_mira");
  assert.equal((await ask("thread", "thr_pay", { principal: { kind: "person", id: "agt_mira" }, actingFor: MIA })).effect, "allow");
  assert.deepEqual(
    asked.map(([who]) => who),
    [MIA, MIA],
  );
});

test("anything that is not a chat is answered by grants alone", async () => {
  const { ask, asked } = await setup(async () => false);
  assert.equal((await ask("record", "rec_1")).effect, "allow");
  assert.deepEqual(asked, []);
});
