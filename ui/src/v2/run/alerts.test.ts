// Who is told when an automation fails: read with the automation, changed by a press, saved at once.
import test from "node:test";
import assert from "node:assert/strict";
import { alertsHtml, changed } from "./alerts.ts";
import type { AlertState } from "./alerts.ts";

const state = (): AlertState => ({
  id: "auto_1",
  names: { usr_o: "Omar", usr_m: "Maya" },
  picks: [{ kind: "person", id: "usr_m", name: "Maya" }],
  channels: [{ id: "ch_1", name: "ops" }],
  alerts: { who: [{ kind: "person", id: "usr_o" }], when: { mode: "every" }, where: { needsYou: true, dm: false }, escalation: [] },
});

test("the tab says who, when and where, and shows nothing to change to someone who may not", () => {
  const html = alertsHtml(state(), true);
  assert.match(html, /Omar/);
  assert.match(html, /aria-pressed="true">Every failure/);
  assert.match(html, /#ops/);
  assert.match(alertsHtml(state(), false), /<fieldset class="rn-alerts" disabled/);
  assert.doesNotMatch(alertsHtml(state(), false), /Add a step|Add someone/);
});

test("each press changes one thing", () => {
  const s = state();
  assert.deepEqual(changed(s, "alwhen", "3")?.when, { mode: "after_n", n: 3 });
  assert.equal(changed(s, "alwhere", "dm")?.where.dm, true);
  assert.equal(changed(s, "alchan", "ch_1")?.where.channelId, "ch_1");
  assert.equal(changed(s, "alperson", "person:usr_m")?.who.length, 2);
  s.hours = 4;
  assert.deepEqual(changed(s, "alto", "person:usr_m")?.escalation, [{ to: { kind: "person", id: "usr_m" }, afterHours: 4 }]);
});

test("the tab offers sharing, even to someone who may not change its alerts", () => {
  assert.match(alertsHtml(state(), false), /data-a="alshare">Choose people/);
  assert.match(alertsHtml({ ...state(), undo: true, shared: "Shared with Maya." }, true), /Shared with Maya\.<\/span> <button[^>]*data-a="alundo"/);
});
