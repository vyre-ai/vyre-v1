// The settings in a column's menu: required, allowed in emails, change kind and move. What is offered, what is asked first, and what is sent.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";
import { colOf } from "./field-cols.ts";
import { maps } from "./live.ts";

after(closeBrowser);

const table = async (): Promise<Harness> => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "leads" });
  await h.ready();
  await h.page.waitForSelector(".tb-tr[data-id]");
  return h;
};
const menu = async (h: Harness, column: number): Promise<string[]> => {
  await h.page.locator(`.tb-hm[data-c="${column}"]`).click();
  await h.page.waitForSelector(".tb-mi");
  return h.page.locator(".tb-mi").evaluateAll((all) => all.map((x) => x.textContent?.trim() ?? ""));
};
const pick = async (h: Harness, column: number, item: string): Promise<void> => {
  await menu(h, column);
  await h.page.locator(`.tb-mi[data-k="${item}"]`).click();
};
const sent = async (h: Harness, name: string): Promise<Array<Record<string, unknown>>> => (await h.acts()).filter((a) => a.a === name).map((a) => a.input as Record<string, unknown>);
const said = (h: Harness, words: RegExp): Promise<unknown> => h.page.waitForFunction((src) => new RegExp(src).test(document.querySelector(".dt-saved")?.textContent ?? ""), words.source);

test("a column of your own table offers required, emails, kind and move", async () => {
  const h = await table();
  const got = await menu(h, 1);
  for (const want of ["Make required", "Allow in emails", "Change kind", "Move right"]) assert.ok(got.includes(want), `${want} in ${got.join(", ")}`);
  assert.ok(!got.includes("Move left"), "nothing goes before the name column");
  await h.close();
});

test("Make required and Allow in emails are sent, and the menu then offers the way back", async () => {
  const h = await table();
  await pick(h, 1, "colreq");
  await said(h, /must now be filled in/);
  assert.deepEqual(await sent(h, "data.column-required"), [{ id: "leads", key: "email", required: true }]);
  await pick(h, 1, "colmail");
  await said(h, /can now go in emails/);
  assert.deepEqual(await sent(h, "data.column-mail"), [{ id: "leads", key: "email", on: true }]);
  const got = await menu(h, 1);
  assert.ok(got.includes("Make optional") && got.includes("Keep out of emails"), got.join(", "));
  await h.close();
});

test("Move right sends every column in its new order and the headings swap", async () => {
  const h = await table();
  await pick(h, 1, "colright");
  await said(h, /Moved/);
  assert.deepEqual((await sent(h, "data.column-move"))[0]!["order"], ["name", "city", "email", "seats", "stage", "notes", "last"]);
  assert.match(await h.page.locator(`.tb-hm[data-c="1"]`).locator("..").innerText(), /City/i);
  await h.close();
});

test("Change kind says how many values would be cleared before it changes anything", async () => {
  const h = await table();
  await pick(h, 1, "colkind");
  await h.page.locator("[data-a=colkind]").selectOption("number");
  await h.page.locator("[data-a=colok]").click();
  await h.page.waitForFunction(() => /2 values do not fit/.test(document.querySelector(".dt-fxs")?.textContent ?? ""));
  assert.equal((await sent(h, "data.column-retype")).length, 0, "nothing changes before the yes");
  await h.page.locator("[data-a=colok]").click();
  await said(h, /is now Number/);
  assert.deepEqual((await sent(h, "data.column-retype"))[0], { id: "leads", key: "email", kind: "number", previewToken: "t", confirm: ["i0"] });
  await h.close();
});

test("the server is asked in its own words", () => {
  const ops = (name: string, i: unknown): unknown => (maps.act![name as never] as { input: (i: unknown) => unknown }).input(i);
  assert.deepEqual(ops("data.column-required", { id: "t", key: "k", required: true }), { ops: [{ op: "field.update", type: "t", field: "k", def: { required: true } }] });
  assert.deepEqual(ops("data.column-mail", { id: "t", key: "k", on: false }), { ops: [{ op: "field.mergeable", type: "t", field: "k", def: { mergeable: false } }] });
  assert.deepEqual(ops("data.column-move", { id: "t", order: ["b", "a"] }), { ops: [{ op: "field.reorder", type: "t", order: ["b", "a"] }] });
  assert.deepEqual(ops("data.column-kind-check", { id: "t", key: "k", kind: "number" }), { ops: [{ op: "field.retype", type: "t", field: "k", toType: "number" }] });
  assert.deepEqual(ops("data.column-retype", { id: "t", key: "k", kind: "number", previewToken: "p", confirm: ["i0"] }), { ops: [{ op: "field.retype", type: "t", field: "k", toType: "number" }], previewToken: "p", confirm: ["i0"] });
});

test("emails are not offered for a private value or a link", () => {
  const set = (f: Record<string, unknown>): unknown => colOf({ key: "k", title: "K", type: "text", ...f } as never, false).set;
  assert.deepEqual(set({}), { kind: "text", req: false, mail: false });
  assert.deepEqual(set({ required: true, options: { mergeable: true } }), { kind: "text", req: true, mail: true });
  for (const f of [{ type: "person" }, { type: "sealed" }, { label: "sensitive" }, { writeOnlyBy: ["x"] }]) assert.equal((set(f) as { mail: unknown }).mail, null, JSON.stringify(f));
});
