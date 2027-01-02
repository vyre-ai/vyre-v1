// The email and texts lines in Settings, under Integrations.
import test from "node:test";
import assert from "node:assert/strict";
import { makeMessaging, messagingMaps } from "./messaging.ts";

const DATA: Record<string, unknown> = { "settings.msg-provider": { row: { value: "resend" } }, "settings.msg-consent": { row: { value: true } }, "settings.msg-record": { row: { value: "off" } } };
async function make(permissions: string[], data = DATA) {
  const acts: unknown[] = [];
  const m = makeMessaging({ ask: async (q: string) => (q === "settings.whoami" ? { permissions } : data[q] ?? null), act: async (_a: string, i: unknown) => { acts.push(i); return {}; }, redraw: () => {}, pw: (label: string, a: string) => `[${label}:${a}]` });
  await m.load();
  return { m, acts };
}

test("somebody who manages the rules changes each of the three", async () => {
  const { m, acts } = await make(["policy.manage"]);
  assert.ok(m.html().includes("Email goes out through Resend. [Use Mailgun:msg-provider-mailgun]"), m.html());
  m.press("provider-mailgun"); await new Promise((r) => setImmediate(r));
  m.press("consent-off"); await new Promise((r) => setImmediate(r));
  assert.equal(acts.length, 1);
  assert.ok(m.html().includes("msg-consent-offyes"), m.html());
  m.press("consent-offyes"); await new Promise((r) => setImmediate(r));
  m.press("record-ask"); await new Promise((r) => setImmediate(r));
  assert.deepEqual(acts, [
    { key: "mail.provider", value: "mailgun" },
    { key: "contacts.sms_requires_consent", value: false },
    { key: "telephony.recording_default", value: "ask" },
  ]);
});

test("anybody else reads them and gets no word to change them", async () => {
  const { m } = await make([]);
  assert.ok(m.html().includes("Recording on new numbers: off."), m.html());
  assert.ok(!m.html().includes("["), m.html());
});

test("a setting that cannot be read is not shown as off", async () => {
  const { m } = await make(["policy.manage"], {});
  assert.ok(m.html().includes("Call recording: could not be loaded."), m.html());
});

test("they are Space settings", () => {
  assert.equal(messagingMaps.act?.["settings.msg-set"]?.cap, "settings.set_space");
});
