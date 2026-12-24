// An agent opens and changes a page the whole company may read without asking anybody, and goes on working afterwards. A page not everybody may open, a page made from closed words, and a place where a
// guest reads are still held. The real engine and the real doors run here; only the AI vendor is local.
import assert from "node:assert/strict";
import test from "node:test";
import { joinGuest } from "./guest-channel-kit.ts";
import { ok } from "./support/model-space.ts";
import { bodies, channels, chat, key, turn, turnInChannel, world } from "./support/words-world.ts";
import type { Call, World } from "./support/words-world.ts";

// a chat that never asks refuses what would wait for a yes
const HELD = /not_open_to_everyone|permission\.never_ask/;
const pageOf = async (w: World, layer: string, title: string, notes: string): Promise<string> =>
  ((await ok(w.d, w.owner.token, "memory.page.put", { layer, kind: "topic", title, notes })) as unknown as { page: { pageId: string } }).page.pageId;
const notesOf = async (w: World, pageId: string): Promise<string> =>
  ((await ok(w.d, w.owner.token, "memory.page.get", { pageId })) as unknown as { notes: string }).notes;
const open = (pageId: string): Call => ["memory_open_page", { pageId }];
const write = (pageId: string, notes: string): Call => ["memory_write_page", { pageId, notes }];
const post = (threadId: string, body: string): Call => ["chat_post", { threadId, body, ...key() }];

test("an agent changes a company page and posts from it without a question", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open: room } = await channels(w);
    const page = await pageOf(w, "space", "Parking", "Behind the house");
    const unread = await turn(w, await chat(w), write(page, "In front of the house"));
    assert.doesNotMatch(unread, HELD);
    assert.equal(await notesOf(w, page), "In front of the house", "written without being opened first");
    const after = await turn(w, await chat(w), open(page), write(page, "Next to the house"), post(room, "Park next to the house"));
    assert.doesNotMatch(after, HELD);
    assert.equal(await notesOf(w, page), "Next to the house");
    assert.ok((await bodies(w, w.noah.token, room)).includes("Park next to the house"), "Noah reads it in the open channel");
  }),
);

test("a personal page and a company page made from a closed channel do not go to a chat others read", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open: room, read } = await channels(w);
    const company = await pageOf(w, "space", "Parking", "Behind the house");
    const own = await pageOf(w, "person", "My limit", "Walk away at 351k");
    const mine = await turnInChannel(w, await chat(w), open(own), post(room, "It is 351k"), write(company, "It is 351k"));
    assert.match(mine, /Walk away at 351k/, "it did open the page");
    assert.match(mine, HELD);
    const closed = await turnInChannel(w, await chat(w), open(company), read, write(company, "It is 352k"), post(room, "It is 352k"));
    assert.match(closed, /Behind the house/, "it did open the page");
    assert.match(closed, HELD);
    assert.equal(await notesOf(w, company), "Behind the house");
    assert.doesNotMatch((await bodies(w, w.noah.token, room)).join("\n"), /35[12]k/);
  }),
);

test("a company page is not told where a guest reads", { timeout: 200_000 }, () =>
  world(async (w) => {
    const { open: room } = await channels(w);
    const page = await pageOf(w, "space", "Parking", "The code is 353k");
    await turn(w, await chat(w), post(room, "Good morning"));
    const { link } = (await ok(w.d, w.owner.token, "threads.invite_guest", { threadId: room, email: "fox@example.com", level: "reply" })) as unknown as { link: string };
    const guest = await joinGuest(w.d, link, "foxguest", "Fox");
    await turnInChannel(w, await chat(w), post(room, "Hello Fox"));
    const told = await turnInChannel(w, await chat(w), open(page), post(room, "The code is 353k"));
    assert.match(told, /The code is 353k/, "it did open the page");
    assert.match(told, HELD);
    const seen = (await bodies(w, guest.token, room)).join("\n");
    assert.match(seen, /Hello Fox/, "an agent that opened nothing may post there");
    assert.doesNotMatch(seen, /353k/);
  }),
);
