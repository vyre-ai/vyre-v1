// An incident is resolved only with a note, a sampled answer is marked by whoever looks after incidents, and neither block names a person's agent.
import test from "node:test";
import assert from "node:assert/strict";
import { drawPart } from "./part-dom.ts";
import { pressables, press, type, words } from "./test-dom.ts";
import { DataError } from "../provider/types.ts";
import { mapsIncidents, partIncidents } from "./incidents.ts";
import { mapsReviewSampling, partReviewSampling } from "./review-sampling.ts";

const HOSTILE = `<b onmouseover src=x onerror=alert(1)>`;
const OWNER = { roles: ["Owner"], permissions: ["ai.incidents", "policy.manage"] };
const MEMBER = { roles: ["Member"], permissions: [] };
const LIST = { incidents: [{ incidentId: "inc_1", kind: "other", title: `${HOSTILE} flagged agt_secret9`, state: "open", openedAt: 5, notes: [{ by: "usr_b", at: 6, text: HOSTILE }] }], total: 1 };
const PEOPLE = { principals: [{ id: "usr_b", name: HOSTILE }] };
const SETTING = { row: { value: { percent: 5, labels: ["restricted"] } } };
const ITEMS = { items: [{ turnId: "trn_1", threadId: "thr_1", agentId: "agt_secret9", sampledAt: 7, state: "waiting" }], total: 1 };
const TURN = { what: { turn: { model: HOSTILE, state: "done", agentId: "agt_secret9" }, steps: [{ idx: 0, title: HOSTILE, ok: false }], denials: [] } };

const incidents = (me: unknown, act?: (n: string) => unknown) => drawPart(partIncidents, { "settings.whoami": me, "settings.people": PEOPLE, "inc.list": LIST }, act);
const sampling = (me: unknown, act?: (n: string) => unknown) => drawPart(partReviewSampling, { "settings.whoami": me, "samp.setting": SETTING, "samp.list": ITEMS, "samp.turn": TURN }, act);

test("resolving needs a note, then sends it; no agent id is drawn", async () => {
  const o = await incidents(OWNER);
  press(o.el, "inc-open");
  assert.ok(!o.el.innerHTML.includes("<b onmouseover"), o.el.innerHTML);
  assert.ok(!o.el.innerHTML.includes("agt_secret9"), o.el.innerHTML);
  press(o.el, "inc-resolve");
  await o.settle();
  assert.equal(o.done.length, 0);
  type(o.el, "inc-note", " Key changed ");
  press(o.el, "inc-resolve");
  await o.settle();
  assert.deepEqual(o.done, [{ name: "inc.resolve", input: { incidentId: "inc_1", note: "Key changed" } }]);
});

test("a refused resolve keeps the note and draws the refusal as text", async () => {
  const o = await incidents(OWNER, () => { throw new DataError(HOSTILE, "conflict"); });
  press(o.el, "inc-open");
  type(o.el, "inc-note", "Done");
  press(o.el, "inc-resolve");
  await o.settle();
  assert.ok(!o.el.innerHTML.includes("<b onmouseover"), o.el.innerHTML);
  assert.equal(pressables(o.el).find((b) => b.dataset.in === "inc-note")?.value, "Done");
});

test("sampling is saved after a second look, and a sampled answer is marked with its note", async () => {
  const o = await sampling(OWNER);
  type(o.el, "samp-percent", "101");
  press(o.el, "samp-ask");
  assert.ok(!pressables(o.el).some((b) => b.dataset.a === "samp-save"));
  type(o.el, "samp-percent", "10");
  press(o.el, "Confidential");
  press(o.el, "samp-ask");
  press(o.el, "samp-save");
  await o.settle();
  press(o.el, "samp-open");
  await o.settle();
  assert.ok(!o.el.innerHTML.includes("<b onmouseover"), o.el.innerHTML);
  assert.ok(!words(o.el).includes("agt_secret9"));
  type(o.el, "samp-note", "Wrong figure");
  press(o.el, "samp-flag");
  await o.settle();
  assert.deepEqual(o.done, [
    { name: "samp.save", input: { key: "engine.review_sampling", value: { percent: 10, labels: ["restricted", "confidential"] } } },
    { name: "samp.mark", input: { turnId: "trn_1", verdict: "flagged", note: "Wrong figure" } },
  ]);
});

test("a member sees neither block; incident keepers without the policy permission read the rate and mark", async () => {
  assert.equal((await incidents(MEMBER)).el.innerHTML + (await sampling(MEMBER)).el.innerHTML, "");
  const o = await sampling({ permissions: ["ai.incidents"] });
  assert.ok(!pressables(o.el).some((b) => ["samp-ask", "samp-label"].includes(b.dataset.a ?? "")));
  press(o.el, "samp-open");
  await o.settle();
  press(o.el, "samp-fine");
  await o.settle();
  assert.deepEqual(o.done, [{ name: "samp.mark", input: { turnId: "trn_1", verdict: "ok" } }]);
});

test("the policy permission alone still gets the sampling setting when the list is refused", async () => {
  const o = await drawPart(partReviewSampling, { "settings.whoami": { permissions: ["policy.manage"] }, "samp.setting": SETTING, "samp.list": () => { throw new DataError("no", "forbidden"); } });
  assert.ok(pressables(o.el).some((b) => b.dataset.a === "samp-ask"));
  assert.ok(!pressables(o.el).some((b) => b.dataset.a === "samp-state"));
});

test("both blocks call the server by its own names", () => {
  const caps = [mapsIncidents, mapsReviewSampling].flatMap((m) => [...Object.values(m.get!), ...Object.values(m.act!)].map((x) => x.cap)).sort();
  assert.deepEqual(caps, ["engine.incident.resolve", "engine.incidents.list", "engine.review.list", "engine.review.mark", "engine.turn.get", "settings.get", "settings.set_space"]);
});
