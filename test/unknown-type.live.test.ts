// The wish: "Ask Ledger to check this". Ledger asked for records of a type this Space does not have and heard "You do not have access to that", so it told its person it may see no records.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import { as } from "./support/people.ts";

test("an agent that names a record type that is not there is told to look the types up; a type that is there is read", async () => {
  const got: Record<string, string> = {};
  let done = false;
  const d = await boot(seededDir(), scriptedModel(async function* (input, run) {
    if (!/check the money/.test(input.trigger?.body ?? "")) return void (yield { type: "text", text: "Carrying on." });
    for (const type of ["invoice", "contact"]) {
      yield* run("tool_search", { query: "records query" });
      got[type] = JSON.stringify(yield* run("records_query", { type }));
    }
    done = true;
    yield { type: "text", text: "Done." };
  }), { vault: undefined });
  try {
    await connect(d);
    const agent = (await ok(d, "agents.create", { name: "Ledger", role: "You check money.", idempotencyKey: "led" })).agent.agentId as string;
    const threadId = await startChat(d, agent, "c1");
    await as(d, d.token)("chat.post", { threadId, body: "check the money", mentions: [{ kind: "agent", id: agent }], idempotencyKey: "p1" });
    await waitFor(async () => { await d.hooks?.pump?.(); return done || null; }, 60_000, () => JSON.stringify(got).slice(0, 900));
    assert.match(got["invoice"]!, /There is no record type with that name here, or you have not been given it\. Call schema_describe/);
    assert.match(got["contact"]!, /"ok":true/);
  } finally {
    await stop(d);
  }
});
