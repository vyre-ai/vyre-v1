import test from "node:test";
import assert from "node:assert/strict";
import { contractErrors, harness } from "../fixtures/harness.ts";
import { sessionsGet, sessionsImport, sessionsList } from "../handlers/sessions.ts";

const payload = {
  provider: "codex" as const,
  sourceKey: "codex:rollout-111",
  consent: { previewedAt: 1_760_000_000_000, confirmedAt: 1_760_000_000_001 },
  sessions: [
    {
      sourceSessionId: "garden",
      title: "Garden quote",
      startedAt: 100,
      messages: [
        { sourceMessageId: "old", role: "user" as const, text: "Some old mention of harbor", at: 300 },
        { sourceMessageId: "new", role: "assistant" as const, text: "The harbor lease is due Friday, before the fence is painted.", at: 500 },
      ],
    },
    {
      sourceSessionId: "fence",
      title: "Harbor plan",
      startedAt: 200,
      messages: [{ sourceMessageId: "one", role: "user" as const, text: "Painting the fence", at: 900 }],
    },
  ],
};

test("an imported chat found by a word says the sentence that matched and the message to open at", async () => {
  const h = harness();
  await sessionsImport(h.ctx, payload);
  const out = (await sessionsList(h.ctx, { q: "lease harbor" })) as {
    sessions: Array<{ title: string; snippet?: string; messageId?: string; messageAt?: number }>;
  };
  assert(contractErrors("sessions.list", "out", out).length === 0);
  assert.deepEqual(out.sessions.map((s) => s.title), ["Garden quote"]);
  const hit = out.sessions[0]!;
  assert.match(hit.snippet ?? "", /harbor lease is due Friday/);
  assert.match(hit.messageId ?? "", /^ims_/);
  assert.equal(hit.messageAt, 500, "the newest message holding the words is named");
  const byName = (await sessionsList(h.ctx, { q: "harbor plan" })) as typeof out;
  const named = byName.sessions.find((s) => s.title === "Harbor plan")!;
  assert.equal(named.snippet, undefined, "a name match has no sentence said");
  assert.equal(named.messageId, undefined);
  const plain = (await sessionsList(h.ctx, {})) as typeof out;
  assert.equal(plain.sessions[0]!.snippet, undefined, "without q there is nothing to match");
});

test("another person finds none of the owner's imported chats or their words", async () => {
  const h = harness();
  await sessionsImport(h.ctx, payload);
  const other = h.as({ kind: "person", id: "usr_noah" });
  const out = (await sessionsList(other, { q: "harbor" })) as { sessions: unknown[] };
  assert.deepEqual(out.sessions, []);
});

test("sessions.get names each message so a found sentence can be opened at its message", async () => {
  const h = harness();
  const done = (await sessionsImport(h.ctx, payload)) as { sessions: Array<{ conversationId: string }> };
  const id = done.sessions.find((s) => s.conversationId)!.conversationId;
  const search = (await sessionsList(h.ctx, { q: "harbor lease" })) as { sessions: Array<{ conversationId: string; messageId?: string }> };
  const hit = search.sessions.find((s) => s.conversationId === id)!;
  const out = (await import("../handlers/sessions.ts").then((m) => m.sessionsGet(h.ctx, { conversationId: id }))) as {
    messages: Array<{ messageId?: string; sourceMessageId: string; text: string }>;
  };
  assert.deepEqual(contractErrors("sessions.get", "out", out), []);
  assert.equal(out.messages.length, 2, "the whole old chat is returned");
  assert.equal(out.messages[0]!.messageId !== undefined, true, "every old message keeps its Vyre id");
  assert.equal(out.messages.find((m) => m.messageId === hit.messageId)?.sourceMessageId, "new", "the found id names the message with the found sentence");
});


test("an old uncleaned chat shows no key, or piece of one, through sessions.list or sessions.get", async () => {
  const h = harness();
  const done = (await sessionsImport(h.ctx, {
    ...payload,
    sessions: [
      {
        sourceSessionId: "old-chat",
        title: "Old notes",
        startedAt: 1,
        messages: [
          { sourceMessageId: "m1", role: "user" as const, text: "harbor notes", at: 100 },
          { sourceMessageId: "m2", role: "assistant" as const, text: "key notes", at: 200 },
        ],
      },
    ],
  })) as { sessions: Array<{ conversationId: string }> };
  const conversationId = done.sessions[0]!.conversationId;
  const key = "madeupsecret1234567890";
  // The key begins at character 178 of the flattened text: a cut at 180 would show its first two characters unless the whole text is cleaned first.
  const glued = `harbor ${"a".repeat(160)} API_TOKEN=${key} tail`;
  h.ctx.db.run("UPDATE import_message SET text = ? WHERE conversationId = ? AND sourceMessageId = ?", glued, conversationId, "m1");
  h.ctx.db.run("UPDATE import_message SET text = ? WHERE conversationId = ? AND sourceMessageId = ?", `Use API_TOKEN=${key} to sign in.`, conversationId, "m2");
  const listed = (await sessionsList(h.ctx, { q: "harbor" })) as { sessions: Array<{ conversationId: string; snippet?: string }> };
  const hit = listed.sessions.find((s) => s.conversationId === conversationId)!;
  assert.ok(hit?.snippet, "the chat is still found");
  assert.doesNotMatch(hit.snippet!, /madeupsecret|1234567890|API_TOKEN=ma/, "no piece of the key is in the snippet");
  const whole = JSON.stringify(await sessionsGet(h.ctx, { conversationId }));
  assert.doesNotMatch(whole, /madeupsecret|1234567890/, "the whole old chat has no key either");
  assert.match(whole, /API_TOKEN=\[REDACTED\]/);
  const paged = JSON.stringify(await sessionsGet(h.ctx, { conversationId, before: 2 }));
  assert.doesNotMatch(paged, /madeupsecret|1234567890/);
});

test("the first search hits over 50,000 old messages come back under 200 ms", async () => {
  const h = harness();
  const sessions = Array.from({ length: 20 }, (_, i) => ({
    sourceSessionId: `perf-${i}`,
    title: `Perf chat ${i}`,
    startedAt: 1,
    messages: [{ sourceMessageId: "seed", role: "user" as const, text: `seed ${i}`, at: 1 }],
  }));
  const brought = (await sessionsImport(h.ctx, { ...payload, sourceKey: "codex:perf", sessions })) as {
    sessions: Array<{ conversationId: string }>;
  };
  let n = 0;
  for (const [c, s] of brought.sessions.entries()) {
    const row = h.rows("SELECT sourceKey, provider FROM import_conversation WHERE conversationId = ?", s.conversationId)[0]!;
    for (let i = 1; i < 2500; i++) {
      const text = i % 500 === 0 ? `Line ${i} of chat ${c}: the quasar report is ready.` : `Line ${i} of chat ${c}: plain words about the project.`;
      h.ctx.db.run(
        "INSERT INTO import_message (messageId, conversationId, sourceKey, sourceMessageId, provider, role, text, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        `imp_perf_${n++}`,
        s.conversationId,
        String(row["sourceKey"]),
        `m${i}`,
        String(row["provider"]),
        "user",
        text,
        i,
      );
    }
  }
  assert.equal(Number(h.rows("SELECT COUNT(*) AS n FROM import_message")[0]!["n"]), 50_000);
  const t0 = performance.now();
  const out = (await sessionsList(h.ctx, { q: "quasar" })) as { sessions: Array<{ snippet?: string }> };
  const ms = performance.now() - t0;
  assert.equal(out.sessions.length, 20, "every chat with the word is found");
  assert.match(out.sessions[0]!.snippet ?? "", /quasar report/);
  assert.ok(ms < 200, `first hits took ${ms.toFixed(1)} ms, over 200 ms`);
});
