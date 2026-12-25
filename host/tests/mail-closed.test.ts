import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { isMail, mailOpen } from "../src/seams/mail-closed.ts";

const SEES: Record<string, string[]> = { usr_mia: ["mailbox:mbx_team", "number:num_1"], usr_olivia: ["mailbox:mbx_team", "mailbox:mbx_own"] };
const sees = (p: string, x: { type: string; id: string | null }): boolean => SEES[p]?.includes(`${x.type}:${x.id}`) === true;
function rows() {
  const raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE mail_message (id TEXT, "mailboxId" TEXT, "inboxIds" TEXT);
    CREATE TABLE inbox_conversation (id TEXT, "ownerId" TEXT, "mailboxIds" TEXT, "numberIds" TEXT);
    CREATE TABLE inbox_private ("conversationId" TEXT);
    INSERT INTO mail_message VALUES ('own','mbx_own',NULL),('team','mbx_team','[]'),('both','mbx_own','["mbx_own","mbx_team"]'),('moved','mbx_team','["mbx_own"]'),('none',NULL,NULL),('gone','mbx_gone',NULL),('bad','mbx_team','not json'),('odd','mbx_team','"mbx_team"');
    INSERT INTO inbox_conversation VALUES ('own',NULL,'["mbx_own"]',NULL),('team',NULL,'["mbx_team"]','["num_1"]'),('mixed',NULL,'["mbx_team","mbx_own"]',NULL),('hers','usr_mia','["mbx_own"]',NULL),('priv','usr_olivia','["mbx_team"]',NULL),('none',NULL,'[]',NULL);
    INSERT INTO inbox_private VALUES ('priv');`);
  return { all: (sql: string, ...a: unknown[]) => raw.prepare(sql).all(...(a as string[])) as never[] };
}
const mia = (type: string, id: string | null): boolean => mailOpen(rows(), sees, "usr_mia", { type, id });

test("a message is open to whoever sees one of the mailboxes it is in, and to nobody else", () => {
  for (const id of ["team", "both"]) assert.equal(mia("mail_message", id), true, id);
  for (const id of ["own", "moved"]) assert.equal(mia("mail_message", id), false, id);
  assert.equal(mailOpen(rows(), sees, "usr_olivia", { type: "mail_message", id: "own" }), true);
});
test("a conversation is open to its owner and to whoever sees every mailbox and number in it; a private one to its owner", () => {
  for (const id of ["team", "hers"]) assert.equal(mia("conversation", id), true, id);
  for (const id of ["own", "mixed", "priv"]) assert.equal(mia("conversation", id), false, id);
  assert.equal(mailOpen(rows(), sees, "usr_olivia", { type: "conversation", id: "priv" }), true);
});
test("what is not there, or can not be read, is closed", () => {
  for (const id of ["none", "gone", "bad", "odd", "nowhere", null]) assert.equal(mia("mail_message", id), false, String(id));
  for (const id of ["none", "nowhere", null]) assert.equal(mia("conversation", id), false, String(id));
  const broken = { all: (): never[] => { throw new Error("no such table"); } };
  for (const type of ["mail_message", "conversation"]) assert.equal(mailOpen(broken, () => true, "usr_mia", { type, id: "team" }), false);
  assert.deepEqual(["mail_message", "conversation", "file"].map((type) => isMail({ type })), [true, true, false]);
});
