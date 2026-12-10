// The access check behind a shared log (engine/loop.ts screenFor): whether the person whose turn it is may read what another person's turn read is answered by making the same read
// again, as them, now. Only a read is asked again; a write never runs a second time, and its result is never shown to someone else.
import test from "node:test";
import assert from "node:assert/strict";
import { createApiTools } from "../src/drivers/open/api-tools.ts";
import type { ToolSession } from "../src/tools/call.ts";

test("mayRead makes the read again as the person this turn runs for, and never runs anything else", async () => {
  const seen: Array<{ asker: string; name: string; input: unknown }> = [];
  const session = {
    toolsFor: () => ({ level: "manage", listed: [], searchable: [] }),
    loaded: () => new Set<string>(),
    async call(ctx: { asker: string }, name: string, input: unknown) {
      seen.push({ asker: ctx.asker, name, input });
      return ctx.asker === "ben" && (input as { id?: string }).id === "rec_private"
        ? { kind: "error", result: { ok: false, content: { error: "no access" } } }
        : { kind: "result", result: { ok: true, content: {} } };
    },
  } as unknown as ToolSession;
  const tools = createApiTools({ session, space: "s", system: async () => [], isRead: (n) => n === "records_get" });
  const context = await tools.context({ agent: { id: "agt" } } as never, {
    threadId: "thr",
    turnId: "trn",
    agent: { id: "agt" },
    asker: "ben",
  } as never);
  assert.equal(await context.mayRead!("records_get", { id: "rec_open" }), true);
  assert.equal(await context.mayRead!("records_get", { id: "rec_private" }), false);
  assert.equal(await context.mayRead!("mail_send", { to: "x" }), false);
  assert.deepEqual(seen, [
    { asker: "ben", name: "records_get", input: { id: "rec_open" } },
    { asker: "ben", name: "records_get", input: { id: "rec_private" } },
  ]);
});
