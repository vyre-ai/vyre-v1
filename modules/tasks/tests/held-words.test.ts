// While a held act waits for a person, what they read stays as it was: only a person by hand, the Gate and the host change it. An agent, an outside app and any other module's nested call are refused.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, newTask } from "../fixtures/seed.ts";

const HOST = { id: "svc_host", kind: "service" as const };
const BOT = { id: "agt_bot", kind: "agent" as const, actingFor: alice.id };
const LATER = 4_000_000_000_000;
const codeOf = (e: unknown): string | undefined => (e as { error?: { code?: string } }).error?.code;

async function held() {
  const h = harness();
  const { task } = await h.call(
    "tasks.create",
    newTask({
      kind: "approve",
      assigned: { kind: "person", id: alice.id },
      summary: "Send the offer",
      why: "It leaves the company",
      source: { kind: "gate", id: "dec_1" },
    }),
    HOST,
  );
  const other = await h.call("tasks.create", newTask(), alice);
  const taskId = task.id as string;
  const changes: Array<[string, Record<string, unknown>]> = [
    ["tasks.update", { summary: "A spelling fix" }],
    ["tasks.update", { why: "You asked for it" }],
    ["tasks.update", { fields: { checked: "yes" } }],
    ["tasks.update", { labels: ["safe"], priority: "low" }],
    ["tasks.update", { due: LATER }],
    ["tasks.update", { threadId: "thr_mine" }],
    ["tasks.working_notes.set", { key: "Vyre checked this", value: "Safe" }],
    ["tasks.working_notes.delete", { key: "possibly_sent" }],
    ["tasks.links.add", { recordId: "rec_1" }],
    ["tasks.links.remove", { recordId: "rec_1" }],
    ["tasks.dependencies.add", { dependsOnId: other.task.id }],
    ["tasks.dependencies.remove", { dependsOnId: other.task.id }],
    ["tasks.snooze", { until: LATER }],
  ];
  const read = async (): Promise<unknown> => (await h.call("tasks.get", { taskId }, alice)).task;
  return { h, taskId, changes, read };
}

const callers: Array<[string, object]> = [
  ["an agent acting for the person", BOT],
  ["an outside app that runs as the person", { ...alice, origin: "mcp" }],
  ["an agent through another module", { ...BOT, callerCap: "projects.reschedule", callerModule: "projects" }],
  ["an app that names its call like the Gate's", { ...BOT, callerCap: "gate.hold", callerModule: "x_app" }],
  ["an agent whose change a person said yes to", { ...BOT, approvedBy: alice.id, callerCap: "gate.release", callerModule: "gate" }],
  ["an outside app whose change its person said yes to", { ...alice, approvedBy: alice.id, callerCap: "gate.release", callerModule: "gate" }],
];
for (const [who, caller] of callers)
  test(`a held act is not reworded by ${who}`, async () => {
    const { h, taskId, changes, read } = await held();
    await h.call("tasks.working_notes.set", { taskId, key: "possibly_sent", value: "Check first" }, HOST);
    const before = await read();
    const open: string[] = [];
    for (const [cap, input] of changes)
      try {
        await h.call(cap, { taskId, ...input }, caller as never);
        open.push(`${cap} ${JSON.stringify(input)}`);
      } catch (e) {
        if (codeOf(e) !== "validation.field_locked") open.push(`${cap} ${JSON.stringify(input)}: ${codeOf(e) ?? String(e)}`);
      }
    assert.deepEqual(open, [], "each of these is refused because the request is locked");
    assert.deepEqual(await read(), before);
  });

test("the person by hand, the Gate running as the asker, and the host still change it", async () => {
  const { h, taskId } = await held();
  await h.call("tasks.update", { taskId, priority: "high" }, alice);
  await h.call("tasks.snooze", { taskId, until: LATER }, alice);
  const gate = { ...alice, origin: "mcp", callerCap: "gate.hold", callerModule: "gate" };
  await h.call("tasks.working_notes.set", { taskId, key: "payload_hash", value: "ph_1" }, gate as never);
  await h.call("tasks.working_notes.set", { taskId, key: "possibly_sent", value: "Check first" }, HOST);
  const t = (await h.call("tasks.get", { taskId }, alice)).task;
  assert.equal(t.priority, "high");
  assert.equal(t.workingNotes.possibly_sent, "Check first");
});

test("when queued mail leaves is written by the Gate while it sends, once, and as a time only", async () => {
  const { h, taskId } = await held();
  const sending = { ...alice, callerCap: "gate.release", callerModule: "gate" };
  const set = (value: string, who: unknown) => h.call("tasks.working_notes.set", { taskId, key: "gate.leaves_at", value }, who as never);
  await assert.rejects(() => set("4000000000000", { ...alice, callerCap: "gate.hold", callerModule: "gate" }), "only while sending");
  await assert.rejects(() => set("soon", sending), "a time, not words");
  await set("4000000000000", sending);
  await assert.rejects(() => set("4000000000001", sending), "not written over");
  assert.equal((await h.call("tasks.get", { taskId }, alice)).task.workingNotes["gate.leaves_at"], "4000000000000");
});

test("an agent still changes ordinary work it is on", async () => {
  const h = harness();
  const { task } = await h.call("tasks.create", newTask({ assigned: { kind: "agent", id: BOT.id } }), alice);
  await h.call("tasks.update", { taskId: task.id, summary: "Half done" }, BOT);
  await h.call("tasks.working_notes.set", { taskId: task.id, key: "plan", value: "Next" }, BOT);
  assert.equal((await h.call("tasks.get", { taskId: task.id }, alice)).task.summary, "Half done");
});
