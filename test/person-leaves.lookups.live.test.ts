// Somebody leaves by themselves while looking up their agents, or who is left in a chat, fails: once, and every time.
import assert from "node:assert/strict";
import { ok } from "./member-key-kit.ts";
import { lines, live, openAgent, ownerOf } from "./support/person-leaves-world.ts";

const AGENTS_OF = /SELECT "id", "folderId", "name", "kind", "runtime"/;
const CHAT_LEFT = /chat_thread\b/;

/** Reads that match (asked from `from`, when given) fail `times` times, and work after that. Answers how many were tried. */
function readsFail(d: Parameters<typeof openAgent>[0], match: RegExp, times: number, from = ""): () => number {
  const db = d.db!;
  const all = db.all.bind(db);
  let tried = 0;
  db.all = ((sql: string, ...a: never[]) => {
    if (match.test(sql) && String(new Error().stack).includes(from) && ++tried <= times) throw new Error("disk trouble");
    return all(sql, ...a);
  }) as typeof db.all;
  return () => tried;
}

live("a lookup of the agents that fails once does not leave them behind", async (d, w) => {
  const id = await openAgent(d, w);
  const tried = readsFail(d, AGENTS_OF, 1);
  await ok(d, w.dana.token, "spaces.leave", { confirm: true, idempotencyKey: "leave-read" });
  assert.ok(tried() > 1, "the fault was real, and it was tried again");
  assert.equal((await w.state()).helperOf, w.eli.personId);
  assert.notEqual(ownerOf(w, id), w.dana.personId);
});

live("a lookup of who is left in the chat that fails once does not leave its agent behind", async (d, w) => {
  const tried = readsFail(d, CHAT_LEFT, 1, "next-in");
  await ok(d, w.dana.token, "spaces.leave", { confirm: true, idempotencyKey: "leave-chat" });
  assert.ok(tried() > 1, "the fault was real, and it was tried again");
  assert.equal((await w.state()).helperOf, w.eli.personId);
});

live("a chat that can not be looked up at all: its agents pause, and the owner hears that some are missing, without a name", async (d, w) => {
  const id = await openAgent(d, w);
  readsFail(d, CHAT_LEFT, 1000, "next-in");
  await ok(d, w.dana.token, "spaces.leave", { confirm: true, idempotencyKey: "leave-chats" });
  assert.equal((await w.state()).status, "removed");
  assert.equal(ownerOf(w, id), w.dana.personId);
  assert.deepEqual(lines(w), ["dana left, but Vyre could not look up their agents. Any they had are paused."]);
});
