// Automations as a company with its own data sees it: every answer comes from the product, never from the sample.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import type { Queries } from "./queries.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { fakeCtx, fakeEl, flush, press, words } from "../settings/test-dom.ts";

const AUTOMATION = { id: "auto_1", name: "Send the weekly report", triggers: ["schedule"], status: "on", kind: "space", ownerId: "usr_o" };

test("pressing Test when nothing can be tested says so, and claims no test", async () => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  k.ctx.data = createLiveProvider({ call: async (cap) => { if (cap === "automations.list") return { automations: [AUTOMATION] }; throw new Error("not mapped"); } }, maps, createTestClock());
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "test");
  await flush();
  await flush();
  const said = words(el);
  assert.match(said, /The test did not run\. Nothing was changed\./);
  assert.doesNotMatch(said, /Tested on|Tidewater|Kim|was sent or changed/);
});

test("before a shared one is turned on, the page says which lists it will read", async () => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  const off = { ...AUTOMATION, status: "draft" };
  k.ctx.data = createLiveProvider(
    { call: async (cap) => { if (cap === "automations.list") return { automations: [off] }; if (cap === "automations.get") return { automation: off, reads: ["contact", "deal"] }; throw new Error("not mapped"); } },
    maps,
    createTestClock(),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  assert.match(words(el), /Turning it on lets it read contact and deal records with your access\.[\s\S]*Not on yet/);
  assert.doesNotMatch(words(el), /nothing else/);
});

/** A shared automation as the product answers it, with every call kept. */
const shared = (view: "loop" | "board", status: string, answer: { get?: () => unknown; set?: () => unknown }) => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view, ...(view === "loop" ? { id: AUTOMATION.id } : {}) });
  const calls: string[] = [];
  const a = { ...AUTOMATION, status };
  k.ctx.data = createLiveProvider(
    {
      call: async (cap) => {
        calls.push(cap);
        if (cap === "automations.list") return { automations: [a] };
        if (cap === "automations.get") return (answer.get ?? (() => ({ automation: a, reads: ["contact", "deal"] })))();
        if (cap === "automations.set_enabled") return (answer.set ?? (() => ({})))();
        throw new Error("not mapped");
      },
    },
    maps,
    createTestClock(),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  return { el, calls };
};

test("a paused shared one says which lists it will read before it is resumed", async () => {
  const { el } = shared("loop", "paused", {});
  await flush();
  await flush();
  assert.match(words(el), /Turning it on lets it read contact and deal records with your access\.[\s\S]*Paused/);
});

test("resuming before the lists were read shows them first, and only the second press turns it on", async () => {
  let asked = 0;
  const { el, calls } = shared("loop", "paused", {
    get: () => {
      if (++asked === 1) throw new Error("no");
      return { automation: AUTOMATION, reads: ["contact", "deal"] };
    },
  });
  await flush();
  await flush();
  press(el, "pause");
  await flush();
  await flush();
  assert.equal(calls.filter((c) => c === "automations.set_enabled").length, 0);
  assert.match(words(el), /lets it read contact and deal records with your access\. By itself it cannot add or change records, make tasks, call web addresses or open files\. Press again to turn it on\./);
  press(el, "pause");
  await flush();
  assert.equal(calls.filter((c) => c === "automations.set_enabled").length, 1);
});

test("a shared one is not turned on when what it would read can not be shown, and the page says so", async () => {
  const { el, calls } = shared("loop", "draft", {
    get: () => {
      throw new Error("no");
    },
  });
  await flush();
  press(el, "pause");
  await flush();
  await flush();
  assert.equal(calls.filter((c) => c === "automations.set_enabled").length, 0);
  assert.match(words(el), /What it would read could not be shown, so it was not turned on\./);
});

test("when turning one on is refused, its own page says so", async () => {
  const { el } = shared("loop", "draft", {
    set: () => {
      throw new Error("refused");
    },
  });
  await flush();
  await flush();
  press(el, "pause");
  await flush();
  await flush();
  assert.match(words(el), /Could not change that\. Nothing was changed\./);
});

test("a member who is refused reads that their role does not allow it", async () => {
  const { el } = shared("loop", "draft", {
    set: () => {
      throw Object.assign(new Error("Owners and admins change Space automations."), { code: "permission.role_lacks_permission" });
    },
  });
  await flush();
  await flush();
  press(el, "pause");
  await flush();
  await flush();
  assert.match(words(el), /Nothing was changed\. Your role does not allow that\./);
});

test("what it will read is said once, also after a press before the lists arrived", async () => {
  let asked = 0;
  const { el } = shared("loop", "paused", {
    get: () => {
      if (++asked === 1) throw new Error("no");
      return { automation: AUTOMATION, reads: ["contact", "deal"] };
    },
  });
  await flush();
  await flush();
  press(el, "pause");
  await flush();
  await flush();
  assert.equal(words(el).match(/lets it read/g)?.length, 1);
});

test("the page draws no step rows that the product never sent", async () => {
  const { el } = shared("loop", "draft", {});
  await flush();
  await flush();
  assert.doesNotMatch(el.innerHTML, /rn-lstep"/);
});

test("turning one on with nothing to pay its AI step says why, and Connect opens the AI accounts", async () => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  const a = { ...AUTOMATION, status: "draft", kind: "private" };
  const why: Queries["run.blocked"]["out"] = { line: "Step 2, summarise: no Space AI account pays for automations.", ai: true };
  k.ctx.data = createLiveProvider(
    {
      call: async (cap) => {
        if (cap === "automations.list") return { automations: [a] };
        if (cap === "automations.get") return { automation: a };
        if (cap === "automations.readiness") return { blocked: [{ line: why.line, fix: { kind: "ai_account" } }] };
        throw new Error("refused");
      },
    },
    maps,
    createTestClock(),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  press(el, "pause");
  await flush();
  await flush();
  assert.match(words(el), /Step 2, summarise: no Space AI account pays for automations\. Nothing was turned on\./);
  assert.doesNotMatch(words(el), /Could not change that/);
  press(el, "connectai");
  assert.deepEqual(k.opens, [{ kind: "settings", id: "ai" }]);
});

/** An old address: an automation's id, with no word for which page. */
const atAddress = async (id: string, has: unknown[]) => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: undefined, id });
  k.ctx.data = createLiveProvider({ call: async (cap) => { if (cap === "automations.list") return { automations: has }; throw new Error("not mapped"); } }, maps, createTestClock());
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return words(el);
};

test("an old address that names an automation opens that one, not a board with made-up repairs", async () => {
  const said = await atAddress(AUTOMATION.id, [AUTOMATION]);
  assert.match(said, /send the weekly report/i);
  assert.doesNotMatch(said, /repaired itself|All fine/);
});

test("an automation that is not there is said to be not there, and no other one is opened", async () => {
  const said = await atAddress("auto_gone", [AUTOMATION]);
  assert.match(said, /This automation is not here\./);
  assert.doesNotMatch(said, /send the weekly report|repaired itself/i);
});

const onePage = async (keeper: string | undefined, agents: unknown[]): Promise<{ said: string; html: string }> => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  k.ctx.data = createLiveProvider(
    { call: async (cap) => { if (cap === "automations.list") return { automations: [{ ...AUTOMATION, ...(keeper ? { keeper } : {}) }] }; if (cap === "agents.list") return { agents }; throw new Error("not mapped"); } },
    maps,
    createTestClock(),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  await flush();
  return { said: words(el), html: (el as unknown as { innerHTML: string }).innerHTML };
};

test("an automation's page says which agent keeps it, by name and face", async () => {
  const { said, html } = await onePage("agt_kit", [{ agentId: "agt_kit", name: "Kit", kind: "agent", ownerId: "usr_o" }]);
  assert.match(said, /Kit keeps it working/);
  assert.match(html, /data-agent="agt_kit"[^>]*><svg/);
});

test("an automation that names no agent is kept by its owner's Assistant, as the list says it", async () => {
  const { said } = await onePage(undefined, [{ agentId: "agt_me", name: "Olivia's Assistant", kind: "assistant", ownerId: AUTOMATION.ownerId }]);
  assert.match(said, /Olivia.{1,6}s Assistant keeps it working/);
});

test("an automation with no agent says so, and who hears of a failure", async () => {
  const { said } = await onePage(undefined, []);
  assert.match(said, /No agent keeps it\. If it fails, its owner is told\./);
});

test("a keeper that is deleted or hidden is not shown as an id or a made-up name", async () => {
  const { said } = await onePage("agt_gone", []);
  assert.match(said, /The agent that kept it is not available\. If it fails, its owner is told\./);
  assert.doesNotMatch(said, /agt_|Agt_|keeps it working/);
});

test("an automation that stopped last time says so on its own page, and why", async () => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  const lastRun = { runId: "run_1", status: "failed", at: 1, why: "something it works on is not there any more" };
  k.ctx.data = createLiveProvider({ call: async (cap) => { if (cap === "automations.list") return { automations: [{ ...AUTOMATION, lastRun }] }; if (cap === "agents.list") return { agents: [] }; throw new Error("not mapped"); } }, maps, createTestClock());
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  await flush();
  assert.match(words(el), /Stopped last time: something it works on is not there any more\./);
});

test("its page shows the steps it really has and the runs it really did, and adding or moving them opens the page as it was", async () => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  const went: string[] = [];
  k.ctx.older = (id) => () => void went.push(id);
  const asked: Array<[string, unknown]> = [];
  const nodes = [{ id: "n_1", key: "wait", input: { forDuration: "2d" } }, { id: "n_2", key: "ai", title: "Sort the replies", input: {} }];
  const runs = [
    { id: "run_old", status: "succeeded", startedAt: Date.UTC(2026, 11, 12, 9), summary: "Sent 4 reminders" },
    { id: "run_new", status: "failed", startedAt: Date.UTC(2026, 11, 17, 7) },
  ];
  k.ctx.data = createLiveProvider(
    {
      call: async (cap, input) => {
        asked.push([cap, input]);
        if (cap === "automations.list") return { automations: [AUTOMATION] };
        if (cap === "automations.get") return { automation: { ...AUTOMATION, definition: { triggers: [], nodes } }, reads: [] };
        if (cap === "runs.list") return { runs };
        throw new Error("not mapped");
      },
    },
    maps,
    createTestClock(Date.UTC(2026, 11, 17, 7, 20)),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  assert.match(words(el), /1 Wait 2 days Exact 2 Sort the replies Uses AI Add, remove or move steps/);
  assert.doesNotMatch(el.innerHTML, /data-a="(grip|rm)"/, "nothing here saves a change to the steps, so none is offered");
  assert.deepEqual(asked.find(([c]) => c === "runs.list")?.[1], { scope: "subject", subject: { type: "automation", id: "auto_1" }, limit: 5 });
  press(el, "Add, remove or move steps");
  press(el, "runs");
  assert.match(words(el), /20 min ago Did not finish Failed .*12 December Sent 4 reminders/);
  press(el, "onerun");
  assert.match(el.innerHTML, /aria-expanded="true"/, "a past run opens on this page");
  assert.deepEqual(went, ["automation:auto_1"]);
});

test("its page says it has not run yet, and offers no old page to somebody who may not open it", async () => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  k.ctx.data = createLiveProvider(
    { call: async (cap) => { if (cap === "automations.list") return { automations: [AUTOMATION] }; if (cap === "automations.get") return { automation: { ...AUTOMATION, definition: { triggers: [], nodes: [] } } }; if (cap === "runs.list") return { runs: [] }; throw new Error("not mapped"); } },
    maps,
    createTestClock(),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  assert.doesNotMatch(words(el), /move steps/);
  press(el, "runs");
  assert.match(words(el), /Not run yet\./);
});

/** A kept automation the product can test: the run it starts, how far it is, and what each step came to. */
const tested = async (run: string, steps: unknown[]): Promise<{ said: string; calls: Array<[string, unknown]>; el: ReturnType<typeof fakeEl> }> => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => 0 });
  const calls: Array<[string, unknown]> = [];
  const nodes = [{ id: "n_1", key: "ai", title: "Sort the replies" }, { id: "n_2", key: "send_email" }, { id: "n_3", key: "stop" }];
  k.ctx.data = createLiveProvider(
    {
      call: async (cap, input) => {
        calls.push([cap, input]);
        if (cap === "automations.list") return { automations: [AUTOMATION] };
        if (cap === "automations.get") return { automation: { ...AUTOMATION, definition: { triggers: [], nodes } }, reads: [] };
        if (cap === "runs.list") return { runs: [] };
        if (cap === "automations.test") return { runId: "run_t" };
        if (cap === "runs.get") return { run: { id: "run_t", status: run } };
        if (cap === "runs.steps") return { steps };
        throw new Error("not mapped");
      },
    },
    maps,
    createTestClock(),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  press(el, "test");
  for (let i = 0; i < 6; i++) await flush();
  return { said: words(el), calls, el };
};

test("pressing Test runs the product\u2019s test and says under each step what came of it", async () => {
  const { said, calls } = await tested("failed", [
    { step: "n_1", attempt: 1, state: "succeeded" },
    { step: "n_2", attempt: 1, state: "failed", error: { code: "validation.bad_input", message: "Send an email: choose who it is to." } },
  ]);
  assert.deepEqual(calls.find(([c]) => c === "automations.test")?.[1], { automationId: "auto_1" });
  assert.match(said, /The test stopped\. Nothing was sent or changed\./);
  assert.match(said, /Sort the replies Uses AI Passed\./);
  assert.match(said, /Send an email Exact Send an email: choose who it is to\./);
  assert.match(said, /Stop here Exact Not reached\./);
  assert.doesNotMatch(said, /Tidewater|Kim|did not run/);
});

test("a test that is still going says so and claims nothing yet", async () => {
  const { said } = await tested("running", [{ step: "n_1", attempt: 1, state: "running" }]);
  assert.match(said, /Testing\. Nothing is sent or changed\./);
  assert.doesNotMatch(said, /Tested|Not reached|Passed/);
});

test("a finished test says it used a made-up example", async () => {
  const { said } = await tested("succeeded", [{ step: "n_1", attempt: 1, state: "succeeded" }, { step: "n_2", attempt: 1, state: "succeeded" }, { step: "n_3", attempt: 1, state: "skipped" }]);
  assert.match(said, /Tested with a made-up example\. Nothing was sent or changed\./);
  assert.match(said, /Stop here Exact Skipped\./);
});
