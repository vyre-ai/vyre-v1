// What Vyre knows about you on the real Settings page: facts, lessons, learning and the admin's part, with the exact input of every write.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { click, fakeCtx, fakeEl, flush, press, pressables, type, words } from "./test-dom.ts";
import type { FakeEl } from "./test-dom.ts";

const fact = (factId: string, over: Record<string, unknown> = {}) => ({ factId, text: `text ${factId}`, learnedAt: 1760000000000, sourceKind: "chat", ...over });
const DATA: Record<string, unknown> = {
  "profmem.about": {
    basics: [],
    public: [fact("fct_pub", { place: "public", sourceKind: "manual", text: "Likes <i>short</i> notes" })],
    private: [fact("fct_ask", { place: "private", suggested: true, agentId: "agt_1" })],
  },
  "profmem.agents": { agents: [{ agentId: "agt_1", name: "Intake" }] },
  "profmem.today": { passes: 3, capPasses: 150, capTokens: 10, state: "learning" },
  "profmem.lessons-on": { row: { value: true } },
  "profmem.lessons": { facts: [fact("fct_les", { lesson: { how: "edit", used: 1, scope: "you" } })] },
  "profmem.keys": { admin: false },
  "profmem.who": { permissions: [] },
};
const ADMIN: Record<string, unknown> = {
  ...DATA,
  "profmem.keys": { admin: true, space: { accountRef: null, choices: [{ ref: "acc_1", title: "Team key", mine: false, state: "ok" }] }, projectKeys: {} },
  "profmem.who": { permissions: ["policy.manage"] },
  "profmem.projects": { projects: [{ projectId: "prj_1", title: "Roof" }] },
  "profmem.upkeep": { spentMicros: 1000000, capMicros: 5000000, capReached: false, modelAvailable: true },
  "profmem.limits": { rows: [{ key: "memory.learn_daily_passes", value: 150 }, { key: "memory.upkeep_monthly_cap", value: 5 }, { key: "other.thing", value: 1 }] },
};

const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };
async function open(data: Record<string, unknown> = DATA) {
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=profile"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await settle();
  return { el, k };
}
const tap = async (el: FakeEl, a: string, id?: string) => {
  const b = pressables(el).find((x) => x.dataset.a === a && (id === undefined || x.dataset.id === id));
  assert.ok(b, `nothing to press for ${a} ${id ?? ""}`);
  click(el, b);
  await settle();
};
const acted = (k: { acts: { a: string; input: unknown }[] }) => k.acts.filter((x) => x.a.startsWith("profmem.")).map((x) => [x.a.slice(8), x.input]);

test("every name has its capability and exact input", () => {
  const got = (n: string, i: unknown = {}) => [maps.get?.[n]?.cap, maps.get?.[n]?.input?.(i)];
  assert.deepEqual(got("profmem.about"), ["memory.profile.get", {}]);
  assert.deepEqual(got("profmem.today"), ["memory.learning.today", {}]);
  assert.deepEqual(got("profmem.lessons-on"), ["settings.get", { key: "memory.lessons" }]);
  assert.deepEqual(got("profmem.lessons"), ["memory.facts.list", { kind: "lesson", layer: "person", status: ["current"], limit: 100 }]);
  assert.deepEqual(got("profmem.lessons", { cursor: "n1" })[1], { kind: "lesson", layer: "person", status: ["current"], limit: 100, cursor: "n1" });
  assert.deepEqual(got("profmem.keys"), ["memory.keys.get", {}]);
  assert.deepEqual(got("profmem.upkeep"), ["memory.upkeep.status", {}]);
  assert.deepEqual(got("profmem.limits"), ["settings.list", { scope: "space" }]);
  const caps = Object.fromEntries(["add", "move", "correct", "forget", "restore", "erase", "lessons-set", "key-set", "limit-set"].map((n) => [n, maps.act?.[`profmem.${n}`]?.cap]));
  assert.deepEqual(caps, {
    add: "memory.profile.add", move: "memory.profile.move", correct: "memory.fact.correct", forget: "memory.forget", restore: "memory.restore",
    erase: "memory.erase", "lessons-set": "settings.set", "key-set": "memory.key.set", "limit-set": "settings.set_space",
  });
});

test("shows facts with their source, lessons and today, and nothing of the admin's part to others", async () => {
  const { el } = await open();
  const w = words(el);
  assert.match(w, /Likes <i>short<\/i> notes/);
  assert.ok(!el.innerHTML.includes("<i>short"));
  assert.match(w, /You added this/);
  assert.match(w, /Learned by Intake/);
  assert.match(w, /You edited a draft, Only you, used 1 time/);
  assert.match(w, /3 of 150/);
  assert.doesNotMatch(w, /Who pays for memory|Limits|Your facts could not/);
});

test("says when there is nothing, and leaves out what cannot be read", async () => {
  const empty = await open({ "profmem.about": { public: [], private: [] } });
  assert.match(words(empty.el), /Nothing public yet.*Nothing private yet/);
  assert.doesNotMatch(words(empty.el), /Lessons|learning today/);
  const none = await open({});
  assert.doesNotMatch(words(none.el), /About you|Lessons|Your facts could not/);
});

test("moves, keeps private, forgets with Undo and erases only after a confirm", async () => {
  const { el, k } = await open();
  await tap(el, "mem-move", "fct_pub");
  await tap(el, "mem-undo");
  await tap(el, "mem-move", "fct_ask");
  await tap(el, "mem-keep", "fct_ask");
  await tap(el, "mem-forget", "fct_pub");
  assert.match(words(el), /Forgotten\. History keeps it\./);
  await tap(el, "mem-undo");
  await tap(el, "mem-erase", "fct_pub");
  assert.match(words(el), /Erase this completely\?.*can't be undone/);
  await tap(el, "mem-erasego", "fct_pub");
  assert.deepEqual(acted(k), [
    ["move", { factId: "fct_pub", to: "private" }],
    ["move", { factId: "fct_pub", to: "public" }],
    ["move", { factId: "fct_ask", to: "public" }],
    ["move", { factId: "fct_ask", to: "private" }],
    ["forget", { factIds: ["fct_pub"] }],
    ["restore", { factId: "fct_pub" }],
    ["erase", { factIds: ["fct_pub"], reason: "erased from About you" }],
  ]);
});

test("adds and rewords a fact, and works the lessons", async () => {
  const { el, k } = await open();
  await tap(el, "mem-add", "private");
  type(el, "mem-new", " I work late ");
  await tap(el, "mem-addsave");
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); return { fact: { factId: "fct_new" } }; };
  await tap(el, "mem-change", "fct_les");
  type(el, "mem-text", "Shorter");
  await tap(el, "mem-save");
  await tap(el, "mem-undo");
  press(el, "On");
  await settle();
  await tap(el, "mem-unlearn", "fct_les");
  assert.match(words(el), /The agent stops using it/);
  assert.deepEqual(acted(k), [
    ["add", { text: "I work late", to: "private" }],
    ["correct", { factId: "fct_les", text: "Shorter" }],
    ["correct", { factId: "fct_new", text: "text fct_les" }],
    ["lessons-set", { key: "memory.lessons", value: false }],
    ["forget", { factIds: ["fct_les"] }],
  ]);
});

test("an admin picks who pays and sets limits", async () => {
  const { el, k } = await open(ADMIN);
  assert.match(words(el), /Space memory: None \(rules only\).*Roof: The Space's account.*\$1\.00 of \$5\.00.*20% of the cap/);
  await tap(el, "mem-pick", "");
  await tap(el, "mem-use", "acc_1");
  await tap(el, "mem-pick", "prj_1");
  await tap(el, "mem-use", "acc_1");
  await tap(el, "mem-limit", "memory.learn_daily_passes");
  type(el, "mem-num", "9000");
  await tap(el, "mem-numsave");
  assert.match(words(el), /Write a whole number from 0 to 5000\./);
  type(el, "mem-num", "200");
  await tap(el, "mem-numsave");
  assert.deepEqual(acted(k), [
    ["key-set", { layer: "space", accountRef: "acc_1" }],
    ["key-set", { layer: "project", accountRef: "acc_1", projectId: "prj_1" }],
    ["limit-set", { key: "memory.learn_daily_passes", value: 200 }],
  ]);
});

test("a refused change says why on the page", async () => {
  const { el, k } = await open();
  k.ctx.data.act = async () => { throw new Error("Only you can change this fact."); };
  await tap(el, "mem-forget", "fct_pub");
  assert.match(words(el), /Only you can change this fact\./);
});
