// The missing key card against a real server: the person asked gives the key in the chat, a colleague in the same chat gets no box and no button, and the value is in no message, page or log.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, hostLog, makeAgent, ok, scriptedModel, seededDir, startChat, stop, waitFor } from "./support/eco-live.ts";
import { as, join } from "./support/people.ts";
import { screen } from "./support/room-screen.ts";
import { UNKNOWN } from "../ui/src/v2/room/unseen.ts";
import { textOf } from "../ui/src/v2/room/vnode.ts";

const SECRET = "fth_live_FAKEsecretVALUE0123456789abcdef"; // secret-scan: fake
test("a missing key is given on the card by the person asked, and by nobody else in the chat", async () => {
  let said: unknown = "the agent never ran";
  const model = scriptedModel(async function* (input, run) {
    if (/set up fathom/.test(input.trigger?.body ?? "")) {
      yield* run("tool_search", { query: "vault request key" });
      said = yield* run("vault_request", { name: "Fathom", fields: ["api_key"], reason: "To read your meetings.", idempotencyKey: "ask-fathom" });
      yield { type: "text", text: "I asked for the Fathom key." };
    } else yield { type: "text", text: "Carrying on." };
  });
  const d = await boot(seededDir(), model, { vault: undefined });
  try {
    await connect(d);
    const agent = await makeAgent(d, "Ops");
    const thread = await startChat(d, agent, "k1");
    const mia = await join(d, as(d, d.token), "Member", "mia", "Mia");
    await ok(d, "threads.members.add", { threadId: thread, personId: mia.id, idempotencyKey: "k1-mia" });
    // the other admin is asked for the key too, and may only be asked what was read in a chat they are in
    await ok(d, "threads.members.add", { threadId: thread, personId: "usr_adam", idempotencyKey: "k1-adam" });
    await ok(d, "chat.post", { threadId: thread, body: "set up fathom", mentions: [{ kind: "agent", id: agent }], idempotencyKey: "k1-post" });
    const read = async () => ((await ok(d, "chat.messages.list", { threadId: thread })).messages as { body?: string; blocks: { type: string }[] }[]);
    const until = <T>(what: () => Promise<T | null> | T | null) => waitFor(async () => (await d.hooks?.pump?.(), what()), 40_000, () => JSON.stringify(said) + hostLog(d));
    await until(async () => ((await read()).some((m) => m.blocks.some((b) => b.type === "vault_request")) ? true : null));
    const owner = (d.db!.all("SELECT ownerId FROM agents_agent WHERE id = ?", agent)[0] as { ownerId: string }).ownerId;

    const mine = await screen(d, d.token, owner, thread);
    await until(() => (mine.inCard("input").length === 1 ? true : null));
    assert.equal(mine.cards().length, 1, "one card, and no Allow or Deny beside it");
    assert.match(textOf(mine.cards()[0]!), /needs the Fathom key.*To read your meetings\./s);

    const hers = await screen(d, mia.token, mia.id, thread);
    await until(() => (/Needs a key: Fathom/.test(hers.text()) ? true : null));
    assert.deepEqual([hers.inCard("input").length, hers.inCard("button").length], [0, 0], "a colleague has nothing to press");

    mine.room.input(`secret:${mine.inCard("input")[0]!.data!["secret"]!}`, SECRET);
    const save = mine.inCard("button").find((b) => textOf(b) === "Save")!;
    await mine.room.act(save.act!, save.data as Record<string, string>);
    await until(() => (/Key added: Fathom/.test(mine.text()) ? true : null));
    assert.equal(mine.cards().length, 0);
    await until(async () => ((await read()).some((m) => /Carrying on/.test(m.body ?? "")) ? true : null));

    // the agent used two tools on the way: its steps are in the messages, and nobody reads them as something the chat cannot show
    assert.ok((await read()).some((m) => m.blocks.some((b) => b.type === "tool_call")), "the agent's steps are in the chat's messages");
    for (const s of [mine, hers]) assert.equal(s.text().includes(UNKNOWN), false, "nothing in this chat is unknown");

    const kept = JSON.stringify([await read(), mine.room.tree(), mine.data.log, hers.room.tree()]) + hostLog(d);
    assert.equal(kept.includes(SECRET), false, "the value is in no message, page or log");
  } finally {
    await stop(d);
  }
});
