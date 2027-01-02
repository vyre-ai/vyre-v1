// Guard (rights, data): only the owner hands the Space over or deletes it, and a deletion needs an export or a plain choice to go without, the typed name, and a second press.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const AT = Date.UTC(2026, 11, 17, 6, 0);
const SPACE = { name: "Acme", legalName: "Acme Legal Ltd", owner: "usr_me", kind: "team" };
const PEOPLE = [{ id: "usr_me", name: "Me Myself" }, { id: "usr_2", name: "Omar" }];
const settle = async () => { for (let n = 0; n < 5; n++) await flush(); };

async function page(data: Record<string, unknown>, me = "usr_me", permissions: string[] = []) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.whoami": { principal: { id: me }, permissions }, "spx.space": { space: SPACE }, "spx.people": PEOPLE, "spx.export": {}, ...data }, { view: "settings", start: ["still", "page=general"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  return { el, k };
}
const sent = (acts: { a: string; input: unknown }[]) => acts.filter((a) => a.a.startsWith("spx.")).map((a) => [a.a, a.input]);
const go = async (el: ReturnType<typeof fakeEl>, what: string) => { press(el, what); await settle(); };

test("the Space is handed over only after a person is picked and confirmed", async () => {
  const { el, k } = await page({});
  await go(el, "Hand the Space to someone else");
  await go(el, "Omar");
  assert.deepEqual(sent(k.acts), []);
  await go(el, "Make Omar the Owner");
  assert.deepEqual(sent(k.acts), [["spx.transfer", { to: "usr_2" }]]);
});

test("with no export nothing is deleted until going without is chosen and the legal name is typed", async () => {
  const { el, k } = await page({});
  await go(el, "Delete this Space");
  type(el, "spx-name", "Acme Legal Ltd");
  await go(el, "Delete the Space");
  await go(el, "Delete without an export");
  type(el, "spx-name", "Acme");
  await go(el, "Delete the Space");
  assert.deepEqual(sent(k.acts), []);
  type(el, "spx-name", "Acme Legal Ltd");
  await go(el, "Delete the Space");
  assert.deepEqual(sent(k.acts), [["spx.delete", { confirmName: "Acme Legal Ltd", withoutExport: true }]]);
});

test("with an export taken the delete is sent without skipping it, and the server's refusal is shown", async () => {
  const { el, k } = await page({ "spx.export": { at: AT } });
  const asked: unknown[] = [];
  k.ctx.data.act = async (_a: string, input?: unknown) => { asked.push(input); throw new Error("Take an export first, or choose to delete without one."); };
  await go(el, "Delete this Space");
  type(el, "spx-name", "Acme Legal Ltd");
  await go(el, "Delete the Space");
  assert.deepEqual(asked, [{ confirmName: "Acme Legal Ltd" }]);
  assert.ok(words(el).includes("Nothing was scheduled."), words(el));
});

test("a scheduled deletion is cancelled by an admin, and a member gets no way to do it", async () => {
  const data = { "spx.space": { space: { ...SPACE, deletionAt: AT + 14 * 86_400_000 } } };
  const member = await page(data, "usr_2");
  for (const a of ["spx-keep", "spx-pick", "spx-open"]) assert.ok(!member.el.innerHTML.includes(a), a);
  const adminPage = await page(data, "usr_2", ["access.manage"]);
  assert.ok(!adminPage.el.innerHTML.includes("spx-pick"));
  await go(adminPage.el, "Cancel deletion");
  assert.deepEqual(sent(adminPage.k.acts), [["spx.keep", {}]]);
});

test("somebody who is not the owner sees nothing when no deletion is scheduled, and so does a refused read", async () => {
  for (const { el } of [await page({}, "usr_2", ["access.manage"]), await page({ "spx.space": null })]) assert.ok(!el.innerHTML.includes("spx-"), words(el));
});
