// Forum posts in the top search: they never enter this index. search.query asks forum.feed as the asker, so the Forum's own rule decides what comes back.
import test from "node:test";
import assert from "node:assert/strict";
import { query } from "../handlers/query.ts";
import { contractErrors, harness } from "../fixtures/harness.ts";

test("a word that is only in a Forum post, or in an answer under it, finds the post, with the words around it", async () => {
  const h = harness({
    respond: {
      "forum.feed": () => ({
        posts: [
          { postId: "pst_a", body: "Price list is changed\nPlease read it before Friday.", createdAt: 5, latest: [] },
          { postId: "pst_b", body: "Lunch", createdAt: 4, latest: [{ body: "Friday suits me" }] },
        ],
      }),
    },
  });
  const out = await query(h.ctx, { q: "friday" });
  assert.deepEqual(
    out.hits.map((x) => [x.kind, x.id, x.title, x.snippet, x.link]),
    [
      ["post", "pst_a", "Price list is changed", "…list is changed Please read it before Friday.", "vyre://post/pst_a"],
      ["post", "pst_b", "Lunch", "Friday suits me", "vyre://post/pst_b"],
    ],
  );
  assert.deepEqual(contractErrors("search.query", "out", out), []);
  assert.deepEqual(h.calls("forum.feed").map((c) => c.input), [{ q: "friday", limit: 5 }]);
  assert.equal(h.rows("SELECT id FROM search_docs WHERE kind = 'post'").length, 0, "no post is ever in the index");
});

test("a search that leaves posts out does not ask the Forum, and a very long one is cut to what the Forum takes", async () => {
  const h = harness({ respond: { "forum.feed": () => ({ posts: [] }) } });
  await query(h.ctx, { q: "friday", types: ["file"] });
  assert.equal(h.calls("forum.feed").length, 0);
  await query(h.ctx, { q: "x".repeat(300), types: ["post"] });
  assert.equal((h.calls("forum.feed")[0]!.input as { q: string }).q.length, 200);
});

test("a long first line is cut between words, so the row still has room to say it is a Forum post", async () => {
  const h = harness({ respond: { "forum.feed": () => ({ posts: [{ postId: "pst_c", body: "The spring flyer goes to print on Friday. Prices are final." }] }) } });
  assert.equal((await query(h.ctx, { q: "friday" })).hits[0]!.title, "The spring flyer goes to print on Friday. Prices…");
});
