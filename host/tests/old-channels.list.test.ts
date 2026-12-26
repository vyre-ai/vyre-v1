// Which channels the move to projects still looks at. One that was begun must stay on the list until it is finished, or nobody ever finishes it.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { HOME_CHANNEL } from "../../lib/first-channel.ts";
import { oldChannelsFor } from "../src/seams/old-channels.ts";

function world() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE chat_channel (id TEXT, nameKey TEXT, createdBy TEXT, mainThread TEXT, recordId TEXT, createdAt INTEGER);
    CREATE TABLE chat_message (thread TEXT);
    CREATE TABLE chat_thread_member (thread TEXT, principal TEXT, role TEXT, deleted_at INTEGER);`);
  const put = (id: string, recordId: string | null, at: number, nameKey = id): void => {
    db.prepare("INSERT INTO chat_channel VALUES (?, ?, 'usr_noah', ?, ?, ?)").run(id, nameKey, `thr_${id}`, recordId, at);
    db.prepare("INSERT INTO chat_thread_member VALUES (?, 'usr_noah', 'member', NULL)").run(`thr_${id}`);
  };
  put("chn_old", null, 1);
  put("chn_first", null, 2, HOME_CHANNEL);
  put("chn_record", "rec_2", 3);
  const keys: string[] = [];
  const old = oldChannelsFor({
    db: { all: (sql: string, ...args: string[]) => db.prepare(sql).all(...args) },
    asPerson: async (_: string, input: { idempotencyKey: string }) => void keys.push(input.idempotencyKey),
  } as never);
  return { old, keys };
}

test("a channel of a record and the empty first channel are left out, unless the first one was begun and not finished", () => {
  const { old } = world();
  const ids = (begun?: string[]): string[] => old.list(begun).map((c) => c.channelId);
  assert.deepEqual(ids(), ["chn_old"]);
  assert.deepEqual(ids(["chn_first"]), ["chn_old", "chn_first"]);
});

test("every try is a new request, so the kept answer of one that was cut off does not stand in for it", async () => {
  const { old, keys } = world();
  await old.become("chn_old", "usr_noah");
  await old.become("chn_old", "usr_noah");
  assert.equal(new Set(keys).size, 2);
});
