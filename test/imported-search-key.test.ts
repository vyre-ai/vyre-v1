// Reaches across the search and import modules to check search.query on an old imported chat: modules are leaf nodes, so this test lives at the root.
import test from "node:test";
import assert from "node:assert/strict";
import { query } from "../modules/search/handlers/query.ts";
import { harness } from "../modules/search/fixtures/harness.ts";
import { harness as importHarness } from "../modules/import/fixtures/harness.ts";
import { sessionsContinue, sessionsGet, sessionsImport, sessionsList } from "../modules/import/handlers/sessions.ts";

test("search.query never shows a key or piece of one from an old imported chat", async () => {
  const ih = importHarness();
  const brought = (await sessionsImport(ih.ctx, {
    provider: "codex" as const,
    sourceKey: "codex:old",
    consent: { previewedAt: 1_760_000_000_000, confirmedAt: 1_760_000_000_001 },
    sessions: [
      {
        sourceSessionId: "old",
        title: "Old notes",
        startedAt: 1,
        messages: [{ sourceMessageId: "m1", role: "user" as const, text: "harbor notes", at: 1 }],
      },
    ],
  })) as { sessions: Array<{ conversationId: string }> };
  const conversationId = brought.sessions[0]!.conversationId;
  const key = "madeupsecret1234567890";
  // The key begins at character 178 of the flattened text, so a cut at 180 would show its first two characters if the raw text were cut first.
  ih.ctx.db.run(
    "UPDATE import_message SET text = ? WHERE conversationId = ?",
    `harbor ${"a".repeat(160)} API_TOKEN=${key} tail`,
    conversationId,
  );
  const h = harness({ respond: { "sessions.list": (input) => sessionsList(ih.ctx, input) } });
  const out = await query(h.ctx, { q: "harbor" });
  const hit = out.hits.find((x) => x.id === conversationId);
  assert.ok(hit, "the old chat is found");
  assert.doesNotMatch(hit.snippet ?? "", /madeupsecret|1234567890|API_TOKEN=ma/);
});

test("an old chat name that holds a key is cleaned in the chat list, when opened, and in search", async () => {
  const ih = importHarness();
  const brought = (await sessionsImport(ih.ctx, {
    provider: "codex" as const,
    sourceKey: "codex:old-title",
    consent: { previewedAt: 1_760_000_000_000, confirmedAt: 1_760_000_000_001 },
    sessions: [
      {
        sourceSessionId: "old-title",
        title: "Old notes",
        startedAt: 1,
        messages: [{ sourceMessageId: "m1", role: "user" as const, text: "harbor notes", at: 1 }],
      },
    ],
  })) as { sessions: Array<{ conversationId: string }> };
  const conversationId = brought.sessions[0]!.conversationId;
  const key = "madeupsecret1234567890";
  // An older import stored the name before titles were cleaned.
  ih.ctx.db.run("UPDATE import_conversation SET title = ? WHERE conversationId = ?", `notes API_TOKEN=${key}`, conversationId);
  const listed = (await sessionsList(ih.ctx, { q: "harbor" })) as { sessions: Array<{ title: string }> };
  assert.ok(listed.sessions[0]);
  assert.doesNotMatch(listed.sessions[0]!.title, /madeupsecret|API_TOKEN=ma/);
  const opened = (await sessionsGet(ih.ctx, { conversationId })) as { session: { title: string } };
  assert.doesNotMatch(opened.session.title, /madeupsecret|API_TOKEN=ma/);
  const h = harness({ respond: { "sessions.list": (input) => sessionsList(ih.ctx, input) } });
  const out = await query(h.ctx, { q: "harbor" });
  const hit = out.hits.find((x) => x.id === conversationId);
  assert.ok(hit, "the old chat is found");
  assert.doesNotMatch(hit.title, /madeupsecret|API_TOKEN=ma/);
});

test("continuing an old chat cleans its tool lines and its name in the new chat", async () => {
  const ih = importHarness();
  const brought = (await sessionsImport(ih.ctx, {
    provider: "codex" as const,
    sourceKey: "codex:old-tools",
    consent: { previewedAt: 1_760_000_000_000, confirmedAt: 1_760_000_000_001 },
    sessions: [
      {
        sourceSessionId: "old-tools",
        title: "Old tools",
        startedAt: 1,
        messages: [
          {
            sourceMessageId: "m1",
            role: "assistant" as const,
            text: "Done",
            at: 1,
            tools: [{ id: "t1", name: "Bash", summary: "Ran the build", ok: true }],
          },
        ],
      },
    ],
  })) as { sessions: Array<{ conversationId: string }> };
  const conversationId = brought.sessions[0]!.conversationId;
  const key = "madeupsecret1234567890";
  ih.ctx.db.run(
    "UPDATE import_message_tool SET name = ?, summary = ? WHERE messageId IN (SELECT messageId FROM import_message WHERE conversationId = ?)",
    `Bash API_TOKEN=${key}`,
    `Run API_TOKEN=${key}`,
    conversationId,
  );
  ih.ctx.db.run("UPDATE import_conversation SET title = ? WHERE conversationId = ?", `notes API_TOKEN=${key}`, conversationId);
  await sessionsContinue(ih.ctx, {
    conversationId,
    destinationSpaceId: ih.ctx.space,
    destinationScope: "personal",
    agentId: "agt_x",
  });
  const start = ih.only("chat.start")[0]!.input as { first: string; title: string };
  assert.doesNotMatch(start.first, /madeupsecret|API_TOKEN=ma/);
  assert.doesNotMatch(start.title, /madeupsecret|API_TOKEN=ma/);
});
