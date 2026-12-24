// The `changed` tick: none for a screen talking about itself; marked as work only when nothing else is in the news.
import test from "node:test";
import assert from "node:assert/strict";
import { tickFor } from "./tick.ts";

const e = (type: string, seq: number) => ({ type, seq });

test("a batch of work events only is marked as work", () => {
  assert.deepEqual(tickFor([e("task.created", 1), e("thread.started", 2), e("run.node_state", 3)]), { t: "changed", seq: 3, work: true });
});

test("anything else in the batch takes the mark off, and an unknown kind counts as anything else", () => {
  for (const other of ["agent.created", "access.changed", "message.received", "something.new"])
    assert.deepEqual(tickFor([e("task.created", 1), e(other, 2)]), { t: "changed", seq: 2 });
});

test("a screen talking about itself gives no tick", () => {
  assert.equal(tickFor([e("client_log.uploaded", 1)]), null);
  assert.deepEqual(tickFor([e("task.updated", 1), e("client_log.uploaded", 2)]), { t: "changed", seq: 1, work: true });
});

test("what a new task brings with it is work too, and a new entry for anything else is not", () => {
  const made = [e("task.created", 1), { type: "resource.created", seq: 2, payload: { type: "task" } }, { type: "resource.created", seq: 3, payload: { type: "thread" } }, e("vault.used", 4)];
  assert.deepEqual(tickFor(made), { t: "changed", seq: 4, work: true });
  for (const payload of [{ type: "folder" }, {}, null, undefined])
    assert.deepEqual(tickFor([e("task.created", 1), { type: "resource.created", seq: 2, payload }]), { t: "changed", seq: 2 });
});
