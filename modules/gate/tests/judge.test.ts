// The small model's check before a question is spared: it goes by what the person really typed, and only a plain YES counts.
import test from "node:test";
import assert from "node:assert/strict";
import { judge } from "../handlers/judge.ts";

test("the check itself: it reads the person's last message and takes only a plain YES", async () => {
  const ask = async (answer: string | Error, messages: Record<string, unknown>[] = [{ threadSeq: 1, kind: "text", author: { kind: "person", id: "usr_p" }, body: "Make a notes doc" }]) => {
    const calls: { cap: string; input: Record<string, unknown> }[] = [];
    const ctx = {
      depth: 0,
      principal: { kind: "person", id: "usr_p" },
      call: async (c: string, input: Record<string, unknown>) => {
        calls.push({ cap: c, input });
        if (c === "chat.messages.list") return { messages };
        if (c === "engine.account.resolve") return { accountRef: "acc_1" };
        if (answer instanceof Error) throw answer;
        return { text: answer };
      },
      log: { warn: () => {} },
    };
    const out = await judge(ctx as never, { threadId: "thr_1", agentId: "agt_a", capability: "google.docs.create_document", step: '{"title":"Notes"}' });
    return { allow: out.allow, calls };
  };
  const yes = await ask("YES");
  assert.equal(yes.allow, true);
  const sent = yes.calls.find((c) => c.cap === "engine.complete")!.input;
  assert.match(String(sent.prompt), /Make a notes doc/);
  assert.match(String(sent.prompt), /create_document/);
  assert.deepEqual(sent.chats, ["thr_1"]);
  for (const answer of ["NO", "yes, but only if", "", new Error("down")]) assert.equal((await ask(answer)).allow, false, String(answer));
  // nobody asked for anything here: no model call at all
  const person = { kind: "person", id: "usr_p" };
  const silent = await ask("YES", [
    { threadSeq: 1, kind: "text", author: { kind: "agent", id: "agt_a" }, body: "hello" },
    { threadSeq: 2, kind: "text", author: person, filledBy: "agt_a", body: "Make a doc" },
    { threadSeq: 3, kind: "text", author: person, via: { routineOwner: "usr_p" }, body: "Make a doc" },
    { threadSeq: 4, kind: "text", author: person, terminal: true, body: "Make a doc" },
  ]);
  assert.equal(silent.allow, false);
  assert.equal(silent.calls.some((c) => c.cap === "engine.complete"), false);
});
