// An agent that asks a person to sign in waits for them like it waits for an answer: the turn stops on the card (Ivan, 28 Dec 2026: "Cy is working, 4 h 1 min" while Cy waited for him to sign in).
import test from "node:test";
import assert from "node:assert/strict";
import { createToolSession } from "../src/tools/index.ts";
import { ctx, loadGenerated } from "../src/tools/harness.ts";

const loaded = loadGenerated();
async function parkOf(tool: string, output: unknown): Promise<unknown> {
  const session = createToolSession({
    catalog: loaded.catalog,
    defaults: new Set([...loaded.defaults, tool]),
    invoke: async () => ({ ok: true, output, traceId: "t" }) as never,
    levelFor: () => null,
    canEngineer: () => false,
    traceId: () => "t",
  });
  const out = await session.call(ctx(), tool, {});
  assert.equal(out.kind, "result", JSON.stringify(out));
  return out.kind === "result" ? out.parkOn : undefined;
}

for (const tool of ["ask_question", "browser_ask_signin", "terminal_ask_signin"])
  test(`${tool} stops the turn on its card`, async () => {
    assert.deepEqual(await parkOf(tool, { blockId: "blk_1", messageId: "msg_1" }), { blockId: "blk_1" });
  });

test("a question nobody is asked (a Never ask chat) stops nothing", async () => {
  assert.equal(await parkOf("ask_question", { messageId: "msg_1", notAsked: "nobody is asked here" }), undefined);
});
