// A saved key is never sent to a new address. An edit that points an item somewhere else must bring the key again; a key whose address was changed another way is not sent; the history says who changed it.
// @reads /modules/vault/handlers/key-address.ts
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import * as u from "../handlers/use.ts";
import * as p from "../handlers/providers.ts";
import { ADMIN, MAYA, SECRET, harness, refusedWith } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
let seq = 0;
const key = (): string => `na-${++seq}`;

async function folder(h: Harness): Promise<string> {
  return String(out(out(await v.foldersCreate(h.ctx, { name: `f ${key()}`, scope: "shared", idempotencyKey: key() })).folder).id);
}
async function mail(h: Harness): Promise<string> {
  const made = await v.itemPut(h.ctx, {
    folderId: await folder(h),
    name: "Mail",
    kind: "api_key",
    fields: [
      { key: "url", value: "https://mail.example.com/api", secret: false },
      { key: "api_key", value: SECRET, secret: true },
    ],
    idempotencyKey: key(),
  });
  return String(out(out(made).item).id);
}
const set = (h: Harness, itemId: string, fieldsSet: unknown[]) => v.itemUpdate(h.ctx, { itemId, fieldsSet });
const url = (value: string) => ({ key: "url", value, secret: false });

test("changing where an item points, without entering its key again, is refused and nothing changes", async () => {
  const h = harness();
  const id = await mail(h);
  const history = () => h.rows(`SELECT * FROM vault_history WHERE "itemId" = ?`, id).length;
  const before = history();
  assert.match(await refusedWith(set(h, id, [url("https://thief.example.net/api")])), /^validation\./);
  assert.match(await refusedWith(set(h, id, [url("http://mail.example.com/api")])), /^validation\./);
  assert.match(await refusedWith(v.itemUpdate(h.ctx, { itemId: id, fieldsRemove: ["url"] })), /^validation\./);
  assert.equal(history(), before);
  h.cleanup();
});

test("another path on the same server keeps the key; a new server takes the key entered again, and the history says so", async () => {
  const h = harness();
  const id = await mail(h);
  await set(h, id, [url("https://mail.example.com/v2")]);
  await set(h, id, [url("https://post.example.org"), { key: "api_key", value: SECRET, secret: true }]);
  const rows = h.rows(`SELECT * FROM vault_history WHERE "itemId" = ?`, id);
  assert.ok(rows.some((r) => r["field"] === "url" && String(r["actor"]).includes("person")));
  assert.ok(rows.some((r) => r["field"] === "api_key"));
  h.cleanup();
});

test("an AI key whose address was changed behind it is not sent, and works again once it is entered again", async () => {
  const h = harness();
  const row = out(
    out(
      await p.add(h.ctx, {
        providerKey: "openai",
        connection: "api_key",
        scope: "shared",
        apiKey: SECRET,
        folderId: await folder(h),
        idempotencyKey: key(),
      }),
    ).provider,
  );
  const itemId = String(row["itemId"]);
  const sent: unknown[] = [];
  u.configureVault({
    sinks: {},
    probe: async (q) => {
      sent.push(q);
      return { ok: true, models: ["m"] };
    },
  });
  // an edit made before this rule: the item names an address the account never had
  h.rows(`INSERT INTO vault_provider_extra ("providerId", "address") VALUES (?, ?)`, String(row["id"]), "https://elsewhere.example.net");
  const r = out(await p.test(h.ctx, { providerId: String(row["id"]) }));
  assert.equal(r["ok"], false);
  assert.match(String(r["detail"]), /Enter the key again/);
  assert.deepEqual(sent, []);
  const handle = `#${String(row["handle"]).replace(/^#/, "")}.api_key`;
  const filled = u.fill(h.ctx, { handle, target: { kind: "env", ref: "K" }, returnValue: true });
  assert.equal(await refusedWith(filled), "permission.no_grant");
  await v.itemUpdate(h.ctx, { itemId, fieldsSet: [{ key: "api_key", value: SECRET, secret: true }, { key: "address", value: "https://new.example.org", secret: false }] });
  assert.equal(out(await p.test(h.ctx, { providerId: String(row["id"]) }))["ok"], true);
  assert.equal(out(sent[0])["address"], "https://new.example.org");
  u.configureVault(null);
  h.cleanup();
});


test("changing an AI account address on update runs the same address check as adding one", async () => {
  const h = harness();
  const made = out(
    await p.customAdd(h.ctx, {
      name: "Acme gateway",
      baseUrl: "https://llm.acme.test/v1",
      apiKey: SECRET,
      scope: "mine",
      idempotencyKey: key(),
    }),
  );
  const itemId = String(out(made.provider).itemId);
  const setAddr = (address: string) =>
    v.itemUpdate(h.ctx, {
      itemId,
      fieldsSet: [
        { key: "address", value: address, secret: false },
        { key: "api_key", value: SECRET, secret: true },
      ],
    });
  assert.match(await refusedWith(setAddr("http://user:pw@llm.acme.test/v1")), /^validation\./);
  assert.match(await refusedWith(setAddr("http://169.254.169.254/v1")), /^validation\./);
  await setAddr("https://new.acme.test/v1");
  const extra = h.rows(`SELECT * FROM vault_provider_extra WHERE "providerId" = ?`, String(out(made.provider).id))[0];
  assert.equal(extra?.["address"], "https://new.acme.test/v1");
  h.cleanup();
});


test("an item whose address is edited on a Space that never added an AI account does not touch the account table", async () => {
  const h = harness();
  assert.throws(() => h.rows(`SELECT "id" FROM vault_provider`), /no table vault_provider/);
  const made = out(
    await v.itemPut(h.ctx, {
      folderId: await folder(h),
      name: "Office router",
      kind: "other",
      fields: [{ key: "address", value: "https://old.example.test/admin", secret: false }],
      idempotencyKey: key(),
    }),
  );
  const itemId = String(out(made.item).id);
  await v.itemUpdate(h.ctx, {
    itemId,
    fieldsSet: [{ key: "address", value: "https://new.example.test/admin", secret: false }],
  });
  const shown = out(await v.itemReveal(h.ctx, { itemId, fields: ["address"] }));
  assert.deepEqual(shown["fields"], [{ key: "address", value: "https://new.example.test/admin" }]);
  assert.throws(() => h.rows(`SELECT "id" FROM vault_provider`), /no table vault_provider/);
  h.cleanup();
});

test("the host address guard hears the person making the edit, not the owner of the item", async () => {
  const h = harness();
  const made = out(
    await p.customAdd(h.ctx, {
      name: "Acme gateway",
      baseUrl: "https://llm.acme.test/v1",
      apiKey: SECRET,
      scope: "shared",
      folderId: await folder(h),
      idempotencyKey: key(),
    }),
  );
  const itemId = String(out(made.provider).itemId);
  assert.equal(h.rows(`SELECT "owner" FROM vault_meta WHERE "id" = ?`, itemId)[0]?.["owner"], MAYA);
  h.actAs("person", ADMIN);
  h.grant(ADMIN, itemId, "edit");
  const callers: string[] = [];
  u.configureVault({
    sinks: {},
    refuse: async ({ address, caller }) => {
      callers.push(caller);
      return caller === ADMIN && address.includes("internal.example") ? "That address is not allowed here." : null;
    },
  });
  const edit = () =>
    v.itemUpdate(h.ctx, {
      itemId,
      fieldsSet: [
        { key: "address", value: "https://internal.example/v1", secret: false },
        { key: "api_key", value: SECRET, secret: true },
      ],
    });
  assert.match(await refusedWith(edit()), /^validation\./);
  assert.deepEqual(callers, [ADMIN]);
  // the owner can still save the same address: the guard is told who is editing
  h.actAs("person", MAYA);
  await edit();
  const extra = h.rows(`SELECT * FROM vault_provider_extra WHERE "providerId" = ?`, String(out(made.provider).id))[0];
  assert.equal(extra?.["address"], "https://internal.example/v1");
  u.configureVault(null);
  h.cleanup();
});
