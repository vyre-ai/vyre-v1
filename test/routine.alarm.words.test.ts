import { test } from "node:test";
import assert from "node:assert/strict";
import { routineWants } from "../lib/hold-routine.ts";
import { rightToSave } from "../lib/routine-right.ts";

const words = (watch: Record<string, unknown>) => routineWants({ title: "Look", kind: "watch", watch }, undefined, 0, "UTC");

test("the question a person is asked about an alarm says what wakes it", () => {
  assert.equal(words({ on: "mail", mailboxId: "mbx_1" }), "save a routine that runs when mail arrives: Look");
  assert.equal(words({ on: "health", check: "host.disk_space" }), "save a routine that runs when the server check host.disk_space goes down: Look");
  assert.equal(words({ on: "health" }), "save a routine that runs when a server check goes down: Look");
});

test("pointing an alarm at another mailbox is changing the agent\x27s work, not only running it again", () => {
  const saved = { title: "Look", kind: "watch", watch: { on: "mail" as const, mailboxId: "mbx_1" }, enabled: false };
  assert.equal(rightToSave({ ...saved, enabled: true }, saved), "use");
  assert.equal(rightToSave({ ...saved, enabled: true, watch: { on: "mail" as const, mailboxId: "mbx_2" } }, saved), "edit");
});
