import test from "node:test";
import assert from "node:assert/strict";
import { closeLicenseItems } from "./license-skip.ts";

test("renewing closes the licence item even when it is not on the first page of open items", async () => {
  const closed: string[] = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "license.status") return { state: "active" };
    if (cap === "tasks.list")
      return (input as { cursor?: string }).cursor
        ? { tasks: [{ id: "tsk_mine", source: { id: "license-skipped:1" } }] }
        : { tasks: [{ id: "tsk_other", source: { id: "connection:con_1" } }], next: "200" };
    closed.push((input as { taskId: string }).taskId);
    return {};
  };
  assert.equal(await closeLicenseItems({ call }), 1);
  assert.deepEqual(closed, ["tsk_mine"]);
});
