// The "Hide confidential info from AI" switch in Settings, under the Space.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";

const OWNER = { principal: { id: "per_1" }, permissions: ["policy.manage"] };
const MEMBER = { principal: { id: "per_2" }, permissions: [] };

async function page(data: Record<string, unknown>) {
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, k };
}

test("off by default it says so, and turning it on writes the Space setting", async () => {
  const { el, k } = await page({ "settings.whoami": OWNER, "settings.hide-now": { row: { value: false } } });
  assert.ok(words(el).includes("Hide confidential info from AI: off."), words(el));
  press(el, "Turn on");
  await flush();
  assert.deepEqual(k.acts.filter((a) => a.a === "settings.hide-set"), [{ a: "settings.hide-set", input: { key: "privacy.hide_confidential", value: true } }]);
});

test("a member reads it and gets no word to change it, and a lock offers none either", async () => {
  const member = await page({ "settings.whoami": MEMBER, "settings.hide-now": { row: { value: true } } });
  assert.ok(words(member.el).includes("Hide confidential info from AI: on."), words(member.el));
  assert.ok(!words(member.el).includes("Turn off"), words(member.el));
  const locked = await page({ "settings.whoami": OWNER, "settings.hide-now": { row: { value: false, floor: true } } });
  assert.ok(words(locked.el).includes("on. Passwords Vyre recognises in a chat are hidden from the AI. It is locked on."), words(locked.el));
  assert.ok(!words(locked.el).includes("Turn off"), words(locked.el));
});

test("a switch that cannot be read is not shown as off", async () => {
  const { el } = await page({ "settings.whoami": OWNER, "settings.hide-now": null });
  assert.ok(words(el).includes("Hide confidential info from AI: could not be loaded."), words(el));
});

test("the screen reads and writes through the settings capabilities", () => {
  assert.equal(maps.get?.["settings.hide-now"]?.cap, "settings.get");
  assert.equal(maps.act?.["settings.hide-set"]?.cap, "settings.set_space");
});

test("the owner locks it on and unlocks it; a member is told a chat can turn it off and gets no word", async () => {
  const open = await page({ "settings.whoami": OWNER, "settings.hide-now": { row: { value: true } } });
  press(open.el, "Lock it on");
  await flush();
  const locked = await page({ "settings.whoami": OWNER, "settings.hide-now": { row: { value: true, floor: true } } });
  press(locked.el, "Unlock");
  await flush();
  assert.deepEqual([...open.k.acts, ...locked.k.acts].filter((a) => a.a === "settings.hide-lock").map((a) => a.input), [{ key: "privacy.hide_confidential", floor: true }, { key: "privacy.hide_confidential", floor: false }]);
  const member = await page({ "settings.whoami": MEMBER, "settings.hide-now": { row: { value: true } } });
  assert.ok(words(member.el).includes("A person in a chat can turn it off there."), words(member.el));
  assert.ok(!words(member.el).includes("Lock it on"), words(member.el));
  assert.equal(maps.act?.["settings.hide-lock"]?.cap, "settings.floor_set");
});
