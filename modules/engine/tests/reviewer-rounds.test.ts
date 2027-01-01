// Two send backs for each thing the person asks: a passing answer does not start the count again, their own next message does.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { reviewAnswered, reviewerOf } from "../handlers/reviewer.ts";

test("only the person's next typed message starts the count of send backs again", async () => {
  const raw = new DatabaseSync(":memory:");
  const db = { run: (q: string, ...a: unknown[]) => raw.prepare(q).run(...(a as string[])), all: (q: string, ...a: unknown[]) => raw.prepare(q).all(...(a as string[])) } as never as Parameters<typeof reviewAnswered>[1];
  const run = (q: string, ...a: unknown[]): unknown => raw.prepare(q).run(...(a as string[]));
  reviewerOf(db, "thr_1"); // makes the reviewer's tables
  raw.exec("CREATE TABLE engine_typed_message (message_id TEXT, thread_id TEXT, at INTEGER, card INTEGER NOT NULL DEFAULT 0)");
  run("INSERT INTO engine_reviewer (thread_id, kind, reviewer_id, by_principal, at) VALUES ('thr_1', 'auto', 'auto', 'usr_a', 0)");
  let verdict = "";
  const marks: unknown[] = [];
  const host = {
    call: async (cap: string, input: unknown): Promise<unknown> => {
      if (cap === "gate.taint.mark") marks.push(input);
      return cap === "chat.message.get" ? { message: { body: verdict } } : {};
    },
  };
  let clock = 0;
  const answered = async (words: string): Promise<string> => {
    verdict = words;
    clock += 10;
    run("INSERT INTO engine_review_job (helper_id, thread_id, on_id, asker, items) VALUES ('h', 'thr_1', 'thr_1', 'usr_a', '[{\"what\":\"tsk_1\"}]')");
    return reviewAnswered(host, db, { threadId: "h", messageId: "m" }, () => clock);
  };
  const back = "Wrong person.\nSend it back.";
  assert.equal(await answered(back), "sent_back");
  assert.equal(await answered("All good."), "skipped");
  assert.equal(await answered(back), "sent_back");
  assert.equal(await answered(back), "skipped", "a pass in between did not start the count again");
  assert.equal(await answered(back), "skipped", "nor does reaching the limit");
  run("INSERT INTO engine_typed_message VALUES ('m1', 'thr_1', ?, 1)", clock + 1);
  assert.equal(await answered(back), "skipped", "an answer on a card is not a typed message");
  run("INSERT INTO engine_typed_message VALUES ('m2', 'thr_1', ?, 0)", clock + 1);
  assert.equal(await answered(back), "sent_back", "their next message does");
  assert.deepEqual(marks[0], { threads: ["thr_1"], source: "review.sent_back:usr_a" });
});
