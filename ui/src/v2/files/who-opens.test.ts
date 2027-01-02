// A project's folder says who can open its files, and whoever manages it can close them there. No other folder says anything.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { FILES_LIMIT, FILES_LIMITED, FILES_OPEN, filesOpenOf } from "../files-open.ts";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";

after(closeBrowser);
const SHOTS = process.env["VYRE_SHOTS"];
type Shots = { screenshot(o: { path: string }): Promise<unknown> };
const said = (s: Awaited<ReturnType<typeof openSurface>>) => s.page.evaluate(() => document.querySelector<HTMLElement>(".fwho")?.innerText);

for (const theme of ["light", "dark"] as const)
  for (const width of [1280, 560])
    test(`the project's folder says it, and Limit closes it, at ${width}px in ${theme}`, async () => {
      const s = await openSurface("files", { view: "", id: "f_web", now: "2026-12-17T09:00:00Z", size: { width, height: 800 }, theme });
      await s.waitFor(".fwho");
      assert.equal(await said(s), `${FILES_OPEN} ${FILES_LIMIT}`);
      assert.equal(await s.page.evaluate(() => document.querySelector<HTMLElement>(".fcw")?.innerText.trim()), await said(s), "one line: a project is not offered to be made again");
      if (SHOTS) await (s.page as unknown as Shots).screenshot({ path: `${SHOTS}/files-${width}-${theme}.png` });
      await s.click('.fwho [data-a="limit"]');
      await s.page.waitForFunction((() => !document.querySelector(".fwho button")) as () => unknown);
      assert.equal(await said(s), FILES_LIMITED);
      assert.deepEqual(s.errors(), []);
      await s.page.close();
    });

test("another folder says nothing", async () => {
  const s = await openSurface("files", { view: "", id: "f_calls", now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 800 } });
  await s.waitFor(".cr h1");
  await s.page.waitForFunction((() => document.querySelector(".cr h1")?.textContent === "Demo calls") as () => unknown);
  assert.equal(await s.page.locator(".fwho").count(), 0);
  await s.page.close();
});

/** What the map answers on a Space with these projects, for this reader. */
const answer = (me: unknown, folderId: string): unknown => {
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "projects.list") return (input as { cursor?: string }).cursor ? { projects: [{ recordId: "rec_b", folderId: "fld_b" }] } : { projects: [{ recordId: "rec_a", folderId: "fld_a" }], next: "2" };
    assert.equal(cap, "access.reach");
    return { items: [{ level: "manage" }, { level: "manage" }] };
  };
  return maps.get!["files.place.open"]!.out!(me, { folderId }, undefined, undefined, { call } as unknown as LiveClient);
};

test("on a Space, a project's own folder is found past the first page, and nobody is told who should not be", async () => {
  const member = { kind: "company", role: "member" };
  assert.deepEqual(await answer(member, "fld_b"), { recordId: "rec_b", limited: false, mayLimit: true });
  assert.equal(await answer(member, "fld_other"), null);
  for (const me of [null, { kind: "personal", role: "owner" }, { kind: "company", role: "Guest" }]) assert.equal(await answer(me, "fld_b"), null);
  assert.deepEqual(maps.act!["files.place.limit"]!.input!({ recordId: "rec_b" }), { resource: { type: "record", id: "rec_b" }, audience: "added" });
});

test("closed on the record or the folder is closed, and no access to the record says nothing", () => {
  const all = { level: "manage" };
  assert.deepEqual(filesOpenOf("rec_a", [all, all]), { recordId: "rec_a", limited: false, mayLimit: true });
  for (const items of [[{ ...all, limited: true }, all], [all, { ...all, limited: true }], [all, { level: "none" }]]) assert.deepEqual(filesOpenOf("rec_a", items), { recordId: "rec_a", limited: true, mayLimit: false });
  assert.equal(filesOpenOf("rec_a", [{ level: "none" }, all]), undefined);
  assert.equal(filesOpenOf("rec_a", []), undefined);
});
