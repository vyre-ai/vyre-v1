// Letters in the top search: they are never in this index. search.query asks mail.message.search as the asker, so exactly the letters they may open come back.
import test from "node:test";
import assert from "node:assert/strict";
import { query } from "../handlers/query.ts";
import { contractErrors, harness } from "../fixtures/harness.ts";

test("a word in a letter finds the letter, with who sent it", async () => {
  const h = harness({
    respond: {
      "mail.message.search": () => ({
        messages: [
          { id: "eml_a", subject: "Invoice 77", snippet: "Please pay it this week", from: { address: "lena@example.test", name: "Lena Florist" }, sentAt: 5 },
          { id: "eml_b", subject: "", snippet: "see you", from: { address: "sam@example.test" }, sentAt: 4 },
        ],
        total: 2,
      }),
    },
  });
  const out = await query(h.ctx, { q: "invoice" });
  assert.deepEqual(
    out.hits.map((x) => [x.kind, x.id, x.title, x.snippet, x.link]),
    [
      ["inbox", "eml_a", "Invoice 77", "Lena Florist: Please pay it this week", "vyre://mail/eml_a"],
      ["inbox", "eml_b", "No subject", "sam@example.test: see you", "vyre://mail/eml_b"],
    ],
  );
  assert.deepEqual(contractErrors("search.query", "out", out), []);
  assert.deepEqual(h.calls("mail.message.search").map((c) => c.input), [{ q: "invoice", limit: 5 }]);
  assert.equal(h.rows("SELECT id FROM search_docs WHERE kind = \x27inbox\x27").length, 0, "no letter is ever in the index");
});

test("a search that leaves mail out does not ask Mail", async () => {
  const h = harness({ respond: { "mail.message.search": () => ({ messages: [], total: 0 }) } });
  await query(h.ctx, { q: "invoice", types: ["file"] });
  assert.equal(h.calls("mail.message.search").length, 0);
});
