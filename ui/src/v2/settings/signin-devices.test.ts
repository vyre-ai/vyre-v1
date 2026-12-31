// Devices on the Security page: nothing is signed out and no Space is left before a confirmation that says what will happen.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { fakeCtx, fakeEl, flush, press, pressables, words, type FakeEl } from "./test-dom.ts";

const AT = Date.UTC(2026, 11, 10, 9, 0);
const DEVICES = [
  { id: "dev_2", name: "Old <phone>", lastSeenAt: AT, location: "Riga" },
  { id: "dev_1", name: "This laptop", current: true },
  { id: "dev_3", name: "Gone", revokedAt: AT },
];
const answers = (over: Record<string, unknown> = {}) => ({
  "mydevices.list": { devices: DEVICES }, "mydevices.security": { carried: [{ origin: "https://beacon.example/x", at: AT }] },
  "mydevices.space": { kind: "team", role: "member", name: "Acme" }, ...over,
});
async function page(over: Record<string, unknown> = {}) {
  const el = fakeEl();
  const k = fakeCtx(answers(over), { view: "settings", start: ["still", "page=security"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  for (let i = 0; i < 20; i++) await flush();
  return { el, k };
}
const mine = (k: { acts: { a: string; input: unknown }[] }) => k.acts.filter((x) => x.a.startsWith("mydevices."));
const forge = (el: FakeEl, a: string, id = ""): void => { for (const f of el._l["click"]!) f({ target: { closest: () => ({ dataset: { a, id } }) } }); };

test("lists devices, this one first, revoked ones out, with where the account was carried", async () => {
  const { el } = await page();
  const t = words(el);
  for (const s of ["This laptop. This device.", "Old <phone>. Last seen", "Riga", "Signed in from beacon.example", "Leave Acme"]) assert.ok(t.includes(s), `${s} :: ${t}`);
  assert.ok(t.indexOf("This laptop") < t.indexOf("Old <phone>"));
  assert.ok(!t.includes("Gone") && !el.innerHTML.includes("<phone>"));
  assert.equal(pressables(el).filter((b) => b.dataset.a === "dev-ask").length, 1, "no sign out for this device");
});

test("sign out one asks first; cancel does nothing", async () => {
  const { el, k } = await page();
  press(el, "Sign out");
  assert.ok(words(el).includes("It has to sign in again"));
  press(el, "Cancel");
  forge(el, "dev-one");
  await flush();
  assert.equal(mine(k).length, 0);
  press(el, "Sign out");
  press(el, "Sign it out");
  await flush();
  assert.deepEqual(mine(k), [{ a: "mydevices.revoke", input: { deviceId: "dev_2" } }]);
});

test("this device cannot be signed out even by a forged press", async () => {
  const { el, k } = await page();
  forge(el, "dev-ask", "dev_1");
  assert.ok(!words(el).includes("It has to sign in again"));
  forge(el, "dev-one");
  await flush();
  assert.equal(mine(k).length, 0);
});

test("sign out every other device asks first", async () => {
  const { el, k } = await page();
  forge(el, "dev-all");
  await flush();
  assert.equal(mine(k).length, 0);
  press(el, "Sign out of every other device");
  assert.ok(words(el).includes("1 device has to sign in again. This device stays signed in."));
  press(el, "Sign them out");
  await flush();
  assert.deepEqual(mine(k), [{ a: "mydevices.revoke-others", input: {} }]);
});

test("leaving asks first and says to hand over agents", async () => {
  const { el, k } = await page();
  forge(el, "dev-leave");
  await flush();
  assert.equal(mine(k).length, 0);
  press(el, "Leave Acme");
  assert.ok(words(el).includes("Hand over the agents others need first."));
  press(el, "Leave");
  await flush();
  assert.deepEqual(mine(k), [{ a: "mydevices.leave", input: { confirm: true } }]);
  assert.ok(words(el).includes("You left Acme."), words(el));
});

test("an owner and a personal Space are offered no leaving", async () => {
  for (const space of [{ kind: "team", role: "owner", name: "Acme" }, { kind: "personal", role: "owner", name: "Me" }]) {
    const { el, k } = await page({ "mydevices.space": space });
    assert.ok(!pressables(el).some((b) => b.dataset.a === "dev-askleave"));
    forge(el, "dev-askleave");
    forge(el, "dev-leave");
    await flush();
    assert.equal(mine(k).length, 0);
    assert.equal(words(el).includes("Transfer ownership first"), space.kind === "team");
  }
});

test("a refusal says so, and a failed or empty read says so", async () => {
  const { el, k } = await page();
  (k.ctx.data as unknown as { act: unknown }).act = async () => { throw new Error("Not allowed here."); };
  press(el, "Sign out");
  press(el, "Sign it out");
  for (let i = 0; i < 20; i++) await flush();
  assert.ok(words(el).includes("Not signed out. Not allowed here."), words(el));
  assert.ok(words((await page({ "mydevices.list": null })).el).includes("Your devices could not be loaded."));
  assert.ok(words((await page({ "mydevices.list": { devices: [] } })).el).includes("No devices to show."));
});

test("the maps name the real capabilities", () => {
  assert.equal(maps.act!["mydevices.revoke"]!.cap, "devices.revoke");
  assert.equal(maps.act!["mydevices.revoke-others"]!.cap, "devices.revoke_others");
  assert.equal(maps.act!["mydevices.leave"]!.cap, "spaces.leave");
});
