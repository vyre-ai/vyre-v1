// The card of a reply from a chat that read outside words, on a real server: the whole reply is on it, and one yes puts it up as the person.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootReach, type Reach } from "./support/reach-kit.ts";

let r: Reach;
before(async () => { r = await bootReach(); });
after(async () => { await r?.stop(); });

type Card = { id: string; kind: string };

test("a reply's card holds the reply to its last word", async () => {
  await r.must("owner", "forum.post", { place: "everyone", body: "Olivia asks: lunch?" });
  const top = ((await r.must("member", "forum.feed", {})).posts as { postId: string; body: string }[]).find((p) => p.body === "Olivia asks: lunch?")!.postId;
  const thread = (await r.must("member", "chat.start", { kind: "chat", agentIds: [r.assistant("member")] })).thread.threadId as string;
  // the chat only carries the mark, as an old chat does
  r.d.db!.run("INSERT INTO gate_taint (thread_id, source, at) VALUES (?, 'mail:x', ?)", thread, Date.now());
  const body = `Noodles. ${"All is well today. ".repeat(100)}REPLYEND`;
  const out = (await r.chain("member", [{ k: "reply", tool: "forum_reply", input: () => ({ postId: top, body }) }], undefined, undefined, thread))["reply"]!;
  const card = ((await r.must("member", "tasks.list", { scope: "all", limit: 100 })).tasks as Card[]).find((c) => c.kind === "approve");
  assert.ok(card, out.text.slice(0, 600));
  assert.ok(JSON.stringify(await r.must("member", "tasks.get", { taskId: card.id })).includes(JSON.stringify(["Post", body])), "the card holds the whole reply");
  const yes = await r.as("member", "tasks.act", { taskId: card.id, action: "approve" });
  assert.equal(yes.status, 200, JSON.stringify(yes.data).slice(0, 400));
  assert.match(JSON.stringify(await r.must("owner", "forum.get", { postId: top })), /REPLYEND/);
});
