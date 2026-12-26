// A fresh start, the memory half: what a person wrote or confirmed stays, what came from chats, through an agent or from nobody knows where goes. Counts only.
import test from "node:test";
import assert from "node:assert/strict";
import { hostCalls } from "../impl.ts";
import { createPage, saveNotes } from "../pages.ts";
import { ensure, openText } from "../projections.ts";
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

const clear = (h: H, i: { before?: number; dry?: boolean } = {}) =>
  (hostCalls["memory.fresh_start_clear"] as unknown as (ctx: unknown, i: unknown) => Promise<{ held: boolean; moved: number; erased: number }>)(h.ctx, { before: Number.MAX_SAFE_INTEGER, ...i });

test("what was learned after the press stays, also in a new agent's memory", async () => {
  const h = harness();
  fact(h, "fct_new", { source: "thread", by: "usr_a" });
  assert.deepEqual(await clear(h, { before: 0 }), { held: false, moved: 0, erased: 0 });
  assert.equal(h.db.all("SELECT 1 FROM memory_facts").length, 1);
});

test("the deleting brings a person's words out of an agent's memory, private to them, and takes the rest", async () => {
  const h = harness({ principal: { kind: "service", id: "svc_host" } as never });
  fact(h, "fct_mine", { layer: "agent", source: "manual", by: "usr_a" });
  fact(h, "fct_agents", { layer: "agent", source: "thread", by: "agt_desk" });
  fact(h, "fct_chat", { source: "thread", by: "usr_a" });
  fact(h, "fct_own", { source: "manual", by: "usr_dana" });
  assert.deepEqual(await clear(h), { held: false, moved: 1, erased: 2 });
  const rows = h.db.all("SELECT id, layer, owner_ref, agent_id, text, sealed FROM memory_facts ORDER BY id") as Record<string, unknown>[];
  assert.deepEqual(rows.map((r) => r["id"]), ["fct_mine", "fct_own"]);
  const [mine] = rows;
  assert.deepEqual([mine!["layer"], mine!["owner_ref"], mine!["agent_id"], mine!["text"]], ["person", "usr_a", null, ""]);
  assert.equal(openText({ ...h.ctx, principal: { kind: "person", id: "usr_a" } } as never, String(mine!["sealed"]), "usr_a"), "words of fct_mine");
  assert.deepEqual(await clear(h), { held: false, moved: 0, erased: 0 }, "a second pass finds nothing");
});

test("a page a person wrote in an agent's memory becomes their private page, words and earlier versions sealed; a page no person wrote goes", async () => {
  const h = harness();
  ensure(h.db);
  const n = { kind: "topic", layer: "agent" as const, ownerRef: "agt_desk", agentId: "agt_desk", projectId: null };
  const mine = createPage(h.ctx, { ...n, title: "Dental plan", notes: "secret words" } as never, { who: { actor: "usr_a", kind: "person" } } as never);
  createPage(h.ctx, { ...n, title: "Agent page", notes: "agent words" } as never, { who: { actor: "agt_desk", kind: "agent" } } as never);
  await clear(h);
  const pages = h.db.all("SELECT * FROM memory_pages") as Record<string, unknown>[];
  assert.deepEqual(pages.map((p) => [p["page_id"], p["layer"], p["owner_ref"]]), [[mine.id, "person", "usr_a"]]);
  const kept = JSON.stringify([pages, h.db.all("SELECT * FROM memory_page_versions"), h.db.all("SELECT * FROM memory_graph_nodes")]);
  for (const word of ["Dental plan", "secret words", "agent words"]) assert.ok(!kept.includes(word), word);
  const as = { ...h.ctx, principal: { kind: "person", id: "usr_a" } } as never;
  assert.match(openText(as, String(pages[0]!["sealed"]), "usr_a"), /Dental plan.*secret words/);
});

/** Bea wrote the page, then others went on writing in it: she may be shut out by now. */
function pageOfTwo(h: H): string {
  ensure(h.db);
  const n = { kind: "topic", layer: "agent" as const, ownerRef: "agt_desk", agentId: "agt_desk", projectId: null };
  const p = createPage(h.ctx, { ...n, title: "Plan", notes: "bea first", blurb: "later blurb" } as never, { who: { actor: "usr_cal", kind: "person" } } as never);
  const q = saveNotes(h.ctx, p, "bea second", { who: { actor: "usr_bea", kind: "person" } } as never);
  saveNotes(h.ctx, q, "bea second and what came later", { who: { actor: "agt_desk", kind: "agent" } } as never);
  h.db.run("INSERT INTO memory_mentions (page_id, source_kind, source_ref, res_type, res_id, at) VALUES (?, 'thread', 'thr_1', 'agent', 'agt_desk', 1)", p.id);
  return p.id;
}
const opened = (h: H, sealed: unknown): string =>
  openText({ ...h.ctx, principal: { kind: "person", id: "usr_bea" } } as never, String(sealed), "usr_bea");

test("a person gets a page as it was when they last wrote in it, never what came later", async () => {
  const h = harness();
  const id = pageOfTwo(h);
  await clear(h);
  const [page] = h.db.all("SELECT * FROM memory_pages") as Record<string, unknown>[];
  assert.deepEqual([page!["owner_ref"], page!["version"]], ["usr_bea", 2]);
  assert.match(opened(h, page!["sealed"]), /bea second/);
  const versions = h.db.all("SELECT * FROM memory_page_versions WHERE page_id = ? ORDER BY version", id) as Record<string, unknown>[];
  assert.deepEqual(versions.map((v) => opened(h, v["sealed"])), ["bea first", "bea second"]);
  assert.doesNotMatch(opened(h, page!["sealed"]), /later/);
  assert.equal(h.db.all("SELECT 1 FROM memory_mentions").length, 0);
});

test("a server that stops while a page moves still has the person's words when it begins again", async () => {
  const h = harness();
  pageOfTwo(h);
  const db = { all: h.ctx.db.all.bind(h.ctx.db), run: (sql: string, ...a: unknown[]) => {
    if (sql.includes("memory_pages SET layer = 'person'")) throw new Error("the server stops");
    return h.ctx.db.run(sql, ...(a as never[]));
  } };
  await assert.rejects(() => clear({ ...h, ctx: { ...h.ctx, db } } as never), /the server stops/);
  await clear(h);
  const [page] = h.db.all("SELECT * FROM memory_pages") as Record<string, unknown>[];
  assert.equal(page!["layer"], "person");
  assert.match(opened(h, page!["sealed"]), /bea second/);
});

test("something on legal hold stops the clearing before the first row", async () => {
  const h = harness({ respond: { "host.hook.call.governance.on_hold": (b) => ({ held: ((b["input"] as { items: { id: string }[] }).items).map((x) => x.id) }) } });
  fact(h, "fct_chat", { source: "thread", by: "usr_a" });
  assert.equal((await clear(h, { dry: true })).held, true);
  await assert.rejects(() => clear(h), /legal hold/);
  assert.equal(h.db.all("SELECT 1 FROM memory_facts").length, 1);
});
