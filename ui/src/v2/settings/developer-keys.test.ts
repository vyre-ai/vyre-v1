// Signed-in programs and webhooks, in Settings.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const AT = Date.UTC(2026, 11, 16, 9, 0);
const HOOK = { id: "wh_1", name: "Billing <b>", url: "https://example.com/in", eventTypes: ["files.*"], active: true, secretHint: "9f2a", createdBy: "usr_1", createdAt: AT, failureStreak: 0 };
const SENT = { id: "dl_1", webhookId: "wh_1", eventId: "ev_1", eventType: "files.saved", state: "failed", attempts: 2, at: AT };
const SESSION = { id: "ses_1", name: "Claude Code", engine: false, forWhom: "Priya", startedAt: AT, lastCallAt: 0, calls: 0 };

async function page(data: Record<string, unknown>, answer: (a: string) => unknown = () => undefined) {
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=integrations"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); return answer(a) as never; };
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  const done = () => k.acts.filter((x) => x.a.startsWith("devk."));
  return { el, done };
}
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };
const go = async (el: ReturnType<typeof fakeEl>, what: string) => { press(el, what); await settle(); };
const FULL = { "devk.sessions": { rows: [SESSION], next: "" }, "devk.hooks": { webhooks: [HOOK] }, "devk.sent": { deliveries: [SENT] }, "devk.events": { types: [{ name: "files.saved" }, { name: "chat.sent" }] } };

test("a person the server refuses sees nothing of it", async () => {
  const { el } = await page({});
  for (const s of ["Webhooks", "Signed-in programs"]) assert.ok(!words(el).includes(s), words(el));
});

test("a program is closed only on the second press", async () => {
  const { el, done } = await page(FULL, () => ({ closed: true }));
  assert.ok(words(el).includes("Claude Code, for Priya"), words(el));
  await go(el, "Close");
  assert.equal(done().length, 0);
  await go(el, "Press again to close");
  assert.deepEqual(done(), [{ a: "devk.close", input: { sessionId: "ses_1" } }]);
});

test("a new webhook needs a name, an address and an event, and its secret is drawn only until saved", async () => {
  const { el, done } = await page(FULL, (a) => (a === "devk.add" ? { webhook: HOOK, secret: "whsec_once" } : undefined));
  await go(el, "Add a webhook");
  await go(el, "Save webhook");
  assert.ok(words(el).includes("Give it a name first."), words(el));
  type(el, "devk-name", "Billing");
  type(el, "devk-url", "http://example.com");
  await go(el, "Save webhook");
  assert.ok(words(el).includes("must start with https://"), words(el));
  type(el, "devk-url", "https://example.com/in");
  await go(el, "files.*");
  await go(el, "Save webhook");
  const sent = done()[0]!;
  assert.equal(sent.a, "devk.add");
  assert.partialDeepStrictEqual(sent.input, { name: "Billing", url: "https://example.com/in", eventTypes: ["files.*"] });
  assert.ok(words(el).includes("whsec_once"), words(el));
  await go(el, "I have saved it");
  assert.ok(!el.innerHTML.includes("whsec_once"));
});

test("changing keeps the other fields, turning off and testing say what happened", async () => {
  const { el, done } = await page(FULL, (a) => (a === "devk.test" ? { delivery: { ...SENT, lastError: "no answer" } } : undefined));
  assert.ok(!el.innerHTML.includes("Billing <b>"));
  await go(el, "Billing <b>");
  await go(el, "Send a test");
  assert.ok(words(el).includes("Test failed: no answer."), words(el));
  await go(el, "Turn off");
  assert.deepEqual(done().at(-1), { a: "devk.change", input: { webhookId: "wh_1", active: false } });
  await go(el, "Change");
  type(el, "devk-name", "Money");
  await go(el, "Save webhook");
  assert.deepEqual(done().at(-1), { a: "devk.change", input: { webhookId: "wh_1", name: "Money", url: HOOK.url, eventTypes: ["files.*"] } });
});

test("send again, a new secret and delete each take two presses, and another press forgets the first", async () => {
  const { el, done } = await page(FULL, (a) => (a === "devk.rotate" ? { secret: "whsec_new" } : a === "devk.delete" ? { status: "held" } : undefined));
  await go(el, "Billing <b>");
  await go(el, "Show deliveries");
  await go(el, "Send again");
  assert.equal(done().length, 0);
  await go(el, "Press again to send it again");
  assert.equal(done().at(-1)!.a, "devk.again");
  await go(el, "New signing secret");
  await go(el, "Delete");
  assert.ok(!words(el).includes("Press again to make a new secret"), words(el));
  await go(el, "New signing secret");
  await go(el, "Press again to make a new secret");
  assert.ok(words(el).includes("whsec_new"), words(el));
  await go(el, "Delete");
  await go(el, "Press again to delete");
  assert.equal(done().at(-1)!.a, "devk.delete");
  assert.ok(words(el).includes("Waiting for approval."), words(el));
});
