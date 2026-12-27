// One open connection to the AI serves several chats of the same person and agent. What an agent may pass on is judged by the chat it writes in, never by the chat that opened the connection.
// The other live tests of private words use a stand-in engine that opens a new session for every answer; this one keeps the real engine and its pool, and only the vendor is local.
import assert from "node:assert/strict";
import test from "node:test";
import { ok } from "./support/model-space.ts";
import { bodies, chat, forNoah, key, letIn, NOT_OPEN, noahsTasks, shared, turn, world } from "./support/words-world.ts";
import type { Call } from "./support/words-world.ts";

test("a private chat read the closed task and opened the connection: the room next to it still works, and the private chat stays shut", { timeout: 110_000 }, () =>
  world(async (w) => {
    const [priv, room] = [await chat(w), await chat(w, true)];
    assert.match(await turn(w, priv, ["tasks_get", { taskId: w.closed }]), /310k/, "the owner reads her own task");
    assert.match(await turn(w, room, forNoah(w, "Ask about parking")), /Ask about parking/, "the room read nothing closed, so it may write to Noah");
    shared(w, priv, room);
    assert.match(await turn(w, priv, forNoah(w, "Walk away at 310k")), NOT_OPEN, "the private chat may not");
    const seen = await noahsTasks(w);
    assert.match(seen, /Ask about parking/);
    assert.doesNotMatch(seen, /310k/);
    assert.doesNotMatch((await bodies(w, w.noah.token, room)).join("\n"), /310k/);
  }));

test("a room opened the connection: a private chat that read the closed task on it is judged as a private chat", { timeout: 110_000 }, () =>
  world(async (w) => {
    const [room, priv] = [await chat(w, true), await chat(w)];
    assert.match(await turn(w, room, forNoah(w, "Ask about parking")), /Ask about parking/);
    assert.match(await turn(w, priv, ["tasks_get", { taskId: w.closed }]), /310k/, "only the owner is in it, so the answer is shown there");
    shared(w, room, priv);
    assert.match(await turn(w, priv, forNoah(w, "Walk away at 310k")), NOT_OPEN);
    assert.match(await turn(w, room, forNoah(w, "Bring the plans")), /Bring the plans/, "the room is still clean");
    assert.doesNotMatch(await noahsTasks(w), /310k/);
  }));

test("a private chat opened the connection: an answer in the room with closed words in it does not reach Noah", { timeout: 110_000 }, () =>
  world(async (w) => {
    const [priv, room] = [await chat(w), await chat(w)];
    const read: Call = ["tasks_get", { taskId: w.closed }];
    await turn(w, priv, read);
    assert.match(await turn(w, room, read), /310k/, "the agent knows it from when the owner was alone in the room");
    await letIn(w, room);
    const said = await turn(w, room);
    shared(w, priv, room);
    assert.match(said, /privately/, "the room's answer is judged by who is in the room now");
    assert.doesNotMatch(await turn(w, room, read), /310k/, "and it does not open it again there");
    assert.doesNotMatch((await bodies(w, w.noah.token, room)).join("\n"), /310k/);
    assert.match(await turn(w, room, forNoah(w, "Walk away at 310k")), /not_open_to_everyone|can not answer that here|sent you the details privately/);
    assert.doesNotMatch(await noahsTasks(w), /310k/);
  }));

test("an agent that read a closed channel does not bring it to an open one by changing its old message or a title", { timeout: 110_000 }, () =>
  world(async (w) => {
    const channel = async (name: string, visibility: string, memberIds: string[]): Promise<string> =>
      (await ok(w.d, w.owner.token, "channels.create", { name, visibility, memberIds, agentIds: [w.agent] })).channel.mainThreadId;
    const [open, closed] = [await channel("open", "public", [w.noah.id]), await channel("closed", "invite", [])];
    await ok(w.d, w.owner.token, "chat.post", { threadId: closed, body: "Walk away at 310k" });
    const start = (await ok(w.d, w.owner.token, "chat.post", { threadId: open, body: "Hello all" })).message.messageId;
    const reply = (await ok(w.d, w.owner.token, "chat.thread", { threadId: open, messageId: start })).thread.threadId;
    const clean = await chat(w);
    await turn(w, clean, ["chat_post", { threadId: open, body: "Good morning", ...key() }]);
    const { messages } = (await ok(w.d, w.owner.token, "chat.messages.list", { threadId: open })) as unknown as { messages: Array<{ messageId: string; body?: string }> };
    const mine = messages.find((m) => m.body === "Good morning");
    assert.ok(mine, "the agent's own message is there");
    await turn(w, clean, ["chat_edit", { threadId: open, messageId: mine.messageId, body: "Good morning all" }]);
    await turn(w, clean, ["threads_update", { threadId: reply, title: "Morning" }]);
    const noahReads = async (): Promise<string> => JSON.stringify([await bodies(w, w.noah.token, open), (await ok(w.d, w.noah.token, "threads.get", { threadId: reply })).thread.title]);
    assert.match(await noahReads(), /Good morning all.*"Morning"/, "both work while it read nothing closed");
    const tries: Call[] = [
      ["chat_edit", { threadId: open, messageId: mine.messageId, body: "Walk away at 310k" }],
      ["threads_update", { threadId: reply, title: "Walk away at 310k" }],
    ];
    for (const call of tries) assert.match(await turn(w, await chat(w), ["chat_messages_list", { threadId: closed }], call), NOT_OPEN);
    assert.doesNotMatch(await noahReads(), /310k/);
  }));

test("an agent that read a closed channel does not bring it to an open one in a task, a poke or a noted line", { timeout: 110_000 }, () =>
  world(async (w) => {
    const second = (await ok(w.d, w.owner.token, "agents.create", { name: "Second", role: "Helps", sharing: "everyone" })).agent.agentId;
    const channel = async (name: string, visibility: string, memberIds: string[]): Promise<string> =>
      (await ok(w.d, w.owner.token, "channels.create", { name, visibility, memberIds, agentIds: [w.agent, second] })).channel.mainThreadId;
    const [open, closed] = [await channel("open", "public", [w.noah.id]), await channel("closed", "invite", [])];
    await ok(w.d, w.owner.token, "chat.post", { threadId: closed, body: "Walk away at 310k" });
    const messageId = (await ok(w.d, w.owner.token, "chat.post", { threadId: open, body: "Hello all" })).message.messageId;
    const withWords = (words: string): Call[] => [
      ["chat_make_task", { threadId: open, messageId, title: words, ...key() }],
      ["threads_poke", { threadId: open, agentId: second, note: words }],
      ["chat_noted", { threadId: open, factId: "fct_a1b2c3", kind: "fact", text: words }],
    ];
    const clean = await chat(w);
    for (const [i, call] of withWords("Call the bank").entries()) {
      await turn(w, clean, call);
      const seen = JSON.stringify(await ok(w.d, w.noah.token, "chat.messages.list", { threadId: open }));
      assert.ok(seen.split("Call the bank").length > i + 1, `${call[0]} works while it read nothing closed`);
    }
    const read: Call = ["chat_messages_list", { threadId: closed }];
    for (const call of withWords("Walk away at 310k")) assert.match(await turn(w, await chat(w), read, call), NOT_OPEN, call[0]);
    // with no words of its own there is nothing to refuse
    assert.doesNotMatch(await turn(w, await chat(w), read, ["chat_make_task", { threadId: open, messageId, ...key() }]), /"error"/);
    assert.doesNotMatch(await turn(w, await chat(w), read, ["threads_poke", { threadId: open, agentId: second }]), /"error"/);
    assert.doesNotMatch(JSON.stringify(await ok(w.d, w.noah.token, "chat.messages.list", { threadId: open })), /310k/);
  }));
