// An admin governs a person's own agents by one summary line, never by their names; only someone the server lets may pause them, cap them or change what new agents start with.
import test from "node:test";
import assert from "node:assert/strict";
import { drawPart } from "./part-dom.ts";
import { pressables, press, words } from "./test-dom.ts";
import { DataError } from "../provider/types.ts";
import { mapsPersonAgents, partPersonAgents } from "./person-agents.ts";
import { mapsAgentDefaults, partAgentDefaults } from "./agent-defaults.ts";

const HOSTILE = `<b onmouseover src=x onerror=alert(1)>`;
const ADMIN = { roles: ["Admin"], permissions: ["agents.manage", "policy.manage", "ai.spend"] };
const MEMBER = { roles: ["Member"], permissions: [] };
const PEOPLE = { principals: [{ id: "usr_b", name: HOSTILE }] };
const SUMMARY = { people: [{ personId: "usr_b", assistant: true, privateAgents: 2, spendMonthMicros: 3_500_000, capMicros: 50_000_000, paused: false }] };
const TEMPLATE = { version: 2, files: ["AGENT.md", HOSTILE], mode: "suggest", agents: 1 };
const WAITING = { suggestions: [{ suggestionId: "sug_1", agentId: "agt_1", file: "AGENT.md", diff: `+${HOSTILE}`, reason: HOSTILE, widening: true }] };
const PLAN = { agents: 1, foldersAdded: 1, filesAdded: 2, suggestions: 0, widening: 0 };

const person = (me: unknown, act?: (n: string) => unknown) => drawPart(partPersonAgents, { "settings.whoami": me, "settings.people": PEOPLE, "pag.list": SUMMARY }, act);
const defaults = (me: unknown, act?: (n: string) => unknown) =>
  drawPart(partAgentDefaults, { "settings.whoami": me, "adef.template": TEMPLATE, "adef.waiting": WAITING, "adef.agents": { agents: [{ agentId: "agt_1", name: HOSTILE }] }, "adef.preview": PLAN }, act);

test("a person's agents are one counted line; pausing asks first and the cap is sent in micros", async () => {
  const o = await person(ADMIN);
  assert.match(words(o.el), /Chief of Staff \+ 2 private agents\. \$3\.50 this month of \$50\./);
  assert.ok(!o.el.innerHTML.includes("<b onmouseover"), o.el.innerHTML);
  press(o.el, "Pause all");
  assert.equal(o.done.length, 0);
  press(o.el, "pag-pause");
  await o.settle();
  press(o.el, "Set a cap");
  press(o.el, "$100");
  await o.settle();
  press(o.el, "Set a cap");
  press(o.el, "No cap");
  await o.settle();
  assert.deepEqual(o.done.map((d) => [d.name, d.input]), [
    ["pag.pause", { personId: "usr_b", paused: true }],
    ["settings.spend-caps", { scope: "person", scopeId: "usr_b", caps: { monthMicros: 100_000_000 } }],
    ["settings.spend-caps", { scope: "person", scopeId: "usr_b", caps: {} }],
  ]);
});

test("someone who may not manage agents sees neither block and nothing is read for it", async () => {
  const p = await person(MEMBER);
  const d = await defaults(MEMBER);
  assert.equal(p.el.innerHTML + d.el.innerHTML, "");
  assert.deepEqual([...p.asked, ...d.asked], ["settings.whoami", "settings.whoami"]);
});

test("the cap is offered only with the spend permission", async () => {
  const o = await person({ permissions: ["agents.manage"] });
  assert.ok(!pressables(o.el).some((b) => b.dataset.a === "pag-open"));
});

test("new agent defaults: preview before apply, a change is read before it is allowed, the mode is a Space setting", async () => {
  const o = await defaults(ADMIN);
  assert.ok(!o.el.innerHTML.includes("<b onmouseover"), o.el.innerHTML);
  assert.ok(!pressables(o.el).some((b) => b.dataset.a === "adef-accept"));
  press(o.el, "adef-look");
  assert.ok(!o.el.innerHTML.includes("<b onmouseover"), o.el.innerHTML);
  press(o.el, "adef-accept");
  await o.settle();
  press(o.el, "adef-all");
  await o.settle();
  press(o.el, "adef-apply");
  await o.settle();
  press(o.el, "New agents only");
  await o.settle();
  assert.deepEqual(o.done.map((d) => [d.name, d.input]), [
    ["adef.accept", { suggestionId: "sug_1" }],
    ["adef.apply", { scope: "all" }],
    ["adef.mode", { key: "agents.template_mode", value: "new_only" }],
  ]);
});

test("without the policy permission the mode is said, not offered; a refusal is drawn as text", async () => {
  const o = await defaults({ permissions: ["agents.manage"] }, () => { throw new DataError(HOSTILE, "conflict"); });
  assert.ok(!pressables(o.el).some((b) => b.dataset.a === "adef-mode"));
  press(o.el, "adef-pick");
  press(o.el, "adef-one");
  await o.settle();
  press(o.el, "adef-apply");
  await o.settle();
  assert.deepEqual(o.done[0]?.input, { scope: "one", agentId: "agt_1" });
  assert.ok(!o.el.innerHTML.includes("<b onmouseover"), o.el.innerHTML);
});

test("both blocks call the server by its own names", () => {
  const caps = [mapsPersonAgents, mapsAgentDefaults].flatMap((m) => [...Object.values(m.get!), ...Object.values(m.act!)].map((x) => x.cap)).sort();
  assert.deepEqual(caps, ["agents.list", "agents.pause_person", "agents.people_summary", "agents.suggestion.accept", "agents.suggestion.dismiss", "agents.suggestions.list", "agents.template.apply", "agents.template.get", "agents.template.preview", "settings.set_space"]);
});
