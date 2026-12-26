// Saving in Data: what the server refuses is said, pasted rows are really made, and Undo of a cell reaches the server too.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import { maps } from "./live.ts";
import { notSaved, sendCells } from "./writes.ts";

after(closeBrowser);

const saving = (answer: unknown) => createLiveProvider({ call: async () => answer }, maps, createTestClock());
const cells = [{ rowId: "r1", key: "plan", value: "Team" }, { rowId: "r2", key: "plan", value: "Team" }];

test("a cell the server refused is a failure, although the call itself went through", async () => {
  const no = { code: "permission.needs_approval", message: "A change to this record needs approval, so it was not made." };
  await assert.rejects(saving({ results: [{ recordId: "r1", record: {} }, { recordId: "r2", error: no }] }).act("data.edit-cells", { id: "leads", cells }), (e: { sentence?: string }) => /^1 of 2 rows did not save\. A change to this record needs approval/.test(e.sentence ?? ""));
  assert.deepEqual(await saving({ results: [{ recordId: "r1", record: {} }, { recordId: "r2", record: {} }] }).act("data.edit-cells", { id: "leads", cells }), { ok: true });
});

test("a cell of a row the server does not have is a failure, not a quiet nothing", async () => {
  await assert.rejects(saving({ results: [] }).act("data.edit-cells", { id: "leads", cells: [{ row: 4, key: "plan", value: "Team" }] }), (e: { sentence?: string }) => /could not be added/.test(e.sentence ?? ""));
});

const table = async (): Promise<Harness> => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "customers" });
  await h.ready();
  await h.page.waitForSelector(".tb-tr[data-id]");
  return h;
};
const edit = async (h: Harness): Promise<void> => {
  const cell = h.page.locator(".tb-tr[data-id]").nth(2).locator('.tb-c[data-c="2"]');
  await cell.click();
  await cell.click();
  await h.page.waitForSelector("input.tb-ed");
  await h.page.keyboard.press("Control+a");
  await h.page.keyboard.type("77");
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(".dt-fs");
};

test("Undo of a saved cell saves the old value again", async () => {
  const h = await table();
  await edit(h);
  await h.page.locator('[data-a="fundo"]').click();
  const sent = (await h.acts()).filter((a) => a.a === "data.edit-cells").map((a) => (a.input as { cells: { row: number; key: string; value: unknown }[] }).cells[0]!);
  assert.equal(sent.length, 2);
  assert.equal(sent[0]!.value, 77);
  assert.deepEqual([sent[1]!.row, sent[1]!.key], [sent[0]!.row, sent[0]!.key]);
  assert.notEqual(sent[1]!.value, 77);
  await h.close();
});

test("a cell that did not save says why, and that it is only on this screen", async () => {
  const h = await table();
  await h.page.evaluate(() => {
    const p = (window as unknown as { __v2: { provider: { act: unknown } } }).__v2.provider;
    p.act = () => Promise.reject(Object.assign(new Error("x"), { sentence: "You may not change this." }));
  });
  await edit(h);
  await h.page.waitForFunction(() => /did not save/.test(document.querySelector(".dt-fs")?.textContent ?? ""));
  assert.match(await h.page.locator(".dt-fs").innerText(), /That did not save\. You may not change this\. It is only on this screen/);
  assert.equal(await h.page.locator('[data-a="fundo"]').count(), 0, "there is nothing to undo");
  await h.close();
});

test("rows pasted below the last one are made on the server", async () => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "customers", start: ["paste"] });
  await h.ready();
  await h.page.waitForSelector(".dt-fs");
  const made = (await h.acts()).filter((a) => a.a === "data.add-row").map((a) => (a.input as { name: string }).name);
  assert.deepEqual(made, ["Harbor Dental", "Lantern Hill Dental", "Juniper Smiles"]);
  await h.close();
});

const many = (n: number) => Array.from({ length: n }, (_, i) => ({ row: i, rowId: `r${i}`, key: "site", value: "a.example" }));

test("more rows than the server takes at once are sent in groups, and all of them go", async () => {
  const sizes: number[] = [];
  await sendCells(many(260), async (g) => void sizes.push(g.length));
  assert.deepEqual(sizes, [200, 60]);
});

test("a group that is refused is counted against all the rows, with its reason", async () => {
  let call = 0;
  const second = async () => { if (++call === 2) throw Object.assign(new Error("x"), { sentence: "You may not change this." }); };
  await assert.rejects(sendCells(many(260), second), (e: { sentence?: string; partial?: boolean }) => e.sentence === "60 of 260 rows did not save. You may not change this." && e.partial === true);
});

test("a new row the server refused does not hold back the values of the others", async () => {
  const sent: number[] = [];
  await assert.rejects(
    sendCells([...many(2), { row: 2, key: "site", value: "b.example" }], async (g) => void sent.push(...g.map((c) => c.row))),
    (e: { sentence?: string }) => e.sentence === "1 of 3 rows did not save. A new row could not be added.",
  );
  assert.deepEqual(sent, [0, 1]);
});

test("the first reason stays, and a part that saved is not called unsaved", () => {
  const first = notSaved(null, "You may not add rows here.", true, false);
  assert.equal(notSaved({ text: first }, "A new row could not be added.", true, false), first);
  assert.match(notSaved({ text: "Saved." }, "No.", true, true), /^That did not save\. No\. What did not save is only on this screen/);
});
