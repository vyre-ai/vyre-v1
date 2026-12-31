// Is a chat always one person's own, with agents? Somebody taken out since, somebody who only wrote there, and the chats it was carried on or copied from all count.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { aloneInOf } from "../src/daemon/chat-door.ts";

const db = new DatabaseSync(":memory:");
db.exec(`CREATE TABLE chat_thread (id TEXT, parentThreadId TEXT, scopeType TEXT, channelId TEXT, projectId TEXT);
${readFileSync(new URL("../../modules/chat/migrations/0018_project_left.sql", import.meta.url), "utf8")}
CREATE TABLE chat_thread_member (thread TEXT, principal TEXT, deleted_at INTEGER);
CREATE TABLE chat_message (thread TEXT, author TEXT, askedBy TEXT);`);
const chat = (id: string, parent: string | null, members: [string, number | null][], authors: string[] = []): void => {
  db.prepare("INSERT INTO chat_thread (id, parentThreadId) VALUES (?, ?)").run(id, parent);
  for (const [who, gone] of members) db.prepare("INSERT INTO chat_thread_member VALUES (?, ?, ?)").run(id, who, gone);
  for (const who of authors) db.prepare("INSERT INTO chat_message VALUES (?, ?, NULL)").run(id, who);
};
chat("own", null, [["usr_ann", null], ["agt_1", null]], ["usr_ann", "agt_1"]);
chat("own-side", "own", [["usr_ann", null]]);
chat("taken-out", null, [["usr_ann", null], ["usr_mia", 5]]);
chat("wrote", null, [["usr_ann", null]], ["usr_mia"]);
chat("side", "taken-out", [["usr_ann", null]], ["usr_ann"]);
chat("side-of-side", "side", [["usr_ann", null]]);
const alone = aloneInOf({ all: (sql: string, ...args: unknown[]) => db.prepare(sql).all(...(args as string[])) } as never, (project) => project === "prj_open");

for (const [id, is] of [["own", true], ["own-side", true], ["taken-out", false], ["wrote", false], ["side", false], ["side-of-side", false], ["unknown", false]] as const)
  test(`${id}: ${is ? "theirs alone" : "not theirs alone"}`, () => assert.equal(alone("usr_ann", id), is));
test("a copy is as its source was, and a side chat is never theirs alone", () => {
  for (const id of ["copy", "copy-shared", "aside"]) chat(id, null, [["usr_ann", null]], ["usr_ann"]);
  chat("copy-side", "copy-shared", [["usr_ann", null]]);
  db.exec("CREATE TABLE chat_fork (thread TEXT, source TEXT, withOthers INTEGER, at INTEGER); INSERT INTO chat_fork VALUES ('copy', 'own', 0, 1), ('copy-shared', 'taken-out', 0, 1); UPDATE chat_thread SET scopeType = 'aside' WHERE id = 'aside'");
  assert.equal(alone("usr_ann", "copy"), true);
  for (const id of ["copy-shared", "copy-side", "aside"]) assert.equal(alone("usr_ann", id), false, id);
});
test("a chat in a channel or a closed project, and what came from there, is never theirs alone", () => {
  for (const id of ["channel", "closed", "open"]) chat(id, null, [["usr_ann", null]], ["usr_ann"]);
  db.exec("UPDATE chat_thread SET channelId = 'chn_1' WHERE id = 'channel'; UPDATE chat_thread SET projectId = 'prj_shut' WHERE id = 'closed'; UPDATE chat_thread SET projectId = 'prj_open' WHERE id = 'open'");
  for (const id of ["channel", "closed", "open"]) {
    chat(`${id}-on`, id, [["usr_ann", null]]);
    chat(`${id}-copy`, null, [["usr_ann", null]]);
    db.prepare("INSERT INTO chat_fork VALUES (?, ?, 0, 1)").run(`${id}-copy`, id);
    for (const at of [id, `${id}-on`, `${id}-copy`]) assert.equal(alone("usr_ann", at), id === "open", at);
  }
});
test("a chat remembers the closed project it was taken out of, and so does its copy", () => {
  for (const [id, was, now] of [["out-shut", "prj_shut", null], ["out-open", "prj_open", null], ["moved", "prj_shut", "prj_open"]] as const) {
    chat(id, null, [["usr_ann", null]], ["usr_ann"]);
    db.prepare("UPDATE chat_thread SET projectId = ? WHERE id = ?").run(was, id);
    db.prepare("UPDATE chat_thread SET projectId = ? WHERE id = ?").run(now, id);
    db.prepare("INSERT INTO chat_fork VALUES (?, ?, 0, 1)").run(`${id}-copy`, id);
    chat(`${id}-copy`, null, [["usr_ann", null]]);
    for (const at of [id, `${id}-copy`]) assert.equal(alone("usr_ann", at), id === "out-open", at);
  }
});
test("it is nobody else's own", () => assert.equal(alone("usr_mia", "own"), false));
test("a chat came from its source, through as many copies as there are, and from no other", () => {
  chat("copy-of-copy", null, [["usr_ann", null]]);
  db.exec("INSERT INTO chat_fork VALUES ('copy-of-copy', 'copy', 0, 1)");
  for (const from of ["copy-of-copy", "copy", "own"]) assert.equal(alone("usr_ann", "copy-of-copy", from), true, from);
  for (const [id, from] of [["copy-of-copy", "own-side"], ["own", "copy"], ["copy-shared", "taken-out"]] as const) assert.equal(alone("usr_ann", id, from), false, `${id} from ${from}`);
});
