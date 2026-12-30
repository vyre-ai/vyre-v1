// When a shared key was last used is company spending information (lead ruling, 30 Dec 2026): admins and agents working for an admin see it, everyone else gets the key without the date. Own keys are unchanged.
// @reads /modules/vault/last-used.ts
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import { touch } from "../handlers/use.ts";
import { liveItem } from "../projections.ts";
import { ADMIN, AGENT, MAYA, ROB, SECRET, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;

async function item(h: Harness, scope: "mine" | "shared", name: string): Promise<string> {
  const f = out(await v.foldersCreate(h.ctx, { name: `${name} folder`, scope, idempotencyKey: `f-${name}` } as never));
  const id = (
    out(
      await v.itemPut(h.ctx, {
        folderId: out(f["folder"])["id"] as string,
        name,
        kind: "api_key",
        fields: [{ key: "api_key", value: SECRET }],
        idempotencyKey: `i-${name}`,
      } as never),
    )["item"] as Json
  )["id"] as string;
  return id;
}

/** A shared key MAYA saved and used, which ROB (a member) and ADMIN may open. */
async function shared(h: Harness): Promise<string> {
  h.allow(MAYA, "vault.shared_create");
  const id = await item(h, "shared", "Company key");
  touch(h.ctx as never, liveItem(h.ctx, id), {});
  for (const p of [ROB, ADMIN, AGENT]) h.grant(p, id, "edit");
  h.seat(ADMIN);
  return id;
}

const as = (h: Harness, kind: "person" | "agent", id: string, actingFor?: string): void => {
  h.actAs(kind, id);
  Object.assign(h.ctx, { actingFor });
};
const listed = async (h: Harness, id: string): Promise<Json> =>
  (out(await v.itemsList(h.ctx, {}))["items"] as Json[]).find((i) => i["id"] === id) as Json;
const got = async (h: Harness, id: string): Promise<Json> => out(await v.itemGet(h.ctx, { itemId: id }))["item"] as Json;
const uses = async (h: Harness, id: string): Promise<number> =>
  (out(await v.itemHistory(h.ctx, { itemId: id }))["entries"] as Json[]).filter((e) => e["action"] === "used").length;

for (const [who, kind, id, actingFor, sees] of [
  ["the person who saved it", "person", MAYA, undefined, true],
  ["an admin", "person", ADMIN, undefined, true],
  ["an agent working for an admin", "agent", AGENT, ADMIN, true],
  ["a member", "person", ROB, undefined, false],
  ["an agent working for a member", "agent", AGENT, ROB, false],
  ["an agent working for nobody", "agent", AGENT, undefined, false],
  ["an admin previewing as a member", "person", ADMIN, ROB, false],
] as const) {
  test(`${who} ${sees ? "sees" : "does not see"} when a shared key was last used`, async () => {
    const h = harness();
    const key = await shared(h);
    as(h, kind, id, actingFor);
    for (const m of [await listed(h, key), await got(h, key)]) {
      assert.equal(m["name"], "Company key", "the name stays visible");
      assert.equal("lastUsedAt" in m, sees);
    }
    assert.equal(await uses(h, key), sees ? 1 : 0, "the history says the same");
  });
}

test("a member still sees when their own key was last used", async () => {
  const h = harness();
  as(h, "person", ROB);
  const key = await item(h, "mine", "Rob key");
  touch(h.ctx as never, liveItem(h.ctx, key), {});
  assert.ok("lastUsedAt" in (await got(h, key)));
  assert.equal(await uses(h, key), 1);
});
