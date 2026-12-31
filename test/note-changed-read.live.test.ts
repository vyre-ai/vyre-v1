// An agent that changes a private note gets the whole note back, on a real server: it can not repeat it where somebody reads it who may not open the note.
import assert from "node:assert/strict";
import test from "node:test";
import { bodies, chat, key, turn, world } from "./carried-words-kit.ts";
import type { Call } from "./carried-words-kit.ts";
import { goals } from "./goal-rename-kit.ts";
import { as } from "./support/people.ts";

test("the words of a private note stay with the people who may open it", { timeout: 600_000 }, () => world(async (w) => {
  const { call, make } = goals(w);
  const { note } = await call("notes.create", { body: "The rent is 4417" });
  const noteId = note.noteId ?? note.id;
  assert.equal((await as(w.d, w.noah.token)("notes.get", { noteId })).status, 404, "the premise: Noah can not open it");
  const shared = await make({ helpers: [{ kind: "person", id: w.noah.id }], start: true });
  const noahReads = async (words: string): Promise<boolean> => (await bodies(w, w.noah.token, shared.threadId)).some((b) => b.includes(words));
  const post = (body: string): Call => ["chat_post", { threadId: shared.threadId, body, ...key() }];

  const free = await turn(w, await chat(w), post("nothing read"));
  assert.ok(await noahReads("nothing read"), free.slice(0, 400));

  const changes: [string, Call][] = [
    ["pin", ["notes_pin", { noteId, pinned: true }]],
    ["label", ["notes_label", { noteId, add: ["home"] }]],
  ];
  for (const [what, change] of changes) {
    assert.match(await turn(w, await chat(w), change), /4417/, `the premise: ${what} hands the note back`);
    const said = await turn(w, await chat(w), change, post(`${what} says 4417`));
    assert.equal(await noahReads(`${what} says 4417`), false, what);
    assert.match(said, /permission\.never_ask|not_open_to_everyone/, what);
  }
}));
