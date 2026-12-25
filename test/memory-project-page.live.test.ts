// An agent that opened a page of a project answers in front of everybody who may open that project. Where one reader may not, and where the page was made from closed words, the answer is still held.
// The real engine and the real doors run here; only the AI vendor is local.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok } from "./support/model-space.ts";
import { bodies, channels, chat, key, turn, turnInChannel, world } from "./support/words-world.ts";
import type { Call, World } from "./support/words-world.ts";

const HELD = /not_open_to_everyone|permission\.never_ask/;
const PRIVATELY = /sent you the details privately|can not answer that here/;
const open = (pageId: string): Call => ["memory_open_page", { pageId }];
const write = (pageId: string, notes: string): Call => ["memory_write_page", { pageId, notes }];
const post = (threadId: string, body: string): Call => ["chat_post", { threadId, body, ...key() }];

/** A project with the agent in it and one page; a shut one is closed to Noah. */
async function project(w: World, title: string, notes: string, shut: boolean): Promise<{ projectId: string; pageId: string }> {
  const { projectId, recordId } = (await ok(w.d, w.owner.token, "projects.create", { type: "project", title })) as unknown as { projectId: string; recordId: string };
  if (shut) await ok(w.d, w.owner.token, "access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" });
  await ok(w.d, w.owner.token, "projects.members.set", { projectId, principal: w.agent, role: "lead" });
  const { page } = (await ok(w.d, w.owner.token, "memory.page.put", { layer: "project", projectId, kind: "topic", title: "House rules", notes })) as unknown as { page: { pageId: string } };
  assert.equal((await as(w.d, w.noah.token)("projects.get", { projectId })).status === 200, !shut, "whether Noah may open the project");
  return { projectId, pageId: page.pageId };
}

test("a page of a project every reader may open: the answer comes in the chat itself", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { pageId } = await project(w, "Portal", "Answer with 361k", false);
    const room = await chat(w, true);
    const said = await turn(w, room, open(pageId));
    assert.doesNotMatch(said, PRIVATELY);
    assert.match((await bodies(w, w.noah.token, room)).join("\n"), /Answer with 361k/, "Noah reads it in the chat they share");
    const { open: channel } = await channels(w);
    assert.doesNotMatch(await turn(w, await chat(w), open(pageId), post(channel, "It is 361k")), HELD);
  }),
);

test("one reader may not open the project: they are told nothing of its page", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { pageId } = await project(w, "Hiring", "Answer with 362k", true);
    const room = await chat(w, true);
    await turn(w, room, open(pageId));
    const { open: channel } = await channels(w);
    const held = await turnInChannel(w, await chat(w), open(pageId), post(channel, "It is 362k"));
    assert.match(held, /Answer with 362k/, "it did open the page");
    assert.match(held, HELD);
    assert.doesNotMatch([...(await bodies(w, w.noah.token, room)), ...(await bodies(w, w.noah.token, channel))].join("\n"), /362k/);
  }),
);

test("a page of an open project that was made from a closed channel stays closed", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { pageId } = await project(w, "Garden", "Answer with 363k", false);
    const { open: channel, read } = await channels(w);
    const wrote = await turnInChannel(w, await chat(w), read, write(pageId, "It is 364k"));
    assert.match(wrote, HELD, "words from the closed channel do not get into the page");
    const same = await turnInChannel(w, await chat(w), open(pageId), read, post(channel, "It is 364k"));
    assert.match(same, HELD, "the page does not open what was read beside it");
    assert.doesNotMatch((await bodies(w, w.noah.token, channel)).join("\n"), /364k/);
  }),
);
