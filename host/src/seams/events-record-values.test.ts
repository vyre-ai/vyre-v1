// The copy a purge keeps of a record change (record.redacted, host/src/daemon/redacted-change.ts) holds field values like the change itself: a reader gets only the fields they may see.
import test from "node:test";
import assert from "node:assert/strict";
import { createEventLogPort } from "./events-ports.ts";

test("a kept copy of a record change shows a reader only the fields they may see", async () => {
  const event = {
    seq: 1, id: "evt_red_1", type: "record.redacted", sv: 1, at: 1, trace_id: "t", actor: "per_owner", vis: "space", label: 0, enc: 0,
    payload: new TextEncoder().encode(JSON.stringify({ type: "contact", recordId: "rec_1", fields: { name: "new", email: "new@x.test" }, prev: { name: "old", email: "old@x.test" }, of: 1 })),
  };
  const port = createEventLogPort({
    source: { read: () => [event], head: () => 1 },
    access: () => ({ info: () => ({ p: { status: "active", kind: "person" }, clearance: 9 }), resource: () => undefined }),
    owner: () => "per_owner",
    now: () => 2,
    fieldGate: async () => (field: string) => field !== "email",
  } as unknown as Parameters<typeof createEventLogPort>[0]);
  const got = await port.get({ principal: "per_member" }, "evt_red_1");
  assert.deepEqual(got?.payload, { type: "contact", recordId: "rec_1", fields: { name: "new" }, prev: { name: "old" }, of: 1 });
});
