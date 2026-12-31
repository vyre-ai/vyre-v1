// Editing a held message (lane l-chrome2a): the hold carries who, how and what in a person's words; the person who handles it rewrites the words, the approval is bound to the new ones, the card says it was
// edited by them, and approving sends the edited text. The agent cannot edit, a held act that is not a message cannot be edited, and an approval given before the edit no longer opens it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bob, bot, parkInput } from "../fixtures/seed.ts";
import { bindPayloadHash } from "../../../lib/payload-hasher.ts";
import { findHold } from "../projections.ts";

const DM = { to: "usr_bob", body: "Hi **Bob**,\n\n- one\n- two", timing: "online" };
const hashOf = (
  cap: string,
  v: number,
  input: unknown,
  principal: { id: string },
  actingFor: string | undefined,
): string => `h:${cap}:${v}:${JSON.stringify(input)}:${principal.id}:${actingFor ?? ""}`;

async function parked(h: Harness, over: Record<string, unknown> = {}) {
  // what a held call points at is read again before an edit, as before a yes
  h.callee("mail.mailbox.get", () => ({ mailbox: { address: "a@lind.example" } }));
  h.callee("calendar.list_calendars", () => ({ calendars: [{ id: "primary", title: "Work" }] }));
  h.callee("connections.get", () => ({ connection: { title: "Google" } }));
  const input = parkInput({ capName: "chat.message_person", input: DM, ...over });
  input["payloadHash"] = hashOf(
    String(input["capName"]),
    1,
    input["input"],
    input["principal"] as { id: string },
    input["actingFor"] as string | undefined,
  );
  return { input, p: (await h.call("gate.park", input, as(bot))) as { holdId: string; taskId: string } };
}
const person = (p: { id: string }) => ({ id: p.id, kind: "person" as const, device: "dev_1" });

test("a held message's card carries who, how and what, in a person's words, and the raw call beside it", async () => {
  const h = harness();
  await parked(h);
  const block = (h.callsTo("tasks.create")[0]!.input.blocks as Array<{ data: Record<string, any> }>)[0]!.data;
  assert.deepEqual(block["outward"], {
    channel: "message",
    to: [{ kind: "person", id: "usr_bob" }],
    body: DM.body,
    bodyField: "body",
    schedule: { kind: "online" },
  });
  assert.equal(block["cap"], "chat.message_person");
  assert.deepEqual(block["input"], DM, "the exact act that was held is still there");
});

test("the person who handles it rewrites the words: the stored call, the hash and the card change together, and the card says who edited", async () => {
  bindPayloadHash(hashOf);
  try {
    const h = harness();
    h.callee("tasks.held_revise", () => ({ ok: true }));
    const { p } = await parked(h);
    const r = await h.call(
      "gate.holds.revise",
      { holdId: p.holdId, taskId: p.taskId, body: "Hi Bob, short version." },
      person(alice),
    );
    assert.equal(r.ok, true);
    const call = h.callsTo("tasks.held_revise")[0]!.input as {
      taskId: string;
      payloadHash: string;
      blocks: Array<{ data: Record<string, any> }>;
    };
    assert.equal(call.taskId, p.taskId);
    assert.equal(
      call.payloadHash,
      hashOf("chat.message_person", 1, { ...DM, body: "Hi Bob, short version." }, bot, alice.id),
      "the approval is bound to the new words, as the same caller and the person it acts for",
    );
    assert.equal(call.blocks[0]!.data["outward"].body, "Hi Bob, short version.");
    assert.equal(call.blocks[0]!.data["outward"].edited.by, alice.id);
    assert.deepEqual(call.blocks[0]!.data["input"], { ...DM, body: "Hi Bob, short version." });
    const stored = findHold(h.ctxFor(null, { id: alice.id, kind: "person" }).db, p.holdId)!;
    assert.deepEqual(stored.input, { ...DM, body: "Hi Bob, short version." });
    assert.equal(stored.payloadHash, call.payloadHash);
    assert.equal(h.events.find((e) => e.name === "gate.revised")?.payload["by"], alice.id);
    assert.ok(
      String(h.events.find((e) => e.name === "gate.revised")?.payload["was"]).length > 0 &&
        String(h.events.find((e) => e.name === "gate.revised")?.payload["now"]).length > 0,
      "the audit log keeps the original and the revised words",
    );
  } finally {
    bindPayloadHash(null);
  }
});

test("approving after the edit sends the edited words, and an approval given before the edit no longer opens it", async () => {
  bindPayloadHash(hashOf);
  try {
    const h = harness();
    h.callee("tasks.held_revise", () => ({ ok: true }));
    h.callee("chat.message_person", () => ({ state: "sent" }));
    const { input, p } = await parked(h);
    const claims = (hash: unknown) =>
      h.sealToken({
        task: p.taskId,
        hold: p.holdId,
        decision: "dec_1",
        hash,
        by: alice.id,
        forPerson: null,
        device: "dev_1",
        exp: h.now() + 600_000,
      });
    const early = claims(input["payloadHash"]);
    await h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "Edited words." }, person(alice));
    await assert.rejects(
      h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken: early }, person(alice)),
      (e) => {
        assert.equal(reasonOf(e), "token_mismatch");
        return true;
      },
    );
    const fresh = claims(hashOf("chat.message_person", 1, { ...DM, body: "Edited words." }, bot, alice.id));
    await h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken: fresh }, person(alice));
    assert.equal(
      (h.callsTo("chat.message_person")[0]!.input as { body: string }).body,
      "Edited words.",
      "what went out is what was edited",
    );
  } finally {
    bindPayloadHash(null);
  }
});

test("refused: the agent, someone who does not handle it, a held act that is not a message, empty words, a hold already decided", async () => {
  bindPayloadHash(hashOf);
  try {
    const h = harness({ authorize: () => false });
    h.callee("tasks.held_revise", () => ({ ok: true }));
    const { p } = await parked(h);
    const rev = (who: object, body = "x") =>
      h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body }, who as never);
    await assert.rejects(rev(as(bot)), (e) => codeOf(e) === "permission.no_grant");
    await assert.rejects(rev(person(bob)), (e) => codeOf(e) === "permission.no_grant");
    await assert.rejects(rev(person(alice), "   "), (e) => reasonOf(e) === "empty");
    const other = await parked(h, {
      capName: "files.write",
      input: { fileId: "fil_1", content: { text: "x" } },
      act: "approve",
      decisionId: "dec_2",
    });
    await assert.rejects(
      h.call("gate.holds.revise", { holdId: other.p.holdId, taskId: other.p.taskId, body: "y" }, person(alice)),
      (e) => reasonOf(e) === "not_a_message",
    );
    await h.call("gate.deny", { holdId: p.holdId, taskId: p.taskId, mode: "drop" }, person(alice));
    await assert.rejects(rev(person(alice)), (e) => reasonOf(e) === "not_held");
    assert.equal(h.callsTo("tasks.held_revise").length, 0, "nothing was rewritten");
  } finally {
    bindPayloadHash(null);
  }
});

test("an email is edited in its text and loses its HTML; a refused card rewrite leaves the hold as it was", async () => {
  bindPayloadHash(hashOf);
  try {
    const h = harness();
    const mail = {
      mailboxId: "mbx_1",
      to: [{ address: "alina@example.com" }],
      subject: "Deed",
      text: "old",
      html: "<p>old</p>",
    };
    const { p } = await parked(h, { capName: "mail.send", input: mail });
    h.callee("tasks.held_revise", () => {
      throw new Error("the task refused");
    });
    await assert.rejects(
      h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "new" }, person(alice)),
    );
    assert.deepEqual(findHold(h.ctxFor(null, { id: alice.id, kind: "person" }).db, p.holdId)!.input, mail, "unchanged");
    h.callee("tasks.held_revise", () => ({ ok: true }));
    await h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "new" }, person(alice));
    assert.deepEqual(findHold(h.ctxFor(null, { id: alice.id, kind: "person" }).db, p.holdId)!.input, {
      mailboxId: "mbx_1",
      to: [{ address: "alina@example.com" }],
      subject: "Deed",
      text: "new",
    });
  } finally {
    bindPayloadHash(null);
  }
});

test("a calendar event's title and agenda can be edited, its agenda may be empty, and the invitees and time stay as they were", async () => {
  bindPayloadHash(hashOf);
  try {
    const h = harness();
    h.callee("tasks.held_revise", () => ({ ok: true }));
    const ev = {
      connectionId: "con_1",
      calendarId: "primary",
      summary: "Prep",
      description: "Old agenda",
      attendees: [{ email: "a@b.c" }],
      start: { dateTime: "2026-11-04T14:00:00Z" },
      end: { dateTime: "2026-11-04T15:00:00Z" },
      idempotencyKey: "k",
    };
    const { p } = await parked(h, { capName: "google.calendar.create_event", input: ev, decisionId: "dec_ev" });
    const r = await h.call(
      "gate.holds.revise",
      { holdId: p.holdId, taskId: p.taskId, body: "", title: "Prep, moved" },
      person(alice),
    );
    assert.equal(r.ok, true);
    const call = h.callsTo("tasks.held_revise")[0]!.input as { blocks: Array<{ data: Record<string, any> }> }; // eslint-disable-line @typescript-eslint/no-explicit-any
    assert.deepEqual(call.blocks[0]!.data["input"], { ...ev, summary: "Prep, moved", description: "" });
    assert.equal(call.blocks[0]!.data["outward"].event.title, "Prep, moved");
    await assert.rejects(
      h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "x", title: " " }, person(alice)),
      (e) => reasonOf(e) === "empty_title",
    );
  } finally {
    bindPayloadHash(null as never);
  }
});

test("the stored call changes before the card does, so a yes in between never sends the old words", async () => {
  bindPayloadHash(hashOf);
  try {
    const h = harness();
    const { p } = await parked(h);
    const db = h.ctxFor(null, { id: alice.id, kind: "person" }).db;
    let storedAtCard: unknown;
    h.callee("tasks.held_revise", () => {
      storedAtCard = findHold(db, p.holdId)!.input;
      return { ok: true };
    });
    await h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "Short." }, person(alice));
    assert.deepEqual(storedAtCard, { ...DM, body: "Short." });
  } finally {
    bindPayloadHash(null);
  }
});

test("a yes that got there first refuses the edit and leaves the card as it was", async () => {
  const h = harness();
  const { p } = await parked(h);
  const db = h.ctxFor(null, { id: alice.id, kind: "person" }).db;
  /* the send starts while the edit is still working out its new hash */
  bindPayloadHash((...a) => {
    db.run("UPDATE gate_holds SET sending_at = 1 WHERE id = ?", p.holdId);
    return hashOf(...(a as Parameters<typeof hashOf>));
  });
  try {
    h.callee("tasks.held_revise", () => ({ ok: true }));
    await assert.rejects(
      h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "Short." }, person(alice)),
      (e) => reasonOf(e) === "sending",
    );
    assert.equal(h.callsTo("tasks.held_revise").length, 0);
    assert.deepEqual(findHold(db, p.holdId)!.input, DM);
  } finally {
    bindPayloadHash(null);
  }
});

test("when the card will not change, the stored call goes back to the old words", async () => {
  bindPayloadHash(hashOf);
  try {
    const h = harness();
    const { p } = await parked(h);
    const db = h.ctxFor(null, { id: alice.id, kind: "person" }).db;
    const was = findHold(db, p.holdId)!.payloadHash;
    h.callee("tasks.held_revise", () => {
      throw new Error("no");
    });
    await assert.rejects(h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "Short." }, person(alice)));
    assert.deepEqual(findHold(db, p.holdId)!.input, DM);
    assert.equal(findHold(db, p.holdId)!.payloadHash, was);
  } finally {
    bindPayloadHash(null);
  }
});

const MAIL = { mailboxId: "mbx_1", to: [{ address: "maya@lind.example", name: "Maya Lind" }], subject: "New prices", text: "old" };
async function heldMail(h: Harness, input: Record<string, unknown> = MAIL) {
  h.callee("tasks.held_revise", () => ({ ok: true }));
  const { p } = await parked(h, { capName: "mail.send", input });
  const edit = (over: Record<string, unknown>) => h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "new", ...over }, person(alice));
  const stored = () => findHold(h.ctxFor(null, { id: alice.id, kind: "person" }).db, p.holdId)!.input as Record<string, unknown>;
  return { edit, stored };
}

test("who it goes to, the subject and formatted words are edited, and the call holds exactly what will be sent", async () => {
  bindPayloadHash(hashOf);
  try {
    const h = harness();
    const { edit, stored } = await heldMail(h);
    await edit({ to: ["maya@lind.example", "sam@lind.example"], cc: ["dee@lind.example"], subject: "Prices from January", html: "Hi <b>Maya</b><div>see <a href=\"https://x.example/p\">this</a></div><script>S</script>" });
    assert.deepEqual(stored(), {
      mailboxId: "mbx_1",
      to: [{ address: "maya@lind.example", name: "Maya Lind" }, { address: "sam@lind.example" }],
      cc: [{ address: "dee@lind.example" }],
      subject: "Prices from January",
      text: "Hi Maya\n\nsee this (https://x.example/p)",
      html: "<p>Hi <strong>Maya</strong></p><p>see <a href=\"https://x.example/p\">this</a></p>",
    });
    assert.equal(h.callsTo("mail.draft").length, 0, "there is no saved draft to change");
  } finally {
    bindPayloadHash(null);
  }
});

test("an address that is not one, no address at all, or a mail edit of a message that is not a mail is refused and nothing changes", async () => {
  bindPayloadHash(hashOf);
  try {
    const h = harness();
    const { edit, stored } = await heldMail(h);
    for (const [over, why] of [
      [{ to: ["maya"] }, "bad_address"],
      [{ to: ["a@x.example, b@x.example"] }, "bad_address"],
      [{ cc: ["Eve <eve@x.example>"] }, "bad_address"],
      [{ to: [] }, "no_recipient"],
      [{ html: "<p><br></p>" }, "empty"],
    ] as const)
      await assert.rejects(edit(over), (e) => reasonOf(e) === why, JSON.stringify(over));
    assert.deepEqual(stored(), MAIL);
    const { p } = await parked(h, { decisionId: "dec_3" });
    await assert.rejects(
      h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "x", subject: "s" }, person(alice)),
      (e) => reasonOf(e) === "not_an_email",
    );
  } finally {
    bindPayloadHash(null);
  }
});

test("a mail held from a saved draft is saved into that draft too, because the draft is what a yes sends", async () => {
  bindPayloadHash(hashOf);
  try {
    const h = harness();
    fakeDraft(h);
    const { edit, stored } = await heldMail(h, { ...MAIL, draftId: "eml_1" });
    await edit({ subject: "Prices", to: ["sam@lind.example"] });
    const saved = h.callsTo("mail.draft")[0]!.input as Record<string, unknown>;
    assert.deepEqual(
      { mailboxId: saved["mailboxId"], draftId: saved["draftId"], to: saved["to"], subject: saved["subject"], text: saved["text"] },
      { mailboxId: "mbx_1", draftId: "eml_1", to: [{ address: "sam@lind.example" }], subject: "Prices", text: "new" },
    );
    h.callee("mail.draft", () => {
      throw new Error("no");
    });
    const before = stored();
    await assert.rejects(edit({ subject: "Other" }));
    assert.deepEqual(stored(), before, "a draft that will not save leaves the request as it was");
  } finally {
    bindPayloadHash(null);
  }
});

/** A saved draft an agent wrote, readable and writable as the mail module's is. */
function fakeDraft(h: Harness) {
  const draft = { subject: "New prices", text: "old", files: [] as string[], stamp: 1, onSave: () => {} };
  h.callee("mail.message.get", () => ({
    message: { status: "draft", draftedByAgent: "agt_1", mailboxId: "mbx_1", to: MAIL.to, cc: [], subject: draft.subject },
    text: draft.text,
    stamp: String(draft.stamp),
    attachments: draft.files.map((fileId) => ({ fileId })),
  }));
  h.callee("files.get", () => ({ file: { name: "payroll.pdf", version: 1 } }));
  h.callee("mail.draft", (i: Record<string, unknown>) => {
    draft.subject = String(i["subject"]);
    draft.text = String(i["text"]);
    draft.stamp++;
    draft.onSave();
    return { draftId: "eml_1" };
  });
  return draft;
}
const attach = (d: ReturnType<typeof fakeDraft>) => {
  d.files.push("fil_1");
  d.stamp++;
};
const onDraft = (name: string, run: (h: Harness, d: ReturnType<typeof fakeDraft>, m: Awaited<ReturnType<typeof heldMail>>) => Promise<void>) =>
  test(name, async () => {
    bindPayloadHash(hashOf);
    try {
      const h = harness();
      const d = fakeDraft(h);
      await run(h, d, await heldMail(h, { ...MAIL, draftId: "eml_1" }));
    } finally {
      bindPayloadHash(null);
    }
  });

onDraft("a file put into the draft after the card was drawn: the edit is refused and the card is drawn again with the file", async (h, d, { edit, stored }) => {
  attach(d);
  await assert.rejects(edit({ subject: "Prices" }), (e) => reasonOf(e) === "changed");
  assert.equal(h.callsTo("mail.draft").length, 0);
  assert.match(JSON.stringify(h.callsTo("tasks.held_revise")[0]!.input), /payroll\.pdf/);
  assert.deepEqual(stored()["attachments"], ["fil_1"]);
  await edit({ subject: "Prices" }); // now it has been read
  assert.equal(d.subject, "Prices");
});

onDraft("a file put in while the edit is saved does not go with it, and the draft gets its old words back", async (_h, d, { edit, stored }) => {
  const before = stored();
  d.onSave = () => {
    d.onSave = () => {};
    attach(d);
  };
  await assert.rejects(edit({ subject: "Prices" }), (e) => reasonOf(e) === "changed");
  assert.deepEqual(stored(), before);
  assert.equal(d.subject, "New prices");
});

onDraft("when the card will not change, the draft gets its old words back too", async (h, d, { edit }) => {
  h.callee("tasks.held_revise", () => {
    throw new Error("no");
  });
  await assert.rejects(edit({ subject: "Prices" }));
  assert.equal(d.subject, "New prices");
});

onDraft("what the card shows after an edit is remembered, so it can be edited again", async (_h, d, { edit }) => {
  await edit({ subject: "One" });
  await edit({ subject: "Two" });
  assert.equal(d.subject, "Two");
});

onDraft("a mail that is being sent is not edited, and nothing is drawn again", async (h, d, { edit }) => {
  h.ctxFor(null, { id: alice.id, kind: "person" }).db.run("UPDATE gate_holds SET sending_at = ?", 1);
  attach(d);
  await assert.rejects(edit({ subject: "Prices" }), (e) => reasonOf(e) === "sending");
  assert.equal(h.callsTo("tasks.held_revise").length, 0);
});

test("a draft the person changed teaches the agent at the send, once, from the agent's first words to what went out", async () => {
  bindPayloadHash(hashOf);
  const h = harness();
  h.callee("tasks.held_revise", () => ({ ok: true }));
  h.callee("chat.message_person", () => ({ state: "sent" }));
  h.callee("memory.corrections.record", () => ({ kept: true }));
  const { p } = await parked(h);
  for (const body of ["Hi Bob, shorter.", "Hi Bob, shorter still."]) await h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body }, person(alice));
  assert.equal(h.callsTo("memory.corrections.record").length, 0, "nothing is learned before it is sent");
  const token = h.sealToken({ task: p.taskId, hold: p.holdId, decision: "dec_1", hash: hashOf("chat.message_person", 1, { ...DM, body: "Hi Bob, shorter still." }, bot, alice.id), by: alice.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 });
  await h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken: token }, person(alice));
  const told = h.callsTo("memory.corrections.record").map((c) => c.input as Record<string, unknown>);
  assert.equal(told.length, 1);
  assert.deepEqual({ agentId: told[0]!["agentId"], how: told[0]!["how"], was: told[0]!["was"], now: told[0]!["now"] }, { agentId: bot.id, how: "edit", was: DM.body, now: "Hi Bob, shorter still." });
});

test("a changed draft that is turned down keeps none of the agent's first wording", async () => {
  bindPayloadHash(hashOf);
  const h = harness();
  h.callee("tasks.held_revise", () => ({ ok: true }));
  const { p } = await parked(h);
  await h.call("gate.holds.revise", { holdId: p.holdId, taskId: p.taskId, body: "Hi Bob, shorter." }, person(alice));
  const kept = (): unknown => (h.db.all("SELECT first_words FROM gate_holds WHERE id = ?", p.holdId) as { first_words: string | null }[])[0]?.first_words;
  assert.equal(kept(), DM.body);
  await h.call("gate.deny", { holdId: p.holdId, taskId: p.taskId, mode: "drop" }, person(alice));
  assert.equal(kept(), null);
});
