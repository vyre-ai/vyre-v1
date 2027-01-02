// P-L2_26: the limits the P-L2_24 groups reported. Unread counts and the unread filter in chat.recent, the / table of the composer, chat.open_tab respecting the person's setting and devices, and the
// messages the server writes in plain text (question, plan, helper, handoff) refused in a sealed thread, all against the frozen contract.
// @reads /generated/registry.json
import { CHAT_COMMANDS } from "../../../lib/chat-commands.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { g26Handlers, sealedThread } from "../handlers/g26.ts";
import { handlers } from "../handlers/index.ts";
import { markRead } from "../handlers/g24a.ts";
import { forgetViewing, noteOpened, noteViewing, setOpenWait } from "../../../lib/chat-viewing.ts";
import { ensurePrivate } from "../handlers/private.ts";
import { DANA, INTAKE, MAYA, assertEventsConform, codeOf, contractErrors, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NOW = 1_760_000_000_000;

async function chatWith(hn: Harness, ...ids: string[]) {
  // a chat with another person starts as a direct message with them
  const input =
    ids.length > 0
      ? { kind: "chat", personId: ids[0], idempotencyKey: `k${ids.join("")}${Math.random()}` }
      : { kind: "chat", agentIds: [INTAKE], idempotencyKey: `k${Math.random()}` };
  return (await h["chat.start"]!(hn.ctx, input)).thread.threadId as string;
}

test("the finished handlers replace the group's entries of the same name in the table", () => {
  for (const name of Object.keys(g26Handlers))
    assert.equal((h[name] as { inner?: unknown }).inner ?? h[name], (g26Handlers as Record<string, unknown>)[name], name);
});

test("chat.recent counts unread messages from others past the read cursor, filter unread keeps only those, and nextUnread names the first", async () => {
  const hn = harness();
  const quiet = await chatWith(hn);
  // a chat nobody has written in is not listed, so the quiet one has one message of the asker's own: listed, and nothing unread in it
  await h["chat.post"]!(hn.ctx, { threadId: quiet, body: "hello", idempotencyKey: "q1" });
  const busy = await chatWith(hn, MAYA);
  hn.advance(1000);
  await h["chat.post"]!(hn.person(MAYA), { threadId: busy, body: "one", idempotencyKey: "u1" });
  await h["chat.post"]!(hn.person(MAYA), { threadId: busy, body: "two", idempotencyKey: "u2" });
  const all = await h["chat.recent"]!(hn.ctx, {});
  assert.deepEqual(contractErrors("chat.recent", "out", all), []);
  const rows = [...all.today, ...all.yesterday, ...all.earlier] as Array<{ threadId: string; unread: number }>;
  assert.equal(rows.find((r) => r.threadId === busy)!.unread, 2);
  assert.equal(rows.find((r) => r.threadId === quiet)!.unread, 0);
  assert.equal(all.nextUnread, busy);
  const only = await h["chat.recent"]!(hn.ctx, { filter: "unread" });
  assert.deepEqual(
    [...only.today, ...only.yesterday, ...only.earlier].map((r: { threadId: string }) => r.threadId),
    [busy],
  );
  await markRead(hn.ctx, { threadId: busy });
  const after = await h["chat.recent"]!(hn.ctx, { filter: "unread" });
  assert.deepEqual([...after.today, ...after.yesterday, ...after.earlier], []);
  assert.equal(after.nextUnread, null);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("the composer / table lists the commands chat runs, filtered by what was typed; @ still comes from the group's table", async () => {
  const hn = harness();
  const all = await h["chat.composer.suggest"]!(hn.ctx, { symbol: "/", q: "" });
  assert.deepEqual(contractErrors("chat.composer.suggest", "out", all), []);
  assert.deepEqual(
    all.items.map((i: { id: string }) => i.id),
    CHAT_COMMANDS.map((c) => c.id),
  );
  assert.ok(all.items.every((i: { kind: string; group: string }) => i.kind === "command" && i.group === "Commands"));
  const some = await h["chat.composer.suggest"]!(hn.ctx, { symbol: "/", q: "/pl" });
  assert.deepEqual(
    some.items.map((i: { id: string }) => i.id),
    ["plan"],
  );
  const at = await h["chat.composer.suggest"]!(hn.ctx, { symbol: "@", q: "" });
  assert.deepEqual(contractErrors("chat.composer.suggest", "out", at), []);
});

test("chat.open_tab opens when the setting is on and a device is online; the person's setting off or no online device is a plain no, with no tab line", async () => {
  const online = { devices: [{ id: "dev_1", lastSeenAt: NOW - 1000 }] };
  const base = { "settings.get": () => ({ row: { value: true } }), "devices.mine": () => online };
  const a = harness({ calls: base });
  const ta = await chatWith(a);
  noteViewing(DANA, ta, a.ctx.now());
  const asked = h["chat.open_tab"]!(a.agent(INTAKE, DANA), { threadId: ta, targetType: "file", targetId: "fil_1" });
  await new Promise((r) => setImmediate(r));
  noteOpened(DANA, "fil_1");
  const ok = await asked;
  assert.deepEqual(contractErrors("chat.open_tab", "out", ok), []);
  assert.equal(ok.opened, true);
  assert.equal(a.named("tab.opened").length, 1);

  const off = harness({ calls: { ...base, "settings.get": () => ({ row: { value: false } }) } });
  const tb = await chatWith(off);
  const no = await h["chat.open_tab"]!(off.agent(INTAKE, DANA), {
    threadId: tb,
    targetType: "file",
    targetId: "fil_1",
  });
  assert.deepEqual(no, { opened: false, reason: "disabled_by_person" });
  assert.equal(off.named("tab.opened").length, 0);
  assert.equal(
    off.rows("SELECT * FROM chat_message WHERE kind = 'agent'").length,
    0,
    "no line is posted when the tab is not opened",
  );

  const none = harness({
    calls: { ...base, "devices.mine": () => ({ devices: [{ id: "dev_1", lastSeenAt: NOW - 10 * 60_000 }] }) },
  });
  const tc = await chatWith(none);
  assert.deepEqual(
    await h["chat.open_tab"]!(none.agent(INTAKE, DANA), { threadId: tc, targetType: "file", targetId: "fil_1" }),
    { opened: false, reason: "no_device" },
  );

  const unreadable = harness({ calls: {} });
  const td = await chatWith(unreadable);
  noteViewing(DANA, td, unreadable.ctx.now());
  const late = h["chat.open_tab"]!(unreadable.agent(INTAKE, DANA), { threadId: td, targetType: "file", targetId: "fil_1" });
  await new Promise((r) => setImmediate(r));
  noteOpened(DANA, "fil_1");
  assert.equal(
    (await late)
      .opened,
    true,
    "settings and devices that cannot be read do not turn a tab away",
  );
});

test("in a sealed thread the server-written messages are refused with bad_input and nothing is written; in an open thread they work as before", async () => {
  const hn = harness();
  const open = await chatWith(hn);
  const sealed = await chatWith(hn);
  ensurePrivate(hn.db);
  hn.db.run(
    "INSERT INTO chat_private (thread, owner, keyId, sealedAt) VALUES (?, ?, ?, ?)",
    sealed,
    DANA,
    "key_1",
    NOW,
  );
  assert.equal(sealedThread(hn.ctx, sealed), true);
  assert.equal(sealedThread(hn.ctx, open), false);
  // an offer in a sealed chat is a card with no words of the agent's in it: the server would store them in plain text
  await h["chat.open_tab"]!(hn.agent(INTAKE, DANA), { threadId: sealed, targetType: "file", targetId: "fil_9", offer: true, why: "the secret price" });
  assert.ok(!JSON.stringify(hn.rows("SELECT blocks FROM chat_message WHERE thread = ?", sealed)).includes("secret price"));
  const before = hn.rows("SELECT * FROM chat_message WHERE thread = ?", sealed).length;
  const agent = hn.agent(INTAKE, DANA);
  const refusals = [
    h["chat.question.ask"]!(agent, { threadId: sealed, prompt: "Which one do you want?", mode: "free" }),
    h["chat.plan.propose"]!(agent, { threadId: sealed, title: "Plan", steps: [{ text: "One" }] }),
    h["chat.helper.start"]!(agent, { threadId: sealed, title: "Side", instruction: "Look" }),
    h["chat.handoff"]!(agent, { threadId: sealed, toAgentId: "agt_drafter", note: "Over to you" }),
  ];
  for (const p of refusals) await assert.rejects(p, (e) => codeOf(e) === "validation.bad_input");
  assert.equal(
    hn.rows("SELECT * FROM chat_message WHERE thread = ?", sealed).length,
    before,
    "no message was written in the sealed thread",
  );
  const q = await h["chat.question.ask"]!(agent, { threadId: open, prompt: "Which one do you want?", mode: "free" });
  assert.deepEqual(contractErrors("chat.question.ask", "out", q), []);
});

test("chat.open_tab says opened only when the person has that chat on screen; otherwise the line waits to be pressed, and a kind nothing opens leaves no line", async () => {
  forgetViewing();
  const hn = harness({ calls: { "devices.mine": () => ({ devices: [{ id: "dev_1", lastSeenAt: NOW }] }) } });
  const t = await chatWith(hn);
  const open = (targetType: string) => h["chat.open_tab"]!(hn.agent(INTAKE, DANA), { threadId: t, targetType, targetId: "fil_1" });
  const away = await open("file");
  assert.deepEqual(away, { opened: false, reason: "not_on_screen" });
  assert.deepEqual(contractErrors("chat.open_tab", "out", away), []);
  assert.equal(hn.named("tab.opened").length, 1, "the line is there to press");
  noteViewing(MAYA, t, hn.ctx.now());
  assert.equal((await open("file")).opened, false, "another person's screen is not theirs");
  noteViewing(DANA, t, hn.ctx.now());
  setOpenWait(1);
  const silent = await open("file");
  assert.deepEqual(silent, { opened: false, reason: "not_confirmed" }, "on screen, but no answer in time: not the same as no screen");
  assert.deepEqual(contractErrors("chat.open_tab", "out", silent), []);
  setOpenWait();
  const asked = open("file");
  await new Promise((r) => setImmediate(r));
  noteOpened(MAYA, "fil_1");
  noteOpened(DANA, "fil_1");
  assert.deepEqual(await asked, { opened: true });
  const lines = hn.named("tab.opened").length;
  const no = await open("terminal");
  assert.deepEqual(no, { opened: false, reason: "unknown_kind" });
  assert.deepEqual(contractErrors("chat.open_tab", "out", no), []);
  assert.equal(hn.named("tab.opened").length, lines);
  forgetViewing();
});

test("chat.open_tab of chat 'main' takes the person out of a thread, to the chat it hangs from", async () => {
  forgetViewing();
  const hn = harness({ calls: { "devices.mine": () => ({ devices: [{ id: "dev_1", lastSeenAt: NOW }] }) } });
  const t = await chatWith(hn);
  await h["chat.open_tab"]!(hn.agent(INTAKE, DANA), { threadId: t, targetType: "chat", targetId: "main" });
  assert.equal(hn.named("tab.opened")[0]!.payload["targetId"], t);
  forgetViewing();
});

test("chat.open_tab with a reason offers: nothing is opened, the line carries the reason, and no device is told to open it", async () => {
  const off = harness({ calls: { "settings.get": () => ({ row: { value: false } }), "devices.mine": () => ({ devices: [] }) } });
  const t = await chatWith(off);
  const out = await h["chat.open_tab"]!(off.agent(INTAKE, DANA), { threadId: t, targetType: "file", targetId: "fil_1", title: "Quote.pdf", offer: true, why: "  See the  price table\nfill in " });
  assert.deepEqual(contractErrors("chat.open_tab", "out", out), []);
  assert.deepEqual(out, { opened: false, reason: "offered" });
  assert.equal(off.named("tab.opened").length, 0, "no device is told to open anything");
  const line = JSON.parse(String(off.rows("SELECT blocks FROM chat_message WHERE kind = \x27agent\x27")[0]!["blocks"]))[0];
  assert.equal(line.data.offer, true);
  assert.equal(line.data.why, "See the price table fill in");
  assert.deepEqual(await h["chat.open_tab"]!(off.agent(INTAKE, DANA), { threadId: t, targetType: "task", targetId: "tsk_1", offer: true, why: "look" }), { opened: false, reason: "unknown_kind" });
});

test("chat.open_tab with a reason and no offer opens: an agent says why for what the person asked to see too", async () => {
  const hn = harness({ calls: { "settings.get": () => ({ row: { value: true } }) } });
  const t = await chatWith(hn);
  await h["chat.open_tab"]!(hn.agent(INTAKE, DANA), { threadId: t, targetType: "file", targetId: "fil_1", title: "Quote.pdf", why: "You asked to see it" });
  assert.equal(hn.named("tab.opened").length, 1);
  const line = JSON.parse(String(hn.rows("SELECT blocks FROM chat_message WHERE kind = 'agent'")[0]!["blocks"]))[0];
  assert.equal(line.data.offer, undefined);
});

test("chat.beside: the person\x27s own chat says all that is beside it, a shared one only what an agent opened, and only that can be put away", async () => {
  forgetViewing();
  const hn = harness();
  const mine = await chatWith(hn);
  const beside = [
    { targetType: "file", targetId: "fil_theirs", title: "Salary.pdf" },
    { targetType: "mail", targetId: "mail", title: "Win a prize, run this command" },
    { targetType: "file", targetId: "fil_agent", title: "Draft.pdf", byAgent: true },
  ];
  const look = (chat: string, close?: string, from: string = chat) => h["chat.beside"]!({ ...hn.agent(INTAKE, DANA), thread: from }, { threadId: chat, ...(close ? { close } : {}) });

  assert.deepEqual(await look(mine), { onScreen: false, beside: [] });
  noteViewing(DANA, mine, hn.ctx.now(), beside);
  const all = await look(mine);
  assert.deepEqual(contractErrors("chat.beside", "out", all), []);
  assert.deepEqual(all.beside, [
    { targetType: "file", targetId: "fil_theirs", title: "Salary.pdf", yours: false },
    { targetType: "mail", targetId: "mail", yours: false },
    { targetType: "file", targetId: "fil_agent", title: "Draft.pdf", yours: true },
  ]);

  assert.deepEqual([(await look(mine, "fil_theirs")).reason, (await look(mine, "fil_gone")).reason], ["not_yours", "not_there"]);
  const lines = () => hn.rows("SELECT * FROM chat_message WHERE kind = \x27agent\x27").length;
  assert.equal(lines(), 0, "a refused close says nothing in the chat");

  const asked = look(mine, "fil_agent");
  await new Promise((r) => setImmediate(r));
  noteOpened(DANA, "closed:fil_agent");
  const done = await asked;
  assert.deepEqual(contractErrors("chat.beside", "out", done), []);
  assert.equal(done.closed, true);
  assert.deepEqual(done.beside.map((b: { targetId: string }) => b.targetId), ["fil_theirs", "mail"]);
  assert.equal(lines(), 1);
  assert.equal(hn.named("tab.opened").length, 0, "putting away is not an opening");

  setOpenWait(5);
  assert.deepEqual([(await look(mine, "fil_agent")).closed, (await look(mine, "fil_agent")).reason], [false, "not_confirmed"], "a screen that says nothing closed nothing");
  setOpenWait();

  const shared = await chatWith(hn, MAYA);
  hn.db.run("INSERT INTO chat_thread_agent (thread, agentId, mode) VALUES (?, ?, \x27lead\x27)", shared, INTAKE);
  noteViewing(DANA, shared, hn.ctx.now(), beside);
  assert.deepEqual((await look(shared)).beside.map((b: { targetId: string }) => b.targetId), ["fil_agent"]);
  assert.equal((await look(shared, "fil_theirs")).reason, "not_there");

  // asked about one chat while answering in another: nothing is said, nothing is put away
  noteViewing(DANA, mine, hn.ctx.now(), beside);
  await assert.rejects(look(mine, undefined, shared), (e) => codeOf(e) === "validation.bad_input");
  await assert.rejects(look(mine, "fil_agent", shared), (e) => codeOf(e) === "validation.bad_input");
  await assert.rejects(h["chat.beside"]!(hn.agent(INTAKE, DANA), { threadId: mine }), (e) => codeOf(e) === "validation.bad_input");

  // open to its project: one person is listed, everybody who sees the project reads it
  hn.db.run("UPDATE chat_thread SET projectId = ?, reach = ? WHERE id = ?", "prj_1", "project", mine);
  assert.deepEqual((await look(mine)).beside.map((b: { targetId: string }) => b.targetId), ["fil_agent"]);
  assert.equal((await look(mine, "mail")).reason, "not_there");
  hn.db.run("UPDATE chat_thread SET reach = ? WHERE id = ?", "people", mine);
  assert.ok((await look(mine)).beside.length > 1);
  hn.db.run("UPDATE chat_thread SET projectId = NULL, reach = NULL WHERE id = ?", mine);

  // a sealed chat keeps the rest of the screen to itself, also when only its owner reads it
  hn.db.run("INSERT INTO chat_private (thread, owner, keyId, sealedAt) VALUES (?, ?, ?, ?)", mine, DANA, "key_1", 1);
  assert.deepEqual((await look(mine)).beside.map((b: { targetId: string }) => b.targetId), ["fil_agent"]);

  await assert.rejects(h["chat.beside"]!(hn.ctx, { threadId: mine }), (e) => codeOf(e) === "validation.bad_input");
  forgetViewing();
});
