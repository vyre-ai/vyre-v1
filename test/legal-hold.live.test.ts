// A legal hold keeps things from being deleted for good, whatever the way: a started server, one way of deleting after another. For each: held, it is refused and the thing is still there word for word; released, it goes.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { bootReach } from "./support/reach-kit.ts";
import type { Reach } from "./support/reach-kit.ts";
import { waitFor } from "./support/live.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let r: Reach;
let root = "";
let n = 0;
const own = (cap: string, input: Record<string, unknown> = {}): Promise<Any> => r.must("owner", cap, input);
const target = (kind: string, id: string) => ({ target: { kind, id } });
const hold = (kind: string, id: string) => own("governance.holds.place", { ...target(kind, id), reason: "Court case" });
const release = (kind: string, id: string) => own("governance.holds.release", target(kind, id));
const folder = async (parentId = root): Promise<string> =>
  (await own("files.folder.create", { parentId, name: `Folder ${++n}` })).folder.folderId;
const file = async (folderId = root): Promise<string> =>
  (await own("files.create", { folderId, name: `note-${++n}.md`, content: { text: "KEEPWORDS" } })).file.fileId;
const words = async (fileId: string): Promise<string> => JSON.stringify((await r.as("owner", "files.read", { fileId, as: "text" })).data);
const kept = async (fileId: string, why: string) => {
  assert.equal(r.d.db!.all("SELECT id FROM files_file WHERE id = ?", fileId).length, 1, why);
  assert.match(await words(fileId), /KEEPWORDS/, why);
};
const gone = (table: string, id: string) => assert.equal(r.d.db!.all(`SELECT id FROM ${table} WHERE id = ?`, id).length, 0, `${id} is gone from ${table}`);
const there = (table: string, id: string, why: string) => assert.equal(r.d.db!.all(`SELECT id FROM ${table} WHERE id = ?`, id).length, 1, why);
/** The call is turned away, in one plain sentence, because of the hold. */
async function refused(cap: string, input: Record<string, unknown>, who = "owner"): Promise<void> {
  const x = await r.as(who, cap, input);
  assert.equal(x.data?.error?.code, "permission.on_hold", `${cap}: ${x.status} ${JSON.stringify(x.data).slice(0, 300)}`);
  assert.match(String(x.data.error.message), /on legal hold and can't be (deleted|edited|moved out of its folder)|on hold|on legal hold/);
}
const chat = async (): Promise<string> => {
  const id = (await own("chat.start", { kind: "chat", agentIds: [r.assistant("owner")] })).thread.threadId as string;
  await own("chat.post", { threadId: id, body: "KEEPWORDS in a chat" });
  return id;
};

before(async () => {
  r = await bootReach();
  root = (await own("files.tree")).roots.find((x: Any) => x.key === "personal" && x.folderId).folderId;
}, { timeout: 180_000 });
after(async () => { await r?.stop(); });

test("a file: held by itself, by a folder two above it, and by the person who owns it", async () => {
  const top = await folder();
  const f = await file(await folder(top));
  await own("files.delete", { fileId: f });
  for (const [kind, id] of [["file", f], ["folder", top], ["person", "usr_olivia"]] as const) {
    await hold(kind, id);
    await refused("files.purge", { fileId: f });
    await kept(f, `held by its ${kind}`);
    await release(kind, id);
  }
  await own("files.purge", { fileId: f });
  gone("files_file", f);
});

test("a folder: one held file deep inside keeps all of it", async () => {
  const top = await folder();
  const deep = await folder(top);
  const [f, other] = [await file(deep), await file(top)];
  await hold("file", f);
  await own("files.folder.delete", { folderId: top });
  await refused("files.folder.purge", { folderId: top });
  await kept(f, "the held file");
  await kept(other, "what lies beside it");
  await release("file", f);
  await own("files.folder.purge", { folderId: top });
  gone("files_file", f);
  gone("files_folder", top);
});

test("emptying Trash: the held file and the folder around a held file stay, the rest goes, and with only held things it says so", async () => {
  const [held, free, box] = [await file(), await file(), await folder()];
  const inside = await file(box);
  await hold("file", held);
  await hold("file", inside);
  await own("files.delete", { fileId: held });
  await own("files.delete", { fileId: free });
  await own("files.folder.delete", { folderId: box });
  await own("files.trash.empty");
  gone("files_file", free);
  await kept(held, "the held file");
  await kept(inside, "the held file in a folder");
  await refused("files.trash.empty", {});
  await release("file", held);
  await release("file", inside);
  await own("files.trash.empty");
  gone("files_file", held);
  gone("files_folder", box);
});

test("old versions: a held file keeps every one", async () => {
  const f = await file();
  await own("files.write", { fileId: f, content: { text: "second" } });
  const count = () => r.d.db!.all("SELECT id FROM files_file_version WHERE file_id = ?", f).length;
  const had = count();
  assert.ok(had >= 2);
  await hold("file", f);
  await own("files.versions_purge", { before: Date.now() + 1000 });
  assert.equal(count(), had);
  await release("file", f);
  await own("files.versions_purge", { before: Date.now() + 1000 });
  assert.equal(count(), 1);
});

test("nothing leaves a held folder: not a file, not a folder, not out of Trash; inside it things still move", async () => {
  const [top, elsewhere] = [await folder(), await folder()];
  const [sub, beside] = [await folder(top), await folder(top)];
  const f = await file(sub);
  await hold("folder", top);
  await refused("files.move", { fileId: f, toFolderId: elsewhere });
  await refused("files.folder.move", { folderId: sub, toParentId: elsewhere });
  await own("files.move", { fileId: f, toFolderId: beside });
  await own("files.folder.move", { folderId: beside, toParentId: sub });
  await own("files.delete", { fileId: f });
  await refused("files.restore", { fileId: f, toFolderId: elsewhere });
  await refused("files.purge", { fileId: f });
  await kept(f, "still under the held folder");
  await own("files.restore", { fileId: f });
  await release("folder", top);
  await own("files.move", { fileId: f, toFolderId: elsewhere });
});

test("a file somebody else owns, with a version the held person wrote, stays", async () => {
  const shared = await folder();
  await own("access.share", { resource: { type: "folder", id: shared }, subject: { kind: "person", id: "usr_noah" }, level: "edit" });
  const f = await file(shared);
  await r.must("member", "files.write", { fileId: f, content: { text: "KEEPWORDS by Noah" } });
  await own("files.delete", { fileId: f });
  await hold("person", "usr_noah");
  await refused("files.purge", { fileId: f });
  await release("person", "usr_noah");
  await own("files.purge", { fileId: f });
  gone("files_file", f);
});

test("a record type and a field: not dropped while a record in it is held, by itself or by who made it", async () => {
  const type = "hold_case";
  const fields = ["name", "note"].map((key) => ({ key, type: "text", title: key }));
  await own("schema.apply", { ops: [{ op: "type.create", type, def: { title: "Case", plural: "Cases", icon: "table", titleField: "name", fields } }] });
  const id = (await own("records.create", { type, fields: { name: "KEEPWORDS", note: "a note" } })).record.id;
  const drop = async (op: Record<string, unknown>) => {
    const diff = await own("schema.diff", { ops: [op] });
    return { ops: [op], previewToken: diff.previewToken, confirm: diff.items.filter((i: Any) => i.destructive).map((i: Any) => i.itemKey) };
  };
  const [field, whole] = [await drop({ op: "field.drop", type, field: "note" }), await drop({ op: "type.drop", type })];
  for (const on of [id, "usr_olivia"]) {
    await hold("person", on);
    await refused("schema.apply", field);
    await refused("schema.apply", whole);
    assert.match(JSON.stringify(await own("records.get", { type, recordId: id })), /KEEPWORDS.*a note|a note.*KEEPWORDS/);
    await release("person", on);
  }
  await own("schema.apply", whole);
  // dropped before the hold came: its records wait in Trash, and the hourly clean-up leaves them there as long as the hold is on
  const inSpace = <T>(f: (db: DatabaseSync) => T): T => {
    const db = new DatabaseSync(path.join(path.dirname(String(r.d.db!.all("PRAGMA database_list")[0]!["file"])), "space.db"));
    try { db.exec("PRAGMA busy_timeout = 5000"); return f(db); } finally { db.close(); }
  };
  const inTrash = () => inSpace((db) => db.prepare("SELECT id FROM sc_trash WHERE type = ? AND payload LIKE '%KEEPWORDS%'").all(type).length);
  inSpace((db) => db.prepare("UPDATE sc_trash SET expires_at = 1 WHERE type = ?").run(type));
  for (const on of [id, "usr_olivia"]) {
    await hold("person", on);
    await r.d.hooks!.runPeriodic("schema.trash_purge");
    assert.equal(inTrash(), 1, `held by ${on}`);
    await release("person", on);
  }
  await r.d.hooks!.runPeriodic("schema.trash_purge");
  assert.equal(inTrash(), 0, "nobody holds it: gone");
});

test("a hold on somebody who does not exist is refused, so it never looks like it works", async () => {
  const x = await r.as("owner", "governance.holds.place", { ...target("person", "usr_nobodyhere"), reason: "Court case" });
  assert.equal(x.data?.error?.code, "validation.not_found", JSON.stringify(x.data).slice(0, 300));
  assert.equal(r.d.db!.all(`SELECT * FROM governance_hold WHERE "targetId" = ?`, "usr_nobodyhere").length, 0);
});

test("a chat: held by itself or by a person in it, on its own erase and on the daily clean-up", async () => {
  const id = await chat();
  for (const [kind, on] of [["thread", id], ["person", "usr_olivia"]] as const) {
    await hold(kind, on);
    await refused("threads.erase", { threadId: id });
    await own("chat.transcript.purge", { before: Date.now() + 1000 });
    there("chat_thread", id, `held by its ${kind}`);
    assert.equal(r.d.db!.all(`SELECT id FROM chat_message WHERE "thread" = ?`, id).length > 0, true, "its words stay");
    await release(kind, on);
  }
  await own("threads.erase", { threadId: id });
  gone("chat_thread", id);
});

test("a channel: held by somebody who wrote in it and has left since", async () => {
  const channelId = (await own("channels.create", { name: "Left", visibility: "invite" })).channel.channelId as string;
  const threadId = String(r.d.db!.all(`SELECT "mainThread" AS t FROM chat_channel WHERE id = ?`, channelId)[0]!["t"]);
  await own("channels.members.add", { channelId, personIds: ["usr_noah"] });
  await r.must("member", "chat.post", { threadId, body: "KEEPWORDS by Noah" });
  await own("channels.members.remove", { channelId, personId: "usr_noah" });
  r.d.db!.run(`DELETE FROM chat_thread_member WHERE "thread" = ? AND "principal" = ?`, threadId, "usr_noah"); // leaving can keep a row of who was in it; only his words may count here
  await hold("person", "usr_noah");
  await refused("channels.erase", { channelId });
  there("chat_channel", channelId, "Noah wrote in it");
  await release("person", "usr_noah");
  await own("channels.erase", { channelId });
  gone("chat_channel", channelId);
});

test("a channel: held by itself or by its thread", async () => {
  const c = (await own("channels.create", { name: "Matter", visibility: "invite" })).channel;
  const main = String(r.d.db!.all(`SELECT "mainThread" AS t FROM chat_channel WHERE id = ?`, c.channelId)[0]!["t"]);
  for (const [kind, on] of [["channel", c.channelId], ["thread", main]] as const) {
    await hold(kind, on);
    await refused("channels.erase", { channelId: c.channelId });
    await refused("threads.erase", { threadId: main });
    there("chat_channel", c.channelId, `held by its ${kind}`);
    await release(kind, on);
  }
  await own("channels.erase", { channelId: c.channelId });
  gone("chat_channel", c.channelId);
});

test("a record: its own hold, a hold on the person it is and on who made it", async () => {
  const type = "rt_held";
  await own("schema.apply", { ops: [{ op: "type.create", type, def: { title: "Client", plural: "Clients", icon: "user", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }] } }] });
  const id = (await own("records.create", { type, fields: { name: "Pat" } })).record.id as string;
  await own("records.hold", { type, recordId: id, reason: "Court case" });
  await refused("records.purge", { type, recordId: id });
  await own("records.release_hold", { type, recordId: id });
  await hold("person", id);
  await refused("records.purge", { type, recordId: id });
  await own("records.delete", { type, recordId: id });
  await own("records.purge_trashed", { before: Date.now() + 1000 });
  await release("person", id);
  await hold("person", "usr_olivia"); // who made it
  await refused("records.purge", { type, recordId: id });
  await own("records.purge_trashed", { before: Date.now() + 1000 });
  await release("person", "usr_olivia");
  assert.equal((await own("records.purge", { type, recordId: id })).erased, true, "it was still there");
});

test("a call: held by its contact or by its recording", async () => {
  const rec = await file();
  const contact = "rec_heldcontact1";
  r.d.db!.run(
    `INSERT INTO telephony_call ("id", "numberId", "direction", "from", "to", "state", "startedAt", "contactId", "recordingFileId", "transcript", "summary", "version") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    "cal_held00001", "num_a1b2c3", "in", "+14155550177", "+14155550100", "ended", 1, contact, rec, "KEEPWORDS", "", 0,
  );
  for (const [kind, on] of [["person", contact], ["file", rec]] as const) {
    await hold(kind, on);
    await refused("telephony.call.erase", { callId: "cal_held00001" });
    there("telephony_call", "cal_held00001", `held by its ${kind}`);
    await kept(rec, "the recording");
    await release(kind, on);
  }
  await own("telephony.call.erase", { callId: "cal_held00001" });
  gone("telephony_call", "cal_held00001");
});

/** A conversation with one entry in it, and somebody copied in. */
function conversation(refId: string, kind: "email" | "sms" | "call", contact: string, owner: string, copied: string): void {
  const db = r.d.db!;
  db.run(`INSERT INTO inbox_conversation ("id", "contactId", "ownerId", "version") VALUES (?, ?, ?, 0)`, `cnv_${refId}`, contact, owner);
  db.run(
    `INSERT INTO inbox_item ("id", "conversationId", "kind", "refId", "address", "direction", "at") VALUES (?, ?, ?, ?, ?, ?, ?)`,
    `itm_${refId}`, `cnv_${refId}`, kind, refId, "pat@acme.test", "in", 1,
  );
  db.run(`INSERT INTO inbox_party ("itemId", "contactId") VALUES (?, ?)`, `itm_${refId}`, copied);
}

test("a mail: held by the person it is with, whose mailbox it is, or somebody copied in; its entry in the conversation too", async () => {
  const db = r.d.db!;
  db.run(`INSERT INTO mail_mailbox ("id", "address", "ownerId", "version") VALUES (?, ?, ?, 0)`, "mbx_held0001", "noah@acme.test", "usr_noah");
  db.run(`INSERT INTO mail_message ("id", "mailboxId", "contactId", "subject", "version") VALUES (?, ?, ?, ?, 0)`, "eml_held00001", "mbx_held0001", "rec_mailperson1", "KEEPWORDS");
  conversation("eml_held00001", "email", "rec_mailperson1", "usr_olivia", "rec_copiedin001");
  for (const on of ["rec_mailperson1", "usr_noah", "rec_copiedin001"]) {
    await hold("person", on);
    await refused("mail.message.erase", { messageId: "eml_held00001" });
    there("mail_message", "eml_held00001", `held by ${on}`);
    there("inbox_item", "itm_eml_held00001", `held by ${on}`);
    await release("person", on);
  }
  await own("mail.message.erase", { messageId: "eml_held00001" });
  gone("mail_message", "eml_held00001");
  gone("inbox_item", "itm_eml_held00001");
});

test("a text: held by its contact or by who has the conversation", async () => {
  r.d.db!.run(
    `INSERT INTO telephony_sms ("id", "numberId", "direction", "from", "to", "body", "status", "at", "contactId", "version") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    "sms_held00001", "num_a1b2c3", "in", "+14155550177", "+14155550100", "KEEPWORDS", "delivered", 1, "rec_textperson1",
  );
  conversation("sms_held00001", "sms", "rec_textperson1", "usr_noah", "rec_othertext01");
  for (const on of ["rec_textperson1", "usr_noah"]) {
    await hold("person", on);
    await refused("telephony.sms.erase", { smsId: "sms_held00001" });
    there("telephony_sms", "sms_held00001", `held by ${on}`);
    there("inbox_item", "itm_sms_held00001", `held by ${on}`);
    await release("person", on);
  }
  await own("telephony.sms.erase", { smsId: "sms_held00001" });
  gone("telephony_sms", "sms_held00001");
});

test("what Vyre remembers: held by who it is about or whose memory it is, and an earlier version keeps the newer one", async () => {
  const db = r.d.db!;
  const fact = (id: string, about: string, replaces: string | null) =>
    db.run(
      `INSERT INTO memory_facts (id, layer, owner_ref, subject, text, source_kind, source_ref, source_person, proposed_by, status, learned_at, valid_from, replaces) VALUES (?, 'person', 'usr_olivia', ?, 'KEEPWORDS', 'chat', 'thr_test', 'usr_olivia', 'usr_olivia', 'current', 1, 1, ?)`,
      id, about, replaces,
    );
  fact("fct_held00001", "rec_factperson1", null);
  fact("fct_held00002", "rec_someoneelse", "fct_held00001");
  for (const on of ["rec_factperson1", "usr_olivia"]) {
    await hold("person", on);
    await refused("memory.erase", { factIds: ["fct_held00002"] });
    there("memory_facts", "fct_held00001", `held by ${on}`);
    there("memory_facts", "fct_held00002", `held by ${on}`);
    await release("person", on);
  }
  await own("memory.erase", { factIds: ["fct_held00002"] });
  gone("memory_facts", "fct_held00001");
  gone("memory_facts", "fct_held00002");
});

test("a note an agent keeps: held by whose memory it is, or by its file; the words and the file both stay", async () => {
  const f = await file();
  r.d.db!.run(
    `INSERT INTO memory_notes (note_id, file_id, layer, owner_ref, path, title, area, body, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    "not_held00001", f, "person", "usr_noah", "Notes", "Pat", "notes", "KEEPWORDS", 1,
  );
  const left = () => r.d.db!.all("SELECT note_id FROM memory_notes WHERE note_id = ?", "not_held00001").length;
  for (const [kind, on] of [["person", "usr_noah"], ["file", f]] as const) {
    await hold(kind, on);
    await refused("memory.notes.erase", { noteId: "not_held00001" });
    assert.equal(left(), 1, `held by its ${kind}`);
    await kept(f, `held by its ${kind}`);
    await release(kind, on);
  }
  await own("memory.notes.erase", { noteId: "not_held00001" });
  assert.equal(left(), 0, "after the release it goes");
  gone("files_file", f);
});

test("an agent: a held chat with it, or a held file in its folder, keeps all of it; the page says so before the press", async () => {
  const a = (await own("agents.create", { name: "Desk", role: "Desk." })).agent;
  const id = a.agentId as string;
  const th = (await own("chat.start", { kind: "chat", agentIds: [id] })).thread.threadId as string;
  const inFolder = await file(String(r.d.db!.all(`SELECT "folderId" AS f FROM agents_agent WHERE id = ?`, id)[0]!["f"]));
  await own("agents.delete", { agentId: id });
  for (const [kind, on] of [["thread", th], ["file", inFolder]] as const) {
    await hold(kind, on);
    assert.match(JSON.stringify(await own("agents.delete_preview", { agentId: id })), /on legal hold/);
    await refused("agents.delete_for_good", { agentId: id });
    there("agents_agent", id, `held by a ${kind}`);
    there("chat_thread", th, "its chat");
    await release(kind, on);
  }
  await own("agents.delete_for_good", { agentId: id });
  // the job that clears it runs every 3 seconds, and starts with the question about holds
  await waitFor(async () => {
    return r.d.db!.all("SELECT id FROM chat_thread WHERE id = ?", th).length === 0 || null;
  }, 60_000, () => JSON.stringify(r.d.db!.all("SELECT * FROM agents_erase WHERE agentId = ?", id)));
  gone("chat_thread", th);
});

test("erasing a person's data: only the Owner, in person, with a reason, gets past a hold, and only for that erase", async () => {
  const name = "Quillfeather";
  const make = async () => (await own("files.create", { folderId: root, name: `${name} ${++n}.md`, content: { text: `${name} KEEPWORDS` } })).file.fileId as string;
  const f = await make();
  const bystander = await file();
  await own("files.delete", { fileId: bystander });
  await hold("file", f);
  await hold("file", bystander);
  await r.d.hooks?.pump?.();
  const found = await own("governance.erase.find", { subject: { name } });
  assert.match(JSON.stringify(found), new RegExp(f), "the search finds the file");
  const findingId = found.findingId ?? found.finding?.findingId;
  const press = { findingId, include: ["files"] };
  await refused("governance.erase.apply", press);
  const override = { ...press, overrideHold: { reason: "The client asked in writing" } };
  const agent = await r.act("owner", "governance_erase_apply", override);
  assert.equal(agent.ok, false, "the Owner's own agent is not the Owner");
  for (const who of ["member", "usr_adam"]) assert.notEqual((await r.as(who, "governance.erase.apply", override)).status, 200, `nor is ${who}`);
  await kept(f, "nobody but the Owner");
  await own("governance.erase.apply", override);
  gone("files_file", f);
  await refused("files.purge", { fileId: bystander });
  await kept(bystander, "the reason was for that one erase");
});

test("a Member still deletes their own files, a held one stays, and a guest can delete nothing", async () => {
  const shared = await folder();
  for (const id of ["usr_noah", "usr_tess"]) await own("access.share", { resource: { type: "folder", id: shared }, subject: { kind: "person", id }, level: "edit" });
  const make = async () => (await r.must("member", "files.create", { folderId: shared, name: `member-${++n}.md`, content: { text: "KEEPWORDS" } })).file.fileId as string;
  const [free, held] = [await make(), await make()];
  for (const f of [free, held]) await r.must("member", "files.delete", { fileId: f });
  assert.equal((await r.as("guest", "files.purge", { fileId: free })).status, 403, "a guest has no say over it");
  there("files_file", free, "a guest has no say over it");
  await r.must("member", "files.purge", { fileId: free });
  gone("files_file", free);
  await hold("person", "usr_noah"); // the Owner cannot name a file they cannot open, but can hold everything of the person
  await refused("files.purge", { fileId: held }, "member");
  assert.match(JSON.stringify(await r.must("member", "files.read", { fileId: held, as: "text" })), /KEEPWORDS/);
  await release("person", "usr_noah");
  await r.must("member", "files.purge", { fileId: held });
  gone("files_file", held);
});

test("a record on hold and a guest it is shared with: nothing they try deletes it, also when their role may erase people's data", async () => {
  const type = "contact"; // erasing a person looks for contacts and companies only
  const id = (await own("records.create", { type, fields: { name: "KEEPWORDS Tamsin" } })).record.id as string;
  await own("access.share", { resource: { type: "record", id }, subject: { kind: "person", id: "usr_tess" }, level: "manage" });
  await own("records.hold", { type, recordId: id, reason: "Court case" });
  // the Owner looked for this person, so there is a search that names the held record, and the guest gets hold of its id
  const found = await own("governance.erase.find", { subject: { recordId: id } });
  const records = found.groups.find((g: Any) => g.kind === "records");
  assert.deepEqual([records.count, records.onHold], [1, 1], "the search names the record and says it is on hold");
  const press = { findingId: found.findingId, include: ["records"] };
  const tries = async (): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    for (const [cap, input] of [
      ["records.purge", { type, recordId: id }],
      ["records.purge_trashed", { before: Date.now() + 1000 }],
      ["records.release_hold", { type, recordId: id }],
      ["host.hook.call.records.held", { input: { type, recordId: id } }],
      ["governance.erase.apply", press],
      ["governance.erase.apply", { ...press, overrideHold: { reason: "I say so" } }],
    ] as Array<[string, Record<string, unknown>]>)
      out[cap + ("overrideHold" in input ? " with a reason" : "")] = String((await r.as("guest", cap, input)).data?.error?.code ?? "DONE");
    assert.match(JSON.stringify(await own("records.get", { type, recordId: id })), /KEEPWORDS/);
    return out;
  };
  const no = "permission.role_lacks_permission";
  assert.deepEqual(await tries(), {
    "records.purge": no, "records.purge_trashed": no, "records.release_hold": no,
    "host.hook.call.records.held": "validation.unknown_capability",
    "governance.erase.apply": no, "governance.erase.apply with a reason": no,
  });
  const guest = ((await own("access.roles.list")).roles as Any[]).find((x) => x.name === "Guest");
  const role = (await own("access.roles.create", { name: "Outside counsel", cloneFrom: guest.id })).role;
  const permissions = [...role.permissions, "policy.manage"];
  const seen = await own("access.roles.preview", { roleId: role.id, permissions });
  await own("access.roles.apply", { roleId: role.id, permissions, previewHash: seen.previewHash });
  const seat = { subject: { kind: "person", id: "usr_tess" }, roleId: role.id };
  await own("access.roles.assign", seat);
  try {
    assert.deepEqual(await tries(), {
      "records.purge": "permission.no_grant", "records.purge_trashed": "permission.no_grant", "records.release_hold": no,
      "host.hook.call.records.held": "validation.unknown_capability",
      "governance.erase.apply": "permission.on_hold", // they may press it, are answered that it is on hold, and only the Owner gets past that
      "governance.erase.apply with a reason": "permission.no_grant",
    });
  } finally {
    await own("access.roles.unassign", seat);
  }
});

test("an agent asks to delete a file, the hold comes, then a person says yes: the file stays", async () => {
  const open = async (): Promise<string[]> => (await own("tasks.list", { scope: "mine" })).tasks.map((t: Any) => t.id);
  const ask = async (): Promise<{ fileId: string; taskId: string }> => {
    const fileId = await file();
    await own("files.delete", { fileId });
    const before = new Set(await open());
    await r.act("owner", "files_purge", { fileId });
    const made = (await open()).filter((id) => !before.has(id));
    assert.equal(made.length, 1, "a person is asked");
    return { fileId, taskId: made[0]! };
  };
  const yes = async (taskId: string): Promise<void> => {
    await r.as("owner", "tasks.act", { taskId, action: "approve" });
    for (let i = 0; i < 6; i++) await r.d.hooks?.pump?.();
  };
  const free = await ask();
  await yes(free.taskId);
  gone("files_file", free.fileId);
  const held = await ask();
  await hold("file", held.fileId);
  await yes(held.taskId);
  await kept(held.fileId, "a yes does not lift the hold");
});

test("a message in a held chat is not edited: held by the chat or a person in it; the old words stay, and without a hold it changes", async () => {
  const id = await chat();
  const m = (r.d.db!.all("SELECT id, body FROM chat_message WHERE thread = ? AND author = 'usr_olivia'", id) as Any[]).find((x) => String(x.body).includes("KEEPWORDS"));
  const body = () => String((r.d.db!.all("SELECT body FROM chat_message WHERE id = ?", m.id)[0] as Any).body);
  for (const [kind, on] of [["thread", id], ["person", "usr_olivia"]] as const) {
    await hold(kind, on);
    await refused("chat.edit", { threadId: id, messageId: m.id, body: "changed" });
    assert.match(body(), /KEEPWORDS/, `held by its ${kind}`);
    await release(kind, on);
  }
  await own("chat.edit", { threadId: id, messageId: m.id, body: "changed" });
  assert.equal(body(), "changed");
});

test("a person on hold is not taken out while that would empty their own memories; nothing of the removal has begun; released, they go", async () => {
  const who = "usr_mia";
  r.d.db!.run(
    `INSERT INTO memory_facts (id, layer, owner_ref, subject, text, source_kind, source_ref, source_person, proposed_by, status, learned_at, valid_from) VALUES ('fct_held00009', 'person', ?, ?, 'KEEPWORDS', 'chat', 'thr_test', ?, ?, 'current', 1, 1)`,
    who, who, who, who,
  );
  const text = () => String((r.d.db!.all("SELECT text FROM memory_facts WHERE id = 'fct_held00009'")[0] as Any).text);
  const isOut = () => r.d.db!.all("SELECT person_id FROM members_status WHERE person_id = ?", who).length > 0;
  await hold("person", who);
  await refused("members.remove", { personId: who, plan: [] });
  assert.equal(text(), "KEEPWORDS");
  assert.equal(isOut(), false, "they can still sign in");
  await release("person", who);
  await own("members.remove", { personId: who, plan: [] });
  assert.equal(text(), "");
  assert.equal(isOut(), true);
});
