// A reminder the person asked for rings at its time: quiet hours, working hours and being away do not hold it.
// @reads /modules/notifications/migrations/0001_notifications_state.sql
// @reads /modules/notifications/migrations/0002_settings_effects.sql
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, as, sendInput, svc } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";

const sender = as(svc);

test("a reminder rings inside quiet hours, an ordinary due task waits as before", async () => {
  const h = harness({ now: Date.UTC(2025, 9, 9, 10, 0, 0) }); // 10:00, inside the quiet hours set below
  await consumers["notifications.settings_sync"].run(h.ctxFor("notifications.send", sender), {
    name: "settings.changed",
    payload: { key: "notifications.quiet_hours", scope: "person", person: alice.id, before: null, after: { on: true, from: "09:00", to: "11:30", needs: false }, by: alice.id },
  });
  const send = async (kind: string): Promise<string> =>
    (await h.call("notifications.send", sendInput({ to: alice.id, kind, title: "Call Lee", data: {}, collapseKey: kind }), sender)).outcome as string;
  assert.equal(await send("dm"), "digest", "the quiet hours are on");
  assert.equal(await send("task.reminder"), "interrupt");
  assert.equal(await send("task.due"), "badge");
});

test("the fanout files a due task asked as a reminder as one", async () => {
  const h = harness();
  const ev = (remind: boolean) => ({
    name: "task.due",
    payload: { taskId: remind ? "tsk_r" : "tsk_d", title: "Call Lee", due: 1, at: "time", holder: { kind: "person", id: alice.id }, ...(remind ? { remind } : {}) },
  });
  await consumers["notifications.fanout"].run(h.ctxFor("notifications.send", sender), ev(true) as never);
  await consumers["notifications.fanout"].run(h.ctxFor("notifications.send", sender), ev(false) as never);
  const listed = (await h.call("notifications.list", {}, { id: alice.id } as never)).notifications as Array<{ kind: string }>;
  assert.deepEqual(listed.map((r) => r.kind).sort(), ["task.due", "task.reminder"]);
});
