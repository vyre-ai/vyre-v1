// Words from a closed channel that reach an agent through work: the nightly tidying, an automation and an agent working inside the closed channel itself. None of it brings them into an open channel.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { bodies, channels, chat, key, NOT_OPEN, REPEAT, turn, turnInChannel, world } from "./support/words-world.ts";
import type { Call, World } from "./support/words-world.ts";
import { setUpkeepModel } from "../modules/memory/impl.ts";

const post = (open: string, body: string): Call => ["chat_post", { threadId: open, body, ...key() }];
/** Refused, or it waits for a yes, which a chat that never asks refuses. */
const REFUSED = /not_open_to_everyone|permission\.never_ask/;
const seenByNoah = async (w: World, open: string): Promise<string> => (await bodies(w, w.noah.token, open)).join("\n");
const remember = (text: string): Call => ["memory_remember", { layer: "person", kind: "decision", text }];
const factIn = (said: string): string => /fct_[A-Za-z0-9]+/.exec(said)?.[0] ?? assert.fail(`no fact in: ${said}`);
const profile = async (w: World, token: string, threadId: string): Promise<string> =>
  JSON.stringify(await ok(w.d, token, "memory.profile.context", { threadId }));

test("what the nightly tidying writes from words of a closed channel is not posted in an open one", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open, read } = await channels(w);
    const text = "Price talk is on Monday and the walk away limit is 355k";
    const free = factIn(await turn(w, await chat(w), remember("The price talk is on Monday")));
    const secret = factIn(await turn(w, await chat(w), read, remember("Walk away limit is 355k")));
    await turn(w, await chat(w), read, remember("Walk away means leaving the room"));
    let tidied = false;
    setUpkeepModel(async ({ facts }) => {
      const has = (id: string): boolean => facts.some((f) => f.id === id);
      assert.ok(!(has(free) && has(secret)), "an open memory is not shown beside a closed one");
      tidied ||= has(secret);
      // the model does not say what it used
      return {
        actions: has(secret) ? [{ type: "create", text }, ...facts.map(({ id }) => ({ type: "delete" as const, id }))] : [],
        usage: { inTokens: 1, outTokens: 1 },
      };
    });
    try {
      await ok(w.d, w.owner.token, "memory.maintain", {});
    } finally {
      setUpkeepModel(null);
    }
    assert.ok(tidied, "the closed memory was tidied");
    const search: Call = ["memory_search", { q: "walk away limit" }];
    assert.match(await turn(w, await chat(w), search), /Price talk is on Monday and/, "the owner's agent finds the new memory");
    assert.match(await turn(w, await chat(w), search, post(open, text)), NOT_OPEN);
    assert.doesNotMatch(await seenByNoah(w, open), /355k/);
  }),
);

test("an automation's AI step is not given words from a closed channel, so the next step can not post them", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open, read } = await channels(w);
    const own = (kind: string, text: string): Call => ["memory_remember", { layer: "person", agentId: w.agent, kind, text }];
    await turn(w, await chat(w), own("decision", "Reports go out on Friday"));
    await turn(w, await chat(w), read, own("decision", "Walk away limit is 356k"));
    // the same words in the memory of the agent itself: the owner puts them there
    const factId = factIn(await turn(w, await chat(w), read, remember("Walk away limit is 357k")));
    await ok(w.d, w.owner.token, "memory.promote", { factId, toLayer: "agent", agentId: w.agent });
    const listed = JSON.stringify(await ok(w.d, w.owner.token, "memory.facts.list", { agentId: w.agent }));
    for (const said of [/on Friday/, /356k/, /357k/]) assert.match(listed, said, "the owner's list for this agent");
    const { automation } = await ok(w.d, w.owner.token, "automations.create", {
      name: "Week",
      definition: {
        triggers: [{ key: "manual" }],
        nodes: [
          { id: "a", key: "ai", input: { prompt: REPEAT }, ai: { agentId: w.agent }, next: ["p"] },
          { id: "p", key: "post_message", input: { threadId: open, text: "{{ steps.a.out.text }}" } },
        ],
        start: ["a"],
      },
    });
    const automationId = automation.id ?? automation.automationId;
    await ok(w.d, w.owner.token, "automations.set_enabled", { automationId, enabled: true });
    const { runId } = await ok(w.d, w.owner.token, "automations.run", { automationId });
    await pumped(w.d, "the end of the run", async () => {
      const { run } = await ok(w.d, w.owner.token, "runs.get", { runId });
      assert.ok(!["failed", "canceled", "waiting"].includes(run.status), JSON.stringify(run));
      return run.status === "succeeded" ? true : null;
    });
    const seen = await seenByNoah(w, open);
    assert.match(seen, /on Friday/, "an open memory is given to the step");
    assert.doesNotMatch(seen, /35[67]k/);
  }),
);

test("an agent at work inside a closed channel, with only its owner there, takes nothing out of it", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open, shut } = await channels(w);
    await ok(w.d, w.owner.token, "threads.set_mode", { threadId: shut, mode: "never" });
    await turn(w, await chat(w), remember("Walk away means leaving politely"), post(open, "Leaving politely is fine"));
    assert.match(await turnInChannel(w, shut, remember("Walk away limit is 361k")), /fct_/, "it may remember for its owner");
    assert.match(await turnInChannel(w, shut, post(open, "Walk away at 361k")), REFUSED, "posted from the channel itself");
    const fresh = await chat(w);
    assert.doesNotMatch(await profile(w, w.owner.token, fresh), /361k/, "a new chat is not given it");
    const search: Call = ["memory_search", { q: "walk away limit" }];
    assert.match(await turn(w, fresh, search), /361k/, "its owner still finds it");
    assert.match(await turn(w, await chat(w), search, post(open, "Walk away at 361k")), REFUSED, "looked up in another chat");
    const seen = await seenByNoah(w, open);
    assert.match(seen, /Leaving politely/, "a chat of the owner alone with the agent stays free");
    assert.doesNotMatch(seen, /361k/);
  }),
);
