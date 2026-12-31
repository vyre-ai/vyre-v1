// An agent turns its person's private note into a task for a colleague, on a real server: the colleague does not get the words of the note without the person's yes.
import assert from "node:assert/strict";
import test from "node:test";
import { chat, fresh, key, qs, settle, turn, world } from "./carried-words-kit.ts";
import { as } from "./support/people.ts";
import { ok } from "./support/model-space.ts";

test("a private note does not become a task for a colleague without a yes", { timeout: 600_000 }, () => world(async (w) => {
  const make = async (body: string): Promise<string> => {
    const out = (await ok(w.d, w.owner.token, "notes.create", { body })) as unknown as { note: { id: string; noteId?: string } };
    return out.note.noteId ?? out.note.id;
  };
  const noteId = await make("The rent is 4417");
  assert.equal((await as(w.d, w.noah.token)("notes.get", { noteId })).status, 404, "the premise: Noah can not open it");
  const noahSees = async (words: string): Promise<boolean> => JSON.stringify(await ok(w.d, w.noah.token, "tasks.list", { scope: "all", limit: 500 })).includes(words);

  const turnInto = (id: string, assigned?: { kind: string; id: string }): Parameters<typeof turn>[2] => ["notes_to_task", { noteId: id, ...(assigned ? { assigned } : {}), ...key() }];
  const noah = { kind: "person", id: w.noah.id };
  // a chat where the agent asks nothing: it is told no, and nothing is made
  const refused = await turn(w, await chat(w), turnInto(noteId, noah));
  assert.equal(await noahSees("4417"), false, refused.slice(0, 1500));
  assert.match(refused, /permission\.never_ask/);

  // for the person themself too: everybody may open a task that is filed nowhere
  const own = await make("The gate code is 9921");
  await turn(w, await chat(w), turnInto(own));
  assert.equal(await noahSees("9921"), false);

  // where it may ask, the person is asked, and the yes makes the task
  const before = (await qs(w)).length;
  await turn(w, await fresh(w), turnInto(noteId, noah));
  assert.equal(await noahSees("4417"), false);
  const cards = await qs(w);
  assert.equal(cards.length, before + 1);
  await ok(w.d, w.owner.token, "tasks.act", { taskId: cards.at(-1)!.id, action: "approve", ...key() });
  await settle(w, "the task after the yes", () => noahSees("4417"));
}));

test("an agent that read a private note does not put its words into a record", { timeout: 600_000 }, () => world(async (w) => {
  const out = (await ok(w.d, w.owner.token, "notes.create", { body: "The offer is MOTH7731" })) as unknown as { note: { id: string; noteId?: string } };
  const noteId = out.note.noteId ?? out.note.id;
  const noahSees = async (): Promise<boolean> => JSON.stringify(await ok(w.d, w.noah.token, "records.query", { type: "contact" })).includes("MOTH7731");
  const said = await turn(w, await chat(w), ["notes_get", { noteId }], ["notes_to_record", { noteId, type: "contact", fields: { name: "MOTH7731" }, ...key() }]);
  assert.equal(await noahSees(), false, said.slice(0, 1500));
  assert.match(said, /permission\.never_ask|not_open_to_everyone/);
}));

// changing a note answers with the note, so it is reading it
for (const [how, change] of [
  ["changed its colour", (noteId: string): Parameters<typeof turn>[2] => ["notes_update", { noteId, color: "rose" }]],
  ["made a record from it under harmless words", (noteId: string): Parameters<typeof turn>[2] => ["notes_to_record", { noteId, type: "contact", fields: { name: "plain" }, ...key() }]],
] as const) {
  test(`an agent that ${how} does not put a private note's words into a record`, { timeout: 600_000 }, () => world(async (w) => {
    const out = (await ok(w.d, w.owner.token, "notes.create", { body: "The offer is HERON5520" })) as unknown as { note: { id: string; noteId?: string } };
    const noteId = out.note.noteId ?? out.note.id;
    const noahSees = async (): Promise<boolean> => JSON.stringify(await ok(w.d, w.noah.token, "records.query", { type: "contact" })).includes("HERON5520");
    const c = await chat(w);
    const first = await turn(w, c, change(noteId));
    assert.match(first, /HERON5520/, first.slice(0, 600));
    const said = await turn(w, c, ["records_create", { type: "contact", fields: { name: "HERON5520" }, ...key() }]);
    assert.equal(await noahSees(), false, said.slice(0, 1500));
    assert.match(said, /permission\.never_ask|not_open_to_everyone/);
  }));
}
