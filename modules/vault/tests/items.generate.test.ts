// vault.item.put with `generate`: the server makes the password, seals it and never returns it. The answer, the events, the history and every row but the sealed one carry no trace of it; a reveal through the
// normal path still gives it. @reads /modules/vault/handlers/items.ts
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import { contractErrors, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
let seq = 0;
const key = (): string => `gen-${++seq}`;

async function folder(h: Harness): Promise<string> {
  return String(
    out(out(await v.foldersCreate(h.ctx, { name: "Keys", scope: "mine", idempotencyKey: key() })).folder).id,
  );
}
const put = async (h: Harness, f: string, name: string, o: Json): Promise<Json> => {
  const made = out(
    await v.itemPut(h.ctx, { folderId: f, name, kind: "login", fields: [], idempotencyKey: key(), ...o } as Parameters<
      typeof v.itemPut
    >[1]),
  );
  assert.deepEqual(contractErrors("vault.item.put", "out", made), []);
  return made;
};
const reveal = async (h: Harness, id: string): Promise<string> => {
  const r = out(await v.itemReveal(h.ctx, { itemId: id, fields: ["password"] }));
  return String((r["fields"] as Array<{ value: string }>)[0]!.value);
};

test("a generated password is the length asked, has each kind, is revealed through the normal path, and is in nothing the put returned or wrote", async () => {
  const h = harness();
  const f = await folder(h);
  const made = await put(h, f, "Site login", {
    generate: { length: 24 },
    fields: [{ key: "username", value: "dana" }],
  });
  const item = out(made["item"]);
  assert.deepEqual(item["fieldKeys"], ["username", "password"]);
  const pw = await reveal(h, String(item["id"]));
  assert.equal(pw.length, 24);
  assert.match(pw, /[a-z]/);
  assert.match(pw, /[A-Z]/);
  assert.match(pw, /[0-9]/);
  assert.doesNotMatch(pw, /[0OlI1]/, "no look-alike characters");
  assert.equal(JSON.stringify(made).includes(pw), false, "the answer carries no secret");
  // the put wrote no value anywhere but the sealed field: not an event, a log, the history nor the metadata rows
  for (const t of ["vault_meta", "vault_item_x", "vault_history", "vault_folder"])
    assert.equal(JSON.stringify(h.rows(`SELECT * FROM ${t}`)).includes(pw), false, t);
  assert.equal(JSON.stringify(h.everything()).includes(pw), false);
});

test("symbols are in it when asked, the length bounds hold, and two are never alike", async () => {
  const h = harness();
  const f = await folder(h);
  const a = await reveal(
    h,
    String(out(out(await put(h, f, "A", { generate: { length: 40, symbols: true } }))["item"])["id"]),
  );
  const b = await reveal(
    h,
    String(out(out(await put(h, f, "B", { generate: { length: 40, symbols: true } }))["item"])["id"]),
  );
  assert.match(a, /[!@#$%^&*\-_=+?]/);
  assert.notEqual(a, b);
  for (const length of [11, 129, 12.5, "12"])
    await assert.rejects(() => put(h, f, `L${String(length)}`, { generate: { length } }), /length from 12 to 128/);
  const edge = await reveal(h, String(out(out(await put(h, f, "E", { generate: { length: 12 } }))["item"])["id"]));
  assert.equal(edge.length, 12);
  const top = await reveal(h, String(out(out(await put(h, f, "T", { generate: { length: 128 } }))["item"])["id"]));
  assert.equal(top.length, 128);
});

test("a generated password replaces a password field the caller listed, and is a secret field", async () => {
  const h = harness();
  const f = await folder(h);
  const made = out(
    out(
      await put(h, f, "Replaced", {
        generate: { length: 16 },
        fields: [{ key: "password", value: "typed-by-the-caller-123" }],
      }),
    )["item"],
  );
  const pw = await reveal(h, String(made["id"]));
  assert.notEqual(pw, "typed-by-the-caller-123");
  assert.equal(pw.length, 16);
  assert.deepEqual(made["fieldKeys"], ["password"]);
  const sec = h.rows(`SELECT * FROM vault_item_x WHERE "itemId" = ?`, String(made["id"]))[0]!;
  assert.equal(JSON.parse(String(sec["secrets"]))["password"], true);
});

test("without generate nothing changes: a put with no field is still refused", async () => {
  const h = harness();
  const f = await folder(h);
  await assert.rejects(() => put(h, f, "None", {}), /at least one field/);
});
