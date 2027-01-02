// Changing one step of a company's own automation on its page: what is saved, what stays a draft, and what is said when it is refused.
import test from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser } from "../harness/browser.ts";
import { after } from "node:test";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { withChanges, fieldsOf, stepEditHtml } from "./step-edit.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createTestClock } from "../clock.ts";
import { fakeCtx, fakeEl, fire, flush, press, type, words } from "../settings/test-dom.ts";

const AUTOMATION = { id: "auto_1", name: "Send the weekly report", triggers: ["schedule"], status: "on", kind: "space", ownerId: "usr_o" };
const DEF = { triggers: [{ key: "schedule" }], nodes: [{ id: "send", key: "send_email", title: "Mail the report", input: { to: "a@example.com", subject: "Numbers", cc: ["b@example.com"], mailboxId: "mb_1" } }] };
const PALETTE = { steps: [{ key: "send_email", title: "Send email", input: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, urgent: { type: "boolean" }, mailboxId: { type: "string" } } } }] };

interface Answers {
  canEdit?: boolean;
  draft?: { rev: number; baseVersion?: number; definition: unknown };
  save?: () => unknown;
}

const open = async (answers: Answers = {}) => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  const calls: Array<[string, unknown]> = [];
  let draft = answers.draft && { baseVersion: 3, ...answers.draft };
  k.ctx.data = createLiveProvider(
    {
      call: async (cap, input) => {
        calls.push([cap, input]);
        if (cap === "automations.list") return { automations: [AUTOMATION] };
        if (cap === "automations.get") return { automation: { ...AUTOMATION, version: 3, definition: DEF }, reads: [], canEdit: answers.canEdit ?? true, ...(draft ? { draft } : {}) };
        if (cap === "automations.steps.list") return PALETTE;
        if (cap === "runs.list") return { runs: [] };
        if (cap === "automations.draft.save") {
          const out = (answers.save ?? (() => ({})))();
          draft = { baseVersion: 3, rev: (draft?.rev ?? 0) + 1, definition: (input as { definition: unknown }).definition };
          return out;
        }
        if (cap === "automations.make_live" || cap === "automations.draft.discard") {
          draft = undefined;
          return {};
        }
        throw new Error("not mapped");
      },
    },
    maps,
    createTestClock(),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };
  await settle();
  const sent = (cap: string) => calls.filter(([c]) => c === cap).map(([, i]) => i);
  return { el, settle, sent };
};

test("pressing a step shows its own fields, and no account or code to type", async () => {
  const { el, settle } = await open();
  press(el, "editstep");
  await settle();
  assert.match(words(el), /Name of this step .*To .*Subject .*Urgent .*Cc .*This one cannot be changed here yet/);
  assert.doesNotMatch(el.innerHTML, /mb_1/);
});

test("saving changes only what was typed, and says it is not live yet", async () => {
  const { el, settle, sent } = await open();
  press(el, "editstep");
  await settle();
  type(el, "subject", "This week's numbers");
  press(el, "savestep");
  await settle();
  const want = structuredClone(DEF);
  want.nodes[0]!.input.subject = "This week's numbers";
  assert.deepEqual(sent("automations.draft.save"), [{ automationId: "auto_1", definition: want, expectedVersion: 3 }]);
  assert.match(words(el), /Your changes are saved but not live\./);
  press(el, "golive");
  await settle();
  assert.deepEqual(sent("automations.make_live"), [{ automationId: "auto_1", expectedRev: 1 }]);
  assert.doesNotMatch(words(el), /not live/);
});

test("a change that already waits is edited on top of itself, and can be thrown away", async () => {
  const waiting = structuredClone(DEF);
  waiting.nodes[0]!.input.subject = "Waiting words";
  const { el, settle, sent } = await open({ draft: { rev: 2, definition: waiting } });
  assert.match(words(el), /not live/);
  press(el, "editstep");
  await settle();
  assert.match(el.innerHTML, /Waiting words/);
  type(el, "to", "c@example.com");
  press(el, "savestep");
  await settle();
  assert.equal((sent("automations.draft.save")[0] as { expectedRev: number }).expectedRev, 2);
  press(el, "dropdraft");
  await settle();
  assert.deepEqual(sent("automations.draft.discard"), [{ automationId: "auto_1" }]);
  assert.doesNotMatch(words(el), /not live/);
});

test("somebody else's change in between is not written over, and the page says why", async () => {
  const { el, settle } = await open({ save: () => { throw Object.assign(new Error("stale"), { code: "validation.version_conflict" }); } });
  press(el, "editstep");
  await settle();
  type(el, "subject", "x");
  press(el, "savestep");
  await settle();
  assert.match(words(el), /Not saved\. Someone else changed this automation\./);
});

test("a change that was overtaken says so, offers only to throw it away, and Save says the same", async () => {
  const { el, settle, sent } = await open({ draft: { rev: 2, baseVersion: 2, definition: DEF } });
  const why = /This automation was changed after your edits, so they can not go live\. Throw them away to go on\./;
  assert.match(words(el), why);
  assert.doesNotMatch(el.innerHTML, /data-a="golive"/);
  press(el, "editstep");
  await settle();
  type(el, "subject", "x");
  press(el, "savestep");
  await settle();
  assert.match(words(el), new RegExp("Not saved\\. " + why.source));
  assert.equal(sent("automations.draft.save").length, 0);
  press(el, "dropdraft");
  await settle();
  assert.equal(sent("automations.draft.discard").length, 1);
  assert.doesNotMatch(words(el), why);
});

test("somebody who may not change it is offered no step to press", async () => {
  const { el } = await open({ canEdit: false });
  assert.doesNotMatch(el.innerHTML, /data-a="editstep"/);
});

test("pressing on to another automation while one is still being read does not carry its waiting change over", async () => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: "auto_1", now: () => Date.UTC(2026, 11, 17, 7, 20) });
  let release = (): void => undefined;
  const held = new Promise<void>((done) => { release = done; });
  let gets = 0;
  k.ctx.data = createLiveProvider(
    {
      call: async (cap, input) => {
        if (cap === "automations.list") return { automations: [AUTOMATION, { ...AUTOMATION, id: "auto_2", name: "Chase unpaid bills" }] };
        if (cap === "automations.get") {
          const id = (input as { automationId: string }).automationId;
          if (id === "auto_1" && gets++ === 0) await held;
          return { automation: { ...AUTOMATION, id, version: 3, definition: DEF }, reads: [], canEdit: true, ...(id === "auto_1" ? { draft: { rev: 2, definition: DEF } } : {}) };
        }
        if (cap === "runs.list") return { runs: [] };
        throw new Error("not mapped");
      },
    },
    maps,
    createTestClock(),
  );
  const page = mount(el as unknown as HTMLElement, k.ctx);
  const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };
  await settle();
  page.update({ id: "auto_2" });
  await settle();
  release();
  await settle();
  assert.match(words(el), /Chase unpaid bills/);
  assert.doesNotMatch(words(el), /not live/);
});

test("an emptied number is taken out, and a word where a number goes is refused", () => {
  const def = { triggers: [], nodes: [{ id: "w", key: "wait", input: { days: 2 } }] } as never;
  const fields = fieldsOf({ properties: { days: { type: "integer" } } }, { days: 2 });
  assert.deepEqual((withChanges(def, "w", fields, { days: "" }) as { nodes: Array<{ input: unknown }> }).nodes[0]!.input, {});
  assert.deepEqual(withChanges(def, "w", fields, { days: "soon" }), { wrong: "Days needs a number." });
});

after(closeBrowser);
test('a test run is closed by its own button, and the Test button is back', async () => {
  const s = await openSurface('run', { view: 'loop', id: 'fu', start: ['test'], size: { width: 900, height: 1100 } });
  await s.waitFor('[data-a=testx]');
  await s.page.click('[data-a=testx]');
  await s.waitFor('[data-a=test]');
  assert.equal(await s.page.locator('[data-a=testx]').count(), 0);
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("a step is added at the end from the kinds the server offers, and opens", async () => {
  const { el, settle, sent } = await open();
  press(el, "addstep");
  await settle();
  assert.match(words(el), /Send an email/);
  press(el, "newstep");
  await settle();
  const saved = sent("automations.draft.save")[0] as { definition: { nodes: Array<{ id: string; key: string; next?: string[] }> }; expectedVersion: number };
  assert.equal(saved.expectedVersion, 3);
  assert.equal(saved.definition.nodes.length, 2);
  assert.deepEqual(saved.definition.nodes[0]!.next, [saved.definition.nodes[1]!.id]);
  assert.match(words(el), /Your changes are saved but not live\./);
  assert.match(words(el), /Name of this step/);
});

test("a step stays open after it is moved, so it can be moved again", async () => {
  const { el, settle, sent } = await open();
  press(el, "addstep");
  await settle();
  press(el, "newstep");
  await settle();
  press(el, "movestep");
  await settle();
  assert.equal(sent("automations.draft.save").length, 2);
  assert.match(words(el), /Name of this step/);
  assert.match(words(el), /Move down/);
});

test("removing a step says so first and waits for the second press", async () => {
  const { el, settle, sent } = await open();
  press(el, "editstep");
  await settle();
  press(el, "rmstep");
  await settle();
  assert.match(words(el), /This step is taken out of the automation\./);
  assert.equal(sent("automations.draft.save").length, 0);
  press(el, "rmstep");
  await settle();
  assert.deepEqual((sent("automations.draft.save")[0] as { definition: { nodes: unknown[] } }).definition.nodes, []);
});

test("someone who may not change it is offered no way to add a step", async () => {
  const { el } = await open({ canEdit: false });
  assert.doesNotMatch(el.innerHTML, /data-a="addstep"/);
});

test("a run that did not finish carries on from where it stopped, and does not start over", async () => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  const calls: Array<[string, unknown]> = [];
  k.ctx.data = createLiveProvider(
    {
      call: async (cap, input) => {
        calls.push([cap, input]);
        if (cap === "automations.list") return { automations: [AUTOMATION] };
        if (cap === "automations.get") return { automation: { ...AUTOMATION, version: 3, definition: DEF }, reads: [], canEdit: true };
        if (cap === "runs.list") return { runs: [{ id: "run_bad", status: "failed", startedAt: Date.UTC(2026, 11, 17, 7) }] };
        if (cap === "runs.steps") return { steps: [{ key: "send_email", title: "Mail the report", status: "failed" }] };
        if (cap === "runs.get") return { run: { id: "run_bad", status: "failed", startedAt: Date.UTC(2026, 11, 17, 7) } };
        if (cap === "runs.retry") return { runId: "run_next" };
        throw new Error("not mapped");
      },
    },
    maps,
    createTestClock(Date.UTC(2026, 11, 17, 7, 20)),
  );
  mount(el as unknown as HTMLElement, k.ctx);
  const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
  await settle();
  press(el, "runs");
  press(el, "onerun");
  await settle();
  press(el, "Carry on from where it stopped");
  await settle();
  assert.deepEqual(calls.filter(([c]) => c === "runs.retry").map(([, i]) => i), [{ runId: "run_bad" }]);
  assert.equal(calls.filter(([c]) => c === "automations.run" || c === "automations.replay").length, 0);
});

const AI = { triggers: [], nodes: [{ id: "write", key: "ai", title: "Write it", ai: { mode: "task", assigned: { kind: "agent", id: "ag_1" }, agentId: "ag_1" }, input: { prompt: "Write" } }] };

test("a step that hands work to an agent lets the agent be chosen by name, and never an Assistant", async () => {
  const el = Object.assign(fakeEl(), { removeAttribute: () => undefined, setAttribute: () => undefined });
  const k = fakeCtx({}, { view: "loop", id: AUTOMATION.id, now: () => Date.UTC(2026, 11, 17, 7, 20) });
  const saved: unknown[] = [];
  k.ctx.data = createLiveProvider(
    {
      call: async (cap, input) => {
        if (cap === "automations.list") return { automations: [AUTOMATION] };
        if (cap === "automations.get") return { automation: { ...AUTOMATION, version: 3, definition: AI }, reads: [], canEdit: true };
        if (cap === "automations.steps.list") return { steps: [{ key: "ai", title: "AI", input: { type: "object", properties: { prompt: { type: "string" } } } }] };
        if (cap === "agents.list") return { agents: [{ agentId: "ag_1", name: "Mira", kind: "agent" }, { agentId: "ag_2", name: "Rigu", kind: "agent" }, { agentId: "ag_3", name: "Vee", kind: "assistant" }] };
        if (cap === "runs.list") return { runs: [] };
        if (cap === "automations.draft.save") {
          saved.push((input as { definition: unknown }).definition);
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
  press(el, "editstep");
  await settle();
  assert.match(words(el), /Who does this .*Mira .*Rigu/);
  assert.doesNotMatch(words(el), /Vee/);
  fire(el, "input", { target: { dataset: { se: "1", k: "who" }, value: "ag_2", closest: () => null } });
  press(el, "savestep");
  await settle();
  const want = structuredClone(AI);
  want.nodes[0]!.ai = { mode: "task", assigned: { kind: "agent", id: "ag_2" }, agentId: "ag_2" };
  assert.deepEqual(saved, [want]);
});

test('who an email goes to, the guests and what a record is filled with can be changed', () => {
  const schema = { properties: { to: { type: 'array', items: { type: 'string' } }, attendees: { type: 'array', items: { type: 'object', required: ['email'] } }, fields: { type: 'object', additionalProperties: true }, json: { description: 'Any JSON value' }, fileIds: { type: 'array', items: { type: 'string', pattern: '^fil_[a-z0-9]+$' } } } };
  const input = { to: ["maya@example.com"], attendees: [{ email: "a@example.com", optional: true }], fields: { title: "Old", amount: 5 }, fileIds: ["fil_abc"] };
  const fields = fieldsOf(schema, input);
  assert.deepEqual(fields.map((f) => f.kind), ['list', 'people', 'pairs', 'json', 'fixed']);
  assert.equal(fields[2]!.value, 'title: Old\namount: 5');
  const definition = { triggers: [], nodes: [{ id: 'a', key: 'x', input }] } as never;
  const next = withChanges(definition, 'a', fields, { to: 'maya@example.com, sam@example.com', attendees: 'a@example.com\nb@example.com', fields: 'title: New: today\namount: 7', json: '{"ok":true}' });
  assert.ok(!('wrong' in next));
  assert.deepEqual(next.nodes[0]!.input, { to: ['maya@example.com', 'sam@example.com'], attendees: [{ email: "a@example.com", optional: true }, { email: "b@example.com" }], fields: { title: "New: today", amount: 7 }, json: { ok: true }, fileIds: ["fil_abc"] });
  assert.deepEqual(withChanges(definition, 'a', fields, { fields: 'no colon here' }), { wrong: 'Fields: write each one as name: value.' });
  const emptied = withChanges(definition, 'a', fields, { to: '' });
  assert.ok(!('wrong' in emptied) && !('to' in emptied.nodes[0]!.input!));
});

test('who approves a step is picked from a list and kept as the step holds it', () => {
  const schema = { properties: { approver: { type: 'object', properties: { kind: {}, id: {} } } } };
  const fields = fieldsOf(schema, { approver: { kind: 'person', id: 'usr_1' } });
  assert.deepEqual([fields[0]!.kind, fields[0]!.value], ['who', 'person:usr_1']);
  const definition = { triggers: [], nodes: [{ id: 'a', key: 'approval', input: { approver: { kind: 'person', id: 'usr_1' } } }] } as never;
  const next = withChanges(definition, 'a', fields, { approver: 'role:rol_2' });
  assert.ok(!('wrong' in next));
  assert.deepEqual(next.nodes[0]!.input, { approver: { kind: 'role', id: 'rol_2' } });
  assert.equal(fieldsOf(schema, {}, { pickWho: false })[0]!.kind, 'fixed');
});

test("fields the page cannot change yet are kept exactly, and said without ids or code", () => {
  const input = { record: "rec_1", files: ["fil_1"], auth: { handle: "item_1.token" }, rows: [["a", "b"]], ask: [{ name: "n", kind: "text" }] };
  const schema = { type: "object", properties: { record: { type: "array", items: { type: "string", pattern: "^rec_" } }, files: { type: "array", items: { type: "string", pattern: "^fil_" } }, auth: { type: "object" }, rows: { type: "array", items: { type: "array" } }, ask: { type: "array", items: { type: "object", required: ["name", "kind"] } } } };
  const fields = fieldsOf(schema, input).filter((f) => f.name !== "record");
  assert.deepEqual(fields.map((f) => f.kind), ["fixed", "fixed", "fixed", "fixed"]);
  const definition = { triggers: [], nodes: [{ id: "s", key: "x", title: "Old", input }] };
  const next = withChanges(definition as never, "s", fields, { title: "New", ...Object.fromEntries(fields.map((f) => [f.name, "typed over"])) });
  assert.ok(!("wrong" in next));
  assert.equal(next.nodes[0]!.title, "New");
  assert.deepEqual(next.nodes[0]!.input, input);
  const html = stepEditHtml({ automationId: "a", step: "s", form: { title: "Old", kindWords: "Step", fields, definition, version: 1 } as never, values: {} });
  assert.match(html, /Already set\. This one cannot be changed here yet\. It stays as it is\./);
  assert.doesNotMatch(html, /fil_1|item_1|handle|\{/);
});
