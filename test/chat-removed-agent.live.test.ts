// A person who removed an agent can still send a message that names it: the screen keeps the name and its id, the server keeps the words and calls nobody. Somebody else's own agent stays "not there",
// removed or not, so the answer tells nothing new.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, hostLog, lastAgentReply, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";

const turns: string[] = [];
const model = scriptedModel(async function* (input) {
  turns.push(String(input.agent?.id));
  yield { type: "text", text: "noted" };
});

test("naming a removed agent sends the words and calls nobody; another person's own agent is refused as before", async () => {
  const d = await boot(seededDir(), model);
  let n = 0;
  const key = () => `gone-${++n}`;
  const as = async (token: string, cap: string, input: unknown) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(input),
    });
    const b = (await r.json()) as { data?: { token: string; personId: string; agent: { agentId: string } }; error?: unknown };
    return { status: r.status, data: b.data, error: b.error };
  };
  try {
    await connect(d);
    const invite = await call(d, "members.invites.create", { role: "rol_member", idempotencyKey: key() });
    assert.equal(invite.status, 200, JSON.stringify(invite.data));
    const code = decodeURIComponent(new URL(invite.data.link).pathname.split("/").pop() ?? "");
    const joined = await as("", "members.accept", {
      code,
      username: "ruby",
      password: "correct horse battery staple 9",
      deviceName: "Mac",
      deviceClass: "desktop",
      keys: { personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk", publicKey: "cHVibGljLWtleQ==", privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk", spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }] },
    });
    assert.equal(joined.status, 200, JSON.stringify(joined.error));
    const ruby = joined.data!.token;

    const keeper = await makeAgent(d, "Keeper");
    const desk = await makeAgent(d, "Desk");
    const hers = await as(ruby, "agents.create", { name: "Diary", sharing: "me", idempotencyKey: key() });
    assert.equal(hers.status, 200, JSON.stringify(hers.error));
    const diary = hers.data!.agent.agentId;

    const start = async (agentIds: string[], personId?: string): Promise<string> => {
      const r = await call(d, "chat.start", { kind: "chat", agentIds, ...(personId ? { personId } : {}), idempotencyKey: key() });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data.thread.threadId as string;
    };
    const send = (threadId: string, body: string, agentId: string) =>
      call(d, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }], idempotencyKey: key() });
    const empty = await start([], joined.data!.personId);
    const withDesk = await start([desk]);
    const withKeeper = await start([keeper]);

    // before it is removed, her own agent is not there for this person
    const unseen = await send(empty, "@Diary hello", diary);
    assert.equal(unseen.status, 404, JSON.stringify(unseen.data));

    assert.equal((await call(d, "agents.delete", { agentId: desk, idempotencyKey: key() })).status, 200);
    const gone = await as(ruby, "agents.delete", { agentId: diary, idempotencyKey: key() });
    assert.equal(gone.status, 200, JSON.stringify(gone.error));

    for (const threadId of [empty, withDesk]) {
      const posted = await send(threadId, "@Desk hello", desk);
      assert.equal(posted.status, 200, JSON.stringify(posted.data));
      assert.equal(posted.data.message.body, "@Desk hello");
    }
    const read = await call(d, "threads.get", { threadId: empty });
    assert.ok(!read.data.thread.agents.some((a: { agentId: string }) => a.agentId === desk), "it is not brought in");

    // an ordinary member who removed her own agent is the same: the words go
    const own = await as(ruby, "chat.post", { threadId: empty, body: "@Diary hello", mentions: [{ kind: "agent", id: diary }], idempotencyKey: key() });
    assert.equal(own.status, 200, JSON.stringify(own.error));

    // to the owner her removed agent, like an id nobody ever made, answer exactly as before
    for (const id of [diary, "agt_00000000000000000000000000000000"]) {
      const refused = await send(empty, "@Diary hello", id);
      assert.equal(refused.status, 404, JSON.stringify(refused.data));
      assert.equal(refused.data.code, unseen.data.code);
      assert.equal(refused.data.message, unseen.data.message);
      assert.equal(refused.data.details?.reason, undefined);
    }
    // asking for it by itself says nothing about Trash, to its person or anybody else
    const got = await call(d, "agents.get", { agentId: desk });
    assert.equal(got.status, 404);
    assert.equal(got.data.details?.reason, undefined);
    // and it cannot be brought into a new chat
    assert.equal((await call(d, "chat.start", { kind: "chat", agentIds: [desk], idempotencyKey: key() })).status, 404);

    // a living agent answers, after everything above was delivered: the removed one never had a turn
    assert.equal((await send(withKeeper, "@Keeper are you there?", keeper)).status, 200);
    await waitFor(() => lastAgentReply(d, withKeeper, 0), 40_000, () => hostLog(d));
    await d.hooks!.pump();
    assert.deepEqual(turns.filter((t) => t !== keeper), []);
  } finally {
    await d.stop();
  }
});
