// An agent from outside (an app a person signed in) is asked to make a task for a colleague, after it opened something the colleague may not. The person gets one card; only their Allow makes the task.
// The press runs as the person, so the card is checked again then: what they may no longer open goes nowhere. Real sign-in and real /mcp calls on a booted daemon.
import assert from "node:assert/strict";
import { expectStatus } from "../golden/steps/02-space.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";
import { waitFor } from "./support/eco-live.ts";

/** whatever the server answered */
type Any = ReturnType<typeof JSON.parse>;
const TITLE = "Repaint the meeting room";
const WORDS = "Two coats, the long wall first.";

for (const takenBack of [false, true])
  withOutsideSpace(
    takenBack ? "outside app: Allow makes no task when the person may no longer open what the words came from" : "outside app: a task for a colleague waits on one card, and the person's Allow makes it",
    async (s, olivia, mcp) => {
      // the owner of the Space keeps every closed thing, so the person who loses it is a member
      const who = takenBack ? "usr_noah" : "usr_olivia";
      const me = s.signedIn(who);
      const onlooker = takenBack ? "usr_olivia" : "usr_noah";
      const c = new Client(mcp, {}, "Cursor");
      const { agentId } = await signIn(s, c, me);
      const adam = s.signedIn("usr_adam");
      const owner = takenBack ? adam : olivia;
      const api = async (who: string, cap: string, input: unknown): Promise<{ status: number; data: Any }> => {
        const r = await s.call(cap, who, input);
        return { status: r.status, data: r.body?.data ?? r.body };
      };
      expectStatus(
        await s.call("schema.apply", olivia, {
          idempotencyKey: "oc-type",
          ops: [{ op: "type.create", type: "rt_secret", def: { title: "Secret", plural: "Secrets", icon: "invoice", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }] } }],
        }),
        200,
        "schema.apply",
      );
      const rec = expectStatus(await s.call("records.create", owner, { idempotencyKey: "oc-rec", type: "rt_secret", fields: { name: "Cedar upsell" } }), 200, "records.create") as Any;
      const id = rec.record.id as string;
      expectStatus(await s.call("access.audience_set", owner, { idempotencyKey: "oc-added", resource: { type: "record", id }, audience: "added" }), 200, "audience_set");
      const share = async (by: string, subject: unknown, level: string): Promise<void> => void expectStatus(await s.call("access.share", by, { idempotencyKey: `oc-share-${by.length}-${level}-${JSON.stringify(subject)}`, resource: { type: "record", id }, subject, level }), 200, "share");
      // the app's agent is the person's own, so only they can share with it: when the deal is Adam's, he hands them the run of it first
      await share(owner, { kind: "person", id: who }, takenBack ? "manage" : "view");
      await share(me, { kind: "agent", id: agentId }, "view");

      const use = async (name: string, args: unknown): Promise<string> => {
        const r = await c.tool("use_tool", { name, arguments: args });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        return JSON.stringify(r.json.result);
      };
      assert.match(await use("records_get", { type: "rt_secret", recordId: id }), /Cedar upsell/, "the app reads it for them");
      const asked = await use("tasks_create", { kind: "work", title: TITLE, summary: WORDS, assigned: { kind: "person", id: "usr_mia" } });
      const made = async (): Promise<Any[]> => ((await api(me, "tasks.list", { scope: "all" })).data.tasks as Any[]).filter((t) => t.title === TITLE);
      const hold = s.d.db!.all("SELECT task_id FROM gate_holds WHERE cap_name = 'tasks.create'")[0] as { task_id: string } | undefined;
      assert.ok(hold, `no card: ${asked}`);
      assert.equal((await made()).length, 0, "nothing is made before the yes");
      const card = JSON.stringify((await api(me, "tasks.get", { taskId: hold.task_id })).data);
      assert.match(card, /"Who can read it","everyone in the Space"/);

      if (takenBack) {
        // down to view first, so that the unshare takes all of it
        await share(adam, { kind: "person", id: who }, "view");
        expectStatus(await s.call("access.unshare", adam, { idempotencyKey: "oc-unshare", resource: { type: "record", id }, subject: { kind: "person", id: who } }), 200, "unshare");
        assert.notEqual((await api(me, "records.get", { type: "rt_secret", recordId: id })).status, 200, "they may no longer open it");
      }
      const yes = await api(me, "tasks.act", { taskId: hold.task_id, action: "approve", idempotencyKey: "oc-yes" });
      if (takenBack) {
        for (let i = 0; i < 5; i++) await s.d.hooks?.pump?.();
        assert.equal((await made()).length, 0, "no task is made");
        assert.notEqual(yes.status, 200, `and the person is told: ${JSON.stringify(yes.data)}`);
        return;
      }
      assert.equal(yes.status, 200, JSON.stringify(yes.data));
      const task = await waitFor(async () => {
        await s.d.hooks?.pump?.();
        return (await made())[0] ?? null;
      }, 30_000, () => JSON.stringify(s.d.db!.all("SELECT state, error FROM gate_holds")));
      assert.equal((await api(s.signedIn("usr_mia"), "tasks.get", { taskId: task.id })).status, 200, "the colleague has the task");
      // what the words came from stays with the task, so no agent can pass it on to somebody who may not open that
      assert.ok(s.d.db!.all("SELECT 1 FROM tasks_read WHERE task_id = ? AND resource_id = ?", task.id, id).length > 0, "the task keeps what its words came from");
      // a task with no chat is open to the whole Space, so the card has to have said that and not two names
      assert.equal((await api(s.signedIn(onlooker), "tasks.get", { taskId: task.id })).status, 200, "anyone in the Space can open it");
    },
    ["records", "schema"],
  );
