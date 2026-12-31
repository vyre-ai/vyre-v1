// Ticket 329: an opened key says its masked ending and what uses it; neither is said to someone who may not have it.
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import { harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
const KEY = ["sk", "live", "51HqJ8kL2mNpQr7sT9uVwXy58fd"].join("_");

// The website's folder sits one level inside the project's. What the person may not see is missing from the lists, as the real reads answer.
async function world(value = KEY, kind = "api_key", scope = "mine", hidden: { site?: boolean; project?: boolean } = {}) {
  const h = harness();
  const f = String(out(out(await v.foldersCreate(h.ctx, { name: "Keys", scope, idempotencyKey: "k-f" })).folder).id);
  const item = out(out(await v.itemPut(h.ctx, { folderId: f, name: "Stripe", kind, fields: [{ key: "api_key", value }], idempotencyKey: "k-p" } as Parameters<typeof v.itemPut>[1])).item);
  const through = h.ctx.call.bind(h.ctx);
  h.ctx.call = async (cap: string, input: unknown) => {
    if (cap === "sites.list")
      return { sites: [...(hidden.site ? [] : [{ siteId: "sit_web00001", name: "Website", folderId: "fld_web00001" }]), { siteId: "sit_oth00001", name: "Other", folderId: "fld_oth00001" }] };
    if (cap === "projects.list")
      return { projects: [...(hidden.project ? [] : [{ projectId: "rec_launch01", title: "Launch", folderId: "fld_launch01" }]), { projectId: "rec_other001", title: "Elsewhere", folderId: "fld_oth00001" }] };
    if (cap === "files.folder.get") return { folder: (input as Json)["folderId"] === "fld_web00001" ? { parentId: "fld_launch01" } : {} };
    if (cap === "sites.env_list")
      return { entries: (input as Json)["siteId"] === "sit_web00001" ? [{ name: "STRIPE_KEY", vaultName: `${String(item["handle"])}.api_key` }] : [{ name: "X", vaultName: "#Stripe2" }] };
    if (cap === "automations.key_hosts.list")
      return { hosts: [{ host: "api.stripe.com", usedBy: ["Invoices"] }, { host: "files.stripe.com", usedBy: ["Invoices"] }] };
    return through(cap, input);
  };
  return { h, id: String(item["id"]) };
}
const get = async (h: ReturnType<typeof harness>, id: string, details?: boolean) =>
  out(await v.itemGet(h.ctx, { itemId: id, ...(details ? { details } : {}) }));

test("an opened key says its ending, the site that names it and the Automation that sends it", async () => {
  const { h, id } = await world();
  const got = await get(h, id, true);
  assert.equal(got["hint"], "sk_live_••••58fd");
  assert.deepEqual(got["uses"], [
    { id: "", name: "Invoices", kind: "automation" },
    { id: "rec_launch01", name: "Launch", kind: "project" },
    { id: "sit_web00001", name: "Website", kind: "site" },
  ]);
  assert.equal(JSON.stringify(got).includes(KEY), false);
});

test("a person who may not see the project is not told its name, and one who may not see the site is told neither", async () => {
  for (const [hidden, kinds] of [[{ project: true }, ["automation", "site"]], [{ site: true }, ["automation"]]] as const) {
    const { h, id } = await world(KEY, "api_key", "mine", hidden);
    const uses = (await get(h, id, true))["uses"] as { kind: string; name: string }[];
    assert.deepEqual(uses.map((u) => u.kind), [...kinds]);
    assert.equal(uses.some((u) => u.name === "Launch"), false);
  }
});

test("without asking for details nothing extra is read or said", async () => {
  const { h, id } = await world();
  const got = await get(h, id);
  assert.equal("hint" in got, false);
  assert.equal("uses" in got, false);
});

test("an agent is told neither the ending nor what uses the key", async () => {
  const { h, id } = await world();
  h.grant("usr_dana", id, "view");
  h.actAs("agent", "agt_nova0001");
  const got = await get(h, id, true).catch(() => ({}) as Json);
  assert.equal("hint" in got, false);
  assert.equal("uses" in got, false);
});

test("a short key and a note have no ending", async () => {
  for (const [value, kind] of [["abcd1234efgh", "api_key"], [KEY, "note"]] as const) {
    const { h, id } = await world(value, kind);
    assert.equal("hint" in (await get(h, id, true)), false, kind);
  }
});

test("when two keys answer to one handle no site is claimed for either", async () => {
  const { h, id } = await world();
  const second = String(out(out(await v.foldersCreate(h.ctx, { name: "More keys", scope: "mine", idempotencyKey: "k-f2" })).folder).id);
  await v.itemPut(h.ctx, { folderId: second, name: "Stripe", kind: "api_key", fields: [{ key: "api_key", value: KEY }], idempotencyKey: "k-p2" } as Parameters<typeof v.itemPut>[1]);
  const kinds = ((await get(h, id, true))["uses"] as { kind: string }[]).map((u) => u.kind);
  const handles = h.rows(`SELECT handle FROM vault_meta`).map((r) => String(r["handle"]));
  assert.deepEqual(kinds, new Set(handles).size === 1 ? ["automation"] : ["automation", "project", "site"], handles.join(" "));
});

test("a member who may see or use a shared key but not reveal it gets no ending", async () => {
  for (const level of ["view", "use"] as const) {
    const { h, id } = await world(KEY, "api_key", "shared");
    h.grant("usr_dana", id, level);
    h.actAs("person", "usr_dana");
    const got = await get(h, id, true);
    assert.equal("hint" in got, false, level);
    assert.equal(JSON.stringify(got).includes("58fd"), false, level);
  }
});
