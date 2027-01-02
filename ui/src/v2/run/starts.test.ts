// What starts a kept automation: said in words on its page, changed, added and removed there, and kept as a draft while it is on.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "../settings/test-dom.ts";

const AUTOMATION = { id: "auto_1", name: "Send the weekly report", triggers: ["schedule"], status: "on", kind: "space", ownerId: "usr_o" };
const DEF = { triggers: [{ key: "schedule", config: { cron: "0 9 * * *", timezone: "Asia/Bangkok" } }], nodes: [{ id: "send", key: "send_email", input: {} }] };
const KINDS = { triggers: [{ key: "schedule", title: "On a schedule" }, { key: "record_change", title: "When a record changes" }] };

const open = async (canEdit = true, def: unknown = DEF) => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  const calls: Array<[string, unknown]> = [];
  let draft: { rev: number; baseVersion: number; definition: unknown } | undefined;
  k.ctx.data = createLiveProvider(
    {
      call: async (cap, input) => {
        calls.push([cap, input]);
        if (cap === "automations.list") return { automations: [AUTOMATION] };
        if (cap === "automations.get") return { automation: { ...AUTOMATION, version: 3, definition: def }, reads: [], canEdit, ...(draft ? { draft } : {}) };
        if (cap === "automations.triggers.list") return KINDS;
        if (cap === "automations.versions") return { versions: [{ versionId: "v2", n: 2, by: "usr_o", at: Date.UTC(2026, 11, 16) }, { versionId: "v1", n: 1, by: "usr_o", at: Date.UTC(2026, 11, 15) }] };
        if (cap === "access.principals.list") return { principals: [{ id: "usr_o", name: "Omar" }] };
        if (cap === "automations.restore_version") return {};
        if (cap === "automations.webhook_url.get") return { url: "https://x.test/hook/old" };
        if (cap === "automations.webhook_url.rotate") return { url: "https://x.test/hook/new" };
        if (cap === "automations.steps.list") return { steps: [] };
        if (cap === "runs.list") return { runs: [] };
        if (cap === "automations.draft.save") {
          draft = { baseVersion: 3, rev: (draft?.rev ?? 0) + 1, definition: (input as { definition: unknown }).definition };
          return {};
        }
        throw new Error("not mapped");
      },
    },
    maps,
    createTestClock(),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
  await settle();
  const sent = () => calls.filter(([c]) => c === "automations.draft.save").map(([, i]) => (i as { definition: typeof DEF }).definition.triggers);
  return { el, settle, sent, calls };
};

test("the page says what starts it in words, never in code", async () => {
  const { el } = await open();
  assert.match(words(el), /Starts .*(Every day|Daily).*09:00/i);
  assert.doesNotMatch(words(el), /\bschedule\b(?!d)/);
});

test("the time of a schedule is changed and kept as a draft", async () => {
  const { el, settle, sent } = await open();
  press(el, "startedit");
  await settle();
  type(el, "time", "17:30");
  press(el, "startsave");
  await settle();
  assert.deepEqual(sent(), [[{ key: "schedule", config: { cron: "30 17 * * *", timezone: "Asia/Bangkok", missed: "skip" } }]]);
  assert.match(words(el), /Your changes are saved but not live\./);
  assert.match(words(el), /17:30/);
});

test("another way to start is added, and one it needs is asked for", async () => {
  const { el, settle, sent } = await open();
  press(el, "startadd");
  await settle();
  press(el, "When a record changes");
  await settle();
  press(el, "startsave");
  await settle();
  assert.match(words(el), /Record type is needed\./);
  type(el, "type", "contact");
  press(el, "created");
  press(el, "startsave");
  await settle();
  assert.deepEqual(sent(), [[DEF.triggers[0], { key: "record_change", filter: { type: "contact", op: "created" } }]]);
});

test("removing takes two presses", async () => {
  const { el, settle, sent } = await open();
  press(el, "startrm");
  await settle();
  assert.deepEqual(sent(), []);
  press(el, "Remove it");
  await settle();
  assert.deepEqual(sent(), [[]]);
});

test("someone who may not change it sees what starts it and no buttons", async () => {
  const { el } = await open(false);
  assert.match(words(el), /Starts .*09:00/);
  assert.doesNotMatch(el.innerHTML, /data-a="start/);
});

test("a new web address is asked for twice and then shown", async () => {
  const { el, settle, calls } = await open(true, { ...DEF, triggers: [{ key: "webhook", config: {} }] });
  assert.match(words(el), /hook\/old/);
  press(el, "hooknew");
  await settle();
  assert.match(words(el), /The old address stops working/);
  assert.equal(calls.some(([c]) => c === "automations.webhook_url.rotate"), false);
  press(el, "hooksure");
  await settle();
  assert.match(words(el), /hook\/new/);
  assert.deepEqual(calls.find(([c]) => c === "automations.webhook_url.rotate")?.[1], { automationId: "auto_1", confirm: true });
});

test("an older version is gone back to after a second press", async () => {
  const { el, settle, calls } = await open();
  press(el, "versions");
  await settle();
  assert.match(words(el), /Version 2, in use .*Omar/);
  press(el, "verask");
  await settle();
  assert.equal(calls.some(([c]) => c === "automations.restore_version"), false);
  press(el, "vergo");
  await settle();
  assert.deepEqual(calls.find(([c]) => c === "automations.restore_version")?.[1], { automationId: "auto_1", versionId: "v1" });
});
