import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeEl, flush, press, words } from "./test-dom.ts";
import { makeSpeed, speedMaps } from "./speed.ts";

type Press = { target: { closest(s: string): { dataset: { a: string; id?: string } } } };
const ROWS = [
  { budgetId: "chat_open", unit: "ms", sense: "max", p50: 40, p95: 130, budgetP95: 100, worstTraceId: "trc_1", over: true },
  { budgetId: "prefetch", unit: "percent", sense: "min", p50: 96, p95: 92, budgetP95: 90, over: false },
  { budgetId: "connection_count", unit: "count", sense: "exact", p50: 1, p95: 1, budgetP95: 1, over: false },
  { budgetId: "something_new", unit: "cls", sense: "max", p50: 0, p95: 0.01, budgetP95: 0, over: true },
];
const TRACE = { logs: [{ id: 1, at: 5, level: "warn", msg: "Slow read" }], spans: [{ spanId: "a", name: "db.query", durUs: 12345 }], events: [{ seq: 1, at: 5, type: "chat.opened", actor: "p1" }] };
const ME = { permissions: ["console.access", "server.logs"] };

function mount(answer: (q: string, i: unknown) => unknown) {
  const el = fakeEl(), asked: { q: string; input: unknown }[] = [];
  const speed = makeSpeed({
    ask: async (q: string, input: unknown) => { asked.push({ q, input }); return answer(q, input) ?? null; },
    act: async () => { throw new Error("speed does nothing but read"); },
    redraw: () => { el.innerHTML = speed.html(); },
    L: (t: string, cls = "") => `<p class="vs-l ${cls}">${t}</p>`,
    pw: (t: string, a: string, attrs = "") => `<button data-a="${a}" ${attrs}>${t}</button>`,
    btn: (t: string, a: string, attrs = "") => `<button data-a="${a}" ${attrs}>${t}</button>`,
    inp: () => "",
  });
  el.addEventListener("click", (e: Press) => { const d = e.target.closest("[data-a]").dataset; assert.ok(d.a.startsWith("spd-"), d.a); speed.press(d.a.slice(4), d.id ?? ""); });
  el.innerHTML = speed.html();
  return { el, speed, asked, say: () => words(el) };
}
const usual = (who: unknown = ME, rows: unknown = { rows: ROWS }, trace: unknown = TRACE) => (q: string) => (q === "settings.whoami" ? who : q === "settings.speed" ? rows : q === "settings.speed-trace" ? trace : null);
async function open(answer = usual()) {
  const m = mount(answer);
  await m.speed.load();
  return m;
}
const tick = async () => { for (let i = 0; i < 4; i++) await flush(); };

test("says it is reading, then each measure in plain words against its target, for the last hour", async () => {
  const m = mount(usual());
  assert.match(m.say(), /Reading the speed\./);
  await m.speed.load();
  const s = m.say();
  assert.match(s, /Opening a chat: slower than the target\. Usually 40 ms, slow end 130 ms, target at most 100 ms\./);
  assert.match(s, /Pages ready before you open them: within the target\. Usually 96%, low end 92%, target at least 90%\./);
  assert.match(s, /Live connections: within the target\. Usually 1, slow end 1, target exactly 1\./);
  assert.match(s, /something new: outside the target\./);
  assert.doesNotMatch(s, /\u2014/);
  assert.deepEqual(m.asked.find((a) => a.q === "settings.speed")!.input, { windowMinutes: 60 });
});

test("another span of time is read when chosen, and can be refreshed", async () => {
  const m = await open();
  press(m.el, "Last day");
  await tick();
  assert.deepEqual(m.asked.filter((a) => a.q === "settings.speed").at(-1)!.input, { windowMinutes: 1440 });
  press(m.el, "Last 15 minutes");
  await tick();
  press(m.el, "Refresh");
  await tick();
  assert.deepEqual(m.asked.filter((a) => a.q === "settings.speed").at(-1)!.input, { windowMinutes: 15 });
});

test("empty, failed and refused are each said", async () => {
  assert.match((await open(usual(ME, { rows: [] }))).say(), /No speed samples in this time\./);
  const failed = await open(usual(ME, null));
  assert.match(failed.say(), /Speed could not be loaded\./);
  press(failed.el, "Try again");
  assert.match(failed.say(), /Reading the speed\./);
  assert.equal((await open(usual({ permissions: [] }, null))).say(), "An owner or admin looks after speed.");
});

test("the slowest request opens with what was recorded, and closes", async () => {
  const m = await open();
  press(m.el, "See the slowest one");
  assert.match(m.say(), /Reading the slowest request\./);
  await tick();
  assert.deepEqual(m.asked.at(-1), { q: "settings.speed-trace", input: { traceId: "trc_1" } });
  for (const want of [/Slow read/, /db\.query: 12\.3 ms/, /chat\.opened/]) assert.match(m.say(), want);
  press(m.el, "Close");
  assert.doesNotMatch(m.say(), /Slow read/);
});

test("a slowest request that could not be read, or holds nothing, says so", async () => {
  const failed = await open(usual(ME, { rows: ROWS }, null));
  press(failed.el, "See the slowest one");
  await tick();
  assert.match(failed.say(), /The slowest request could not be loaded\./);
  const none = await open(usual(ME, { rows: ROWS }, { logs: [], spans: [], events: [] }));
  press(none.el, "See the slowest one");
  await tick();
  assert.match(none.say(), /Nothing was recorded for this request\./);
});

test("without log access there is no way into a request, and it says why", async () => {
  const m = await open(usual({ permissions: ["console.access"] }));
  assert.doesNotMatch(m.say(), /See the slowest one/);
  assert.match(m.say(), /Viewing the slowest requests needs server log access\./);
});

test("text from data is never markup", async () => {
  const bad = '<img src=x onerror="a()">';
  const m = await open(usual(ME, { rows: [{ ...ROWS[0], budgetId: bad, unit: bad, worstTraceId: bad }] }, { logs: [{ id: 1, at: 1, level: bad, msg: bad }], spans: [{ name: bad, durUs: 1 }], events: [{ at: 1, type: bad }] }));
  press(m.el, "See the slowest one");
  await tick();
  assert.doesNotMatch(m.el.innerHTML, /<img/);
});

test("the names it reads go to the server's capabilities", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(speedMaps.get!).map(([k, v]) => [k, v.cap])), { "settings.speed": "console.speed", "settings.speed-trace": "logs.trace" });
});
