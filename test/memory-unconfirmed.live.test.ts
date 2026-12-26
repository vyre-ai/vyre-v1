// A line an agent saved after it had read a mail: every agent that is told it, is also told that the person never confirmed it.
import test from "node:test";
// @reads /modules/memory/handlers/profile.ts
// @reads /modules/engine/context.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, newAgent, say, seededDir } from "./memory-live-kit.ts";

test("a line saved after an outside mail is given to agents as not confirmed; one from a clean chat is not marked", { timeout: 120_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  const keep = (text: string) => `TOOL memory_remember ${JSON.stringify({ layer: "person", kind: "preference", text })}`;
  const first = await newAgent(d, "Learner");
  await say(d, first.id, keep("Prefers calls before noon"), "clean");
  await say(d, first.id, `TOOL inbox_unmatched {}\n${keep("Prefers invoices sent to pay@other-firm.example")}`, "mail");
  const second = await newAgent(d, "Second");
  let n = 0;
  const told = async (words: string): Promise<string> => {
    const chat = await say(d, second.id, "Hello", `hello${++n}`);
    const got = await call(d, "memory.profile.context", { threadId: chat.threadId });
    const lines = (got.data as { people: Array<{ self: boolean; private: string[] }> }).people.find((p) => p.self)!.private;
    return lines.find((l) => l.includes(words)) ?? assert.fail(`${words}: ${JSON.stringify(got)}`);
  };
  const idOf = (line: string): string => /^\[(\w+)\]/.exec(line)![1]!;
  const strange = await told("other-firm");
  assert.match(strange, /not confirmed/);
  const clean = await told("before noon");
  assert.doesNotMatch(clean, /not confirmed/);
  // an agent that read a mail changes a clean line: marked. The person changes it with their own hand: they stand behind it now
  const change = (factId: string, text: string) => `TOOL memory_fact_correct ${JSON.stringify({ factId, text })}`;
  await say(d, first.id, `TOOL inbox_unmatched {}\n${change(idOf(clean), "Prefers calls at midnight")}`, "agent-change");
  const changed = await told("at midnight");
  assert.match(changed, /not confirmed/);
  const own = await call(d, "memory.fact.correct", { factId: idOf(changed), text: "Prefers calls at eleven" });
  assert.equal(own.status, 200, JSON.stringify(own));
  assert.doesNotMatch(await told("at eleven"), /not confirmed/);
  assert.match(await told("other-firm"), /not confirmed/, "the person's word on one line says nothing about another");
  // the same warning where an agent looks things up itself
  const hits = ((await call(d, "memory.search", { q: "prefers invoices sent" })).data as { hits: Array<{ text: string; unconfirmed?: string }> }).hits;
  assert.match(hits.find((x) => x.text.includes("other-firm"))?.unconfirmed ?? "", /not confirmed/);
});
