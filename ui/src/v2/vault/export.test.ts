// Export as a .env file: a one-time link is made by the server and copied by the person. The link is never drawn, and a held export says nothing was exported.
import { showSampleCast } from "../cast.ts";
showSampleCast();
import test from "node:test";
import assert from "node:assert/strict";
import { jobRig, type RigOptions } from "./jobrig.ts";
import { DataError } from "../provider/types.ts";

const LINK = "https://northwind.example/exports/vex_1?token=" + "T".repeat(24);
const made = (a: string) => (a === "vault.export.mine" || a === "vault.export.item" ? { ok: true, value: LINK } : undefined);
const rig = (o: RigOptions = {}) => jobRig({ answer: made, ...o });

test("exporting says what is in the file, then makes a link for the time chosen", async () => {
  const r = await rig();
  await r.press("export");
  assert.match(r.el.text, /Export the items only you own to a\s?\.env file\?/);
  assert.match(r.el.text, /Shared items are not in it\./);
  assert.equal(r.sent().length, 0);
  await r.press("explife", undefined, "1d");
  await r.press("exportgo");
  assert.deepEqual(r.sent(), [{ a: "vault.export.mine", input: { expiresIn: "1d" } }]);
  assert.match(r.el.text, /Your link is ready/);
  assert.match(r.el.text, /It works once and stops working after 1 day\./);
  assert.match(r.el.text, /Anyone who has it can read the values\./);
});

test("the link is copied by the person and never drawn", async () => {
  const r = await rig();
  await r.press("export");
  await r.press("exportgo");
  assert.ok(!r.el.innerHTML.includes("T".repeat(24)) && !r.el.innerHTML.includes("vex_1?"));
  assert.equal(r.copied.length, 0);
  await r.press("exportcopy");
  assert.deepEqual(r.copied, [LINK]);
  assert.match(r.el.text, /Copied/);
  assert.ok(!r.el.innerHTML.includes("T".repeat(24)));
  await r.press("askno");
  assert.ok(!r.el.has("exportcopy"));
});

test("an export waiting for approval says nothing was exported, and Get my link brings the link once someone says yes", async () => {
  let yes = false;
  const r = await rig({ answer: (a) => {
    if (a === "vault.export.mine") return { ok: true, held: true };
    if (a !== "vault.export.link") return undefined;
    if (!yes) throw new DataError("You have no open export. Make a new one.", "validation.not_found");
    return { ok: true, value: LINK };
  } });
  await r.press("export");
  await r.press("exportgo");
  assert.match(r.el.text, /Waiting for approval\. Nothing has been exported\./);
  assert.ok(!r.el.has("exportcopy"));
  await r.press("exportget");
  assert.match(r.el.text, /There is no link for you yet\. It comes after someone approves\./);
  assert.ok(!r.el.has("exportcopy"));
  yes = true;
  await r.press("exportget");
  assert.match(r.el.text, /Your link is ready/);
  assert.match(r.el.text, /It works once\./);
  await r.press("exportcopy");
  assert.deepEqual(r.copied, [LINK]);
  assert.ok(!r.el.innerHTML.includes("T".repeat(24)));
});

test("someone who left and came back gets the approved link from the export card", async () => {
  const r = await rig({ answer: (a) => (a === "vault.export.link" ? { ok: true, value: LINK } : undefined) });
  await r.press("export");
  await r.press("exportget");
  assert.deepEqual(r.sent(), [{ a: "vault.export.link", input: {} }]);
  assert.match(r.el.text, /Your link is ready/);
});

test("a refusal is said in the server's own words", async () => {
  const r = await rig({ answer: (a) => { if (a === "vault.export.mine") throw new DataError("You have no Mine items to export."); return undefined; } });
  await r.press("export");
  await r.press("exportgo");
  assert.match(r.el.text, /You have no Mine items to export\./);
});

test("one item can be exported by someone who may see its values", async () => {
  const r = await rig();
  await r.press("toggle", "stripe");
  await r.press("exportone", "stripe");
  assert.match(r.el.text, /Export .+ to a\s?\.env file\?/);
  await r.press("exportgo");
  assert.deepEqual(r.sent(), [{ a: "vault.export.item", input: { id: "stripe", folderId: "vfd_1", expiresIn: "1h" } }]);
  const no = await rig({ may: { reveal: false, change: false, delete: false } });
  await no.press("toggle", "stripe");
  assert.ok(!no.el.has("exportone"));
});

test("links still open are listed and can be stopped", async () => {
  let open = [{ id: "vex_9", expiresAt: Date.UTC(2027, 0, 5), pulled: false }];
  const r = await rig({
    read: (q) => (q === "vault.exports" ? open : undefined),
    answer: (a) => (a === "vault.export.stop" ? ((open = []), { ok: true }) : undefined),
  });
  await r.press("export");
  assert.match(r.el.text, /A link that stops working on 2027-01-05/);
  await r.press("exportstop", "vex_9");
  assert.deepEqual(r.sent(), [{ a: "vault.export.stop", input: { id: "vex_9" } }]);
  assert.doesNotMatch(r.el.text, /2027-01-05/);
});

test("where a link could not be copied, export is not offered", async () => {
  const r = await rig({ noCopy: true });
  assert.ok(!r.el.has("export"));
  await r.press("toggle", "stripe");
  assert.ok(!r.el.has("exportone"));
});
