import test from "node:test";
import assert from "node:assert/strict";
import { query } from "../handlers/query.ts";
import { contractErrors, harness } from "../fixtures/harness.ts";

test("imported chats are found through sessions.list as the asker, newest matched sentence first, with the sentence and the message to open at", async () => {
  const h = harness({
    respond: {
      "sessions.list": () => ({
        sessions: [
          { conversationId: "isc_old", title: "Old quote", snippet: "old lease words", messageId: "ims_1", messageAt: 100, importedAt: 5 },
          { conversationId: "isc_new", title: "Harbor plan", snippet: "the lease was signed today", messageId: "ims_2", messageAt: 900, importedAt: 1 },
          { conversationId: "isc_title", title: "Lease folder", importedAt: 50 },
        ],
      }),
    },
  });
  const out = await query(h.ctx, { q: "lease" });
  assert.deepEqual(contractErrors("search.query", "out", out), []);
  assert.deepEqual(
    out.hits.map((x) => [x.kind, x.id, x.link, x.messageId, x.updatedAt]),
    [
      ["chat", "isc_new", "vyre://imported/isc_new", "ims_2", 900],
      ["chat", "isc_old", "vyre://imported/isc_old", "ims_1", 100],
      ["chat", "isc_title", "vyre://imported/isc_title", undefined, 50],
    ],
  );
  assert.equal(out.hits[0]!.snippet, "the lease was signed today");
  assert.deepEqual(
    h.calls("sessions.list").map((c) => c.input),
    [{ q: "lease", limit: 20 }],
  );
  const onlyFiles = await query(h.ctx, { q: "lease", types: ["file"] });
  assert.equal(onlyFiles.hits.some((x) => x.id.startsWith("isc_")), false, "a File filter does not show imported chats");
  const onlyChats = await query(h.ctx, { q: "lease", types: ["chat"] });
  assert.equal(onlyChats.hits.filter((x) => x.kind === "chat").length, 3);
});

test("an imported chat search brings back up to 20 matching chats, not 5", async () => {
  const sessions = Array.from({ length: 12 }, (_, i) => ({
    conversationId: `isc_${i}`,
    title: `Harbor chat ${i}`,
    snippet: `lease sentence ${i}`,
    messageId: `ims_${i}`,
    messageAt: 100 + i,
    importedAt: 100 + i,
  }));
  const h = harness({ respond: { "sessions.list": () => ({ sessions }) } });
  const out = await query(h.ctx, { q: "lease" });
  assert.deepEqual(contractErrors("search.query", "out", out), []);
  const imported = out.hits.filter((x) => x.link.startsWith("vyre://imported/"));
  assert.equal(imported.length, 12, "all 12 matching imported chats are returned");
  assert.deepEqual(h.calls("sessions.list").map((c) => c.input), [{ q: "lease", limit: 20 }]);
});
