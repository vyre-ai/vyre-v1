// What a stranger sends in (kernel law 6): a mail, a file, an invitation, a form. It is known as theirs however it is reached, and our own things stay ours.
import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../generated/registry.ts";
import { fail } from "../src/routes/errors.ts";
import { id, agent, cap, about, get, world, person, list } from "./text-source-kit.ts";

test("a mail, a customer's chat, an invitation, a call: seen in any answer it marks the chat, also one that was here before labels; sending one does not", async () => {
  const w = world(),
    s = w.open();
  for (const [i, kind] of ["eml", "cnv", "cev", "sms", "cal", "dlv"].entries()) {
    await s.read(list("search.query"), {}, { hits: [{ id: id(kind, 1) }] }, agent(`thr_kind0${i}`));
    assert.equal(w.marked(`thr_kind0${i}`), true, kind);
  }
  await s.read(cap("mail.send", { effects: "outward" }), {}, { messageId: id("eml", 1) }, agent("thr_sender"));
  assert.equal(w.marked("thr_sender"), false, "its own mail going out");
  await s.read(list("calendar.list_calendars"), {}, { calendars: [{ id: id("cld", 1) }] }, agent("thr_sender"));
  assert.equal(w.marked("thr_sender"), false, "the calendar itself");
});

test("what a stranger brings in is marked whoever carries it: the arrival and all it makes on the way, never the mailbox, calendar or form it came through", async () => {
  const w = world(),
    s = w.open(),
    [contact, file, box, form, folder] = ["rec", "fil", "mbx", "frm", "fld"].map((k) => id(k, 1)) as [string, string, string, string, string];
  const inside = person({ outside: "inbox.match_new", depth: 1 });
  await s.begin(cap("records.create"), {}, inside)!.wrote([about(contact), about(form), about(folder)], {});
  await s
    .begin(cap("mail.attachment.save", { emits: [], resource: { type: "mailbox", id: "/mailboxId" } }), { mailboxId: box }, inside)!
    .wrote([], { fileId: file });
  for (const [i, [thing, outside]] of ([[contact, true], [file, true], [box, false], [form, false], [folder, false]] as const).entries()) {
    await s.read(get, { id: thing }, {}, agent(`thr_r0000${i}`));
    assert.equal(w.marked(`thr_r0000${i}`), outside, thing);
  }
  assert.equal(s.begin(cap("records.create"), {}, person()), null, "a person's own work is not marked");
});

test("our own contact stays ours when a stranger's mail is matched to it; one the arrival wrote into does not", async () => {
  const w = world(),
    s = w.open(),
    [named, changed] = [id("rec", 1), id("rec", 2)] as [string, string];
  const link = cap("inbox.link_message", { emits: ["conversation.matched"] });
  await s.begin(link, {}, person({ outside: "mail.ingest" }))!.wrote([{ type: "conversation.matched", entity: "record", entityId: named, payload: { recordId: named } }], { contactId: named });
  const update = cap("records.update", { emits: ["record.updated"] });
  await s.begin(update, { recordId: changed }, person({ outside: "forms.submit" }))!.wrote([{ type: "record.updated", entity: "record", entityId: changed, payload: { recordId: changed } }], {});
  await s.read(get, { id: named }, {}, agent("thr_named1"));
  assert.equal(w.marked("thr_named1"), false, "only named");
  await s.read(get, { id: changed }, {}, agent("thr_chang1"));
  assert.equal(w.marked("thr_chang1"), true, "written into");
});

test("a stranger's issue a person hands to an agent: the task that repeats its words is the stranger's too", async () => {
  for (const [i, name] of ["github.issue.assign_agent", "github.pull_request.ask_author_fix"].entries()) {
    const w = world(),
      s = w.open(),
      task = id("tsk", w.clock.t);
    const c = registry.capabilities.find((x) => x.name === name)!;
    await s.begin(c, { recordId: id("rec", 1) }, person())!.wrote([{ type: "github.issue_assigned", entity: "record", entityId: id("rec", 1), payload: { taskId: task } }], { taskId: task });
    await s.read(get, { taskId: task }, {}, agent(`thr_task0${i}`));
    assert.equal(w.marked(`thr_task0${i}`), true, name);
  }
});

test("a copy of a stranger's file is a stranger's file, also when a person made the copy", async () => {
  const w = world(),
    s = w.open(),
    [first, copy, ours] = [id("fil", 1), id("fil", 2), id("fil", 3)] as [string, string, string];
  const c = cap("files.copy", { emits: ["file.created"] });
  await s.begin(cap("files.create"), {}, person({ outside: "mail.attachment.save" }))!.wrote([about(first)], {});
  await s.begin(c, { fileId: first }, person())!.wrote([about(copy)], {});
  assert.equal(s.begin(c, { fileId: ours }, person()), null);
  await s.read(get, { fileId: copy }, {}, agent("thr_other1"));
  assert.equal(w.marked("thr_other1"), true);
});

test("what was here before labels: a contact a form made, a booking, a file from a mounted drive, a record another app keeps in step", async () => {
  const w = world(),
    [formed, booked, mounted, synced, ours] = [id("rec", 1), id("rec", 2), id("fil", 3), id("rec", 4), id("rec", 5)] as [string, string, string, string, string];
  let s = w.open();
  await s.read(get, { id: formed }, {}, agent("thr_none01")); // a Space without those parts: no table, no failure
  assert.equal(w.marked("thr_none01"), false);
  w.sql(`CREATE TABLE forms_submission (record_id TEXT); INSERT INTO forms_submission VALUES ('${formed}');
    CREATE TABLE forms_booking (record_id TEXT); INSERT INTO forms_booking VALUES ('${booked}');
    CREATE TABLE mounts_item (file_id TEXT); INSERT INTO mounts_item VALUES ('${mounted}');`);
  w.space.exec(`CREATE TABLE sy_links (local_id TEXT); INSERT INTO sy_links VALUES ('${synced}');`);
  s = w.open();
  for (const [i, [thing, outside]] of ([[formed, true], [booked, true], [mounted, true], [synced, true], [ours, false]] as const).entries()) {
    await s.read(get, {}, { row: { id: thing } }, agent(`thr_r0000${i}`));
    assert.equal(w.marked(`thr_r0000${i}`), outside, String(i));
  }
});

test("somebody who arrives is not text: starting a company or signing in labels no person; what an agent writes about a person after a stranger's words still does", async () => {
  const w = world(),
    s = w.open(),
    [owner, note] = [id("usr", 1), id("rec", 1)];
  const nobody = { space: "spc_a", principal: { kind: "actor", id: "act_anon_1" } } as never;
  const claim = cap("identity.claim_owner", { emits: ["principal.created"] });
  await s.begin(claim, {}, nobody)!.wrote([about(owner), about(note)], { personId: owner });
  await s.read(get, { id: owner }, {}, agent("thr_forowner"));
  assert.equal(w.marked("thr_forowner"), false, "an agent works for the owner of a new company");
  await s.read(get, { id: note }, {}, agent("thr_fornote1"));
  assert.equal(w.marked("thr_fornote1"), true, "a thing that came in on the way is still a stranger's");

  w.mark("thr_mail01");
  await s.begin(cap("people.update"), { personId: owner }, agent("thr_mail01"))!.wrote([about(owner)], {});
  await s.read(get, { id: owner }, {}, agent("thr_reads01"));
  assert.equal(w.marked("thr_reads01"), true, "a stranger's words in somebody's profile");
});

test("news that only names a person leaves no label on them: a notice about a stranger's task that closed; any other news still does", async () => {
  const w = world(),
    s = w.open(),
    owner = id("usr", 1);
  w.mark("thr_mail01");
  const told = (type: string) => ({ type, entity: owner, payload: { person: owner } }) as never;
  const reads = async (thread: string) => (await s.read(get, { id: owner }, {}, agent(thread)), w.marked(thread));
  for (const [i, type] of ["notification.seen", "notification.capped", "away.cleared", "channel.member_added", "channel.member_removed"].entries()) {
    await s.begin(cap("chat.post", { emits: [type] }), {}, agent("thr_mail01"))!.wrote([told(type)], {});
    assert.equal(await reads(`thr_clean${i}`), false, type);
  }
  // both at once: the harmless news covers for nothing beside it
  await s.begin(cap("chat.post", { emits: ["notification.seen", "member.removed"] }), {}, agent("thr_mail01"))!.wrote([told("notification.seen"), told("member.removed")], {});
  assert.equal(await reads("thr_other01"), true, "news nobody looked at keeps labelling");
});

test("a company that already carries the wrong label loses it once, and keeps every other", async () => {
  const w = world(),
    s = w.open(),
    [owner, told, note] = [id("usr", 1), id("usr", 2), id("rec", 1)];
  w.sql(`INSERT INTO gate_text_source (id, source, thread_id, at) VALUES
    ('${owner}', 'outside:identity.claim_owner', NULL, 1), ('${told}', 'mail.message.get', 'thr_mail01', 1), ('${note}', 'outside:forms.submit', NULL, 1)`);
  w.sql(fs.readFileSync(new URL("../../modules/gate/migrations/0007_people_are_not_text.sql", import.meta.url), "utf8"));
  for (const [i, [thing, outside]] of ([[owner, false], [told, true], [note, true]] as const).entries()) {
    await s.read(get, { id: thing }, {}, agent(`thr_o0000${i}`));
    assert.equal(w.marked(`thr_o0000${i}`), outside, thing);
  }
});

test("a label a closed task's notice left on a person is taken off once; one an agent wrote, or that no notice explains, stays", async () => {
  const w = world(),
    s = w.open(),
    [told, wrote, early, late, note] = [id("usr", 1), id("usr", 2), id("usr", 3), id("usr", 4), id("rec", 1)];
  w.sql(`CREATE TABLE notifications_items (person TEXT, seen_at INTEGER);
    INSERT INTO notifications_items VALUES ('${told}', 5000), ('${wrote}', 5000), ('${early}', 5000), ('${late}', 5000), ('${note}', 5000);
    INSERT INTO gate_text_source (id, source, thread_id, at) VALUES ('${told}', 'inbox.needs_match', NULL, 5003), ('${wrote}', 'mail.message.get', 'thr_mail01', 5003),
      ('${early}', 'inbox.needs_match', NULL, 4999), ('${late}', 'inbox.needs_match', NULL, 6001), ('${note}', 'inbox.needs_match', NULL, 5003)`);
  w.sql(fs.readFileSync(new URL("../../modules/notifications/migrations/0009_people_are_not_text.sql", import.meta.url), "utf8"));
  for (const [i, [thing, outside]] of ([[told, false], [wrote, true], [early, true], [late, true], [note, true]] as const).entries()) {
    await s.read(get, { id: thing }, {}, agent(`thr_o0000${i}`));
    assert.equal(w.marked(`thr_o0000${i}`), outside, `${i}`);
  }
});

test("a refused sign-in leaves no row behind and covers nothing made beside it; the news of it, with the name they typed, is a stranger's", async () => {
  const w = world(),
    s = w.open();
  const nobody = { space: "spc_a", principal: { kind: "actor", id: "act_anon" }, preAuth: true } as never;
  const refuse = (name: string, code: Parameters<typeof fail>[0]) => {
    const work = s.begin(cap(name), {}, nobody)!;
    const beside = id("tsk", (w.clock.t += 5)),
      news = id("evt", w.clock.t);
    work.failed(fail(code, "0".repeat(32)), [{ id: news }]);
    w.clock.t += 5;
    return { beside, news };
  };
  const seen = async (what: string, t: string) => (await s.read(get, { id: what }, {}, agent(t), w.clock.t), w.marked(t));
  const no = refuse("identity.sign_in", "auth.bad_credentials");
  assert.deepEqual([await seen(no.beside, "thr_r00001"), await seen(no.news, "thr_r00002")], [false, true]);
  // anything else may have come after something was saved
  const broke = refuse("identity.sign_in", "internal.unexpected"),
    form = refuse("forms.submit", "auth.expired");
  assert.deepEqual([await seen(broke.beside, "thr_r00003"), await seen(form.beside, "thr_r00004")], [true, true]);
});
