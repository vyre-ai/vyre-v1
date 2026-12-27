// Words from a closed channel that memory keeps reach a new chat in more ways than a search: the profile, the memory map and the exact words of an earlier chat. None of them brings the words into an
// open channel. What every chat or AI step is given by itself leaves them out; what an agent looks up, or is handed for a question, is known to come from there, also after the nightly tidying.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { bodies, channels, chat, key, letIn, NOT_OPEN, turn, world } from "./support/words-world.ts";
import type { Call, World } from "./support/words-world.ts";

const post = (open: string, body: string): Call => ["chat_post", { threadId: open, body, ...key() }];
/** Refused, or it waits for a yes, which a chat that never asks refuses. */
const REFUSED = /not_open_to_everyone|permission\.never_ask/;
const seenByNoah = async (w: World, open: string): Promise<string> => (await bodies(w, w.noah.token, open)).join("\n");
const remember = (text: string): Call => ["memory_remember", { layer: "person", kind: "decision", text }];
const factIn = (said: string): string => /fct_[A-Za-z0-9]+/.exec(said)?.[0] ?? assert.fail(`no fact in: ${said}`);
const profile = async (w: World, token: string, threadId: string): Promise<string> =>
  JSON.stringify(await ok(w.d, token, "memory.profile.context", { threadId }));

test("the profile a chat is given leaves out words from a closed channel, and looking them up is known", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open, read } = await channels(w);
    await turn(w, await chat(w), remember("Walk away means leaving politely"));
    await turn(w, await chat(w), read, remember("Walk away limit is 351k"));
    const fresh = await chat(w);
    const given = await profile(w, w.owner.token, fresh);
    assert.match(given, /leaving politely/, "a line made from nothing closed is given");
    assert.doesNotMatch(given, /351k/);
    assert.match(JSON.stringify(await ok(w.d, w.owner.token, "memory.profile.get", {})), /351k/, "the owner still sees it on their own page");
    const looked = await turn(w, fresh, ["memory_profile", {}], post(open, "Walk away limit is 351k"));
    assert.match(looked, NOT_OPEN);
    assert.doesNotMatch(await seenByNoah(w, open), /351k/);
  }),
);

test("an agent does not put words from a closed channel on a public profile by correcting a line there", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open, read } = await channels(w);
    const line = async (): Promise<string> =>
      factIn(JSON.stringify(await ok(w.d, w.owner.token, "memory.profile.add", { text: "Walk away limit is a secret", to: "public" })));
    const theirs = async (): Promise<string> =>
      JSON.stringify((await as(w.d, w.noah.token)("memory.profile.get", { personId: w.owner.id } as never)).data);
    const correct = (factId: string, text: string): Call => ["memory_fact_correct", { factId, text }];
    const factId = await line();
    await turn(w, await chat(w), correct(factId, "Walk away limit is private"));
    assert.match(await theirs(), /limit is private/, "a correction made from nothing closed stays public");
    const second = await line();
    await turn(w, await chat(w), read, correct(second, "Walk away limit is 352k"));
    assert.match(JSON.stringify(await ok(w.d, w.owner.token, "memory.profile.get", {})), /352k/, "the owner has the correction");
    assert.doesNotMatch((await theirs()) + (await profile(w, w.noah.token, open)), /352k/);
  }),
);

test("the memory map leaves out words from a closed channel", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { read } = await channels(w);
    for (const [text, ...before] of [["Walk away limit is 353k", read], ["Walk away means leaving politely"]] as Array<[string, ...Call[]]>) {
      const factId = factIn(await turn(w, await chat(w), ...before, remember(text)));
      await ok(w.d, w.owner.token, "memory.promote", { factId, toLayer: "agent", agentId: w.agent });
    }
    await ok(w.d, w.owner.token, "memory.maintain", { agentId: w.agent, rulesOnly: true });
    const map = JSON.stringify(await ok(w.d, w.owner.token, "memory.map.get", { agentId: w.agent }));
    assert.match(map, /leaving politely/);
    assert.doesNotMatch(map, /353k/);
  }),
);

test("the exact words of an earlier private chat are not posted in an open channel", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open, read } = await channels(w);
    await turn(w, await chat(w), read);
    const quote: Call = ["memory_quote", { q: "walk away 310k" }];
    assert.match(await turn(w, await chat(w), quote, post(open, "Walk away at 310k")), NOT_OPEN, "looked up by the agent");
    // the same words in a room: the agent said them while the owner was alone in it, and then Noah comes in
    const room = await chat(w);
    await turn(w, room, read);
    const fromRoom: Call = ["memory_quote", { q: "walk away 310k", threadId: room }];
    assert.match(await turn(w, await chat(w), fromRoom), /Walk away at 310k/, "the owner's agent finds it while the owner is alone in the room");
    assert.match(await turn(w, await chat(w), fromRoom, post(open, "Walk away at 310k")), NOT_OPEN, "from a room");
    await letIn(w, room);
    assert.doesNotMatch(await turn(w, await chat(w), fromRoom), /310k/, "with Noah in it, what was said before Noah came is not found any more");
    // handed over by Vyre, because the person asks what was said
    await ok(w.d, w.owner.token, "chat.post", { threadId: await chat(w), body: "Walk away limit for the Miller house is 354k" });
    const asks = await chat(w);
    const id = `9${Date.now()}`;
    w.orders.set(id, [post(open, "The Miller house limit is 354k")]);
    await ok(w.d, w.owner.token, "chat.post", { threadId: asks, body: `What did I say about the walk away limit for the Miller house? Order ${id} please`, mentions: [{ kind: "agent", id: w.agent }] });
    const said = await pumped(w.d, "the answer about the Miller house", async () =>
      (await bodies(w, w.owner.token, asks)).find((b) => /TOOL RESULT|privately/.test(b)) ?? null);
    assert.match(said, NOT_OPEN, "handed over by Vyre");
    assert.doesNotMatch(await seenByNoah(w, open), /31[0]k|354k/);
  }),
);

test("the written record of a room is known to hold what the agent read there before Noah came", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open, read } = await channels(w);
    const plain = await chat(w, true);
    await turn(w, plain, remember("Walk away means leaving politely"));
    const said = await turn(w, await chat(w), ["transcript_read", { threadId: plain }], post(open, "Leaving politely is fine"));
    assert.doesNotMatch(said, NOT_OPEN, "a record with nothing closed in it holds nothing back");
    const room = await chat(w);
    await turn(w, room, read);
    const looks: Call[] = [
      ["transcript_search", { q: "walk away 310k", threadId: room }],
      ["transcript_search", { q: "walk away 310k" }],
      ["transcript_read", { threadId: room }],
    ];
    for (const look of looks) {
      assert.match(await turn(w, await chat(w), look), /310k/, `${look[0]} finds it for the owner`);
      assert.match(await turn(w, await chat(w), look, post(open, "Walk away at 310k")), NOT_OPEN, look[0]);
    }
    await letIn(w, room);
    for (const look of [looks[0]!, looks[2]!]) assert.doesNotMatch(await turn(w, await chat(w), look), /310k/, `${look[0]}, once Noah is in the room`);
    const seen = await seenByNoah(w, open);
    assert.match(seen, /Leaving politely/);
    assert.doesNotMatch(seen, /310k/);
  }),
);
