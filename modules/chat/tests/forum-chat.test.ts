// The chat an agent reads the Forum in is in no list. A person can not use it to start a chat a colleague never sees.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { INTAKE, MAYA, harness } from "../fixtures/harness.ts";


type Start = (ctx: ReturnType<typeof harness>["ctx"], input: object) => Promise<unknown>;
const h = handlers as unknown as Record<string, Start>;

const about = { kind: "chat", scopeType: "forum", scopeId: "prj_roof", agentIds: [INTAKE], title: "Forum" };

async function listed(more: Record<string, unknown>): Promise<unknown> {
  const hn = harness({});
  await h["chat.start"]!(hn.ctx, { ...about, ...more, idempotencyKey: "f-1" });
  return (hn.ctx.db.all("SELECT listed FROM chat_thread") as { listed: unknown }[])[0]!.listed;
}

test("an agent's Forum chat is listed nowhere", async () => {
  assert.equal(Number(await listed({})), 0);
  assert.equal(Number(await listed({ people: [] })), 0);
});

test("the same kind of chat with a colleague in it is listed like any chat", async () => {
  assert.equal(Number(await listed({ personId: MAYA })), 1);
});

test("searching finds nothing in an agent's Forum chat, which is in no list to open it from", async () => {
  const hn = harness({});
  await h["chat.start"]!(hn.ctx, { ...about, first: "scaffold number", idempotencyKey: "f-2" });
  const found = (await h["chat.search"]!(hn.ctx, { q: "scaffold", mode: "keyword" })) as { hits: unknown[] };
  assert.equal(found.hits.length, 0);
});

test("a colleague added to an agent's Forum chat sees it in their lists", async () => {
  const hn = harness({});
  const made = (await h["chat.start"]!(hn.ctx, { ...about, idempotencyKey: "f-3" })) as { thread: { threadId: string } };
  await h["threads.members.add"]!(hn.ctx, { threadId: made.thread.threadId, personId: MAYA });
  assert.equal(Number((hn.ctx.db.all("SELECT listed FROM chat_thread") as { listed: unknown }[])[0]!.listed), 1);
});
