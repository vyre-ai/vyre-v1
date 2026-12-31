// An agent reads only a part of a private goal, its number or its checks, on a real server: it can not repeat that where somebody reads it who may not open the goal. The same holds as after reading the whole goal.
import assert from "node:assert/strict";
import test from "node:test";
import { bodies, chat, key, turn, world } from "./carried-words-kit.ts";
import type { Call } from "./carried-words-kit.ts";
import { goals } from "./goal-rename-kit.ts";
import { pumped } from "./support/model-space.ts";
import { as } from "./support/people.ts";

test("the number of a private goal stays with the people who may open it", { timeout: 600_000 }, () => world(async (w) => {
  const { call, make } = goals(w);
  const finish = { kind: "number", line: "900000", target: 900000, direction: "up", unit: "usd", source: { kind: "manual" } };
  const closed = await make({ start: true, finish });
  await call("goals.number.set", { goalId: closed.id, value: 310777 });
  assert.equal((await as(w.d, w.noah.token)("goals.get", { goalId: closed.id })).status, 404, "the premise: Noah can not open it");
  const shared = await make({ helpers: [{ kind: "person", id: w.noah.id }], start: true });
  const number: Call = ["goals_progress_read", { goalId: closed.id }];
  const noahReads = async (words: string): Promise<boolean> => (await bodies(w, w.noah.token, shared.threadId)).some((b) => b.includes(words));

  // the premise: the agent really gets the number, and can write to Noah when it read nothing
  assert.match(await turn(w, await chat(w), number), /310777/);
  const free = await turn(w, await chat(w), ["chat_post", { threadId: shared.threadId, body: "nothing read", ...key() }]);
  assert.ok(await noahReads("nothing read"), free.slice(0, 400));

  const told = await turn(w, await chat(w), number, ["chat_post", { threadId: shared.threadId, body: "it stands at 310777", ...key() }]);
  assert.equal(await noahReads("it stands at 310777"), false, "told in a message");
  assert.match(told, /permission\.never_ask|not_open_to_everyone/);

  const checkin = await turn(w, await chat(w), number, ["goals_checkin_post", { goalId: shared.id, summary: "the other is at 310777" }]);
  assert.equal(await noahReads("the other is at 310777"), false, "told in the check-in of another goal");
  assert.match(checkin, /permission\.never_ask|not_open_to_everyone/);

  // its folder is named after the goal
  const named = await turn(w, await chat(w), ["goals_folder", { goalId: closed.id }], ["chat_post", { threadId: shared.threadId, body: "the folder says", ...key() }]);
  assert.equal(await noahReads("the folder says"), false, "asked for the folder");
  assert.match(named, /permission\.never_ask|not_open_to_everyone/);

  // a refusal is never noted, so it may not tell the number
  const refused = await turn(w, await chat(w), ["goals_complete", { goalId: closed.id, retro: { summary: "s", worked: ["a"], didNot: ["b"] } }]);
  assert.match(refused, /goal is not over/, "the premise: finishing it is refused");
  assert.doesNotMatch(refused, /310777|900000/);

  // a goal that was not started and whose chat was erased for good hangs on nothing
  const lost = await make({ finish });
  await call("threads.erase", { threadId: lost.threadId });
  await pumped(w.d, "the goal lets go of its chat", async () => ((await call("goals.get", { goalId: lost.id })).goal.threadId === undefined ? true : null));
  const gone = await turn(w, await chat(w), ["goals_progress_read", { goalId: lost.id }], ["chat_post", { threadId: shared.threadId, body: "the lost one says", ...key() }]);
  assert.equal(await noahReads("the lost one says"), false, "a goal without a chat");
  assert.match(gone, /permission\.never_ask|not_open_to_everyone/);

  // a goal that was not started
  const draft = await make({ finish });
  const early = await turn(w, await chat(w), ["goals_progress_read", { goalId: draft.id }], ["chat_post", { threadId: shared.threadId, body: "the draft says", ...key() }]);
  assert.equal(await noahReads("the draft says"), false, "a goal that was not started");
  assert.match(early, /permission\.never_ask|not_open_to_everyone/);
}));
