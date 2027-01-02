// Approvals: the rules for what waits for a yes, and what is always allowed.
import type { Dyn } from "./dyn.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { ruleInput } from "./approval-rules.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const ADMIN = { roles: ["rol_admin"], permissions: ["policy.manage"] };
const OWNER = { roles: ["Owner"], permissions: ["policy.manage"] };
const ACTS = [{ key: "send", title: "Send a message", risk: "medium", peopleOnly: true }, { key: "deploy", title: "Run code with keys", risk: "high", peopleOnly: true }];
const rule = (act: string, over: Record<string, unknown> = {}) => ({ act, scope: "space", mode: "hold", approvers: "asker", afterHours: 24, onTimeout: "drop", escalateTo: "delegate", peopleOnly: true, ...over });
const ALLOWED = { rules: [{ id: "gnt_1", act: "send", target: "bob@firm.com", kind: "always", agentId: "agt_1" }, { id: "gnt_2", act: "send", target: "x", kind: "standing" }] };

async function permissions(over: Record<string, unknown> = {}, apply = true) {
  const server = { space: [rule("send"), rule("deploy")] as Record<string, unknown>[], floor: [] as Record<string, unknown>[], agent: [] as Record<string, unknown>[], allowed: [...ALLOWED.rules] };
  const data: Record<string, unknown> = {
    "settings.whoami": OWNER,
    "settings.people": { principals: [] },
    "gaterules.acts": { acts: ACTS },
    "gaterules.rules": (i: { scope: "space" | "floor" | "agent" }) => ({ rules: server[i.scope] }),
    "gaterules.agents": { agents: [{ agentId: "agt_1", name: "Atlas" }] },
    "gaterules.allowed": () => ({ rules: server.allowed }),
    ...over,
  };
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=permissions"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  const done: { a: string; i: Dyn }[] = [];
  (k.ctx.data as { act: unknown }).act = async (a: string, i: Dyn) => {
    done.push({ a, i });
    if (a === "gaterules.set" && apply) { const list = server[i.scope as "space"]; const at = list.findIndex((r) => r.act === i.act); const next = rule(i.act, i); if (at < 0) list.push(next); else list[at] = next; }
    if (a === "gaterules.allow-remove") server.allowed = server.allowed.filter((r) => r.id !== i.id);
    return {};
  };
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  const acted = (a: string) => done.filter((x) => x.a === a).map((x) => x.i);
  return { el, acted };
}
async function settle() { for (let i = 0; i < 8; i++) await flush(); }

test("a rule is reviewed, applied with exactly what was reviewed, and read back", async () => {
  const { el, acted } = await permissions();
  press(el, "Change");
  press(el, "An admin");
  type(el, "gate-hours", "4");
  press(el, "gate-review");
  assert.ok(words(el).includes("Send a message will wait for a yes from an admin. Unanswered after 4 hours, it is dropped."), words(el));
  assert.equal(acted("gaterules.set").length, 0);
  press(el, "gate-apply");
  await settle();
  assert.deepEqual(acted("gaterules.set"), [{ act: "send", scope: "space", mode: "hold", afterHours: 4, approvers: "role:admin", onTimeout: "drop", escalateTo: "delegate" }]);
  assert.ok(words(el).includes("Approval rule saved."), words(el));
});

test("a saved rule that differs from the reviewed one is said", async () => {
  const { el } = await permissions({}, false);
  press(el, "Change");
  press(el, "Space owner");
  press(el, "gate-review");
  press(el, "gate-apply");
  await settle();
  assert.ok(words(el).includes("did not match the reviewed rule"), words(el));
});

test("typing after the review asks for another review", async () => {
  const { el, acted } = await permissions();
  press(el, "Change");
  press(el, "gate-review");
  type(el, "gate-hours", "99");
  press(el, "gate-apply");
  await settle();
  assert.equal(acted("gaterules.set").length, 0);
  assert.ok(words(el).includes("Review it again."), words(el));
});

test("what always waits cannot be let through", async () => {
  const { el } = await permissions();
  press(el, "Change", 1);
  assert.ok(words(el).includes("This always waits for a person."), words(el));
  assert.ok(!words(el).includes("Allow without approval"), words(el));
  const d = { act: "agent_erase", mode: "hold" as const, approvers: "asker", agentOkFor: "low" as const, afterHours: "24", onTimeout: "drop" as const, escalateTo: "delegate" as const };
  assert.deepEqual(ruleInput(d, "space", ""), { act: "agent_erase", scope: "space", mode: "hold", afterHours: 24 });
  assert.equal(typeof ruleInput({ ...d, afterHours: "0" }, "space", ""), "string");
});

test("the owner floor is the owner's to change", async () => {
  const admin = await permissions({ "settings.whoami": ADMIN });
  press(admin.el, "Owner's minimum");
  await settle();
  assert.ok(words(admin.el).includes("Only the Space owner can change the owner's minimum."));
  assert.ok(!admin.el.innerHTML.includes('data-a="gate-open"'));
  const owner = await permissions();
  press(owner.el, "Owner's minimum");
  await settle();
  press(owner.el, "Change");
  press(owner.el, "gate-review");
  press(owner.el, "gate-apply");
  await settle();
  assert.equal(owner.acted("gaterules.set")[0].scope, "floor");
  assert.equal(owner.acted("gaterules.set")[0].mode, "hold");
});

test("one agent's rule names the agent", async () => {
  const { el, acted } = await permissions();
  press(el, "One agent");
  await settle();
  assert.ok(words(el).includes("Choose an agent"), words(el));
  press(el, "Atlas");
  await settle();
  press(el, "Change");
  press(el, "gate-review");
  press(el, "gate-apply");
  await settle();
  assert.equal(acted("gaterules.set")[0].agentId, "agt_1");
});

test("a person without the permission reads the rules and cannot change them", async () => {
  const { el } = await permissions({ "settings.whoami": { roles: ["rol_member"], permissions: [] } });
  assert.ok(words(el).includes("Send a message"), words(el));
  assert.ok(!el.innerHTML.includes('data-a="gate-open"'));
});

test("what is always allowed is listed and removed", async () => {
  const { el, acted } = await permissions();
  assert.ok(words(el).includes("can message bob@firm.com without asking"), words(el));
  press(el, "gate-remove");
  await settle();
  assert.deepEqual(acted("gaterules.allow-remove"), [{ id: "gnt_1" }]);
  assert.ok(words(el).includes("Nothing is always allowed."), words(el));
});

test("each always allow says where it applies, grouped by place, and one can be taken back", async () => {
  let rows: Record<string, unknown>[] = [
    { id: "gnt_c", act: "send", target: "*", kind: "always", threadId: "thr_1", agentId: "agt_1" },
    { id: "gnt_p", act: "push_protected", target: "main", kind: "always", projectId: "prj_1" },
    { id: "gnt_e", act: "send", target: "bob@firm.com", kind: "always" },
    { id: "gnt_a", act: "post", target: "#news", kind: "always", agentId: "agt_1" },
  ];
  const { el, acted } = await permissions({ "gaterules.allowed": () => ({ rules: rows }), "gaterules.projects": { projects: [{ projectId: "prj_1", title: "Spring fair" }] } });
  const said = words(el);
  const order = ["Everywhere", "Any agent can message bob@firm.com", "In Spring fair", "Any agent can push to main", "For Atlas", "Atlas can post to #news", "In one chat", "Atlas can message anyone"];
  const at = order.map((w) => said.indexOf(w));
  assert.ok(at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1]!)), said);
  rows = rows.filter((r) => r.id !== "gnt_e");
  press(el, "Ask me again");
  await settle();
  assert.equal(acted("gaterules.allow-remove").length, 1);
  assert.ok(words(el).includes("Done. Agents ask again."), words(el));
});

test("approvals go through the gate capabilities", () => {
  assert.equal(maps.get?.["gaterules.rules"]?.cap, "gate.rules.list");
  assert.equal(maps.act?.["gaterules.set"]?.cap, "gate.rules.set");
  assert.equal(maps.get?.["gaterules.allowed"]?.cap, "gate.allow.list");
  assert.equal(maps.get?.["gaterules.projects"]?.cap, "projects.list");
  assert.equal(maps.act?.["gaterules.allow-remove"]?.cap, "gate.allow.remove");
});
