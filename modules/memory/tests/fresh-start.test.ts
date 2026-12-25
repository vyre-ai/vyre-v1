// A fresh start, the memory half: what a person wrote or confirmed stays, what came from chats, through an agent or from nobody knows where goes. Counts only.
import test from "node:test";
import assert from "node:assert/strict";
import { hostCalls } from "../impl.ts";
import { harness, seedFact } from "../fixtures/harness.ts";

type H = ReturnType<typeof harness>;
const count = (h: H) => (hostCalls["memory.fresh_start"] as (ctx: unknown) => unknown)(h.ctx);
function fact(
  h: H,
  id: string,
  o: { layer?: "person" | "agent"; source: string; by: string; status?: string },
): void {
  seedFact(h, {
    id,
    layer: o.layer ?? "person",
    ...(o.layer === "agent" ? { agentId: "agt_desk" } : {}),
    text: `words of ${id}`,
  });
  h.db.run(
    "UPDATE memory_facts SET source_kind = ?, proposed_by = ?, status = ? WHERE id = ?",
    o.source,
    o.by,
    o.status ?? "current",
    id,
  );
}
const trail = (h: H, factId: string, action: string, kind: "person" | "agent"): void =>
  void h.db.run(
    "INSERT INTO memory_trail (id, at, action, fact_id, actor, actor_kind) VALUES (?, 1, ?, ?, ?, ?)",
    `trl_${factId}_${action}`,
    action,
    factId,
    kind === "person" ? "usr_a" : "agt_desk",
    kind,
  );

test("only what a person wrote or confirmed stays", () => {
  const cases: [string, number, (h: H) => void][] = [
    ["a person typed it", 1, (h) => fact(h, "fct_1", { source: "manual", by: "usr_a" })],
    ["an agent saved it for a person", 0, (h) => fact(h, "fct_1", { source: "manual", by: "agt_desk" })],
    ["learned from a chat", 0, (h) => fact(h, "fct_1", { source: "thread", by: "usr_a" })],
    ["nobody knows the source", 0, (h) => fact(h, "fct_1", { source: "unknown", by: "" })],
    [
      "learned from a chat, then accepted by a person",
      1,
      (h) => {
        fact(h, "fct_1", { source: "thread", by: "agt_desk" });
        trail(h, "fct_1", "accept", "person");
      },
    ],
    [
      "learned from a chat, then accepted by an agent",
      0,
      (h) => {
        fact(h, "fct_1", { source: "thread", by: "agt_desk" });
        trail(h, "fct_1", "accept", "agent");
      },
    ],
    [
      "a person typed it and removed it",
      0,
      (h) => fact(h, "fct_1", { source: "manual", by: "usr_a", status: "removed" }),
    ],
  ];
  for (const [why, stay, seed] of cases) {
    const h = harness();
    seed(h);
    assert.deepEqual(count(h), { stay, go: 1 - stay, moveOut: 0 }, why);
  }
});

test("a person's own words inside an agent's memory are counted as ones to bring out, and nothing is changed", () => {
  const h = harness();
  fact(h, "fct_mine", { layer: "agent", source: "manual", by: "usr_a" });
  fact(h, "fct_agents", { layer: "agent", source: "thread", by: "agt_desk" });
  const before = h.db.all("SELECT * FROM memory_facts ORDER BY id");
  assert.deepEqual(count(h), { stay: 1, go: 1, moveOut: 1 });
  assert.deepEqual(h.db.all("SELECT * FROM memory_facts ORDER BY id"), before);
});

test("a store that can not be read stops the list, it is never told as nothing", () => {
  const h = harness();
  const db = {
    all: () => {
      throw new Error("no such table: memory_pages");
    },
  };
  const ask = hostCalls["memory.fresh_start"] as unknown as (ctx: unknown) => unknown;
  assert.throws(() => ask({ ...h.ctx, db }), /no such table/);
});
