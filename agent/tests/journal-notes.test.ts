// What an agent is told after a stop: a step nobody is sure about is never pushed off the list by finished ones.
import assert from "node:assert/strict";
import { test } from "node:test";
import { limitNote, MAX_NOTE_ENTRIES, MAY_BE_DONE, resumeNote, untoldKey, untoldNote, untoldOf } from "../src/turn-engine/journal.ts";
import type { JournalEntry } from "../src/turn-engine/journal.ts";

const step = (turnId: string, i: number, name: string, more: Partial<JournalEntry> = {}): JournalEntry => ({
  threadId: "thr_1",
  turnId,
  callId: `c${i}`,
  name,
  input: null,
  safety: "keyed",
  state: "done",
  summary: "ok",
  at: i,
  ...more,
});
const finished = (turnId: string, from: number): JournalEntry[] =>
  Array.from({ length: MAX_NOTE_ENTRIES + 6 }, (_, i) => step(turnId, from + i, "files.read"));
const count = (text: string, part: string): number => text.split(part).length - 1;

test("a long second request does not push out the unsure step of the first", () => {
  const key = untoldKey("thr_1", "agt_1");
  const first = untoldOf([step("t1", 0, "tasks.update", { state: "started", safety: "unsafe" })], key);
  const note = untoldNote([...first, ...untoldOf(finished("t2", 10), key)]);
  assert.match(note, /tasks\.update was started and its answer was not seen/);
  assert.equal(count(note, "Done: files.read"), MAX_NOTE_ENTRIES);
  assert.match(note, /earlier steps are not listed/);
});

test("an unsure or waiting step early in one long request is kept for the next answer", () => {
  const lost = [
    step("t1", 0, "mail.send", { state: "failed", summary: MAY_BE_DONE }),
    step("t1", 1, "tasks.remove", { state: "held" }),
    ...finished("t1", 2),
  ];
  const note = untoldNote(untoldOf(lost, untoldKey("thr_1", "agt_1")));
  assert.match(note, /mail\.send was started and its answer was not seen/);
  assert.match(note, /tasks\.remove was waiting for a person/);
});

test("the resumed request and the one after an account limit keep the unsure step too", () => {
  const all = [step("t1", 0, "mail.send", { state: "failed", summary: MAY_BE_DONE }), ...finished("t1", 1)];
  for (const note of [resumeNote(all, []), limitNote(all)]) {
    assert.match(note, /mail\.send was started and its answer was not seen/);
    assert.equal(count(note, "Done: files.read"), MAX_NOTE_ENTRIES);
    assert.match(note, /\(6 earlier steps are not listed\.\)/);
  }
});

test("many unsure steps of one name are one line with their number", () => {
  const key = untoldKey("thr_1", "agt_1");
  const many = Array.from({ length: 40 }, (_, i) => step("t1", i, "tasks.update", { state: "started" }));
  const note = untoldNote(untoldOf(many, key));
  assert.equal(count(note, "tasks.update"), 1);
  assert.match(note, /tasks\.update \(40 times\) was started/);
});
