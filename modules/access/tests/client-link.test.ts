// access.client_link: may a link that hands something to somebody outside still work? Asked when a client's file link is made and again when it is opened. Server only.
// The same on a real Space, with labels set on files and folders, is in host/tests/portal.live.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { world } from "../fixtures/askworld.ts";
import { pkey, storeOf } from "../projections.ts";

const code = (e: unknown): string => String((e as { error?: { code?: string } }).error?.code ?? e);
const ask = (ctx: unknown, madeBy: string, id = "fld_1") =>
  handlers["access.client_link"](ctx as never, { madeBy, target: { type: "folder", id } } as never);

/** usr_mgr manages fld_1 and is not an admin. */
function links(value?: string) {
  const w = world();
  const store = storeOf(w.h.as("usr_admin"));
  if (value !== undefined)
    store.policies.set(pkey("sharing.public_links", "space"), {
      key: "sharing.public_links",
      scope: "space",
      kind: "sharing",
      value,
      updatedAt: 1,
    });
  store.bump();
  return { ...w, store, server: w.h.as("svc_host", "service") };
}

test("the maker must be active and still see the thing", async () => {
  const { server, store } = links("members");
  assert.deepEqual(await ask(server, "usr_mgr"), { ok: true });
  assert.deepEqual(await ask(server, "usr_other"), { ok: false, why: "sees" }, "no access to it");
  assert.deepEqual(await ask(server, "usr_ghost"), { ok: false, why: "sees" });
  store.principals.set("usr_mgr", { ...store.principals.get("usr_mgr")!, status: "suspended" });
  store.bump();
  assert.deepEqual(await ask(server, "usr_mgr"), { ok: false, why: "sees" }, "a suspended maker");
});

test("an agent makes a link for a person: that person must be able to see the thing too", async () => {
  const { server } = links("members");
  const forWhom = (actingFor: string) =>
    handlers["access.client_link"](server as never, { madeBy: "usr_mgr", actingFor, target: { type: "folder", id: "fld_1" } } as never);
  assert.deepEqual(await forWhom("usr_mgr"), { ok: true });
  assert.deepEqual(await forWhom("usr_other"), { ok: false, why: "sees" });
});

test("the public link setting: only admins unless the Space says more, and nobody when links are off", async () => {
  assert.deepEqual(await ask(links().server, "usr_mgr"), { ok: false, why: "setting" });
  assert.deepEqual(await ask(links("admins").server, "usr_mgr"), { ok: false, why: "setting" });
  assert.deepEqual(await ask(links("off").server, "usr_mgr"), { ok: false, why: "setting" });
});

test("a Space that never chose the link setting counts as only admins", async () => {
  const { server, store } = links();
  store.policies.delete(pkey("sharing.public_links", "space"));
  store.bump();
  assert.deepEqual(await ask(server, "usr_mgr"), { ok: false, why: "setting" });
});

test("nothing Confidential or above", async () => {
  const { server, store } = links("members");
  store.resources.get("fld_1")!.label = "confidential";
  store.bump();
  assert.deepEqual(await ask(server, "usr_mgr"), { ok: false, why: "label" });
});

test("a person who asks directly gets the answer a made-up id gets", async () => {
  const { h } = links("members");
  assert.equal(await ask(h.as("usr_mgr"), "usr_mgr").catch(code), "validation.not_found");
});
