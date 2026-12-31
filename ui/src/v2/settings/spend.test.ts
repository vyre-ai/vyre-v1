// Spend in Settings: this month against the limit, the limits, pause and resume, and a raise.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const GOT = { caps: { monthMicros: 100_000_000, dayMicros: 5_000_000 }, todayMicros: 440_000, monthMicros: 12_500_000, turnsToday: 7, paused: false };
const ADMIN = { principal: { id: "per_1" }, permissions: ["ai.spend"] };

async function spend(got: unknown = GOT, who: unknown = ADMIN) {
  const el = fakeEl();
  const data: Record<string, unknown> = {};
  if (got) data["settings.spend"] = got;
  if (who) data["settings.whoami"] = who;
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=spend"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, k };
}
const acted = (k: { acts: { a: string; input: unknown }[] }, name: string) => k.acts.filter((x) => x.a === name).map((a) => a.input as Record<string, unknown>);
const spActs = (k: { acts: { a: string }[] }) => k.acts.filter((x) => x.a.startsWith("settings.spend"));

test("says this month and today against their limits, exactly as the server has them", async () => {
  const { el } = await spend();
  const t = words(el);
  for (const s of ["Spent this month: $12.50 of $100.", "Spent today: $0.44 of $5.", "AI is on.", "Each run: no limit.", "Each month: $100."]) assert.ok(t.includes(s), `${s} :: ${t}`);
});

test("a fraction of a cent is not rounded away, and no monthly limit is said so", async () => {
  const { el } = await spend({ ...GOT, caps: {}, monthMicros: 1_234_567_890, todayMicros: 0 });
  const t = words(el);
  assert.ok(t.includes("Spent this month: $1,234.56789. No monthly limit."), t);
  assert.ok(t.includes("Spent today: $0."), t);
  assert.ok(!t.includes("Raise a limit"), t);
});

test("a person who may not manage spending sees a plain line and no control", async () => {
  const { el } = await spend(null, { principal: { id: "per_2" }, permissions: ["vault.read"] });
  const t = words(el);
  assert.ok(t.includes("An owner or admin looks after spending."), t);
  for (const s of ["Pause all AI", "Change limits", "Raise a limit", "Try again"]) assert.ok(!t.includes(s), `${s} :: ${t}`);
});

test("when the read fails it says so and offers another try", async () => {
  const { el, k } = await spend(null);
  const t = words(el);
  assert.ok(t.includes("Spend could not be loaded."), t);
  assert.ok(!t.includes("Pause all AI"), t);
  const read = k.ctx.data.get.bind(k.ctx.data);
  (k.ctx.data as { get: unknown }).get = async (q: string, i: unknown) => (q === "settings.spend" ? GOT : read(q, i as never));
  press(el, "sp-retry");
  await flush();
  assert.ok(words(el).includes("Spent this month: $12.50 of $100."), words(el));
});

test("changing one limit sends every limit, and an empty box removes one", async () => {
  const { el, k } = await spend();
  press(el, "sp-edit");
  type(el, "spmonth", "$1,250.5");
  type(el, "spday", "");
  type(el, "spturns", "40");
  press(el, "sp-save");
  await flush();
  assert.deepEqual(acted(k, "settings.spend-caps")[0], { scope: "space", caps: { monthMicros: 1_250_500_000, turnsPerDay: 40 } });
});

test("a limit somebody else changed meanwhile is not put back", async () => {
  const { el, k } = await spend();
  press(el, "sp-edit");
  type(el, "spmonth", "200");
  const read = k.ctx.data.get.bind(k.ctx.data);
  (k.ctx.data as { get: unknown }).get = async (q: string, i: unknown) => (q === "settings.spend" ? { ...GOT, caps: { monthMicros: 100_000_000, dayMicros: 9_000_000, run: 1_000_000 } } : read(q, i as never));
  press(el, "sp-save");
  await flush();
  assert.deepEqual(acted(k, "settings.spend-caps")[0], { scope: "space", caps: { run: 1_000_000, dayMicros: 9_000_000, monthMicros: 200_000_000 } });
});

test("a limit that is not a number is not sent", async () => {
  const { el, k } = await spend();
  press(el, "sp-edit");
  type(el, "spmonth", "a lot");
  press(el, "sp-save");
  await flush();
  assert.equal(spActs(k).length, 0);
  assert.ok(words(el).includes("Write each limit as a number, or leave it empty."), words(el));
});

test("pause all says what will happen and waits for a yes", async () => {
  const { el, k } = await spend();
  press(el, "sp-pause");
  assert.ok(words(el).includes("No person or agent can start new AI work until someone resumes it."), words(el));
  press(el, "sp-cancel");
  await flush();
  assert.equal(spActs(k).length, 0);
  press(el, "sp-pause");
  type(el, "spwhy", "Costs ran high");
  press(el, "sp-pause-yes");
  await flush();
  assert.deepEqual(acted(k, "settings.spend-pause")[0], { reason: "Costs ran high" });
});

test("while paused it says so, and resume also waits for a yes", async () => {
  const { el, k } = await spend({ ...GOT, paused: true });
  assert.ok(words(el).includes("All AI is paused."), words(el));
  assert.ok(!words(el).includes("Pause all AI"), words(el));
  press(el, "sp-resume");
  assert.ok(words(el).includes("Every person and agent can start AI work again, within the limits."), words(el));
  assert.equal(spActs(k).length, 0);
  press(el, "sp-resume-yes");
  await flush();
  assert.equal(acted(k, "settings.spend-resume").length, 1);
});

test("a raise for this month only adds the amount, after saying so", async () => {
  const { el, k } = await spend();
  press(el, "sp-raise");
  type(el, "spamount", "20");
  press(el, "sp-raise-next");
  assert.ok(words(el).includes("$20 more can be spent this month. The limit stays $100."), words(el));
  assert.equal(spActs(k).length, 0);
  press(el, "sp-raise-yes");
  await flush();
  assert.deepEqual(acted(k, "settings.spend-raise")[0], { scope: "space", limit: "month", mode: "once", amountMicros: 20_000_000 });
});

test("a raise for good sets the new limit, which must be higher", async () => {
  const { el, k } = await spend();
  press(el, "sp-raise");
  press(el, "A day");
  press(el, "For good");
  type(el, "spamount", "4");
  press(el, "sp-raise-next");
  assert.ok(words(el).includes("Give more than $5, the limit now."), words(el));
  type(el, "spamount", "8");
  press(el, "sp-raise-next");
  assert.ok(words(el).includes("The daily limit becomes $8 and stays until someone changes it."), words(el));
  press(el, "sp-raise-yes");
  await flush();
  assert.deepEqual(acted(k, "settings.spend-raise")[0], { scope: "space", limit: "day", mode: "permanent", amountMicros: 8_000_000 });
});

test("a refusal is shown in the server's words, as text", async () => {
  const { el, k } = await spend();
  (k.ctx.data as { act: unknown }).act = async () => {
    throw new Error("Not <b>now</b>.");
  };
  press(el, "sp-pause");
  press(el, "sp-pause-yes");
  await flush();
  assert.ok(el.innerHTML.includes("Not paused. Not &lt;b&gt;now&lt;/b&gt;."), el.innerHTML);
});

test("spend is read and changed through the spend capabilities", () => {
  assert.equal(maps.get?.["settings.spend"]?.cap, "engine.spend.get");
  assert.equal(maps.act?.["settings.spend-caps"]?.cap, "engine.spend.caps.set");
  assert.equal(maps.act?.["settings.spend-pause"]?.cap, "engine.spend.pause_all");
  assert.equal(maps.act?.["settings.spend-resume"]?.cap, "engine.spend.resume_all");
  assert.equal(maps.act?.["settings.spend-raise"]?.cap, "engine.spend.raise");
});
