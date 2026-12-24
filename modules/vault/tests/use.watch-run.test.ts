// vault.watch_run: the sweep's own table of paid runs it is still asking after, so a restart does not forget one. The host's own service only (a nested call with a grant is refused); a handle and never a value; one row
// per (host, run); the handle must be the item's own and, in Mine, the asker's; item delete and person erase take the rows with them.
// @reads /modules/vault/handlers/watch.ts
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import { watchRun } from "../handlers/watch.ts";
import { hostCalls } from "../impl.ts";
import { SECRET, harness, refusedWith } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;

async function setup() {
  const h = harness();
  const owner = h.ctx.principal.id;
  const f = String(
    ((await v.foldersCreate(h.ctx, { name: "Keys", scope: "mine", idempotencyKey: "k-f" })) as { folder: Json }).folder[
      "id"
    ],
  );
  const put = async (name: string, key: string): Promise<string> =>
    String(
      (
        (await v.itemPut(h.ctx, {
          folderId: f,
          name,
          kind: "api_key",
          fields: [{ key: "api_key", value: SECRET }],
          idempotencyKey: key,
          allowedHosts: ["api.apify.com"],
          allowedPaths: ["/v2/"],
        } as Parameters<typeof v.itemPut>[1])) as { item: Json }
      ).item["id"],
    );
  const id = await put("Apify", "k-p");
  const add = {
    op: "add",
    host: "api.apify.com",
    runId: "fire1",
    itemId: id,
    ref: "#Apify.api_key",
    asker: owner,
    hosts: ["api.apify.com"],
    paths: ["/v2/"],
    threadId: "thr_1",
    since: 1000,
    expiresAt: 90_001_000,
  };
  return { h, owner, id, add, put };
}
const count = (h: ReturnType<typeof harness>): number => h.rows(`SELECT * FROM vault_watched_run`).length;

test("a run is kept once, listed with everything the sweep needs, and dropped when done", async () => {
  const { h, add, id, owner } = await setup();
  h.actAs("service", "svc_host");
  assert.deepEqual(await watchRun(h.ctx, add), { ok: true });
  assert.deepEqual(await watchRun(h.ctx, { ...add, since: 5000 }), { ok: true }, "a second add changes nothing");
  const l = (await watchRun(h.ctx, { op: "list" })) as { runs: Array<Record<string, unknown>> };
  assert.equal(l.runs.length, 1);
  assert.deepEqual(l.runs[0], {
    host: "api.apify.com",
    runId: "fire1",
    itemId: id,
    ref: "#Apify.api_key",
    asker: owner,
    hosts: ["api.apify.com"],
    paths: ["/v2/"],
    threadId: "thr_1",
    since: 1000,
    expiresAt: 90_001_000,
  });
  assert.equal(h.everything().includes(SECRET), false);
  await watchRun(h.ctx, { op: "done", host: "api.apify.com", runId: "fire1" });
  assert.deepEqual(((await watchRun(h.ctx, { op: "list" })) as { runs: unknown[] }).runs, []);
});

test("W-1: a person, an agent, or a nested call that holds a grant cannot add, list, drop or read rules", async () => {
  const { h, add, id } = await setup();
  h.actAs("service", "svc_host");
  await watchRun(h.ctx, add);
  for (const who of [
    ["person", "usr_dana"],
    ["agent", "agt_x"],
    ["service", "svc_tenant"],
  ] as const) {
    h.actAs(who[0], who[1]);
    for (const depth of [0, 1, 2]) {
      h.ctx.depth = depth;
      for (const input of [
        add,
        { op: "list" },
        { op: "done", host: add.host, runId: add.runId },
        { op: "rules", itemId: id },
      ])
        assert.equal(
          await refusedWith(watchRun(h.ctx, input)),
          "permission.no_grant",
          `${who[0]} depth ${depth} ${input.op}`,
        );
    }
  }
  // the owner of the item, nested, with every grant: still not
  h.actAs("person", add.asker);
  h.ctx.depth = 1;
  assert.equal(await refusedWith(watchRun(h.ctx, { ...add, runId: "other" })), "permission.no_grant");
  assert.equal(count(h), 1);
});

test("W-1: add needs an asker, the item's own handle, and, in Mine, the item's owner as the asker", async () => {
  const { h, add, put } = await setup();
  const other = await put("Other", "k-o");
  h.actAs("service", "svc_host");
  h.ctx.depth = 1;
  for (const bad of [
    { ...add, asker: undefined },
    { ...add, asker: "usr_someone_else" },
    { ...add, ref: "#Other.api_key" },
    { ...add, ref: "#Nothing.api_key" },
    { ...add, ref: "Apify" },
    { ...add, ref: undefined },
    { ...add, itemId: other },
    { ...add, itemId: "nope" },
    { ...add, host: "API.example.com" },
    { ...add, runId: "no spaces" },
    { ...add, hosts: [] },
    { ...add, since: Number.NaN },
    { ...add, op: "wipe" },
  ])
    await assert.rejects(() => watchRun(h.ctx, bad as Parameters<typeof watchRun>[1]), JSON.stringify(bad));
  assert.equal(count(h), 0);
  assert.deepEqual(
    await watchRun(h.ctx, { ...add, ref: "#Apify" }),
    { ok: true },
    "a handle with no field names the item too",
  );
});

test("deleting an item, removing it by Vyre, or erasing its owner takes the rows kept for it", async () => {
  const { h, add, id, owner, put } = await setup();
  const keep = async (itemId: string, runId: string, ref: string): Promise<void> => {
    h.actAs("service", "svc_host");
    await watchRun(h.ctx, { ...add, itemId, runId, ref });
    h.actAs("person", owner);
  };
  await keep(id, "r1", "#Apify.api_key");
  assert.equal(count(h), 1);
  h.ctx.depth = 0;
  await v.itemDelete(h.ctx, { itemId: id });
  assert.equal(count(h), 0, "the item is deleted: its runs go");
  const second = await put("Second", "k-2");
  await keep(second, "r2", "#Second.api_key");
  assert.equal(count(h), 1);
  hostCalls["vault.reassign_owned"](h.ctx as never, { person: owner, kind: "vault_mine", action: "delete" });
  assert.equal(count(h), 0, "the person is erased: the runs kept for them go");
  // rows for someone else stay
  await keep(await put("Third", "k-3"), "r3", "#Third.api_key");
  hostCalls["vault.reassign_owned"](h.ctx as never, { person: "usr_other", kind: "vault_mine", action: "delete" });
  assert.equal(count(h), 1);
});

test("rules: the sweep reads what an item allows now; a gone item has none", async () => {
  const { h, id } = await setup();
  h.actAs("service", "svc_host");
  const r = (await watchRun(h.ctx, { op: "rules", itemId: id })) as { rules?: { hosts: string[]; paths: string[] } };
  assert.deepEqual(r.rules?.hosts, ["api.apify.com"]);
  assert.deepEqual(r.rules?.paths, ["/v2/"]);
  assert.deepEqual(await watchRun(h.ctx, { op: "rules", itemId: "vit_gone0000" }), { ok: true });
});
