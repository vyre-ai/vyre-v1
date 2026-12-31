// Finding an automation by name, and what a row's own menu does with it.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { maps } from "./live.ts";

after(closeBrowser);
const boot = async (width = 1280) => {
  const s = await openSurface("autos", { view: "", theme: "light", now: "2026-12-17T09:00:00Z", size: { width, height: 900 } });
  await s.waitFor(".rw");
  return s;
};
type S = Awaited<ReturnType<typeof boot>>;
const acts = async (s: S) => (await s.calls()).filter((c) => c.kind === "act").map((c) => [c.name, c.input]);
const open = async (s: S, id: string) => {
  await s.click(`[data-a="menu"][data-id="${id}"]`);
  await s.waitFor('[role="menu"]');
};
const items = (s: S) => s.page.locator('[role="menu"] [role="menuitem"]').allInnerTexts();
type Win = { __v2: { provider: { get(a: string, i: unknown): Promise<unknown>; act(a: string, i: unknown): Promise<unknown> } } };

test("search by name shows every match, also one behind the more button, and keeps the person typing", async () => {
  const s = await boot();
  const find = s.page.locator('input[type="search"]');
  await find.pressSequentially("inbox");
  assert.equal(await s.page.locator(".rw").count(), 1);
  assert.equal(await s.page.locator(".rw").getAttribute("data-id"), "a5");
  await find.fill("priya");
  assert.equal(await s.page.locator(".rw").getAttribute("data-id"), "a9");
  await find.fill("zzz<b>");
  assert.equal(await s.page.locator(".rw").count(), 0);
  assert.match(await s.text(), /No automation has that name\./);
  await find.fill("");
  assert.equal(await s.page.locator('.rw[data-id="a1"]').count(), 1);
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("the menu works by keyboard: arrows walk it, Escape closes it and gives the row back", async () => {
  const s = await boot();
  await s.page.locator('[data-a="menu"][data-id="a1"]').focus();
  await s.page.keyboard.press("Enter");
  await s.waitFor('[role="menu"]');
  assert.deepEqual(await items(s), ["Rename", "Make a copy", "Pause", "Run now", "Delete"]);
  const at = () => s.page.evaluate(() => document.activeElement?.textContent);
  assert.equal(await at(), "Rename");
  await s.page.keyboard.press("ArrowDown");
  assert.equal(await at(), "Make a copy");
  await s.page.keyboard.press("Escape");
  assert.equal(await s.page.locator('[role="menu"]').count(), 0);
  assert.equal(await s.page.evaluate(() => (document.activeElement as HTMLElement).dataset["id"]), "a1");
  await s.page.close();
});

test("a right click opens the same menu, and a press elsewhere closes it", async () => {
  const s = await boot();
  await s.page.locator('.rw[data-id="a6"]').click({ button: "right" });
  await s.waitFor('[role="menu"]');
  assert.ok((await items(s)).includes("Turn on"), "a paused one is turned on");
  await s.click("h1");
  assert.equal(await s.page.locator('[role="menu"]').count(), 0);
  await s.page.close();
});

test("each line sends its own change", async () => {
  const s = await boot();
  const press = async (id: string, text: string) => {
    await open(s, id);
    await s.page.getByRole("menuitem", { name: text, exact: true }).click();
  };
  await press("a1", "Pause");
  await press("a6", "Turn on");
  await press("a1", "Run now");
  await press("a1", "Make a copy");
  await press("a1", "Rename");
  const name = s.page.getByRole("textbox", { name: "Name" });
  assert.equal(await name.inputValue(), "Send the daily report");
  await name.fill("  Evening report  ");
  await name.press("Enter");
  await press("a1", "Delete");
  assert.match(await s.page.locator('[role="alertdialog"]').innerText(), /Delete Send the daily report\?[\s\S]*stops running/);
  assert.equal((await acts(s)).some(([n]) => n === "autos.delete"), false, "nothing is deleted before the yes");
  await s.page.getByRole("button", { name: "Delete", exact: true }).click();
  await s.page.waitForFunction(() => !document.querySelector('[role="alertdialog"]'));
  assert.deepEqual(await acts(s), [
    ["autos.setEnabled", { id: "a1", enabled: false }],
    ["autos.setEnabled", { id: "a6", enabled: true }],
    ["autos.runNow", { id: "a1" }],
    ["autos.copy", { id: "a1" }],
    ["autos.rename", { id: "a1", name: "Evening report" }],
    ["autos.delete", { id: "a1" }],
  ]);
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("a person who may not change one is not offered it, and someone else's own one is not run", async () => {
  const s = await boot();
  await s.page.evaluate(() => {
    const p = (window as unknown as Win).__v2.provider;
    const real = p.get.bind(p);
    p.get = (n, i) => (n !== "autos.one" ? real(n, i) : Promise.resolve((i as { id: string }).id === "a1" ? { canEdit: false, kind: "space", ownerId: "usr_priya" } : { canEdit: true, kind: "personal", ownerId: "usr_priya" }));
  });
  await open(s, "a1");
  assert.deepEqual(await items(s), ["Make a copy", "Run now"]);
  await s.page.keyboard.press("Escape");
  await open(s, "a2");
  assert.equal((await items(s)).includes("Run now"), false);
  await s.page.close();
});

test("the server's refusal is said in its own words", async () => {
  const s = await boot();
  await s.page.evaluate(() => {
    (window as unknown as Win).__v2.provider.act = () => Promise.reject(Object.assign(new Error("x"), { sentence: "Owners and admins change <Space> automations." }));
  });
  await open(s, "a1");
  await s.page.getByRole("menuitem", { name: "Pause" }).click();
  await s.page.waitForFunction(() => /Owners and admins change <Space>/.test(document.querySelector("[role=alert]")?.textContent ?? ""));
  await s.page.close();
});

test("at 420 wide the menu stays on the screen", async () => {
  const s = await boot(420);
  await open(s, "a1");
  const at = await s.page.locator('[role="menu"]').boundingBox();
  assert.ok(at && at.x >= 0 && at.x + at.width <= 420);
  await s.page.close();
});

test("the live names call the server's own capabilities", async () => {
  const act = maps.act!;
  const sent = async (n: string, i: unknown, call?: (c: string, i: unknown) => Promise<unknown>) => [act[n]!.cap, await act[n]!.input!(i, call)];
  assert.deepEqual(await sent("autos.rename", { id: "a", name: "N" }), ["automations.update", { automationId: "a", name: "N" }]);
  assert.deepEqual(await sent("autos.setEnabled", { id: "a", enabled: false }), ["automations.set_enabled", { automationId: "a", enabled: false }]);
  assert.deepEqual(await sent("autos.delete", { id: "a" }), ["automations.delete", { automationId: "a" }]);
  const run = await sent("autos.runNow", { id: "a" });
  assert.equal(run[0], "automations.run");
  assert.match((run[1] as { idempotencyKey: string }).idempotencyKey, /^run-a-/);
  const read: unknown[] = [];
  const copy = await sent("autos.copy", { id: "a" }, async (c, i) => (read.push([c, i]), { automation: { name: "N", definition: { nodes: [] } } }));
  assert.deepEqual(read, [["automations.get", { automationId: "a" }]]);
  assert.equal(copy[0], "automations.create");
  const made = copy[1] as { name: string; copyOf: string; definition: unknown; idempotencyKey: string };
  assert.deepEqual([made.name, made.copyOf, made.definition], ["N (copy)", "a", { nodes: [] }]);
  assert.match(made.idempotencyKey, /^copy-a-/);
  assert.equal(maps.get!["autos.one"]!.cap, "automations.get");
  assert.deepEqual(maps.get!["autos.one"]!.out!({ canEdit: false, automation: { kind: "space", ownerId: "o" } }, {}), { canEdit: false, kind: "space", ownerId: "o" });
});
