// A shared automation sends under the company sending rules. The real settings reader is wired into the mail sender here: the automation reads the company limits, and if a rule can not be read nothing leaves.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../modules/settings/impl.ts";
import { harness } from "../modules/settings/fixtures/db.ts";
import type { SettingsCtx } from "../modules/settings/handlers/index.ts";
import { send } from "../modules/mail/handlers/send.ts";
import { rig, sendIn } from "../modules/mail/tests/send.rig.test.ts";
import { numberBuy, sendSms } from "../modules/telephony/handlers/index.ts";
import { CALLER, MAYA, NUM_E164, harness as textHarness } from "../modules/telephony/fixtures/harness.ts";

/** A company automation, as the host names it. */
const AUTO = { origin: "automation:aut_0123456789abcdef0123456789abcdef", principal: { kind: "service" as const, id: "svc_0123456789abcdef0123456789abcdef" } };
const call = (name: string) => (handlers as unknown as Record<string, (c: SettingsCtx, i: unknown) => Promise<unknown>>)[name]!;

function wired(limit: number) {
  const s = harness();
  const r = rig({ ...AUTO, settings: {} });
  const base = r.ctx.call.bind(r.ctx);
  const reader = { ...s.as("usr_dana"), principal: AUTO.principal } as unknown as SettingsCtx;
  r.ctx.call = async (cap, input) => (cap === "settings.get" ? call("settings.get")(reader, input) : base(cap, input));
  const ready = call("settings.set_space")(s.as("usr_dana", { admin: true }), { key: "send.cap", value: limit });
  return { r, ready };
}
const to = (i: number) => ({ to: [{ address: `reader${i}@acme.test` }] });

test("a company limit of 1 stops the second message of a shared automation", async () => {
  const { r, ready } = wired(1);
  await ready;
  await send(r.ctx, sendIn(to(1)));
  await assert.rejects(send(r.ctx, sendIn(to(2))), /limit of 1 message/);
  assert.equal(r.sent().length, 1);
});

test("when a sending rule can not be read, nothing is sent and the refusal says why", async () => {
  const r = rig({ ...AUTO });
  const base = r.ctx.call.bind(r.ctx);
  r.ctx.call = async (cap, input) => {
    if (cap === "settings.get") throw new Error("settings are away");
    return base(cap, input);
  };
  await assert.rejects(send(r.ctx, sendIn(to(1))), /sending rules could not be read/);
  assert.equal(r.sent().length, 0);
});

/** A text office where a shared automation is the sender and the company has said when and how much. */
async function textOffice() {
  const s = harness();
  const t = textHarness();
  const admin = s.as("usr_dana", { admin: true });
  const set = (key: string, value: unknown) => call("settings.set_space")(admin, { key, value });
  await set("send.window", "any");
  await set("telephony.send_window", { days: [1, 2, 3, 4, 5, 6, 7], startHour: 0, endHour: 24, zone: "space" });
  t.contacts.set(CALLER, "rec_pat00001");
  t.prefs.set("rec_pat00001", { smsConsent: "granted" });
  const bought = (await numberBuy(t.ctx, { e164: NUM_E164, title: "Main line", assigneeKind: "person", assigneeId: MAYA, idempotencyKey: "k-buy" })) as { number: { id: string } };
  const base = t.ctx.call.bind(t.ctx);
  const reader = { ...s.as("usr_dana"), principal: AUTO.principal } as unknown as SettingsCtx;
  t.ctx.call = async (cap, input) => (cap === "settings.get" ? call("settings.get")(reader, input) : base(cap, input));
  t.actAs("service", AUTO.principal.id, AUTO.origin);
  const text = (key: string) => sendSms(t.ctx, { numberId: bought.number.id, to: CALLER, body: "Your appointment is Friday at 3.", idempotencyKey: key } as Parameters<typeof sendSms>[1]);
  return { t, set, text };
}

test("a company limit of 1 stops the second text of a shared automation", async () => {
  const { set, text } = await textOffice();
  await set("send.cap", 1);
  await text("k-1");
  await assert.rejects(text("k-2"), /limit of 1/);
});

test("when a sending rule can not be read, no text is sent and the refusal says why", async () => {
  const { t, text } = await textOffice();
  const base = t.ctx.call.bind(t.ctx);
  t.ctx.call = async (cap, input) => {
    if (cap === "settings.get") throw new Error("settings are away");
    return base(cap, input);
  };
  await assert.rejects(text("k-1"), /sending rules could not be read/);
  assert.equal(t.calls("twilio.sms.send").length, 0);
});
