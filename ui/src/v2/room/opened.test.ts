// What an open chat opens when an agent asks, and what it says back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createOpened } from "./opened.ts";

const line = (id: string, over: Record<string, unknown> = {}) => ({ id, ts: 1000, for: "usr_1", open: { kind: "file", id: "fil_" + id }, ...over });
const chat = (...messages: object[]) => ({ thread: { id: "thr_1" }, messages });

function screen(answer: boolean | void | Promise<boolean> = undefined) {
  const opened: string[] = [];
  const said: string[] = [];
  const see = createOpened(() => 1000, (t) => (opened.push(t.id), answer), (thread, id) => said.push(thread + " " + id));
  see(chat(), "usr_1");
  return { opened, said, see };
}

test("what an agent opens for this person is opened and then reported", () => {
  const s = screen();
  s.see(chat(line("a1")), "usr_1");
  assert.deepEqual([s.opened, s.said], [["fil_a1"], ["thr_1 fil_a1"]]);
});

test("an offer and a line for somebody else open nothing; a published page marked for this person opens", () => {
  const s = screen();
  s.see(chat(line("b1", { offer: { why: "look" } }), line("b2", { for: "usr_2" }), line("b3", { offer: { why: "", page: true } })), "usr_1");
  assert.deepEqual(s.opened, ["fil_b3"]);
});

test("a screen that could not open it says nothing", () => {
  const s = screen(false);
  s.see(chat(line("c1")), "usr_1");
  assert.deepEqual([s.opened, s.said], [["fil_c1"], []]);
});

test("a screen that takes a moment is reported only when the thing is there", async () => {
  let arrived!: (ok: boolean) => void;
  const s = screen(new Promise<boolean>((res) => (arrived = res)));
  s.see(chat(line("d1")), "usr_1");
  assert.deepEqual(s.said, []);
  arrived(true);
  await Promise.resolve();
  assert.deepEqual(s.said, ["thr_1 fil_d1"]);
  const no = screen(Promise.resolve(false));
  no.see(chat(line("d2")), "usr_1");
  await Promise.resolve();
  assert.deepEqual(no.said, []);
});
