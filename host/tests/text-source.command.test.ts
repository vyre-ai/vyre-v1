// What only a command printed keeps saying so when an agent writes it down, so the check on a person's own computer (host/src/daemon/check-hook.ts NOT_COMMANDS) can leave it out. A mail or a page in the same place is always the one named.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { NOT_COMMANDS, readOutside } from "../src/daemon/check-hook.ts";
import { createTextSource } from "../src/seams/text-source.ts";
import { SQL, about, agent, cap, get, id } from "./text-source-kit.ts";

function world() {
  const db = new DatabaseSync(":memory:");
  for (const s of SQL) db.exec(s);
  const all = (q: string, ...a: unknown[]) => db.prepare(q).all(...(a as never[]));
  const s = createTextSource({
    db: { all, run: (q, ...a) => db.prepare(q).run(...(a as never[])) },
    records: { all: () => [] },
    now: () => 1_000_000,
    guest: () => undefined,
    subject: () => undefined,
    threads: (t) => (t === "thr_child1" ? ["thr_child1", "thr_mail01"] : [t]),
    mark: async (threads, source) => threads.forEach((t) => mark(t, source)),
  });
  const mark = (t: string, source: string): void => void db.prepare("INSERT INTO gate_taint (thread_id, source, at) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET source = excluded.source").run(t, source);
  const writes = async (thread: string, thing: string): Promise<void> => void (await s.begin(cap("tasks.update"), {}, agent(thread))?.wrote([about(thing)], {}));
  /** what the Gate holds for, and what the check on the person's own computer looks at */
  const seen = (t: string) => ({ gate: readOutside(all)([t]), looked: readOutside(all, NOT_COMMANDS)([t]) });
  return { s, mark, writes, seen };
}
const task = id("tsk", 1);

test("a task written after a command ran marks its reader for the Gate, and is no reason to look at the reader's commands", async () => {
  const w = world();
  w.mark("thr_cmd001", "terminal.run");
  await w.writes("thr_cmd001", task);
  await w.s.read(get, { taskId: task }, {}, agent("thr_help01"));
  assert.deepEqual(w.seen("thr_help01"), { gate: true, looked: false });
  // and one step further on
  const next = id("tsk", 2);
  await w.writes("thr_help01", next);
  await w.s.read(get, { taskId: next }, {}, agent("thr_help02"));
  assert.deepEqual(w.seen("thr_help02"), { gate: true, looked: false });
  // a post straight into another chat
  await w.s.begin(cap("chat.post"), { threadId: "thr_team01" }, agent("thr_cmd001"))!.wrote([about("thr_team01")], {});
  assert.deepEqual(w.seen("thr_team01"), { gate: true, looked: false });
});

test("a mail read anywhere behind it is what counts, whatever came first", async () => {
  // the helper ran a command, the chat above it read a mail
  const above = world();
  above.mark("thr_child1", "terminal.run");
  above.mark("thr_mail01", "mail.message.get");
  await above.writes("thr_child1", task);
  await above.s.read(get, { taskId: task }, {}, agent("thr_help01"));
  assert.equal(above.seen("thr_help01").looked, true);

  // one task, written after a command and then again after a mail
  const twice = world();
  twice.mark("thr_cmd001", "terminal.run");
  twice.mark("thr_mail01", "mail.message.get");
  await twice.writes("thr_cmd001", task);
  await twice.writes("thr_mail01", task);
  await twice.s.read(get, { taskId: task }, {}, agent("thr_help01"));
  assert.equal(twice.seen("thr_help01").looked, true);

  // two tasks in one answer
  const both = world();
  both.mark("thr_cmd001", "terminal.run");
  both.mark("thr_mail01", "mail.message.get");
  const other = id("tsk", 2);
  await both.writes("thr_cmd001", task);
  await both.writes("thr_mail01", other);
  await both.s.read(cap("tasks.list", { effects: "read" }), {}, { tasks: [{ id: task }, { id: other }] }, agent("thr_help01"));
  assert.equal(both.seen("thr_help01").looked, true);
});

test("a stranger's file copied after a command keeps the stranger's label", async () => {
  const w = world();
  const file = id("fil", 1);
  const copy = id("fil", 2);
  w.mark("thr_mail01", "mail.message.get");
  w.mark("thr_cmd001", "terminal.run");
  await w.writes("thr_mail01", file);
  await w.s.begin(cap("files.copy"), { fileId: file }, agent("thr_cmd001"))!.wrote([about(copy)], {});
  await w.s.read(get, { fileId: copy }, {}, agent("thr_help01"));
  assert.equal(w.seen("thr_help01").looked, true);
});

test("a mail that carries no label is still looked at, never taken for what a command printed", async () => {
  const w = world();
  await w.s.read(cap("mail.message.get", { effects: "read", emits: [] }), { messageId: id("eml", 1) }, { message: { id: id("eml", 1) } }, agent("thr_mail02"));
  assert.deepEqual(w.seen("thr_mail02"), { gate: true, looked: true });
});
