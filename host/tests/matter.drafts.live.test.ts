// One matter, one agent, on a real server: what happens to the hold, the warning and the title when a waiting email or draft is changed.
import test from "node:test";
import assert from "node:assert/strict";
import type { Daemon } from "../src/daemon/daemon.ts";
import { SCOUT, HELPER, call, card, dataDir, mailbox, ok, server, setUp, text, yes } from "./matter-rig.ts";
import type { Answer } from "./matter-rig.ts";

const revise = async (d: Daemon, r: Answer, change: Record<string, unknown>): Promise<void> => {
  const hold = d.db!.all("SELECT id FROM gate_holds WHERE task_id = ?", r.data["taskId"] as string)[0] as { id: string };
  await ok(d, "/v1/gate/holds/revise", { taskId: r.data["taskId"], holdId: hold.id, body: "Hello again", ...change, idempotencyKey: `edit-${hold.id}-${JSON.stringify(change)}` });
};
const WROTE = /Scout is writing, or wrote in the last day, to ana@acme\.test\./;

test("the warning that another agent writes to this person stays when the card is drawn again, and comes when an edit points it at one", { timeout: 180_000 }, async () => {
  const sent = { texts: 0 };
  const dir = dataDir();
  let d = await server(dir, sent);
  try {
    await setUp(d);
    let mail = await mailbox(d);
    assert.equal((await mail(SCOUT, "ana@acme.test", "Visit")).data["status"], "held");
    const second = await mail(HELPER, "ana@acme.test", "Invoice");
    assert.match(await card(d, second.data["taskId"]), WROTE);
    await revise(d, second, {});
    assert.match(await card(d, second.data["taskId"]), WROTE, "only the words were edited");

    const third = await mail(HELPER, "bob@acme.test", "Parking");
    assert.doesNotMatch(await card(d, third.data["taskId"]), /is writing, or wrote/);
    await revise(d, third, { to: ["ana@acme.test"] });
    assert.match(await card(d, third.data["taskId"]), WROTE, "the edit points it at somebody another agent writes to");
    await revise(d, third, { to: ["bob@acme.test"] });
    assert.doesNotMatch(await card(d, third.data["taskId"]), /is writing, or wrote/, "and pointed away again, the warning goes");

    // what the card stands on changed while it waited: Allow draws it again and sends nothing
    d.db!.run("UPDATE gate_holds SET stands = ? WHERE task_id = ?", "old.old", second.data["taskId"] as string);
    assert.notEqual((await yes(d, second.data["taskId"])).status, 200);
    assert.match(await card(d, second.data["taskId"]), WROTE, "drawn again at Allow");

    // the server died while sending: the card is drawn again at the start
    d.db!.run("UPDATE gate_holds SET sending_at = 1 WHERE task_id = ?", second.data["taskId"] as string);
    await d.stop();
    d = await server(dir, sent);
    const end = Date.now() + 30_000;
    while (!/may already have been sent/i.test(await card(d, second.data["taskId"])) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    assert.match(await card(d, second.data["taskId"]), /is writing, or wrote in the last day, to ana@acme\.test\./, "drawn again at the start");
  } finally {
    await d.stop();
  }
});

test("a waiting email changed to go to somebody else is titled with the new person", { timeout: 120_000 }, async () => {
  const sent = { texts: 0 };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const mail = await mailbox(d);
    const first = await mail(SCOUT, "bob@acme.test", "Visit");
    const hold = d.db!.all("SELECT id FROM gate_holds WHERE task_id = ?", first.data["taskId"] as string)[0] as { id: string };
    await ok(d, "/v1/gate/holds/revise", { taskId: first.data["taskId"], holdId: hold.id, body: "Hello there", to: ["ana@acme.test"], idempotencyKey: "edit-1" });
    const task = (await ok(d, "/v1/tasks/get", { taskId: first.data["taskId"] }))["task"] as { title: string; summary?: string };
    assert.match(task.title, /ana@acme/, task.title);
    assert.doesNotMatch(`${task.title} ${task.summary ?? ""}`, /bob@/);
    assert.doesNotMatch(JSON.stringify(await ok(d, "/v1/gate/holds/list", { states: ["held"] })), /bob@/);
  } finally {
    await d.stop();
  }
});

test("a saved draft that changed while it waited keeps the line about who else is writing", { timeout: 120_000 }, async () => {
  const sent = { texts: 0 };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const box = await ok(d, "/v1/mail/mailbox/create", { kind: "shared", title: "Drafts", address: "drafts@mail.vyre.test", provider: "inbound_only", privacy: "space", idempotencyKey: "mb-d" });
    const mailboxId = (box["mailbox"] as { id: string }).id;
    d.db!.run(`INSERT INTO mail_domain (id, name, provider, spf, dkim, dmarc, verified, "isDefault", records, "checkedAt", version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, "dom_mailvyretest", "mail.vyre.test", "resend", "pass", "pass", "pass", 1, 1, "[]", Date.now(), 1, Date.now(), null);
    for (const id of ["agt_scout", "agt_helper"]) await ok(d, "/v1/access/share", { resource: { type: "mailbox", id: mailboxId }, subject: { kind: "agent", id }, level: "use", idempotencyKey: `mbd-${id}` });
    await call(d, "/v1/mail/send", { mailboxId, to: [{ address: "ana@acme.test" }], subject: "Visit", text: "Hello there", idempotencyKey: "s1" }, SCOUT);
    const draft = { mailboxId, to: [{ address: "ana@acme.test" }], subject: "Bill", text: "Hello there" };
    const made = await call(d, "/v1/mail/draft", { ...draft, idempotencyKey: "dr1" }, HELPER);
    const draftId = (made.data["draftId"] ?? (made.data["message"] as { id?: string } | undefined)?.id) as string;
    assert.ok(draftId, JSON.stringify(made));
    const held = await call(d, "/v1/mail/send", { mailboxId, draftId, to: draft.to, subject: draft.subject, text: draft.text, idempotencyKey: "s2" }, HELPER);
    assert.equal(held.data["status"], "held", JSON.stringify(held));
    assert.match(await card(d, held.data["taskId"]), /is writing, or wrote/);
    await call(d, "/v1/mail/draft", { ...draft, draftId, text: "Changed words", idempotencyKey: "dr2" }, HELPER);
    assert.notEqual((await yes(d, held.data["taskId"])).status, 200, "the words changed, so nothing is sent");
    const after = await card(d, held.data["taskId"]);
    assert.match(after, /Changed words/);
    assert.match(after, /is writing, or wrote/);
  } finally {
    await d.stop();
  }
});

test("a saved draft sent to somebody else while it waited moves the hold and the title, and says why it cannot go to a taken person", { timeout: 120_000 }, async () => {
  const sent = { texts: 0 };
  const d = await server(dataDir(), sent);
  try {
    await setUp(d);
    const box = await ok(d, "/v1/mail/mailbox/create", { kind: "shared", title: "Drafts", address: "drafts@mail.vyre.test", provider: "inbound_only", privacy: "space", idempotencyKey: "mb-d" });
    const mailboxId = (box["mailbox"] as { id: string }).id;
    d.db!.run(`INSERT INTO mail_domain (id, name, provider, spf, dkim, dmarc, verified, "isDefault", records, "checkedAt", version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, "dom_mailvyretest", "mail.vyre.test", "resend", "pass", "pass", "pass", 1, 1, "[]", Date.now(), 1, Date.now(), null);
    for (const id of ["agt_scout", "agt_helper"]) await ok(d, "/v1/access/share", { resource: { type: "mailbox", id: mailboxId }, subject: { kind: "agent", id }, level: "use", idempotencyKey: `mbd-${id}` });
    const draft = { mailboxId, to: [{ address: "ana@acme.test" }], subject: "Bill", text: "Hello there" };
    const made = await call(d, "/v1/mail/draft", { ...draft, idempotencyKey: "dr1" }, HELPER);
    const draftId = (made.data["draftId"] ?? (made.data["message"] as { id?: string } | undefined)?.id) as string;
    const held = await call(d, "/v1/mail/send", { mailboxId, draftId, to: draft.to, subject: draft.subject, text: draft.text, idempotencyKey: "s2" }, HELPER);
    assert.equal(held.data["status"], "held", JSON.stringify(held));
    const people = (): string => JSON.stringify(d.db!.all("SELECT person_key FROM gate_matter WHERE task_id = ?", held.data["taskId"] as string));
    await call(d, "/v1/mail/draft", { ...draft, draftId, to: [{ address: "bob@acme.test" }], idempotencyKey: "dr2" }, HELPER);
    assert.notEqual((await yes(d, held.data["taskId"])).status, 200, "the receiver changed, so nothing is sent");
    assert.match(people(), /bob@acme/);
    assert.doesNotMatch(people(), /ana@acme/, "the first person is free");
    const task = (await ok(d, "/v1/tasks/get", { taskId: held.data["taskId"] }))["task"] as { title: string };
    assert.match(task.title, /bob@acme/, task.title);
    // the draft is then pointed at somebody another agent writes to: the refusal says the draft changed
    await call(d, "/v1/mail/send", { mailboxId, to: [{ address: "cy@acme.test" }], subject: "Bill", text: "Hello there", idempotencyKey: "s3" }, SCOUT);
    await call(d, "/v1/mail/draft", { ...draft, draftId, to: [{ address: "cy@acme.test" }], idempotencyKey: "dr3" }, HELPER);
    const refused = await yes(d, held.data["taskId"]);
    assert.notEqual(refused.status, 200);
    assert.match(JSON.stringify(refused), /The draft was changed/);
  } finally {
    await d.stop();
  }
});
