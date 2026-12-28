// Search says when it is still reading: the full text consumer remembers the last event it handled, and a query counts what watched events still wait after it so the screens can warn and clear the warning by themselves.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers } from "../impl.ts";
import { query } from "../handlers/query.ts";
import { contractErrors, harness, seed } from "../fixtures/harness.ts";

const run = (h: ReturnType<typeof harness>, ev: Parameters<typeof consumers["search.fts"]["run"]>[1]): Promise<void> =>
  consumers["search.fts"].run(h.ctx, ev);
const seqIn = (h: ReturnType<typeof harness>): number | null => {
  const r = h.rows("SELECT v FROM search_meta WHERE k = ?", "fts_seq")[0];
  return r ? Number(r["v"]) : null;
};

test("a fresh Space with no cursor does not warn and does not ask the event log", async () => {
  const h = harness();
  seed(h, { id: "rec_1", title: "Harbor plan", kind: "record" });
  const r = await query(h.ctx, { q: "harbor" });
  assert.equal(r.reading, undefined);
  assert.equal(h.calls("events.since").length, 0);
  assert.deepEqual(contractErrors("search.query", "out", r), []);
});

test("the consumer saves the last event it handled, including early returns, and does not move it on failure", async () => {
  const h = harness();
  await run(h, { name: "agent.deleted", seq: 7, payload: { agentId: "agt_1" } });
  assert.equal(seqIn(h), 7);
  await run(h, { name: "folder.deleted", seq: 9, payload: { folderId: "fld_1" } });
  assert.equal(seqIn(h), 9, "an early return has still read the event");
  await run(h, { name: "thread.started", seq: 4, payload: { threadId: "th_1", kind: "chat" }, subject: "thread/th_1" });
  assert.equal(seqIn(h), 9, "an older event never moves the cursor back");
  await assert.rejects(run(h, { name: "file.created", seq: 12, payload: { fileId: "fil_1" } }));
  assert.equal(seqIn(h), 9, "a failed read is tried again, so the cursor waits behind it");
});

test("a query counts the unique things still waiting after the cursor and leaves out private, sealed and unwatched events", async () => {
  const h = harness({
    respond: {
      "events.since": (input) => {
        assert.equal(input["after"], 9);
        assert.equal(input["limit"], 1000);
        assert.ok(Array.isArray(input["types"]) && input["types"].includes("file.created") && !input["types"].includes("dm.received"));
        return {
          head: 16,
          next: 16,
          events: [
            { seq: 10, type: "file.created", payload: { fileId: "fil_1" } },
            { seq: 11, type: "file.highlighted", payload: { fileId: "fil_1" } },
            { seq: 12, type: "record.updated", payload: { recordId: "rec_1" } },
            { seq: 13, type: "agent.created", payload: { agentId: "agt_p", private: true }, subject: { type: "agent", id: "agt_p" } },
            { seq: 14, type: "agent.created", payload: { sealed: true }, subject: { type: "agent", id: "agt_s" } },
            { seq: 15, type: "file.deleted", payload: { fileId: "fil_2" }, subject: { type: "file", id: "fil_2" } },
          ],
        };
      },
    },
  });
  seed(h, { id: "rec_1", title: "Harbor plan", kind: "record" });
  h.db.run("INSERT INTO search_meta (k, v) VALUES ('fts_seq', '9')");
  const r = await query(h.ctx, { q: "harbor" });
  assert.equal(r.reading, 3, "fil_1 once, rec_1 and fil_2");
  assert.deepEqual(contractErrors("search.query", "out", r), []);
});

test("when the event log cannot be read the query still answers, without a warning", async () => {
  const h = harness({ respond: { "events.since": () => { throw new Error("down"); } } });
  seed(h, { id: "rec_1", title: "Harbor plan", kind: "record" });
  h.db.run("INSERT INTO search_meta (k, v) VALUES ('fts_seq', '9')");
  const r = await query(h.ctx, { q: "harbor" });
  assert.equal(r.hits.length, 1);
  assert.equal(r.reading, undefined);
});

test("once the consumer catches up the query has nothing to warn about", async () => {
  let pending = 2;
  const h = harness({
    respond: {
      "events.since": () => ({
        head: pending > 0 ? 15 : 0,
        next: pending > 0 ? 15 : 0,
        events: pending > 0 ? [{ seq: 10, type: "file.created", payload: { fileId: "fil_1" } }, { seq: 11, type: "file.created", payload: { fileId: "fil_2" } }] : [],
      }),
    },
  });
  seed(h, { id: "rec_1", title: "Harbor plan", kind: "record" });
  h.db.run("INSERT INTO search_meta (k, v) VALUES ('fts_seq', '9')");
  assert.equal((await query(h.ctx, { q: "harbor" })).reading, 2);
  pending = 0;
  assert.equal((await query(h.ctx, { q: "harbor" })).reading, undefined);
});
