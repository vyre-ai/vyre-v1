// Notifications in Settings: what reaches you and where, the email nudge, quiet hours, who covers you while away, and what is muted.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { click, fakeCtx, fakeEl, flush, press, pressables, words, type FakeEl } from "./test-dom.ts";

const kind = (key: string, level: string, title: string, mine?: unknown) => ({ key, level, place: "home", title, respectHours: true, ...(mine ? { mine } : {}) });
const KINDS = {
  kinds: [
    kind("approval.requested", "interrupt", "Needs you"),
    kind("dm", "interrupt", "{{from}}", { level: "badge", channels: ["email"] }),
    kind("limit.hit", "badge", "Limit reached"),
    kind("problem.report", "badge", "Problem"),
    kind("odd.new", "badge", "<b>{{from}}</b> waved"),
  ],
};
const QUIET = { on: true, from: "22:00", to: "07:15", needs: true };
const row = (key: string, value: unknown) => ({ key, value });
const ROWS = {
  rows: [row("notifications.email_backstop", true), row("notifications.alert_replies", false), row("notifications.routines_all", false), row("notifications.quiet_hours", QUIET), row("notifications.hand_needs_you_to", null)],
};
const MUTES = { mutes: [{ target: { kind: "person", id: "usr_sam" }, until: 9e12 }, { target: { kind: "thread", id: "thr_1" }, until: 9e12 }, { target: { kind: "record", id: "rec_1" }, until: 9e12 }] };
const DATA: Record<string, unknown> = {
  "settings.notify-kinds": KINDS,
  "settings.notify-rows": ROWS,
  "settings.notify-mutes": MUTES,
  "settings.notify-space": { kind: "team", role: "member" },
  "settings.people": { principals: [{ id: "usr_me", name: "Jordan Lee", roles: ["member"] }, { id: "usr_sam", name: "Sam <i>Ray</i>", roles: ["member"] }] },
  "settings.chats": { threads: [{ threadId: "thr_1", title: "Pricing" }] },
  "session.me": { id: "usr_me", name: "Jordan Lee" },
};

async function open(over: Record<string, unknown> = {}) {
  const el = fakeEl();
  const k = fakeCtx({ ...DATA, ...over }, { view: "settings", start: ["still", "page=notifications"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  await flush();
  return { el, k };
}
const acted = (k: { acts: { a: string; input: unknown }[] }, name: string) => k.acts.filter((x) => x.a === name).map((a) => a.input as Record<string, unknown>);
const thing = (el: FakeEl, a: string, id: string) => {
  const b = pressables(el).find((x) => x.dataset.a === a && x.dataset.id === id);
  if (!b) throw new Error(`no ${a} ${id} :: ${words(el)}`);
  return b;
};
/** Choose in a list, or type: the input event a browser would send. */
const choose = (el: FakeEl, key: string, value: string) => {
  assert.ok(el.innerHTML.includes(`data-in="${key}"`), `no ${key}`);
  for (const f of el._l.input ?? []) f({ target: { dataset: { in: key }, value, closest: () => null } });
};

test("lists the kinds a member is sent, in plain words, with server text made safe", async () => {
  const { el } = await open();
  const t = words(el);
  for (const s of ["Notify me on", "Needs you", "Direct messages", "Desktop", "Phone", "Email"]) assert.ok(t.includes(s), `${s} :: ${t}`);
  assert.ok(!t.includes("A limit was reached"), t);
  assert.ok(!t.includes("Problem"), t);
  assert.ok(!el.innerHTML.includes("<b>"), el.innerHTML);
  assert.ok(t.includes("<b>Someone</b> waved"), t);
  assert.ok(!t.includes("Set schedules and urgent rules"), t);
  assert.ok(words((await open({ "settings.notify-space": { kind: "team", role: "Owner" } })).el).includes("A limit was reached"));
});

test("pressing a channel saves where that kind reaches the person", async () => {
  const { el, k } = await open();
  assert.equal(thing(el, "nf-chan", "approval.requested:phone").dataset.id, "approval.requested:phone");
  click(el, thing(el, "nf-chan", "approval.requested:phone"));
  click(el, thing(el, "nf-chan", "dm:desktop"));
  await flush();
  assert.deepEqual(acted(k, "settings.notify-level"), [{ kind: "approval.requested", channels: ["desktop"] }, { kind: "dm", channels: ["desktop", "email"] }]);
});

test("a refused save says why and shows what the server still has", async () => {
  const { el, k } = await open();
  (k.ctx.data as { act: unknown }).act = async () => { throw new Error("This reminder always interrupts."); };
  click(el, thing(el, "nf-chan", "approval.requested:phone"));
  await flush();
  await flush();
  assert.ok(words(el).includes("This reminder always interrupts."), words(el));
  assert.ok(el.innerHTML.includes('data-id="approval.requested:phone" aria-pressed="true"'), el.innerHTML);
});

test("the email nudge and routine news switch on and off", async () => {
  const { el, k } = await open();
  press(el, "nf-row", 0);
  press(el, "nf-row", 1);
  await flush();
  assert.deepEqual(acted(k, "settings.notify-set"), [{ key: "notifications.email_backstop", value: false }, { key: "notifications.routines_all", value: true }]);
  assert.ok(!words(el).includes("Alert me on replies"));
});

test("quiet hours: the switch, both times and letting Needs you through", async () => {
  const { el, k } = await open();
  assert.ok(el.innerHTML.includes('<option value="07:15" selected>'), "a time off the half hour is kept");
  choose(el, "nfFrom", "21:30");
  choose(el, "nfTo", "06:00");
  press(el, "nf-needs");
  press(el, "nf-quiet");
  await flush();
  const sent = acted(k, "settings.notify-set").map((x) => x.value);
  assert.deepEqual(sent.at(-1), { on: false, from: "21:30", to: "06:00", needs: false });
  assert.ok(!el.innerHTML.includes('data-in="nfFrom"'), "off hides the times");
});

test("who covers you while away, without yourself, and never in a personal space", async () => {
  const { el, k } = await open();
  assert.ok(words(el).includes("Nobody"), words(el));
  assert.ok(!el.innerHTML.includes('value="usr_me"'));
  assert.ok(!el.innerHTML.includes("<i>Ray"));
  choose(el, "nfHand", "usr_sam");
  choose(el, "nfHand", "");
  await flush();
  assert.deepEqual(acted(k, "settings.notify-set"), [{ key: "notifications.hand_needs_you_to", value: "usr_sam" }, { key: "notifications.hand_needs_you_to", value: null }]);
  const own = await open({ "settings.notify-space": { kind: "personal", role: "owner" } });
  assert.ok(!own.el.innerHTML.includes('data-in="nfHand"'));
});

test("muted things are named and can be unmuted", async () => {
  const { el, k } = await open();
  const t = words(el);
  for (const s of ["Muted", "Sam <i>Ray</i>", "Pricing", "Record", "Unmute"]) assert.ok(t.includes(s), `${s} :: ${t}`);
  press(el, "nf-unmute", 1);
  await flush();
  assert.deepEqual(acted(k, "settings.notify-unmute"), [{ target: { kind: "thread", id: "thr_1" } }]);
  assert.ok(!words((await open({ "settings.notify-mutes": { mutes: [] } })).el).includes("Muted"));
});

test("while reading it says so, and when nothing answers it offers to try again", async () => {
  const el = fakeEl();
  const k = fakeCtx(DATA, { view: "settings", start: ["still", "page=notifications"] });
  mount(el as unknown as HTMLElement, k.ctx);
  assert.ok(!words(el).includes("could not be loaded"));
  const failed = (await open({ "settings.notify-kinds": undefined, "settings.notify-rows": undefined, "settings.notify-mutes": undefined })).el;
  assert.ok(words(failed).includes("Notifications could not be loaded."), words(failed));
  assert.ok(words(failed).includes("Try again"));
});

test("turning Away on tells the server", async () => {
  const { el, k } = await open();
  press(el, "naway");
  await flush();
  assert.equal(acted(k, "settings.away-set").length, 1);
  press(el, "naway");
  await flush();
  assert.equal(acted(k, "settings.away-clear").length, 1);
});

test("an Away the server refuses does not show as on", async () => {
  const { el, k } = await open();
  (k.ctx.data as { act: unknown }).act = async () => { throw new Error("no"); };
  press(el, "naway");
  await flush();
  assert.ok(words(el).includes("Now: Here"), words(el));
});

test("read and changed through the notification capabilities", () => {
  assert.equal(maps.get?.["settings.notify-kinds"]?.cap, "notifications.kinds.list");
  assert.equal(maps.get?.["settings.notify-rows"]?.cap, "settings.list");
  assert.equal(maps.get?.["settings.notify-mutes"]?.cap, "notifications.mute.list");
  assert.equal(maps.get?.["settings.notify-space"]?.cap, "spaces.switcher");
  assert.equal(maps.act?.["settings.notify-level"]?.cap, "notifications.kind.set_level");
  assert.equal(maps.act?.["settings.notify-set"]?.cap, "settings.set");
  assert.equal(maps.act?.["settings.notify-unmute"]?.cap, "notifications.mute.clear");
  assert.equal(maps.act?.["settings.away-set"]?.cap, "notifications.away.set");
});
