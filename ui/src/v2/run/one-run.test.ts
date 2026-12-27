// One past run of a company's own automation, opened on its page: every answer is the product's, and running it again is asked for twice.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { fakeCtx, fakeEl, flush, press, words } from "../settings/test-dom.ts";

const AUTOMATION = { id: "auto_1", name: "Send the weekly report", triggers: ["schedule"], status: "on", kind: "space", ownerId: "usr_o" };
const NODES = [{ id: "read", key: "http_request", title: "Read the sales sheet" }, { id: "send", key: "send_email", title: "Mail the report" }, { id: "note", key: "post_message", title: "Tell the team" }];

interface Answers {
  status?: string;
  again?: () => unknown;
  io?: () => unknown;
}

const open = async (answers: Answers = {}) => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  const calls: Array<[string, unknown]> = [];
  const status = answers.status ?? "failed";
  k.ctx.data = createLiveProvider(
    {
      call: async (cap, input) => {
        calls.push([cap, input]);
        if (cap === "automations.list") return { automations: [AUTOMATION] };
        if (cap === "automations.get") return { automation: { ...AUTOMATION, definition: { triggers: [], nodes: NODES } }, reads: [] };
        if (cap === "runs.list") return { runs: [{ id: "run_1", startedAt: 1, status, summary: "It stopped at the mail." }] };
        if (cap === "runs.get") return { run: { id: "run_1", kind: "automation", status } };
        if (cap === "runs.steps")
          return {
            steps: [
              { step: "read", attempt: 1, state: "succeeded" },
              { step: "send", attempt: 1, state: "failed", error: { code: "x", message: "first try" } },
              { step: "send", attempt: 2, state: status === "running" ? "running" : "failed", ...(status === "running" ? {} : { error: { code: "x", message: "The mailbox is not connected." } }) },
            ],
          };
        if (cap === "runs.step_io") return (answers.io ?? (() => ({ step: "read", attempt: 1, input: { webAddress: "https://example.com" }, output: { rows: 12 }, hidden: 1, truncated: false })))();
        if (cap === "automations.replay") return (answers.again ?? (() => ({ runId: "run_2" })))();
        if (cap === "runs.stop") return {};
        throw new Error("not mapped");
      },
    },
    maps,
    createTestClock(),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };
  await settle();
  press(el, "runs");
  press(el, "onerun");
  await settle();
  const sent = (cap: string) => calls.filter(([c]) => c === cap).map(([, i]) => i);
  return { el, settle, sent };
};

test("a run opens under its row with each step, the last try of it, and what was not reached", async () => {
  const { el } = await open();
  assert.match(words(el), /Read the sales sheet Done\./);
  assert.match(words(el), /Mail the report The mailbox is not connected\./);
  assert.match(words(el), /Tell the team Not reached\./);
  assert.doesNotMatch(words(el), /first try/);
});

test("pressing a step shows what it was given and answered, and says a key is hidden", async () => {
  const { el, settle, sent } = await open();
  press(el, "onestep");
  await settle();
  assert.deepEqual(sent("runs.step_io"), [{ runId: "run_1", step: "read" }]);
  assert.match(words(el), /Given web address https:\/\/example\.com Answered rows 12 Anything that looks like a key is hidden\./);
  press(el, "onestep");
  await settle();
  assert.doesNotMatch(words(el), /example\.com/);
});

test("trying again says first that what it sends is sent again, and runs only on the second press", async () => {
  const { el, settle, sent } = await open();
  press(el, "again");
  await settle();
  assert.equal(sent("automations.replay").length, 0);
  assert.match(words(el), /with the steps as they are now\. Anything it sends is sent again\./);
  press(el, "again");
  await settle();
  assert.deepEqual(sent("automations.replay"), [{ automationId: "auto_1", runId: "run_1", version: "current", confirm: true }]);
});

test("cancel leaves it alone", async () => {
  const { el, settle, sent } = await open();
  press(el, "again");
  press(el, "notagain");
  await settle();
  assert.equal(sent("automations.replay").length, 0);
  assert.doesNotMatch(words(el), /sent again/);
});

test("a refused try again says so and claims no run", async () => {
  const { el, settle } = await open({ again: () => { throw Object.assign(new Error("no"), { code: "permission.no_grant" }); } });
  press(el, "again");
  press(el, "again");
  await settle();
  assert.match(words(el), /It did not run again\./);
});

test("a run still going can be stopped, and is not offered to run again", async () => {
  const { el, settle, sent } = await open({ status: "running" });
  assert.doesNotMatch(words(el), /Try again/);
  press(el, "stoprun");
  await settle();
  assert.deepEqual(sent("runs.stop"), [{ runId: "run_1" }]);
});
