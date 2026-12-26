// Who may take over a channel whose maker is out of it. A mistake here opens a closed chat to somebody who was never in it, so each rule has a test of its own.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { oldChannelsFor } from "../src/seams/old-channels.ts";

const [NOAH, LEA, TESS, OWNER] = ["usr_noah", "usr_lea", "usr_tess", "usr_owner"];

/** `line` is what the chat answers: who is next, nobody, or null for a chat that is open to everybody. */
function world(o: { visibility: "invite" | "public"; members: string[]; line: string[] | null; owner?: string }) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE chat_channel (id TEXT, mainThread TEXT, visibility TEXT);
    CREATE TABLE chat_thread_member (thread TEXT, principal TEXT, role TEXT, deleted_at INTEGER);
    CREATE TABLE chat_thread_agent (thread TEXT, agentId TEXT, deleted_at INTEGER);`);
  db.prepare("INSERT INTO chat_channel VALUES (?, ?, ?)").run("chn_1", "thr_1", o.visibility);
  for (const m of o.members) db.prepare("INSERT INTO chat_thread_member VALUES (?, ?, ?, NULL)").run("thr_1", m, "member");
  const things = [
    { type: "space", id: "spc_1", owner_id: OWNER },
    { type: "channel", id: "chn_1", owner_id: o.owner ?? NOAH },
  ];
  return oldChannelsFor({
    db: { all: (sql: string, ...args: string[]) => db.prepare(sql).all(...args) },
    access: () => ({ allResources: () => things }),
    call: async (cap: string) => {
      assert.equal(cap, "chat.next_in");
      return { thr_1: o.line };
    },
  } as never);
}

test("the first in line takes it over", async () => {
  assert.equal(await world({ visibility: "invite", members: [LEA, TESS], line: [LEA, TESS] }).heir("chn_1", NOAH), LEA);
});

test("whoever it belongs to by now keeps it, also when they are not the first", async () => {
  assert.equal(await world({ visibility: "invite", members: [LEA, TESS], line: [LEA, TESS], owner: TESS }).heir("chn_1", NOAH), TESS);
});

test("a closed channel with nobody to take it goes to nobody, not to the owner of the company", async () => {
  assert.equal(await world({ visibility: "invite", members: [], line: [] }).heir("chn_1", NOAH), undefined);
});

test("one that is open to everybody goes to the owner of the company", async () => {
  assert.equal(await world({ visibility: "public", members: [LEA], line: null }).heir("chn_1", NOAH), OWNER);
});

test("nobody takes it over while its maker is still in it, unless the maker is leaving the company", async () => {
  const w = world({ visibility: "invite", members: [NOAH, LEA], line: [LEA] });
  assert.equal(await w.heir("chn_1", NOAH), undefined);
  assert.equal(await w.heir("chn_1"), undefined, "also when nothing was begun, and the maker is known from the channel only");
  assert.equal(await w.heir("chn_1", NOAH, true), LEA);
});
