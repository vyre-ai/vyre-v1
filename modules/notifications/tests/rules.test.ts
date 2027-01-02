// Notification rules (spec 2.24): each kind lands at its level and place, working hours and away lower an Interrupt, repeats collapse, an agent cannot exceed its interrupt cap,
// a mute silences a sender, the approval reminder is scheduled once, and the fanout consumer files rows for the events that name a kind.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { HOUR, MIN, NOW, alice, as, bob, bot, bot2, sendInput, svc } from "../fixtures/seed.ts";
import { KINDS, consumers, kindOf, withinHours } from "../impl.ts";
import { NOT_SENT_KINDS } from "../projections.ts";
import { send } from "../handlers/rules.ts";
import { registry } from "../../../generated/registry.ts";

const me = as(alice);
const sender = as(svc);
const row = (h: Harness, id: string): any => h.sqlite.prepare("SELECT * FROM notifications_items WHERE id = ?").get(id); // eslint-disable-line @typescript-eslint/no-explicit-any
const rows = (h: Harness): any[] => h.sqlite.prepare("SELECT * FROM notifications_items ORDER BY rowid").all() as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any

// ---- the kinds ----

test("the kind table mirrors the frozen manifest (level, place, title, actions, hours, rate key, push title)", () => {
  const fromRegistry = registry.notificationKinds.filter((k) => k.module === "notifications");
  assert.deepEqual(KINDS.map((k) => k.key).sort(), fromRegistry.map((k) => k.key).sort());
  for (const k of fromRegistry) {
    const mine = kindOf(k.key)!;
    assert.equal(mine.level, k.level, k.key);
    assert.equal(mine.place, k.place, k.key);
    assert.equal(mine.title, k.title, k.key);
    assert.equal(k.collapseKey, `${k.key}:{{subject}}`, "the default collapse key is the kind and the subject id");
    if (k.level !== "interrupt") assert.equal(mine.respectHours, k.respectHours, k.key);
    assert.deepEqual(mine.actions, k.actions ?? [], k.key);
    assert.equal(mine.pushTitle, (k as unknown as { pushTitle?: string }).pushTitle, k.key);
    assert.equal(mine.agentRateKey, (k as unknown as { agentRateKey?: string }).agentRateKey, k.key);
    assert.equal(
      mine.backstopEmailAfterHours,
      (k as unknown as { backstopEmailAfterHours?: number }).backstopEmailAfterHours,
      k.key,
    );
  }
});

// DECISION: the manifest helper notif() sets respectHours=false on every Interrupt kind by default, so the registry cannot tell "exempt from working hours" from "default". Spec 2.24 says outside
// working hours only calls, urgent approvals and incidents interrupt, so the module exempts exactly the three kinds the manifest overrides on purpose (reminders, calls, incidents).
test("only calls, incidents, approval reminders and a reminder the person asked for are exempt from working hours", () => {
  assert.deepEqual(
    KINDS.filter((k) => k.level === "interrupt" && !k.respectHours)
      .map((k) => k.key)
      .sort(),
    ["approval.backstop", "call.incoming", "incident.owned", "task.reminder"],
  );
  assert.ok(KINDS.filter((k) => k.level !== "interrupt").every((k) => k.respectHours));
});

const SAMPLE: Record<string, Record<string, unknown>> = {
  "approval.requested": { title: "Retainer" },
  "approval.backstop": { title: "Retainer" },
  dm: { from: "Bob" },
  mention: { from: "Bob", where: "Sales" },
  "call.incoming": { from: "Bob" },
  "agent.blocked": { agent: "Scout", reason: "needs a login" },
  "incident.owned": { title: "Mail is down" },
  "task.assigned": { from: "Bob", what: "gave you a task", title: "Call Lee" },
  "task.turn": { from: "Maya", step: "review" },
  "task.returned": { from: "Cara", note: "Fix the date" },
  "task.finished": { from: "Maya" },
  "task.due": { when: "Due today" },
  "task.reminder": {},
  "reply.followed": { where: "Intake" },
  "agent.task_finished": { agent: "Scout", title: "Research" },
  "digest.away": {},
  "mention.thread": { where: "Intake" },
  "run.failed": { name: "Weekly", message: "no mailbox" },
  "conflict.needs_you": { title: "Lee" },
  "access.requested": { from: "Bob", level: "edit", title: "Clients" },
  "access.decided": { title: "Clients", decision: "approved" },
  "sync.attention": { device: "Laptop" },
  "health.degraded": { service: "Mail", state: "slow" },
  "problem.report": { from: "Bob" },
  "member.joined": { name: "Cara", space: "Northwind" },
  "member.join_requested": { name: "Dana", space: "Northwind" },
  "limit.hit": { title: "Scout" },
  "machine.alert": { title: "Berlin box has 8% disk left" },
  "space.deletion_scheduled": {
    title: "The Space is scheduled for deletion on 18 November 2026. Everything is removed then.",
  },
  "space.deletion_cancelled": { title: "The scheduled deletion of the Space was cancelled." },
  "ci.paused": { title: "CI paused: this month's cap of $10 is reached" },
  "item.shared": { from: "Ilian", title: "Dex" },
};
for (const def of KINDS.filter((k) => k.key !== "vault.rotation_due")) {
  test(`kind ${def.key}: lands at ${def.level} in ${def.place} with its actions and a readable line`, async () => {
    const h = harness();
    // a kind nothing files is refused at the capability (NOT_SENT_KINDS, review W4); how it lands is still what a future filer gets, so it is sent the way the fanout sends
    const r = NOT_SENT_KINDS.has(def.key)
      ? ((await send(
          h.ctxFor("notifications.send", sender),
          sendInput({ kind: def.key, data: SAMPLE[def.key] }),
        )) as any)
      : await h.call("notifications.send", sendInput({ kind: def.key, data: SAMPLE[def.key] }), sender); // eslint-disable-line @typescript-eslint/no-explicit-any
    assert.equal(r.outcome, def.level);
    const n = row(h, r.notificationId);
    assert.equal(n.level, def.level);
    assert.equal(n.place, def.place);
    assert.deepEqual(JSON.parse(n.actions), def.actions);
    assert.doesNotMatch(n.title, /\{\{|\}\}/, "no hole is left in the line");
    assert.ok(n.title.length > 3);
    assert.deepEqual(
      h.events.map((e) => e.name),
      ["notification.delivered"],
    );
    assert.equal(h.events[0]!.payload.level, def.level);
    assert.equal(h.events[0]!.payload.collapsed, false);
  });
}

test("a line fills its variables and leaves no dangling colon when one is missing", async () => {
  const h = harness();
  const a = await h.call(
    "notifications.send",
    sendInput({ kind: "approval.requested", title: "Retainer for Lee" }),
    sender,
  );
  assert.equal(row(h, a.notificationId).title, "Approval needed: Retainer for Lee");
  const b = await h.call("notifications.send", sendInput({ kind: "approval.requested" }), sender);
  assert.equal(row(h, b.notificationId).title, "Approval needed");
  const c = await h.call(
    "notifications.send",
    sendInput({ kind: "mention", data: { from: "Bob", where: "Sales" } }),
    sender,
  );
  assert.equal(row(h, c.notificationId).title, "Bob mentioned you in Sales");
});

test("an unknown kind is refused", async () => {
  const h = harness();
  await assert.rejects(h.call("notifications.send", sendInput({ kind: "vault.rotation_due" }), sender));
});

// ---- hours and away ----

test("working hours: inside them an Interrupt interrupts; outside only calls, incidents, reminders and urgent approvals do", async () => {
  const h = harness();
  assert.equal(withinHours({ days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00", tz: "UTC" }, NOW), true);
  h.setNow(Date.UTC(2025, 9, 9, 22, 0, 0)); // Thursday 22:00 UTC
  const dm = await h.call("notifications.send", sendInput({ kind: "dm" }), sender);
  assert.equal(dm.outcome, "badge", "a message waits as a badge");
  assert.deepEqual([row(h, dm.notificationId).level, h.pushes.length], ["badge", 0]);
  for (const kind of ["call.incoming", "incident.owned", "approval.backstop"]) {
    const r = await h.call("notifications.send", sendInput({ kind, data: { title: "x", from: "Bob" } }), sender);
    assert.equal(r.outcome, "interrupt", kind);
  }
  // the fanout files an ask with the hold's own expiry as a fact; the capability never takes it from a caller
  const urgent = await send(
    h.ctxFor("notifications.send", sender),
    { ...sendInput({ kind: "approval.requested", title: "Wire" }), costsBy: h.now() + HOUR } as never,
  );
  assert.equal(urgent.outcome, "interrupt");
  const normal = await h.call(
    "notifications.send",
    sendInput({ kind: "approval.requested", title: "Retainer" }),
    sender,
  );
  assert.equal(normal.outcome, "badge");
});

test("working hours handle a zone, a weekend and an overnight shift", () => {
  const karachi = { days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00", tz: "Asia/Karachi" };
  assert.equal(withinHours(karachi, Date.UTC(2025, 9, 9, 5, 0, 0)), true, "10:00 in Karachi");
  assert.equal(withinHours(karachi, Date.UTC(2025, 9, 9, 13, 30, 0)), false, "18:30 in Karachi");
  assert.equal(withinHours(karachi, Date.UTC(2025, 9, 11, 5, 0, 0)), false, "Saturday");
  const night = { days: [4], from: "22:00", to: "06:00", tz: "UTC" };
  assert.equal(withinHours(night, Date.UTC(2025, 9, 9, 23, 0, 0)), true, "Thursday 23:00");
  assert.equal(withinHours(night, Date.UTC(2025, 9, 10, 3, 0, 0)), true, "Friday 03:00 belongs to Thursday's shift");
  assert.equal(withinHours(night, Date.UTC(2025, 9, 9, 3, 0, 0)), false, "Thursday 03:00 belongs to Wednesday's");
  assert.equal(withinHours(undefined, NOW), true);
});

test("a person with working hours turned off is interrupted at any hour", async () => {
  const h = harness();
  await h.call("notifications.rules.set", { workingHours: null }, me);
  h.setNow(Date.UTC(2025, 9, 11, 3, 0, 0));
  assert.equal((await h.call("notifications.send", sendInput({ kind: "dm" }), sender)).outcome, "interrupt");
});

test("while away only calls interrupt; the rest wait in the digest", async () => {
  const h = harness();
  await h.call("notifications.away.set", { until: NOW + 8 * HOUR, delegate: { kind: "none" } }, me);
  assert.equal((await h.call("notifications.send", sendInput({ kind: "dm" }), sender)).outcome, "digest");
  assert.equal(
    (await h.call("notifications.send", sendInput({ kind: "approval.requested", title: "x" }), sender)).outcome,
    "digest",
  );
  assert.equal(
    (await h.call("notifications.send", sendInput({ kind: "call.incoming", data: { from: "Lee" } }), sender)).outcome,
    "interrupt",
  );
  assert.equal(
    (
      await h.call(
        "notifications.send",
        sendInput({ kind: "task.assigned", data: { from: "Bob", title: "x" } }),
        sender,
      )
    ).outcome,
    "badge",
    "badges stay badges",
  );
  h.advance(9 * HOUR); // the away time passed
  assert.equal(
    (await h.call("notifications.send", sendInput({ kind: "dm" }), sender)).outcome,
    "badge",
    "outside hours at 19:00",
  );
});

// ---- collapse ----

test("repeats with the same key collapse into one row with a count", async () => {
  const h = harness();
  const first = await h.call(
    "notifications.send",
    sendInput({ kind: "reply.followed", data: { where: "Intake" }, collapseKey: "thread:1" }),
    sender,
  );
  h.advance(MIN);
  const second = await h.call(
    "notifications.send",
    sendInput({ kind: "reply.followed", data: { where: "Intake" }, collapseKey: "thread:1" }),
    sender,
  );
  h.advance(MIN);
  const third = await h.call(
    "notifications.send",
    sendInput({ kind: "reply.followed", data: { where: "Intake" }, collapseKey: "thread:1" }),
    sender,
  );
  assert.equal(second.notificationId, first.notificationId);
  assert.equal(third.notificationId, first.notificationId);
  assert.equal(rows(h).length, 1);
  assert.equal(rows(h)[0].count, 3);
  assert.equal(rows(h)[0].at, NOW + 2 * MIN, "the row moves to the newest time");
  assert.equal(h.events[0]!.payload.collapsed, true);
});

test("without a key the subject makes one; no subject and no key never collapses", async () => {
  const h = harness();
  const s = { type: "task", id: "tsk_1" };
  const a = await h.call(
    "notifications.send",
    sendInput({ kind: "task.assigned", subject: s, data: { from: "Bob", title: "x" } }),
    sender,
  );
  const b = await h.call(
    "notifications.send",
    sendInput({ kind: "task.assigned", subject: s, data: { from: "Bob", title: "x" } }),
    sender,
  );
  assert.equal(a.notificationId, b.notificationId);
  const c = await h.call("notifications.send", sendInput({ kind: "dm" }), sender);
  const d = await h.call("notifications.send", sendInput({ kind: "dm" }), sender);
  assert.notEqual(c.notificationId, d.notificationId);
});

test("a seen row is not collapsed into: a new event is a new row", async () => {
  const h = harness();
  const a = await h.call("notifications.send", sendInput({ kind: "reply.followed", collapseKey: "k" }), sender);
  await h.call("notifications.mark_seen", { notificationIds: [a.notificationId] }, me);
  const b = await h.call("notifications.send", sendInput({ kind: "reply.followed", collapseKey: "k" }), sender);
  assert.notEqual(a.notificationId, b.notificationId);
});

test("collapse is per person and a louder repeat raises the row", async () => {
  const h = harness();
  const a = await h.call("notifications.send", sendInput({ kind: "dm", to: alice.id, collapseKey: "c" }), sender);
  const other = await h.call("notifications.send", sendInput({ kind: "dm", to: bob.id, collapseKey: "c" }), sender);
  assert.notEqual(a.notificationId, other.notificationId);
  h.setNow(Date.UTC(2025, 9, 9, 22, 0, 0));
  const quiet = await h.call(
    "notifications.send",
    sendInput({ kind: "approval.requested", title: "x", collapseKey: "u", subject: { type: "task", id: "tsk_9" } }),
    sender,
  );
  assert.equal(quiet.outcome, "badge");
  const loud = await send(
    h.ctxFor("notifications.send", sender),
    { ...sendInput({ kind: "approval.requested", title: "x", collapseKey: "u" }), costsBy: h.now() + HOUR } as never,
  );
  assert.equal(loud.notificationId, quiet.notificationId);
  assert.equal(loud.outcome, "interrupt");
  assert.equal(row(h, quiet.notificationId).level, "interrupt");
  const again = await h.call(
    "notifications.send",
    sendInput({ kind: "approval.requested", title: "x", collapseKey: "u", data: {} }),
    sender,
  );
  assert.equal(again.outcome, "interrupt", "a repeat never lowers a row that was louder");
});

// ---- the agent interrupt cap ----

test("agent cap: an agent cannot interrupt a person more than 3 times an hour; the rest go to the digest and the agent is told", async () => {
  const h = harness();
  const agent = as(bot);
  const outcomes: string[] = [];
  for (let i = 0; i < 5; i++) {
    const r = await h.call(
      "notifications.send",
      sendInput({ kind: "dm", data: { from: "Scout", agentId: bot.id, n: i } }),
      agent,
    );
    outcomes.push(r.outcome);
  }
  assert.deepEqual(outcomes, ["interrupt", "interrupt", "interrupt", "capped", "capped"]);
  assert.deepEqual(
    rows(h).map((r) => r.level),
    ["interrupt", "interrupt", "interrupt", "digest", "digest"],
    "capped ones are kept as digest rows",
  );
  assert.deepEqual(
    h.events.map((e) => e.name),
    ["notification.capped", "notification.delivered"],
  );
  assert.deepEqual(h.events[0]!.payload, { person: alice.id, agentId: bot.id, kind: "dm", perHour: 3 });
  assert.equal(h.pushes.length, 0, "no device is registered, and a capped one never pushes");
});

test("agent cap: counted per agent and per person, and the hour rolls", async () => {
  const h = harness();
  // agent.blocked is a system kind, filed by the agents module's code (a call one level down) for the agent
  const send = (agentId: string, to = alice.id) =>
    h.call(
      "notifications.send",
      sendInput({ to, kind: "agent.blocked", data: { agent: "A", reason: "r", agentId } }),
      as(bot, { depth: 1 }),
    );
  for (let i = 0; i < 3; i++) assert.equal((await send(bot.id)).outcome, "interrupt");
  assert.equal((await send(bot.id)).outcome, "capped");
  assert.equal((await send(bot2.id)).outcome, "interrupt", "another agent has its own 3");
  assert.equal((await send(bot.id, bob.id)).outcome, "interrupt", "another person has their own 3");
  h.advance(HOUR + 1);
  assert.equal((await send(bot.id)).outcome, "interrupt", "an hour later the agent can interrupt again");
});

test("agent cap: a person's own and a service's notifications are not capped, nor are kinds without an agent rate key, nor a repeat into a row that is already loud", async () => {
  const h = harness();
  for (let i = 0; i < 5; i++)
    assert.equal(
      (await h.call("notifications.send", sendInput({ kind: "dm", data: { from: "Bob" } }), sender)).outcome,
      "interrupt",
    );
  // call.incoming is a system kind, filed by the telephony module's code (a call one level down)
  for (let i = 0; i < 5; i++)
    assert.equal(
      (
        await h.call(
          "notifications.send",
          sendInput({ kind: "call.incoming", data: { from: "Scout", agentId: bot.id } }),
          as(bot, { depth: 1 }),
        )
      ).outcome,
      "interrupt",
    );
  const same = (n: number) =>
    h.call(
      "notifications.send",
      sendInput({ kind: "dm", data: { from: "Scout", agentId: bot2.id, n }, collapseKey: "one-thread" }),
      as(bot2),
    );
  for (let i = 0; i < 6; i++)
    assert.equal((await same(i)).outcome, "interrupt", "six messages in one thread are one banner, not six interrupts");
});

test("agent cap: a demoted one (outside hours) does not use up the 3", async () => {
  const h = harness();
  h.setNow(Date.UTC(2025, 9, 9, 22, 0, 0));
  for (let i = 0; i < 4; i++)
    assert.equal(
      (await h.call("notifications.send", sendInput({ kind: "dm", data: { agentId: bot.id } }), as(bot))).outcome,
      "badge",
    );
  h.setNow(Date.UTC(2025, 9, 10, 10, 0, 0));
  assert.equal(
    (await h.call("notifications.send", sendInput({ kind: "dm", data: { agentId: bot.id } }), as(bot))).outcome,
    "interrupt",
  );
});

// ---- mutes ----

test("a mute silences a sender for an hour, then ends; a person's own approvals clock is not muted", async () => {
  const h = harness();
  await h.call("notifications.mute.set", { target: { kind: "person", id: "usr_bob" } }, me);
  const muted = await h.call(
    "notifications.send",
    sendInput({ kind: "dm", data: { fromId: "usr_bob", from: "Bob" } }),
    sender,
  );
  assert.deepEqual(muted, { outcome: "dropped_muted" });
  assert.equal(rows(h).length, 0);
  const other = await h.call(
    "notifications.send",
    sendInput({ kind: "dm", data: { fromId: "usr_cara", from: "Cara" } }),
    sender,
  );
  assert.equal(other.outcome, "interrupt");
  const backstop = await h.call(
    "notifications.send",
    sendInput({ kind: "approval.backstop", title: "x", data: { fromId: "usr_bob" } }),
    sender,
  );
  assert.equal(backstop.outcome, "interrupt", "a reminder is never muted");
  h.advance(HOUR + 1);
  assert.equal(
    (await h.call("notifications.send", sendInput({ kind: "dm", data: { fromId: "usr_bob", from: "Bob" } }), sender))
      .outcome,
    "interrupt",
  );
});

test("muted agents, channels and records from settings silence what they send", async () => {
  const h = harness();
  await h.call(
    "notifications.rules.set",
    { mutedAgents: [bot.id], mutedChannels: ["chn_sales"], mutedRecords: ["rec_lee"] },
    me,
  );
  assert.equal(
    (await h.call("notifications.send", sendInput({ kind: "dm", data: { agentId: bot.id } }), sender)).outcome,
    "dropped_muted",
  );
  assert.equal(
    (
      await h.call(
        "notifications.send",
        sendInput({ kind: "mention", data: { from: "x", where: "y", channelId: "chn_sales" } }),
        sender,
      )
    ).outcome,
    "dropped_muted",
  );
  assert.equal(
    (
      await h.call(
        "notifications.send",
        sendInput({ kind: "reply.followed", subject: { type: "record", id: "rec_lee" } }),
        sender,
      )
    ).outcome,
    "dropped_muted",
  );
  assert.equal(
    (
      await h.call(
        "notifications.send",
        sendInput({ kind: "reply.followed", subject: { type: "record", id: "rec_other" } }),
        sender,
      )
    ).outcome,
    "badge",
  );
});

// ---- the approval reminder ----

test("an approval schedules one reminder at the backstop hour with the same collapse key; a repeat does not schedule another", async () => {
  const h = harness();
  const s = { type: "task", id: "tsk_77" };
  await h.call("notifications.send", sendInput({ kind: "approval.requested", subject: s, title: "Retainer" }), sender);
  await h.call("notifications.send", sendInput({ kind: "approval.requested", subject: s, title: "Retainer" }), sender);
  assert.equal(h.schedules.length, 1);
  assert.equal(h.schedules[0]!.at, NOW + 4 * HOUR);
  assert.equal(h.schedules[0]!.cap, "notifications.send");
  assert.deepEqual(h.schedules[0]!.input, {
    to: alice.id,
    kind: "approval.backstop",
    subject: s,
    title: "Retainer",
    collapseKey: "approval.backstop:tsk_77",
  });
});

test("no reminder is scheduled when the person turned the backstop off or there is no scheduler", async () => {
  const h = harness();
  await h.call("notifications.rules.set", { emailBackstop: false }, me);
  await h.call(
    "notifications.send",
    sendInput({ kind: "approval.requested", subject: { type: "task", id: "tsk_1" }, title: "x" }),
    sender,
  );
  assert.equal(h.schedules.length, 0);
  const g = harness({ noScheduler: true });
  const r = await g.call(
    "notifications.send",
    sendInput({ kind: "approval.requested", subject: { type: "task", id: "tsk_1" }, title: "x" }),
    sender,
  );
  assert.equal(r.outcome, "interrupt", "sending still works");
});

test("the reminder emails once per approval, and says nothing when the approval is already done", async () => {
  const h = harness();
  const s = { type: "task", id: "tsk_5" };
  const input = sendInput({
    kind: "approval.backstop",
    subject: s,
    title: "Retainer",
    collapseKey: "approval.backstop:tsk_5",
  });
  await h.call("notifications.send", input, sender);
  await h.call("notifications.send", input, sender);
  assert.deepEqual(h.emails, [
    {
      to: alice.id,
      subject: "Something is waiting on you",
      line: "An approval or an answer is waiting on you in Vyre.",
      open: { kind: "task", id: "tsk_5" },
    },
  ]);
  const g = harness();
  g.callee("tasks.get", () => ({ task: { state: "done" } }));
  assert.deepEqual(await g.call("notifications.send", input, sender), { outcome: "dropped_muted" });
  assert.equal(g.emails.length, 0);
  const off = harness();
  await off.call("notifications.rules.set", { emailBackstop: false }, me);
  await off.call("notifications.send", input, sender);
  assert.equal(off.emails.length, 0);
});

// ---- the fanout consumer ----

test("the fanout consumer files a row for the events that name a kind and ignores the others", async () => {
  const h = harness();
  const ctx = h.ctxFor(null, sender);
  const fan = consumers["notifications.fanout"];
  assert.deepEqual(fan.on, [
    "task.requested",
    "task.assigned",
    "task.completed",
    "task.due",
    "task.nudged",
    "forum.posted",
    "run.failed",
    "automation.trouble",
    "automation.time_missed",
    "run.succeeded",
    "member.joined",
    "member.join_requested",
    "access.granted",
    "access.declined",
    "machine.alert",
    "numbers.review_due",
    "access.shared_with",
    "space.deletion_scheduled",
    "space.deletion_cancelled",
    "ci.paused",
    "ci.blocked",
    "hook.admin_asked",
    "mcp.setup_used",
    "health.changed",
    "backup.failed",
    "update.failed",
    "network.certificate_failed",
    "incident.opened",
    "incident.assigned",
    "site.build_failed",
    "connection.needs_reconnect",
    "connector.publish_failed",
    "mount.failed",
    "mount.conflict",
    "source.mapping_failed",
    "source.link_pending",
    "sync.deletes_paused",
    "sync.push_failed",
    "sync.schema_changed",
    "sync.op_rejected",
  ]);
  const shared = await fan.run(ctx, {
    name: "access.shared_with",
    payload: {
      to: alice.id,
      resource: { type: "agent", id: "agt_dex" },
      level: "use",
      byName: "Ilian",
      title: "Dex",
      message: "Take a look",
    },
  });
  assert.equal(shared.length, 1);
  assert.equal(row(h, shared[0]!).kind, "item.shared");
  assert.match(String(row(h, shared[0]!).title), /Ilian shared Dex with you/);
  const a = await fan.run(ctx, {
    name: "task.requested",
    payload: { taskId: "tsk_1", kind: "approve", title: "Retainer", assigned: { kind: "person", id: alice.id } },
  });
  assert.equal(a.length, 1);
  assert.equal(row(h, a[0]!).kind, "approval.requested");
  assert.equal(row(h, a[0]!).title, "Approval needed: Retainer");
  assert.deepEqual(
    await fan.run(ctx, {
      name: "task.requested",
      payload: { taskId: "tsk_2", kind: "approve", title: "x", assigned: { kind: "role", id: "rol_admin" } },
    }),
    [],
    "a role nobody can list reaches nobody",
  );
  const b = await fan.run(ctx, {
    name: "task.assigned",
    payload: { taskId: "tsk_3", slot: "assigned", to: { kind: "person", id: bob.id }, from: null },
  });
  assert.equal(row(h, b[0]!).person, bob.id);
  assert.equal(
    (
      await fan.run(ctx, {
        name: "task.assigned",
        payload: { taskId: "tsk_3", slot: "reviewer", to: { kind: "person", id: bob.id }, from: null },
      })
    ).length,
    1,
    "a reviewer is told too (l-tasks)",
  );
  const c = await fan.run(ctx, {
    name: "run.failed",
    payload: { runId: "run_1", kind: "Weekly", code: "x", message: "no mailbox", owner: alice.id },
  });
  assert.equal(row(h, c[0]!).title, "Weekly failed: no mailbox");
  const d = await fan.run(ctx, {
    name: "member.joined",
    payload: { personId: "usr_new", inviteId: "inv_1", role: "member", invitedBy: alice.id },
  });
  assert.equal(row(h, d[0]!).level, "digest");
  assert.deepEqual(await fan.run(ctx, { name: "something.else", payload: {} }), []);
});

test("a planned time that passed without a run is told to the owner, and opens the automation", async () => {
  const h = harness();
  const ctx = h.ctxFor(null, sender);
  const tell = async (over: Record<string, unknown>) => {
    const ids = await consumers["notifications.fanout"].run(ctx, {
      name: "automation.time_missed",
      payload: { automationId: "aut_1", name: "Hourly count", ownerId: alice.id, shared: false, reason: "late", why: "Vyre was not running or was too busy at that time", ...over },
    });
    assert.equal(ids.length, 1);
    return row(h, ids[0]!);
  };
  const late = await tell({});
  assert.equal(late.person, alice.id);
  assert.equal(late.title, "Hourly count failed: it did not run at its planned time, because Vyre was not running or was too busy at that time");
  assert.deepEqual([late.subject_type, late.subject_id, late.run_id ?? null], ["automation", "aut_1", null]);
  const unreadable = await tell({ automationId: "aut_2", reason: "unreadable", why: "its time or time zone is not valid" });
  assert.equal(unreadable.title, "Hourly count failed: its time or time zone is not valid");
});

test("the third failure in a row reaches the owner as urgent, the first does not", async () => {
  const h = harness();
  const ctx = h.ctxFor(null, sender);
  for (const [failures, urgent] of [[1, 0], [3, 1]] as const) {
    const ids = await consumers["notifications.fanout"].run(ctx, {
      name: "automation.trouble",
      payload: { automationId: "aut_1", runId: `run_${failures}`, name: "Weekly", ownerId: alice.id, shared: false, code: "", message: "x", failures },
    });
    assert.equal(Number(row(h, ids[0]!).urgent), urgent, `${failures}`);
  }
});

test("an automation that failed over a saved key tells its owner which key and which site; words from a site stay out", async () => {
  const line = "#Notely is not allowed to go to agent.notely.example. Allow it on the key's page, or change this step.";
  const told = async (code: string, message: string) => {
    const h = harness();
    const out = await consumers["notifications.fanout"].run(h.ctxFor(null, sender), {
      name: "automation.trouble",
      payload: { automationId: "aut_1", runId: "run_1", ownerId: alice.id, name: "Weekly", code, message, shared: false },
    });
    assert.equal(out.length, 1);
    assert.equal(row(h, out[0]!).person, alice.id);
    return JSON.stringify(row(h, out[0]!));
  };
  assert.ok((await told("permission.no_grant", line)).includes(line));
  for (const [code, message] of [["run.stopped", line], ["permission.no_grant", `${line} secret words`], ["permission.no_grant", "secret words"]] as const) {
    const said = await told(code, message);
    assert.ok(!said.includes("#Notely") && !said.includes("secret words"), said);
  }
});

test("a request to join files one line for each admin, naming the person who asked and the Space", async () => {
  const h = harness();
  h.callee("access.roles.list", () => ({
    roles: [
      { id: "rol_admin", name: "Admin", permissions: [] },
      { id: "rol_member", name: "Member", permissions: [] },
    ],
  }));
  h.callee("access.roles.get", () => ({
    holders: [
      { kind: "person", id: alice.id },
      { kind: "person", id: bob.id },
    ],
  }));
  h.callee("spaces.get", () => ({ space: { name: "Northwind" } }));
  const fan = consumers["notifications.fanout"];
  const out = await fan.run(h.ctxFor(null, sender), {
    name: "member.join_requested",
    payload: { requestId: "jrq_1", name: "Dana", role: "rol_guest" },
  });
  assert.equal(out.length, 2);
  assert.deepEqual(
    out.map((id) => [row(h, id).person, row(h, id).kind, row(h, id).title]).sort(),
    [
      [alice.id, "member.join_requested", "Dana asked to join Northwind"],
      [bob.id, "member.join_requested", "Dana asked to join Northwind"],
    ].sort(),
  );
});

// ---- the baton reaches people, by name (l-tasks) ----

test("probe: the turn of a person on handed-in work is a notification naming the task and who handed it in", async () => {
  const h = harness();
  h.callee("access.principals.get", (i: { principal: { id: string } }) => ({
    principal: { name: i.principal.id === "agt_scout" ? "Ilian Ibarra (Agent)" : "Maya" },
  }));
  h.callee("tasks.get", () => ({
    task: {
      kind: "work",
      title: "Draft the letter",
      createdBy: alice.id,
      workingNotes: { fixes: JSON.stringify(["Fix the date"]) },
    },
  }));
  const ctx = h.ctxFor(null, sender);
  const fan = consumers["notifications.fanout"];
  const turn = await fan.run(ctx, {
    name: "task.requested",
    payload: {
      taskId: "tsk_w1",
      kind: "work",
      title: "Draft the letter",
      assigned: { kind: "person", id: bob.id },
      step: "review",
      by: "usr_maya",
    },
  });
  assert.equal(row(h, turn[0]!).title, 'Maya handed in "Draft the letter" for your review');
  assert.equal(row(h, turn[0]!).kind, "task.turn");
  const back = await fan.run(ctx, {
    name: "task.requested",
    payload: {
      taskId: "tsk_w2",
      kind: "work",
      title: "Draft the letter",
      assigned: { kind: "person", id: alice.id },
      step: "work",
      by: "agt_scout",
    },
  });
  assert.equal(
    row(h, back[0]!).title,
    'Ilian Ibarra (Agent) sent "Draft the letter" back: Fix the date',
    "a private agent is named as its person",
  );
  const given = await fan.run(ctx, {
    name: "task.assigned",
    payload: {
      taskId: "tsk_w3",
      slot: "assigned",
      to: { kind: "person", id: bob.id },
      from: null,
      title: "Call Lee",
      by: "usr_maya",
    },
  });
  assert.equal(row(h, given[0]!).title, "Maya gave you a task: Call Lee", 'never "a task"');
  assert.deepEqual(
    await fan.run(ctx, {
      name: "task.assigned",
      payload: {
        taskId: "tsk_w4",
        slot: "assigned",
        to: { kind: "person", id: bob.id },
        from: null,
        title: "Mine",
        by: bob.id,
      },
    }),
    [],
    "nobody is told about their own move",
  );
});

test("a team's people hear a task given to the team; the person who asked hears it finished; the holder hears it is due", async () => {
  const h = harness();
  h.callee("access.groups.get", () => ({
    group: {
      members: [
        { kind: "person", id: alice.id },
        { kind: "person", id: bob.id },
        { kind: "agent", id: "agt_x" },
      ],
    },
  }));
  h.callee("access.principals.get", () => ({ principal: { name: "Cara" } }));
  h.callee("tasks.get", () => ({ task: { kind: "work", title: "Send the bill", createdBy: alice.id } }));
  const ctx = h.ctxFor(null, sender);
  const fan = consumers["notifications.fanout"];
  const team = await fan.run(ctx, {
    name: "task.assigned",
    payload: {
      taskId: "tsk_g1",
      slot: "assigned",
      to: { kind: "group", id: "grp_support" },
      from: null,
      title: "Send the bill",
      by: "usr_cara",
    },
  });
  assert.deepEqual(team.map((id) => row(h, id).person).sort(), [alice.id, bob.id].sort());
  const done = await fan.run(ctx, {
    name: "task.completed",
    payload: { taskId: "tsk_g1", kind: "work" },
    actor: "usr_cara",
  });
  assert.equal(row(h, done[0]!).title, 'Cara finished "Send the bill"');
  assert.equal(row(h, done[0]!).person, alice.id);
  const due = await fan.run(ctx, {
    name: "task.due",
    payload: { taskId: "tsk_g1", title: "Send the bill", due: 1, at: "day", holder: { kind: "person", id: bob.id } },
  });
  assert.equal(row(h, due[0]!).title, "Due today: Send the bill");
  const nudge = await fan.run(ctx, {
    name: "task.nudged",
    payload: { taskId: "tsk_g1", title: "Send the bill", why: "waiting_on_decision", notify: bob.id },
  });
  assert.equal(row(h, nudge[0]!).kind, "approval.backstop");
});

test("a Space scheduled for deletion, and the deletion cancelled, reach every admin as an Inbox line and one email each, with the date and the way to cancel", async () => {
  const h = harness();
  h.callee("access.roles.list", () => ({
    roles: [
      { id: "rol_owner", name: "Owner" },
      { id: "rol_admin", name: "Admin" },
      { id: "rol_member", name: "Member" },
    ],
  }));
  h.callee("access.roles.get", (i: { roleId: string }) => ({
    holders:
      i.roleId === "rol_owner"
        ? [{ kind: "person", id: alice.id }]
        : i.roleId === "rol_admin"
          ? [
              { kind: "person", id: bob.id },
              { kind: "agent", id: "agt_x" },
            ]
          : [{ kind: "person", id: "usr_member" }],
  }));
  const fan = consumers["notifications.fanout"];
  const ctx = h.ctxFor(null, sender);
  const at = Date.UTC(2026, 10, 18, 9, 0, 0);
  const made = await fan.run(ctx, { name: "space.deletion_scheduled", payload: { by: alice.id, at } });
  assert.equal(made.length, 2, "the owner and the admin; not the member, not an agent");
  assert.deepEqual(made.map((id) => row(h, id).person).sort(), [alice.id, bob.id].sort());
  const first = row(h, made[0]!);
  assert.equal(first.kind, "space.deletion_scheduled");
  assert.equal(first.place, "inbox");
  assert.equal(first.title, "The Space is scheduled for deletion on 18 November 2026. Everything is removed then.");
  assert.deepEqual(JSON.parse(first.actions), [{ label: "Cancel deletion", cap: "spaces.delete_cancel" }]);
  // the email is fixed copy with the date (email.copy.test.ts), not the line's title
  assert.deepEqual(
    h.emails.map((m) => [m.to, m.subject]).sort(),
    [alice.id, bob.id].sort().map((to) => [to, "Scheduled for deletion on 18 November 2026"]),
  );
  const cancelled = await fan.run(ctx, { name: "space.deletion_cancelled", payload: { by: bob.id } });
  assert.equal(cancelled.length, 2);
  assert.equal(row(h, cancelled[0]!).title, "The scheduled deletion of the Space was cancelled.");
  assert.equal(h.emails.length, 4, "the cancel is emailed too");
});

test("ci.paused files one Inbox-style line for each admin, and the same month collapses", async () => {
  const h = harness();
  const base = as(svc);
  const ctx = {
    ...h.ctxFor(null, base),
    call: async (cap: string) =>
      cap === "access.roles.list"
        ? { roles: [{ id: "rol_admin", name: "Admin", permissions: [] }] }
        : {
            holders: [
              { kind: "person", id: alice.id },
              { kind: "person", id: bob.id },
            ],
          },
  } as never;
  const fan = consumers["notifications.fanout"];
  const ev = {
    name: "ci.paused",
    payload: { title: "CI paused: this month's cap of $10 is reached", capUsd: 10, month: "2026-11" },
  };
  const ids = await fan.run(ctx, ev as never);
  assert.equal(ids.length, 2);
  await fan.run(ctx, ev as never);
  const all = rows(h).filter((r) => r.kind === "ci.paused");
  assert.equal(all.length, 2, "the second event collapses into the first");
  assert.equal(all[0].title, "CI paused: this month's cap of $10 is reached");
  assert.equal(all[0].place, "console");
});

test("the top bar says who wants what for an agent's request, with no label in front of it", async () => {
  const { render } = await import("../projections.ts");
  assert.equal(
    render("Approval needed: {{title}}", { title: "Intake wants to message Noah Berg" }),
    "Intake wants to message Noah Berg",
  );
  assert.equal(
    render("Approval needed: {{title}}", { title: "Retainer for Lee" }),
    "Approval needed: Retainer for Lee",
    "any other title keeps its label",
  );
});

test("a push that ran out of tries tells the admins why, in a short plain line with nothing secret in it, and where to look", async () => {
  const h = harness();
  const ctx = {
    ...h.ctxFor(null, as(svc)),
    call: async (cap: string) =>
      cap === "access.roles.list"
        ? { roles: [{ id: "rol_admin", name: "Admin", permissions: [] }] }
        : { holders: [{ kind: "person", id: alice.id }] },
  } as never;
  const fan = consumers["notifications.fanout"];
  const made = await fan.run(ctx, {
    name: "sync.push_failed",
    payload: {
      syncTypeId: "syt_1",
      type: "matter",
      recordId: "rec_1",
      outboxId: "out_9",
      error:
        // secret-scan: fake
        "The app refused the request (422). Bearer " +
        ["sk", "live", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_") +
        "\n    at pushOne (file:///srv/vyre/modules/sources/handlers/sync.ts:870:11)",
      attempts: 3,
    },
  } as never);
  assert.equal(made.length, 1);
  const r = row(h, made[0]!);
  assert.equal(r.kind, "sync.attention");
  assert.match(String(r.title), /matter sync/);
  assert.match(String(r.title), /the app refused a change \(The app refused the request \(422\)\. …\)/);
  assert.doesNotMatch(String(r.title), /sk_live|at pushOne|\/srv\//, "no token and no stack in the line");
  assert.equal(r.subject_type, "record_type", "the line opens the type's Sync page, where the failed push is listed");
  assert.equal(r.subject_id, "matter");
});

test("plainReason takes out every shape a short secret travels in", async () => {
  const { plainReason } = await import("../impl.ts");
  for (const [text, secret] of [
    ["The app said no: api_key=abc123 is not allowed", "abc123"],
    ["bad access_token: tok_9f8e7d", "tok_9f8e7d"],
    ["login failed, password=hunter2 rejected", "hunter2"],
    ["secret = 'shh-1234' was refused", "shh-1234"],
    ["Authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"],
    ["could not reach https://admin:s3cr3t@crm.example.test/v1", "s3cr3t"],
    ["Set-Cookie: session=abcdef123456; Path=/", "abcdef123456"],
    ["token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl rejected", "eyJhbGci"],
    ["X-Api-Key: k_live_1234567890", "k_live_1234567890"],
  ] as const) {
    const out = plainReason(text);
    assert.ok(!out.includes(secret), `"${text}" kept "${secret}": ${out}`);
    assert.ok(out.length > 0);
  }
  assert.match(plainReason("The app refused the request (422). Email is not valid."), /Email is not valid/);
});

test("plainReason keeps one short line and drops long tokens", async () => {
  const { plainReason } = await import("../impl.ts");
  assert.equal(plainReason(undefined), "");
  assert.equal(plainReason("Email is invalid.\nsecond line"), "Email is invalid");
  assert.ok(plainReason("x".repeat(400)).length <= 160);
  assert.doesNotMatch(plainReason("token ghp_abcdefghijklmnop1234 refused"), /ghp_/);
});

test("the reminder about a task somebody has not seen waits for working hours and follows a mute", async () => {
  const h = harness();
  h.callee("tasks.get", () => ({ task: { id: "tsk_g1", title: "Send the bill", assigned: { kind: "person", id: alice.id }, state: "todo", createdBy: "usr_asker" } }));
  const fan = consumers["notifications.fanout"];
  const ctx = h.ctxFor(null, sender);
  const nudge = () => fan.run(ctx, { name: "task.nudged", actor: "svc_host", payload: { taskId: "tsk_g1", title: "Send the bill", why: "unseen", notify: alice.id } });
  await h.call("notifications.rules.set", { workingHours: { days: [1], from: "00:00", to: "00:01", tz: "UTC" } }, me);
  const out = await nudge();
  assert.equal(row(h, out[0]!).level, "badge", "outside working hours it does not ring");
  assert.equal(row(h, out[0]!).title, "Still waiting on you: Send the bill");
  h.sqlite.prepare("DELETE FROM notifications_items").run();
  await h.call("notifications.mute.set", { target: { kind: "person", id: "usr_asker" } }, me);
  await nudge();
  assert.equal(rows(h).filter((r) => (r as { level: string }).level === "interrupt").length, 0, "muting whoever asked keeps it from ringing");
});

test("many waiting tasks told together ring once, say how many, and open one of them", async () => {
  const h = harness();
  const fan = consumers["notifications.fanout"];
  const ctx = h.ctxFor(null, sender);
  const nudge = (taskId: string, extra: Record<string, unknown>) =>
    fan.run(ctx, { name: "task.nudged", actor: "svc_host", payload: { taskId, title: "Send the bill", why: "waiting_on_decision", notify: alice.id, ...extra } });
  assert.deepEqual(await nudge("tsk_m2", { quiet: true }), []);
  const out = await nudge("tsk_m1", { many: 12 });
  assert.equal(row(h, out[0]!).title, "Still waiting on you: 12 tasks");
  assert.equal(rows(h).length, 1);
});

test("a member's computer alert reaches that person only; a server's reaches the admins", async () => {
  const h = harness();
  h.callee("access.roles.list", () => ({ roles: [{ id: "rol_admin", name: "Admin" }] }));
  h.callee("access.roles.get", () => ({ holders: [{ kind: "person", id: alice.id }] }));
  const fan = consumers["notifications.fanout"];
  const alert = (alertId: string, extra: object) =>
    fan.run(h.ctxFor(null, sender), {
      name: "machine.alert",
      payload: { alertId, machineId: "m1", title: "8% disk left", ...extra },
    });
  const own = await alert("a1", { personId: bob.id });
  assert.deepEqual(own.map((id: string) => row(h, id).person), [bob.id]);
  const server = await alert("a2", {});
  assert.deepEqual(server.map((id: string) => row(h, id).person), [alice.id]);
});
