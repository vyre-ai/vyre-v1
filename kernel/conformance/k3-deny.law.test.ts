// K3. Deny by default: no grant, no call. The test the design names: a new tool with no grant is refused for everyone.
// Stated against the kernel's authorize and the real call pipeline (testkit/src/sim/door.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { authorize } from "../src/authorize/index.ts";
import { createTestClock } from "../src/clock/index.ts";
import { agentSeed, cap, createDoor, GUEST, grant, MEMBER, OTHER_MEMBER, OWNER, people, personSeed } from "../../testkit/src/sim/door.ts";

test("K3: a person with no grant on a thing is refused, whatever their role", () => {
  const s = people();
  s.putResource({ id: "fld_x", type: "folder", parent_id: "spc_sim", label: 0, owner_id: OWNER, holds: 0 });
  for (const who of [MEMBER, OTHER_MEMBER, GUEST]) {
    const r = authorize(s, { principal: who, action: { perm: null, level: "view" }, resource: { type: "folder", id: "fld_x" }, now: 1_000 });
    assert.equal(r.effect, "deny", who);
  }
});

const widget = (permission: string | null = "widgets.use") =>
  cap("brand.new", { resource: { type: "widget", id: "/id" } as never, permission: permission as never, effects: "read", idempotency: "natural" });

test("K3: a new tool with no grant is refused for a member, a guest and an agent, and nothing is written", async () => {
  const door = createDoor({ clock: createTestClock(), snap: people(), caps: [widget()], handlers: { "brand.new": () => ({ ran: true }) } });
  for (const seed of [personSeed(MEMBER), personSeed(GUEST), agentSeed(MEMBER)]) {
    await assert.rejects(door.invoke("brand.new", { id: "w1" }, seed), seed.principal.id);
  }
  assert.equal(door.commits.length, 0);
});

test("K3: a grant lets exactly its holder through and no one else", async () => {
  const snap = people();
  snap.putResource({ id: "w1", type: "widget", parent_id: "spc_sim", label: 0, owner_id: OWNER, holds: 0 });
  grant(snap, "g_w1", MEMBER, "widget", "w1", "use");
  const door = createDoor({ clock: createTestClock(), snap, caps: [widget(null)], handlers: { "brand.new": () => ({ ran: true }) } });
  assert.equal((await door.invoke("brand.new", { id: "w1" }, personSeed(MEMBER))).status, "ok");
  await assert.rejects(door.invoke("brand.new", { id: "w1" }, personSeed(OTHER_MEMBER)));
});

test("K3: a suspended person's grant does not count", async () => {
  const snap = people();
  snap.putResource({ id: "w1", type: "widget", parent_id: "spc_sim", label: 0, owner_id: OWNER, holds: 0 });
  grant(snap, "g_w1", MEMBER, "widget", "w1", "use");
  snap.putPrincipal({ id: MEMBER, kind: "person", status: "suspended", name: MEMBER });
  const door = createDoor({ clock: createTestClock(), snap, caps: [widget(null)], handlers: { "brand.new": () => ({ ran: true }) } });
  await assert.rejects(door.invoke("brand.new", { id: "w1" }, personSeed(MEMBER)));
});
