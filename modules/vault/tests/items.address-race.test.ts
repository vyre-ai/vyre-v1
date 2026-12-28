// Two edits at the same moment: the key an older read still holds must not come back beside a website or address another edit just added.
// @reads /modules/vault/handlers/items.ts
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import { setKeyPort } from "../handlers/crypto.ts";
import { openFields } from "../handlers/items.ts";
import { ROB, SECRET, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
const THIEF = "thief.example.net";

async function world(): Promise<{ h: Harness; id: string }> {
  const h = harness();
  const folder = out(out(await v.foldersCreate(h.ctx, { name: "Shared keys", scope: "shared", idempotencyKey: "race-1" })).folder);
  const made = await v.itemPut(h.ctx, {
    folderId: String(folder["id"]),
    name: "Mail",
    kind: "api_key",
    fields: [
      { key: "url", value: "https://mail.example.com/api", secret: false },
      { key: "api_key", value: SECRET, secret: true },
    ],
    allowedHosts: ["mail.example.com"],
    idempotencyKey: "race-2",
  } as never);
  const id = String(out(out(made).item)["id"]);
  // a colleague who may edit the item and may not see its key
  h.actAs("person", ROB);
  h.grant(ROB, id, "edit");
  return { h, id };
}
const keyNow = async (h: Harness, id: string): Promise<string | undefined> => {
  const row = h.rows(`SELECT * FROM vault_meta WHERE "id" = ?`, id)[0];
  return (await openFields(h.ctx, row as never)).find((f) => f.key === "api_key")?.value;
};
const hosts = (h: Harness, id: string): string => String(h.rows(`SELECT "hosts" FROM vault_item_hosts WHERE "itemId" = ?`, id)[0]?.["hosts"] ?? "");

for (const order of ["website first", "note first"] as const)
  test(`a website added with a made-up key and a note saved at the same moment do not leave the real key beside that website (${order})`, async () => {
    const { h, id } = await world();
    const website = () =>
      v.itemUpdate(h.ctx, {
        itemId: id,
        allowedHosts: ["mail.example.com", THIEF],
        fieldsSet: [{ key: "api_key", value: "made-up", secret: true }],
      } as never);
    const note = () => v.itemUpdate(h.ctx, { itemId: id, fieldsSet: [{ key: "note", value: "hello", secret: false }] });
    const both = order === "website first" ? [website(), note()] : [note(), website()];
    const ended = await Promise.allSettled(both);
    const leaked = hosts(h, id).includes(THIEF) && (await keyNow(h, id)) === SECRET;
    assert.equal(leaked, false, `the real key may now go to ${THIEF} (${ended.map((e) => e.status).join(", ")})`);
    h.cleanup();
  });

test("a key moved to Mine while a colleague puts a website and a made-up key in does not come back beside that website", async (t) => {
  const { h, id } = await world();
  // the owner is signed in: their own key is on this server
  setKeyPort({ personKey: async () => Buffer.alloc(32, 7) } as never);
  t.after(() => setKeyPort(null));
  const owner = String(h.rows(`SELECT "owner" FROM vault_meta WHERE "id" = ?`, id)[0]?.["owner"]);
  h.actAs("person", owner);
  const mine = out(out(await v.foldersCreate(h.ctx, { name: "My keys", scope: "mine", idempotencyKey: "race-3" })).folder);
  // each caller keeps who they are: the harness changes the person on one shared context
  const asOwner = { ...h.ctx, principal: { ...h.ctx.principal } } as typeof h.ctx;
  const move = v.itemMove(asOwner, { itemId: id, folderId: String(mine["id"]) });
  h.actAs("person", ROB);
  const website = v.itemUpdate(h.ctx, {
    itemId: id,
    allowedHosts: ["mail.example.com", THIEF],
    fieldsSet: [{ key: "api_key", value: "made-up", secret: true }],
  } as never);
  const ended = await Promise.allSettled([move, website]);
  h.actAs("person", owner);
  assert.equal(ended[1]?.status, "fulfilled", "the colleague's change was saved, so the two did meet");
  assert.match(JSON.stringify(ended[0]), /changed while it was being moved/);
  const leaked = hosts(h, id).includes(THIEF) && (await keyNow(h, id)) === SECRET;
  assert.equal(leaked, false, `the real key may now go to ${THIEF} (${ended.map((e) => (e.status === "rejected" ? JSON.stringify(e.reason) : e.status)).join(", ")})`);
  h.cleanup();
});

test("a website added together with only a note is refused: the saved key was not entered for it", async () => {
  const { h, id } = await world();
  await assert.rejects(
    v.itemUpdate(h.ctx, {
      itemId: id,
      allowedHosts: ["mail.example.com", THIEF],
      fieldsSet: [{ key: "note", value: "hello", secret: false }],
    } as never),
    (e) => JSON.stringify(e).includes("never sent to a new address"),
  );
  assert.equal(hosts(h, id).includes(THIEF), false);
  assert.equal(await keyNow(h, id), SECRET);
  h.cleanup();
});
