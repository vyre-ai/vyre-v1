// A held delete passed on to somebody else: the name on its card was read for the one it leaves.
import test from "node:test";
import assert from "node:assert/strict";
import { namesFor } from "../handlers/card-names.ts";
import type { Task, TasksCtx } from "../projections.ts";

const task = (data: Record<string, unknown>): Task => ({ id: "tsk_1", source: { kind: "gate", refId: "h_1" }, followers: [], blocks: [{ type: "approval", data }] }) as unknown as Task;
const to = { kind: "person", id: "usr_ben" } as const;

test("the new reader's card does not carry the name", async () => {
  const t = task({ cap: "files.delete", act: "delete", gone: "Payroll", input: { fileId: "f_1" } });
  await namesFor({} as TasksCtx, t, to);
  assert.deepEqual(t.blocks![0]!.data, { cap: "files.delete", act: "delete", input: { fileId: "f_1" } });

  const rows = [{ label: "Which one", text: "f_1" }];
  const asked = task({ cap: "files.delete", gone: "Payroll", wants: "delete it", rows, input: {} });
  await namesFor({ call: async () => ({ rows }) } as unknown as TasksCtx, asked, to);
  assert.deepEqual(asked.blocks![0]!.data, { cap: "files.delete", wants: "delete it", rows, input: {} });
  const unknown = task({ cap: "files.delete", gone: "Payroll", rows, input: {} });
  await namesFor({ call: async () => ({}) } as unknown as TasksCtx, unknown, to);
  assert.equal("gone" in (unknown.blocks![0]!.data as object), false, "nor when the Gate has nothing to say about it");
});
