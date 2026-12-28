// A second person must not see another person's imported chats through search, checked from the import handler through search.query.
import test from "node:test";
import assert from "node:assert/strict";
import { query } from "../modules/search/handlers/query.ts";
import { asPerson, contractErrors, harness } from "../modules/search/fixtures/harness.ts";
import { harness as importHarness } from "../modules/import/fixtures/harness.ts";
import { sessionsImport, sessionsList } from "../modules/import/handlers/sessions.ts";

test("the second person finds no imported chat or words through search.query", async () => {
  const first = harness();
  const ih = importHarness({ raw: first.raw, space: first.space });
  await sessionsImport(ih.ctx, {
    provider: "codex",
    sourceKey: "codex:rollout-search-owner",
    consent: { previewedAt: 1_760_000_000_000, confirmedAt: 1_760_000_000_001 },
    sessions: [{
      sourceSessionId: "private-one",
      title: "Private harbor chat",
      startedAt: 100,
      messages: [{ sourceMessageId: "m1", role: "user", text: "Secret harbor lease words", at: 500 }],
    }],
  });
  first.respond["sessions.list"] = (input) => sessionsList(ih.ctx, input);
  const mine = await query(first.ctx, { q: "harbor" });
  assert.equal(mine.hits.filter((x) => x.link.startsWith("vyre://imported/")).length, 1, "the owner finds it");
  const second = asPerson(first, { kind: "person", id: "usr_noah" }, { respond: {
    "sessions.list": (input) => sessionsList({ ...ih.ctx, principal: { kind: "person", id: "usr_noah" } }, input),
  } });
  const theirs = await query(second.ctx, { q: "harbor" });
  assert.deepEqual(contractErrors("search.query", "out", theirs), []);
  assert.equal(theirs.hits.some((x) => x.link.startsWith("vyre://imported/")), false, "the second person finds none");
  assert.deepEqual(second.calls("sessions.list").map((c) => c.input), [{ q: "harbor", limit: 20 }]);
});
