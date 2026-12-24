// @reads /modules/mounts/handlers/database.ts
// @reads /modules/mounts/migrations/0010_mounts_database.sql
// A database as a drive: who may connect one, who may read and change it, and that the address never comes back.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { VyreErr } from "../../../packages/contracts/src/errors.ts";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import type { PgAddress, PgConn, PgResult } from "../../../lib/pg-client.ts";
import { parsePgAddress } from "../../../lib/pg-client.ts";
import { configureDatabases } from "../handlers/database-host.ts";
import { databaseAdd, databaseChange, databaseList, databaseRemove, databaseRows, databaseTables } from "../handlers/database.ts";
import { dialled as dialFor, forbiddenAddress } from "../../../lib/pg-address.ts";
import { tableId } from "../handlers/database-sql.ts";
import { bringsOutside } from "../../../lib/outside.ts";

const SECRET = "s3cret-pass";
const URL_IN_VAULT = `postgres://reader:${SECRET}@10.1.2.3:5432/shop?sslmode=disable`;

interface Who {
  admin?: boolean;
  view?: boolean;
  edit?: boolean;
}

function world(vaultValue = URL_IN_VAULT) {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../migrations/0010_mounts_database.sql", import.meta.url), "utf8"));
  const slots = new Map<string, string>();
  const asked: { sql: string; params: readonly (string | null)[]; readOnly: boolean }[] = [];
  const dialled: PgAddress[] = [];
  let affected = 1;
  let trashed = false;
  const answer = (q: string): Partial<PgResult> => {
    if (q.includes("information_schema.tables")) return { rows: [["public", "orders"]] };
    if (q.includes("information_schema.columns")) return { rows: [["id", "integer"], ["status", "text"]] };
    if (q.includes("pg_index")) return { rows: [["id"]] };
    if (q.startsWith("SELECT")) return { rows: [["1", "new"], ["2", "x".repeat(5000)]] };
    return {};
  };
  configureDatabases({
    takeAddress: (ref) => {
      const v = slots.get(ref);
      slots.delete(ref);
      return v;
    },
    open: async (address, options): Promise<PgConn> => {
      dialled.push(address);
      return {
        query: async (q, params) => {
          asked.push({ sql: q, params, readOnly: options.readOnly });
          return { columns: [], rows: [], more: false, affected: q.startsWith("UPDATE") ? affected : 0, ...answer(q) };
        },
        close: () => undefined,
      };
    },
    parse: parsePgAddress,
  });
  const ctxFor = (who: Who): Ctx =>
    ({
      space: "spc_1",
      principal: { kind: "user", id: "usr_1" },
      trace: { traceId: "0".repeat(32) },
      now: () => 1_700_000_000_000,
      db: {
        all: (q: string, ...a: unknown[]) => sql.prepare(q).all(...(a as string[])),
        run: (q: string, ...a: unknown[]) => sql.prepare(q).run(...(a as string[])),
      },
      seal: {
        seal: (v: Uint8Array) => ({ keyId: "k", nonce: "n", bytes: Buffer.from(v).reverse().toString("base64") }),
        unseal: (s: { bytes: string }) => new Uint8Array(Buffer.from(s.bytes, "base64").reverse()),
      },
      call: async (cap: string, i: { folderId: string }) => {
        assert.equal(cap, "files.folder.get");
        return { folder: { folderId: i.folderId, ...(trashed ? { deletedAt: 1 } : {}) } };
      },
      vault: {
        fill: async (_item: string, into: { ref: string }) => void slots.set(into.ref, vaultValue),
      },
      authorize: (action: { perm: string | null; level: string }) => {
        const ok = action.perm === "access.manage" ? who.admin : action.level === "edit" ? who.edit : who.view;
        return { effect: ok ? "allow" : "deny" };
      },
    }) as unknown as Ctx;
  return {
    ctxFor,
    asked,
    dialled,
    stored: () => JSON.stringify(sql.prepare("SELECT * FROM mounts_database").all()),
    changes: (n: number) => (affected = n),
    trash: () => (trashed = true),
  };
}

const ADMIN: Who = { admin: true, view: true, edit: true };
const READER: Who = { view: true };
const OUTSIDER: Who = {};

async function code(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (e) {
    assert.ok(e instanceof VyreErr, e instanceof Error ? (e.stack ?? e.message) : "throw");
    assert.ok(!e.error.message.includes(SECRET), "an error carries no password");
    return e.error.code;
  }
  return "no error";
}

async function added(w: ReturnType<typeof world>): Promise<string> {
  const r = await databaseAdd(w.ctxFor(ADMIN), { into: "fld_company", name: "Shop", vaultItem: "#shop_db" });
  return String(r["databaseId"]);
}

const change = (databaseId: string, over: Record<string, unknown> = {}) => ({ databaseId, table: "public.orders", key: { id: "1" }, set: { status: "paid" }, ...over });

test("only an admin connects or removes a database", async () => {
  const w = world();
  assert.equal(await code(() => databaseAdd(w.ctxFor({ view: true, edit: true }), { into: "f", name: "Shop", vaultItem: "#x" })), "permission.no_grant");
  const id = await added(w);
  assert.equal(await code(() => databaseRemove(w.ctxFor({ view: true, edit: true }), { databaseId: id })), "permission.no_grant");
  await databaseRemove(w.ctxFor(ADMIN), { databaseId: id });
  assert.deepEqual((await databaseList(w.ctxFor(ADMIN)))["databases"], []);
  assert.ok(!w.stored().includes('"address":"{'), "the kept address is gone with it");
});

test("the address is never kept in the open and never comes back", async () => {
  const w = world();
  const id = await added(w);
  assert.ok(!w.stored().includes(SECRET));
  const listed = JSON.stringify([await databaseList(w.ctxFor(ADMIN)), await databaseTables(w.ctxFor(ADMIN), { databaseId: id }), await databaseRows(w.ctxFor(ADMIN), { databaseId: id, table: "public.orders" })]);
  assert.ok(!listed.includes(SECRET) && !listed.includes("10.1.2.3"));
});

test("a database that cannot be seen is answered as one that is not there", async () => {
  const w = world();
  const id = await added(w);
  assert.deepEqual((await databaseList(w.ctxFor(OUTSIDER)))["databases"], []);
  assert.equal(await code(() => databaseTables(w.ctxFor(OUTSIDER), { databaseId: id })), "validation.not_found");
  assert.equal(await code(() => databaseRows(w.ctxFor(OUTSIDER), { databaseId: id, table: "public.orders" })), "validation.not_found");
});

test("reading asks the database now, read only, with long cells cut", async () => {
  const w = world();
  const id = await added(w);
  w.asked.length = 0;
  const r = await databaseRows(w.ctxFor(READER), { databaseId: id, table: "public.orders", offset: 100 });
  const rows = r["rows"] as string[][];
  assert.equal(rows[0]![1], "new");
  assert.ok(rows[1]![1]!.length < 2100);
  assert.equal(r["canChange"], false);
  assert.ok(w.asked.every((q) => q.readOnly));
  const select = w.asked.find((q) => q.sql.startsWith('SELECT "id"'))!;
  assert.match(select.sql, /FROM "public"\."orders" ORDER BY "id" LIMIT \$1 OFFSET \$2$/);
  assert.deepEqual(select.params, ["101", "100"]);
});

test("a table name is only one the database listed", async () => {
  const w = world();
  const id = await added(w);
  assert.equal(await code(() => databaseRows(w.ctxFor(ADMIN), { databaseId: id, table: 'public.orders"; DROP TABLE x; --' })), "validation.not_found");
});

test("a change needs Edit, names the whole key, and its values never become SQL", async () => {
  const w = world();
  const id = await added(w);
  assert.equal(await code(() => databaseChange(w.ctxFor(READER), change(id))), "permission.no_grant");
  assert.equal(await code(() => databaseChange(w.ctxFor(ADMIN), change(id, { key: {} }))), "validation.bad_input");
  assert.equal(await code(() => databaseChange(w.ctxFor(ADMIN), change(id, { key: { status: "new" } }))), "validation.bad_input");
  assert.equal(await code(() => databaseChange(w.ctxFor(ADMIN), change(id, { set: { "nope": "1" } }))), "validation.bad_input");
  w.asked.length = 0;
  await databaseChange(w.ctxFor(ADMIN), change(id, { set: { status: "'); DROP TABLE orders; --" } }));
  const update = w.asked.find((q) => q.sql.startsWith("UPDATE"))!;
  assert.equal(update.sql, 'UPDATE "public"."orders" SET "status" = $1 WHERE "id" = $2');
  assert.deepEqual(update.params, ["'); DROP TABLE orders; --", "1"]);
  assert.equal(w.asked.at(-1)!.sql, "COMMIT");
});

test("a change that would not touch exactly one row is taken back", async () => {
  const w = world();
  const id = await added(w);
  for (const n of [0, 2]) {
    w.changes(n);
    w.asked.length = 0;
    assert.equal(await code(() => databaseChange(w.ctxFor(ADMIN), change(id))), "validation.precondition_failed");
    assert.equal(w.asked.at(-1)!.sql, "ROLLBACK");
  }
});

test("this server and the metadata range are never dialled", async () => {
  for (const ip of ["127.0.0.1", "127.9.9.9", "169.254.169.254", "0.0.0.0", "::1", "::", "fe80::1", "::ffff:127.0.0.1"]) assert.equal(forbiddenAddress(ip), true, ip);
  for (const ip of ["10.1.2.3", "192.168.1.9", "172.20.0.4", "8.8.8.8"]) assert.equal(forbiddenAddress(ip), false, ip);
  const w = world(`postgres://a:${SECRET}@127.0.0.1:5432/x`);
  assert.equal(await code(() => added(w)), "validation.bad_input");
  assert.equal(w.dialled.length, 0);
});

test("this server is refused however its address is written", async () => {
  const own = ["172.17.0.1", "203.0.113.7", "2001:db8::7"];
  for (const ip of ["::ffff:7f00:1", "[::ffff:127.0.0.1]".slice(1, -1), "0:0:0:0:0:ffff:127.0.0.1", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1", "2002:7f00:1::", "::127.0.0.1", "fd00:ec2::254", "172.17.0.1", "::ffff:172.17.0.1", "203.0.113.7", "64:ff9b::cb00:7107", "2001:db8:0::7", "not an address"]) assert.equal(forbiddenAddress(ip, own), true, ip);
  for (const ip of ["172.17.0.2", "::ffff:10.1.2.3", "64:ff9b::808:808", "2001:db8::8", "fd12::5"]) assert.equal(forbiddenAddress(ip, own), false, ip);
  assert.deepEqual(await dialFor({ host: "[::1]".slice(1, -1), port: 5432, user: "a", password: "", database: "x", ssl: "require" }), "forbidden");
  const w = world(`postgres://a:${SECRET}@[::ffff:127.0.0.1]:5432/x`);
  assert.equal(await code(() => added(w)), "validation.bad_input");
  assert.equal(w.dialled.length, 0);
});

test("two tables never share a name", () => {
  assert.notEqual(tableId("a", "b.c"), tableId("a.b", "c"));
  assert.equal(tableId("public", "orders"), "public.orders");
});

test("what a database says is outside text", () => {
  for (const cap of ["mounts.database_rows", "mounts.database_tables"]) assert.equal(bringsOutside(cap, "read"), true, cap);
});

test("a database whose folder is in Trash is not there, and can still be disconnected", async () => {
  const w = world();
  const id = await added(w);
  w.trash();
  assert.deepEqual((await databaseList(w.ctxFor(ADMIN)))["databases"], []);
  assert.equal(await code(() => databaseRows(w.ctxFor(ADMIN), { databaseId: id, table: "public.orders" })), "validation.not_found");
  assert.equal(await code(() => databaseChange(w.ctxFor(ADMIN), change(id))), "validation.not_found");
  await databaseRemove(w.ctxFor(ADMIN), { databaseId: id });
});
