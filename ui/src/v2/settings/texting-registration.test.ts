// Data and rights: the texting registration is sent to the provider only after a yes, and only by whoever manages numbers.
import test from "node:test";
import assert from "node:assert/strict";
import { block, HOSTILE, MEMBER, OWNER } from "./block-fake.ts";
import { partTextingRegistration } from "./texting-registration.ts";

const DRAFT = {
  id: "reg_1", state: "draft", legalName: HOSTILE, ein: "12-3456789", website: "https://x.test", contactName: "C", contactEmail: "c@x.test", useCase: "reminders",
  address: { line1: "1 St", city: "Y", region: "NY", postal: "10001", country: "US" }, sampleMessages: ["Hi"],
};
const page = (me: unknown, registration: unknown = DRAFT) => block(partTextingRegistration, { "settings.whoami": me, "textreg.get": { registration } });

test("a saved draft goes for review only after a yes, and an edited one is saved first", async () => {
  const b = await page(OWNER);
  assert.ok(!b.html().includes("<b onmouseover"));
  await b.press("ask");
  assert.ok(!b.html().includes("<b onmouseover"));
  assert.equal(b.all.length, 0);
  await b.press("send");
  assert.deepEqual(b.sent("textreg.submit"), [{ registrationId: "reg_1", idempotencyKey: "n1" }]);
  b.type("useCase", "news");
  await b.press("send");
  assert.equal(b.sent("textreg.submit").length, 1);
  await b.press("save");
  const { id: _id, state: _state, ...fields } = DRAFT;
  assert.deepEqual(b.sent("textreg.save"), [{ ...fields, useCase: "news" }]);
});

test("a member sees nothing of it and sends nothing", async () => {
  const m = await page(MEMBER);
  assert.equal(m.html(), "");
  await m.press("send");
  assert.equal(m.all.length, 0);
});
