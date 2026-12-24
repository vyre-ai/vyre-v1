// A one-shot job runs on a thread named oneshot_* that belongs to no chat and no project, so its step counts against the Space (host/src/daemon/step-budget-port.ts). A caller must never be able to name such a thread:
// every thread id a capability accepts must be refused when it reads oneshot_* (b3 K9 review, Low).
import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../../testkit/src/sim/seams.ts";
import { validate } from "../../../packages/contracts/src/jsonschema.ts";
import type { JsonSchema } from "../../../packages/contracts/src/types.ts";

/** Thread ids that are not a chat's: a mail provider's thread, or a record the engine and the sandbox keep. None of them starts a turn or a step, so none can put a step on a oneshot_* thread. */
const NOT_A_CHAT = new Set([
  "google.gmail.create_draft.threadId",
  "google.gmail.get_thread.threadId",
  "google.gmail.send_message.threadId",
  "google.user.send_message.threadId",
  "inbox.link_message.threadId",
  "inbox.thread_conversation.threadId",
  "mail.message.list.threadId",
  "mail.thread.get.threadId",
  "machines.move_record.threadId", // engine only: keeps the line of a turn that moved
  "vault.watch_run.threadId", // the sandbox's sweep keeps the paid runs it watches
]);

type Cap = { name: string; input?: JsonSchema };
const caps = (registry as unknown as { capabilities: Cap[] }).capabilities;

/** Every property of a schema, at any depth, whose name says it holds a thread id. */
function threadFields(s: JsonSchema | undefined, path: string, out: Array<{ path: string; schema: JsonSchema }>, depth = 0): void {
  if (!s || typeof s !== "object" || depth > 8) return;
  const o = s as Record<string, unknown>;
  const props = (o["properties"] ?? {}) as Record<string, JsonSchema>;
  for (const [k, v] of Object.entries(props)) {
    if (/^thread(_?id)?$/i.test(k) || /threadids?$/i.test(k)) out.push({ path: `${path}.${k}`, schema: v });
    threadFields(v, `${path}.${k}`, out, depth + 1);
  }
  if (o["items"]) threadFields(o["items"] as JsonSchema, `${path}[]`, out, depth + 1);
  for (const k of ["anyOf", "oneOf", "allOf"]) for (const b of (o[k] as JsonSchema[] | undefined) ?? []) threadFields(b, path, out, depth + 1);
}

test("no capability accepts a thread id a caller could write as oneshot_*", () => {
  let seen = 0;
  const loose: string[] = [];
  for (const c of caps) {
    const found: Array<{ path: string; schema: JsonSchema }> = [];
    threadFields(c.input, c.name, found);
    for (const f of found) {
      seen++;
      if (NOT_A_CHAT.has(f.path)) continue;
      const item = (f.schema as { type?: string; items?: JsonSchema }).type === "array" ? (f.schema as { items?: JsonSchema }).items : f.schema;
      if (!item) continue;
      if (validate(item, "oneshot_mxs3tyqk").length === 0) loose.push(f.path);
    }
  }
  assert.ok(seen > 20, `the walk found the thread fields (${seen})`);
  assert.deepEqual(loose, [], "these accept a thread id of any shape: give them the thread id type (thr_...)");
});
