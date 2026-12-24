// What the person read is what goes out: a held call that points at something is checked again at Allow (handlers/approve.ts, stands.ts), and every outward held call is decided in stands-list.ts.
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bot, parkInput } from "../fixtures/seed.ts";
import { findHold } from "../projections.ts";
import { standsFor } from "../stands.ts";
import { ALL_IN_THE_REQUEST, LOCKED, NOT_LOCKED } from "../stands-list.ts";

const SHARE = { capName: "portal.file_link", input: { fileId: "fil_1" } };

async function share(h: Harness): Promise<{ holdId: string; taskId: string }> {
  return h.call("gate.park", parkInput(SHARE), as(bot));
}
const allow = (h: Harness, p: { holdId: string; taskId: string }): Promise<unknown> =>
  h.call(
    "gate.release",
    {
      ...p,
      approvalToken: h.sealToken({ task: p.taskId, hold: p.holdId, decision: "dec_1", hash: "ph_1", by: alice.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 }),
    },
    { id: alice.id, kind: "person", device: "dev_1" },
  );

function setup() {
  const h = harness();
  let file: Record<string, unknown> | null = { name: "Price list.txt", version: 1 };
  let card: unknown[] = [];
  h.callee("files.get", () => {
    if (!file) throw new Error("gone");
    return { file };
  });
  h.callee("portal.file_link", () => ({ url: "https://x" }));
  h.callee("tasks.create", (i: { blocks: unknown[] }) => ((card = i.blocks), { task: { id: "tsk_1" } }));
  h.callee("tasks.get", () => ({ task: { blocks: card } }));
  h.callee("tasks.held_revise", (i: { blocks: unknown[] }) => ((card = i.blocks), { ok: true }));
  return {
    h,
    change: (f: Record<string, unknown> | null) => (file = f),
    card: () => (card[0] as { data: { note?: string } }).data,
    sent: () => h.callsTo("portal.file_link").length,
  };
}
const changed = (p: Promise<unknown>) => assert.rejects(p, (e) => (assert.equal(reasonOf(e), "changed"), true));

test("the card names the file, and an unchanged file goes out on the first Allow", async () => {
  const s = setup();
  const p = await share(s.h);
  assert.equal(s.card().note, "File: Price list.txt");
  await allow(s.h, p);
  assert.equal(s.sent(), 1);
});

test("a file rewritten and renamed while it waits is not sent; the card says so with the new name, and the next Allow sends it", async () => {
  const s = setup();
  const p = await share(s.h);
  s.change({ name: "Everything.txt", version: 2 });
  await changed(allow(s.h, p));
  assert.equal(s.sent(), 0);
  assert.match(s.card().note!, /File: Everything\.txt$/);
  assert.match(s.card().note!, /changed while it waited/);
  assert.equal(findHold(s.h.db, p.holdId)!.state, "held");
  await allow(s.h, p);
  assert.equal(s.sent(), 1);
});

const unchecked = (p: Promise<unknown>) => assert.rejects(p, (e) => (assert.equal(reasonOf(e), "unchecked"), true));

test("a file that can no longer be read is not sent; the card says Vyre can not check it", async () => {
  const s = setup();
  const p = await share(s.h);
  s.change(null);
  await unchecked(allow(s.h, p));
  assert.equal(s.sent(), 0);
  assert.match(s.card().note!, /can not check/);
  assert.equal(findHold(s.h.db, p.holdId)!.state, "held");
});

test("a file that could not be read when it was asked for, and still can not, is not sent; once it can, it is read first and then goes", async () => {
  const s = setup();
  s.change(null);
  const p = await share(s.h);
  await unchecked(allow(s.h, p));
  await unchecked(allow(s.h, p));
  assert.equal(s.sent(), 0);
  s.change({ name: "Price list.txt", version: 1 });
  await changed(allow(s.h, p));
  await allow(s.h, p);
  assert.equal(s.sent(), 1);
});

/** A held call on things that hold other things: the folder, the site and the draft stay as they are, what is inside changes. */
async function inside(capName: string, input: Record<string, unknown>) {
  const h = harness();
  let version = 1;
  let card: unknown[] = [];
  h.callee("tasks.create", (i: { blocks: unknown[] }) => ((card = i.blocks), { task: { id: "tsk_1" } }));
  h.callee("tasks.get", () => ({ task: { blocks: card } }));
  h.callee("tasks.held_revise", (i: { blocks: unknown[] }) => ((card = i.blocks), { ok: true }));
  h.callee(capName, () => ({ ok: true }));
  h.callee("files.folder.get", () => ({ folder: { name: "Site", path: "/Site" } }));
  h.callee("files.list", (i: { folder: string }) =>
    i.folder === "fld_1"
      ? { files: [], folders: [{ folderId: "fld_2", name: "pages" }] }
      : { files: [{ fileId: "fil_1", name: "index.html", version, size: 10 }], folders: [] },
  );
  h.callee("files.get", () => ({ file: { name: "Prices.pdf", version } }));
  h.callee("sites.get", () => ({ site: { name: "Shop", folderId: "fld_1" } }));
  h.callee("mail.message.get", () => ({ message: { subject: "Offer" }, text: "Hi", attachments: [{ fileId: "fil_9", name: "Prices.pdf" }] }));
  h.callee("vault.folders.list", () => ({ folders: [{ id: "vfd_1", name: "Keys" }] }));
  h.callee("vault.items.list", () => ({ items: [{ id: "vit_1", name: "Token", updatedAt: version }] }));
  h.callee("schema.types.list", () => ({ types: [{ key: "company" }, { key: "contact" }] }));
  h.callee("records.get", (i: { type: string; recordId: string }) => {
    if (i.type !== "contact") throw new Error("not found");
    return { record: { id: i.recordId, type: i.type, version, fields: { name: "Dana Fox" } } };
  });
  const p: { holdId: string; taskId: string } = await h.call("gate.park", parkInput({ capName, input }), as(bot));
  return { h, p, rewrite: () => (version = 2), sent: () => h.callsTo(capName).length };
}

test("the card names the contact", async () => {
  const s = await inside("telephony.send_sms", { contactId: "rec_1" });
  assert.match(JSON.stringify(s.h.callsTo("tasks.create")), /Record: Dana Fox/);
});

for (const [what, capName, input] of [
  ["a file inside the folder a new site is made from", "sites.create", { folderId: "fld_1" }],
  ["a file in the folder a site is published from", "sites.publish", { siteId: "sit_1" }],
  ["a file in the folder a deploy names as its source", "sites.deploy", { siteId: "sit_1", source: { folderId: "fld_1" } }],
  ["a file attached to a draft", "mail.send", { draftId: "eml_1" }],
  ["the contact a text goes to", "telephony.send_sms", { contactId: "rec_1" }],
  ["a key in the vault folder that is exported", "vault.export_env", { folderId: "vfd_1" }],
] as const) {
  test(`${what}: unchanged it goes on the first Allow, rewritten it does not`, async () => {
    const same = await inside(capName, input);
    await allow(same.h, same.p);
    assert.equal(same.sent(), 1);
    const moved = await inside(capName, input);
    moved.rewrite();
    await changed(allow(moved.h, moved.p));
    assert.equal(moved.sent(), 0);
  });
}

// every capability that is held and sends something out has a line in stands-list.ts, and every field of it that points at something is checked or has a written reason
test("no outward held call is left undecided", () => {
  interface Cap {
    name: string;
    effects?: string;
    gate?: { act?: string };
    input?: { properties?: Record<string, unknown> };
  }
  const reg = JSON.parse(readFileSync(new URL("../../../generated/registry.json", import.meta.url), "utf8")) as { capabilities?: Cap[] } | Cap[];
  const caps = Object.values(Array.isArray(reg) ? reg : (reg.capabilities ?? reg)) as Cap[];
  const REF = /(Id|Ids)$|^attachments$|^places$|^key$|^templateKey$|^folder|^repo$|^spec$|Handle$/;
  const sends = (c: Cap) => !!c.gate?.act && c.gate.act !== "none" && (c.effects === "outward" || /^(send|post|signature_send|deploy|site_promote|push_protected|pay)$/.test(c.gate.act));
  const inRequest = new Set(ALL_IN_THE_REQUEST.split(" "));
  const excused = new Set(NOT_LOCKED.flatMap((g) => g.fields.split(" ")));
  const missing: string[] = [];
  for (const c of caps.filter(sends)) {
    const locked = new Set((LOCKED[c.name] ?? "").split(" ").map((p) => p.split("=")[0]));
    const refs = Object.keys(c.input?.properties ?? {}).filter((f) => REF.test(f) && f !== "idempotencyKey");
    for (const f of refs) if (!locked.has(f) && !excused.has(`${c.name}.${f}`)) missing.push(`${c.name}.${f}`);
    if (!LOCKED[c.name] && refs.length === 0 && !inRequest.has(c.name)) missing.push(c.name);
  }
  assert.deepEqual(missing, []);
});

const UNSEEN = "Vyre can not see whether this changes while you decide";

test("a card for something Vyre can not read says so: an outside app, a repository, a folder on a computer; an ordinary one does not", async () => {
  const s = setup();
  const h = s.h;
  h.callee("sites.get", (i: { siteId: string }) => ({
    site: { name: "Shop", kind: "site", ...(i.siteId === "sit_box" ? { computerId: "cmp_1" } : {}) },
  }));
  const lines = async (capName: string, input: Record<string, unknown>): Promise<string> =>
    (await standsFor(h.ctxFor("gate.park", { id: "per_anna" }), capName, input)).about.join(" | ");
  assert.match(await lines("connectors.run", { key: "slack", action: "post" }), new RegExp(UNSEEN));
  assert.match(await lines("sites.ship", { name: "Shop", source: { repo: "acme/shop" } }), new RegExp(UNSEEN));
  assert.match(await lines("sites.deploy", { siteId: "sit_box" }), new RegExp(UNSEEN));
  assert.doesNotMatch(await lines("sites.deploy", { siteId: "sit_1" }), new RegExp(UNSEEN));
  assert.doesNotMatch(await lines("files.share_external", { fileId: "fil_1" }), new RegExp(UNSEEN));
});

test("a deploy of a commit names it, whoever asks", async () => {
  const s = setup();
  s.h.callee("sites.get", () => ({ site: { name: "Shop", kind: "app" } }));
  const about = (await standsFor(s.h.ctxFor("gate.park", { id: "per_anna" }), "sites.deploy", { siteId: "sit_1", commit: "0123456789abcdef0123456789abcdef01234567" })).about;
  assert.ok(about.includes("Commit: 0123456"), about.join(" | "));
});
