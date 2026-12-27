// What an agent read in a closed channel does not reach somebody who may not open it by way of memory: not when it is saved, not when it is moved to more people, and not from a new chat that finds
// it in memory. The real engine and the real doors run here; only the AI vendor is local.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { channels, chat, key, letIn, NOT_OPEN, order, turn, world } from "./support/words-world.ts";
import type { Call, World } from "./support/words-world.ts";

/** All that a person can find in memory. */
async function finds(w: World, token: string, title = "Limit"): Promise<string> {
  const asked: Array<[string, Record<string, unknown>]> = [
    ["memory.facts.list", { layer: "space" }],
    ["memory.facts.list", { layer: "agent", agentId: w.agent }],
    ["memory.facts.list", { layer: "person" }],
    ["memory.search", { q: "walk away limit", agentId: w.agent }],
    ["memory.page.get", { title }],
    ["memory.learned", {}],
  ];
  return JSON.stringify(
    await Promise.all(asked.map(async ([cap, input]) => (await as(w.d, token)(cap, input as never)).data)),
  );
}
/** The call waits for a person. A yes to it does not show words from a place the others may not open, so the yes is refused too; what is said back. */
async function yesTo(w: World, threadId: string, call: Call): Promise<string> {
  await order(w, threadId, call);
  const taskId = await pumped(w.d, `the question about ${call[0]}`, async () => {
    const { holds } = (await ok(w.d, w.owner.token, "gate.holds.list", { states: ["held"] })) as unknown as {
      holds: Array<{ taskId: string }>;
    };
    return holds[0]?.taskId ?? null;
  });
  const said = JSON.stringify((await as(w.d, w.owner.token)("tasks.act", { taskId, action: "approve" })).data);
  await ok(w.d, w.owner.token, "tasks.act", { taskId, action: "reject", note: "Leave it" });
  return said;
}
const idIn = (said: string, re: RegExp): string => re.exec(said)?.[0] ?? assert.fail(`no id in: ${said}`);
const remember = (layer: string, agentId: string, text: string): Call => [
  "memory_remember",
  { layer, ...(layer === "agent" ? { agentId } : {}), kind: "decision", text },
];
/** After a closed channel these are refused, or wait for a yes, which a chat that never asks refuses. An agent that read nothing closed may do them in the same kind of chat. */
const REFUSED = /not_open_to_everyone|permission\.never_ask/;
// memory.page.put
const page = (layer: string, title: string, notes: string): Call => [
  "memory_write_page",
  { layer, kind: "topic", title, notes },
];

test(
  "what an agent saves for everybody after reading a closed channel stays with the person who asked",
  { timeout: 200_000 },
  () =>
    world(async (w) => {
      const { read } = await channels(w);
      const room = await chat(w, true);
      await turn(w, room, remember("space", w.agent, "Walk away limit is a joke here"));
      assert.match(
        await finds(w, w.noah.token),
        /a joke here/,
        "an agent that read nothing closed saves for everybody",
      );
      for (const [i, layer] of ["agent", "space"].entries()) {
        const words = `Walk away limit is 32${i}k`;
        const joined = await chat(w);
        assert.match(await turn(w, joined, read), /310k/, "the agent knows it from when the owner was alone in the chat");
        await letIn(w, joined);
        await turn(w, joined, remember(layer, w.agent, words));
        assert.doesNotMatch(await finds(w, w.noah.token), new RegExp(`32${i}k`), `${layer} memory`);
        assert.match(
          await finds(w, w.owner.token),
          new RegExp(`32${i}k`),
          `the owner has it, asked for ${layer} memory`,
        );
      }
      await turn(w, await chat(w), page("space", "Parking", "Behind the house"));
      assert.match(await finds(w, w.noah.token, "Parking"), /Behind the house/, "a page made from nothing closed");
      assert.match(await turn(w, await chat(w), read, page("space", "Limit", "Walk away at 330k")), REFUSED);
      assert.match(await turn(w, await chat(w), read, page("space", "Parking", "Walk away at 330k")), REFUSED);
      assert.doesNotMatch((await finds(w, w.noah.token)) + (await finds(w, w.noah.token, "Parking")), /330k/);
    }),
);

test(
  "memory made from a closed channel is not moved to more people by an agent, and a person may move it",
  { timeout: 200_000 },
  () =>
    world(async (w) => {
      const { read } = await channels(w);
      // a chat that never asks refuses every move, so these are tried where the agent may decide
      const auto = async (): Promise<string> => {
        const threadId = await chat(w);
        await ok(w.d, w.owner.token, "threads.set_mode", { threadId, mode: "auto" });
        return threadId;
      };
      const saved = await turn(w, await chat(w), read, remember("person", w.agent, "Walk away limit is 341k"));
      const fact = idIn(saved, /fct_[A-Za-z0-9]+/);
      const own = idIn(
        await turn(w, await chat(w), read, page("person", "Limit", "Walk away at 342k")),
        /pg_[A-Za-z0-9]+/,
      );
      // a new chat has read nothing itself: what the words were made from is known from memory
      assert.match(await yesTo(w, await auto(), ["memory_promote", { factId: fact, toLayer: "space" }]), NOT_OPEN);
      assert.match(
        await yesTo(w, await auto(), ["memory_page_set_visibility", { pageId: own, layer: "space" }]),
        NOT_OPEN,
      );
      assert.doesNotMatch(await finds(w, w.noah.token), /34[12]k/);
      await ok(w.d, w.owner.token, "memory.promote", { factId: fact, toLayer: "space" });
      assert.match(await finds(w, w.noah.token), /341k/, "the owner knows what they show");
    }),
);

test("an agent that read a closed channel does not change what everybody remembers", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { read } = await channels(w);
    const made = await ok(w.d, w.owner.token, "memory.remember", {
      layer: "space",
      kind: "decision",
      text: "Walk away limit is not set",
    });
    const { factId } = (made as unknown as { fact: { factId: string } }).fact;
    const correct = (text: string): Call => ["memory_fact_correct", { factId, text }];
    assert.match(await turn(w, await chat(w), read, correct("Walk away limit is 344k")), REFUSED);
    assert.doesNotMatch(await finds(w, w.noah.token), /344k/);
    await turn(w, await chat(w), correct("Walk away limit comes on Monday"));
    assert.match(await finds(w, w.noah.token), /on Monday/, "an agent that read nothing closed may");
  }),
);

test("a new chat that finds the words in memory does not post them in an open channel", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open, read } = await channels(w);
    await turn(w, await chat(w), read, remember("person", w.agent, "Walk away limit is 343k"));
    const post = (body: string): Call => ["chat_post", { threadId: open, body, ...key() }];
    const search: Call = ["memory_search", { q: "walk away limit" }];
    assert.match(await turn(w, await chat(w), search, post("Walk away limit is 343k")), NOT_OPEN);
    await turn(w, await chat(w), post("Good morning"));
    const seen = JSON.stringify(await ok(w.d, w.noah.token, "chat.messages.list", { threadId: open }));
    assert.match(seen, /Good morning/, "a chat that found nothing may post");
    assert.doesNotMatch(seen, /343k/);
  }),
);
