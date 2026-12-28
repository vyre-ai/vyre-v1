// What a person can do with one message: copy, heart, reply on pointing; the rest under "more" and right click.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createSampleData, ME } from "./sample.ts";
import { createRoom } from "./room.ts";
import type { Room } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { guestMay } from "./guest.ts";
import { q, settle } from "./test-boot.ts";
import { viewSig } from "./model.ts";
import { keepIn } from "../outbox.ts";
import { linkMessagesWith } from "../message-link.ts";

async function open(
  refuse: string[] = [],
  code = "permission",
): Promise<{
  room: Room;
  log: { a: string; input: Record<string, unknown> }[];
  copied: string[];
  wait(ms: number): Promise<void>;
}> {
  const sample = createSampleData();
  const clock = createTestClock();
  const copied: string[] = [];
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    act: (a, i) =>
      refuse.includes(a)
        ? Promise.reject(Object.assign(new Error("no"), { code, sentence: "Only the writer can do that." }))
        : sample.data.act(a, i),
  };
  const ctx: SurfaceCtx = {
    view: "room",
    id: "calls",
    theme: "light",
    data,
    now: clock.now,
    later: clock.later,
    onAction: () => {},
    onOpen: () => {},
    copy: async (t) => void copied.push(await t),
  };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await room.act("thread", { id: "v3" });
  await settle();
  return { room, log: sample.log, copied, wait: async (ms) => (clock.advance(ms), settle()) };
}

const said = (room: Room, mine: boolean) => {
  const m = (room.state.view?.messages ?? []).filter((x) => x.k === "m" && (x.by === ME) === mine);
  const last = m[m.length - 1];
  assert.ok(last && last.k === "m", "a message to press");
  return last;
};
const row = (room: Room, id: string): VNode => {
  const r = q(room, "msg").find((v) => v.data?.["mk"] === id);
  assert.ok(r, "the message is drawn");
  return r;
};
const pressable = (room: Room, id: string): string[] =>
  findAll(row(room, id), (v) => v.act !== undefined).map((v) => String(v.act));
const menu = (room: Room): string[] =>
  findAll(q(room, "rm-mmenu")[0] ?? room.tree(), (v) => hasCls(v, "opt")).map(textOf);
const sent = (log: { a: string; input: Record<string, unknown> }[], a: string) =>
  log.filter((c) => c.a === a).map((c) => c.input);
const bar = ["mcopy", "heart", "reply", "msgmenu"];

test("each message carries copy, heart, reply and more, and no menu until asked", async () => {
  const { room } = await open();
  for (const mine of [true, false])
    assert.deepEqual(
      pressable(room, said(room, mine).id).filter((a) => bar.includes(a)),
      bar,
    );
  assert.equal(q(room, "rm-mmenu").length, 0);
});

test("copy puts the words on the clipboard", async () => {
  const { room, copied } = await open();
  const m = said(room, false);
  await room.act("mcopy", { id: m.id });
  await settle();
  assert.deepEqual(copied, [m.text]);
});

test("a heart fills at once, a second press takes it back, and a refusal puts it back with why", async () => {
  const { room, log } = await open();
  const m = said(room, false);
  const on = (r: Room) => hasCls(findAll(row(r, m.id), (v) => v.act === "heart")[0]!, "on");
  await room.act("heart", { id: m.id });
  assert.equal(on(room), true);
  await room.act("heart", { id: m.id });
  assert.equal(on(room), false);
  await settle();
  assert.deepEqual(
    sent(log, "room.message.heart").map((i) => i.remove),
    [false, true],
  );
  const no = await open(["room.message.heart"]);
  await no.room.act("heart", { id: said(no.room, false).id });
  await settle();
  assert.equal(on(no.room), false);
  assert.equal(no.room.state.notice, "Only the writer can do that.");
});

test("more offers edit and delete on your own words only", async () => {
  const { room } = await open();
  await room.act("msgmenu", { id: said(room, true).id });
  assert.deepEqual(menu(room), [
    "Edit",
    "Forward",
    "Pin",
    "Make a task",
    "Copy link",
    "Continue in a new thread",
    "Delete",
  ]);
  await room.act("dismiss");
  assert.equal(q(room, "rm-mmenu").length, 0);
  await room.act("msgmenu", { id: said(room, false).id });
  assert.deepEqual(menu(room), ["Forward", "Pin", "Make a task", "Copy link", "Continue in a new thread"]);
});

test("Up in an empty box edits your last message; saving keeps the new words", async () => {
  const { room, log } = await open();
  const m = said(room, true);
  assert.equal(room.key("field", "ArrowUp"), true);
  assert.equal(q(room, "rm-edit").length, 1);
  room.input("edit", "A new sentence");
  await room.act("editsave");
  await settle();
  assert.equal(sent(log, "room.message.edit")[0].text, "A new sentence");
  assert.match(textOf(row(room, m.id)), /A new sentence.*Edited/);
  assert.doesNotMatch(textOf(row(room, m.id)), /\bedited\b/);
  assert.equal(q(room, "rm-edit").length, 0);
});

test("Up does not steal the key when there are words in the box, and Escape leaves an edit", async () => {
  const { room, log } = await open();
  room.input("field", "half a sentence");
  assert.equal(room.key("field", "ArrowUp"), false);
  await room.act("msgedit", { id: said(room, true).id });
  assert.equal(room.key("edit", "Escape"), true);
  assert.equal(q(room, "rm-edit").length, 0);
  assert.equal(sent(log, "room.message.edit").length, 0);
});

test("delete hides at once and Undo brings it back without telling the server", async () => {
  const { room, log, wait } = await open();
  const m = said(room, true);
  await room.act("msgdel", { id: m.id });
  assert.equal(
    q(room, "msg").some((v) => v.data?.["mk"] === m.id),
    false,
  );
  await room.act("msgundo");
  row(room, m.id);
  await wait(10_000);
  assert.equal(sent(log, "room.message.delete").length, 0);
});

test("delete is done once the Undo has passed, or at once on leaving the thread", async () => {
  const a = await open();
  const m = said(a.room, true);
  await a.room.act("msgdel", { id: m.id });
  await a.wait(10_000);
  assert.deepEqual(sent(a.log, "room.message.delete"), [{ thread: "v3", message: m.id }]);
  assert.equal(q(a.room, "rm-undo").length, 0);
  const b = await open();
  await b.room.act("msgdel", { id: said(b.room, true).id });
  await b.room.act("thread", { id: "replies" });
  await settle();
  assert.equal(sent(b.log, "room.message.delete").length, 1);
});

test("a refused delete shows the message again and says why", async () => {
  const { room, wait } = await open(["room.message.delete"]);
  const m = said(room, true);
  await room.act("msgdel", { id: m.id });
  await wait(10_000);
  row(room, m.id);
  assert.equal(room.state.notice, "Only the writer can do that.");
});

const store = () => {
  const held = new Map<string, string>();
  return { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void held.set(k, v) };
};

test("a delete still waiting when the app closes is done when it opens again", async () => {
  keepIn(store());
  const a = await open();
  const m = said(a.room, true);
  await a.room.act("msgdel", { id: m.id });
  const b = await open(); // reloaded inside the Undo: nothing of the first page runs on
  assert.deepEqual(sent(b.log, "room.message.delete"), [{ thread: "v3", message: m.id }]);
  assert.equal(
    q(b.room, "msg").some((v) => v.data?.["mk"] === m.id),
    false,
  );
  const c = await open();
  assert.equal(sent(c.log, "room.message.delete").length, 0);
  keepIn(store());
});

test("an undone delete is not done at the next open", async () => {
  keepIn(store());
  const a = await open();
  await a.room.act("msgdel", { id: said(a.room, true).id });
  await a.room.act("msgundo");
  const b = await open();
  assert.equal(sent(b.log, "room.message.delete").length, 0);
});

test("closing the window sends a waiting delete at once", async () => {
  keepIn(store());
  const page = new EventTarget();
  const g = globalThis as { addEventListener?: unknown; removeEventListener?: unknown };
  const was = [g.addEventListener, g.removeEventListener];
  g.addEventListener = page.addEventListener.bind(page);
  g.removeEventListener = page.removeEventListener.bind(page);
  try {
    const { room, log } = await open();
    await room.act("msgdel", { id: said(room, true).id });
    page.dispatchEvent(new Event("pagehide"));
    await settle();
    assert.equal(sent(log, "room.message.delete").length, 1);
    room.destroy();
  } finally {
    [g.addEventListener, g.removeEventListener] = was;
  }
});

test("a delete that could not reach the server stays hidden and is tried again", async () => {
  keepIn(store());
  const a = await open(["room.message.delete"], "offline");
  const m = said(a.room, true);
  await a.room.act("msgdel", { id: m.id });
  await a.wait(10_000);
  assert.equal(
    q(a.room, "msg").some((v) => v.data?.["mk"] === m.id),
    false,
  );
  const b = await open();
  assert.equal(sent(b.log, "room.message.delete").length, 1);
});

test("reply quotes the message above the box and sends which one it answers", async () => {
  const { room, log } = await open();
  const m = said(room, false);
  await room.act("reply", { id: m.id });
  assert.match(textOf(q(room, "rm-quote")[0]!), new RegExp(m.text.slice(0, 12).replace(/[^\w ]/g, ".")));
  room.input("field", "@Mira why?");
  await room.act("send");
  await settle();
  assert.equal(sent(log, "room.send")[0].replyTo, m.id);
  assert.equal(q(room, "rm-quote").length, 0);
});

test("pin, make a task and forward go to the server", async () => {
  const { room, log } = await open();
  const m = said(room, false);
  await room.act("msgpin", { id: m.id });
  await room.act("msgtask", { id: m.id });
  await room.act("msgforward", { id: m.id });
  await settle();
  const to = findAll(q(room, "rm-mmenu")[0]!, (v) => v.act === "msgsend")[0]!;
  await room.act("msgsend", to.data as Record<string, string>);
  await settle();
  assert.deepEqual(sent(log, "room.message.pin")[0], { thread: "v3", message: m.id });
  assert.partialDeepStrictEqual(sent(log, "room.message.task")[0], { thread: "v3", message: m.id });
  assert.equal(sent(log, "room.message.forward")[0].to, to.data?.["to"]);
  await room.act("msgmenu", { id: m.id });
  assert.ok(menu(room).includes("Unpin"));
});

test("forward shows the chat's name and who can read it there before the message goes", async () => {
  const { room } = await open();
  const m = said(room, false);
  await room.act("msgforward", { id: m.id });
  await settle();
  const rows = findAll(q(room, "rm-mmenu")[0]!, (v) => v.act === "msgsend");
  const byName = new Map(rows.map((r) => [r.data?.["name"], textOf(r)]));
  assert.equal(byName.has("Version 3 copy"), false, "the chat it is already in is not offered");
  assert.match(byName.get("Replies and bookings") ?? "", /Read by You, Mira, Otto and Sage/);
  assert.match(byName.get("List of 94 new clinics") ?? "", /Read by You and Sage/);
  assert.match(byName.get("Day 3 follow-up") ?? "", /Read by You, Mira and Otto/);
  assert.match(byName.get("Bounce cleanup") ?? "", /Read by You, Sage and Rook/);
});

test("a guest who may write can heart, reply, edit and delete their own; never pin, forward or make a task", () => {
  for (const a of ["mcopy", "heart", "reply", "msgmenu", "msgedit", "editsave", "msgdel", "msgundo"])
    assert.equal(guestMay(a, "reply"), true, a);
  for (const a of ["msgpin", "msgtask", "msgforward", "msgsend", "continue"])
    assert.equal(guestMay(a, "reply"), false, a);
  for (const a of ["heart", "reply", "msgedit", "msgdel", "msgundo"]) assert.equal(guestMay(a, "view"), false, a);
  assert.equal(guestMay("mcopy", "view"), true);
});

test("copy link gives the Space's own address, and says so when there is none", async () => {
  const { room, copied } = await open();
  const m = said(room, false);
  await room.act("msglink", { id: m.id });
  await settle();
  assert.deepEqual(copied, []);
  assert.equal(room.state.notice, "There is no address to give yet.");
  linkMessagesWith((t, id) => `https://acme.example/open/message/${t}/${id}`);
  await room.act("msglink", { id: m.id });
  await settle();
  assert.deepEqual(copied, [`https://acme.example/open/message/v3/${m.id}`]);
});

for (const [how, code] of [
  ["is refused", "permission"],
  ["does not get through", "offline"],
] as const)
  test(`an edit that ${how} opens again with the new words and says why`, async () => {
    const { room } = await open(["room.message.edit"], code);
    const m = said(room, true);
    const was = m.text;
    await room.act("msgedit", { id: m.id });
    room.input("edit", "Words I do not want to type twice");
    room.key("edit", "Enter");
    await settle();
    assert.equal(q(room, "rm-edit").length, 1);
    assert.equal(room.state.msg?.edit?.text, "Words I do not want to type twice");
    assert.match(textOf(q(room, "rm-edit")[0]!), /Only the writer can do that\./);
    await room.act("editcancel");
    assert.equal(said(room, true).text, was);
  });

test("a read that finds a changed message is not thrown away", async () => {
  const { room } = await open();
  const v = room.state.view!;
  const m = said(room, false);
  const with_ = (change: object) =>
    ({ ...v, messages: v.messages.map((x) => (x.id === m.id ? { ...x, ...change } : x)) }) as typeof v;
  for (const change of [{ text: "Other words" }, { edited: true }, { pinned: true }, { hearts: ["p_someone"] }])
    assert.notEqual(viewSig(with_(change)), viewSig(v), JSON.stringify(change));
});

test("an opened menu takes the focus, from more, and again when its rows are the chats to forward to", async () => {
  const { room } = await open();
  room.takeFocus();
  const mine = said(room, true);
  await room.act("msgmenu", { id: mine.id });
  assert.equal(room.takeFocus(), "menu");
  const ids = findAll(q(room, "rm-mmenu")[0]!, (v) => hasCls(v, "opt")).map((v) => v.attrs?.["id"]);
  assert.deepEqual(ids, ids.map((_, i) => "rm-mi-" + i));
  await room.act("msgforward", { id: mine.id });
  await settle();
  assert.equal(room.takeFocus(), "menu");
});

test("the More button keeps its name, so the focus can go back to it when the chat redraws", async () => {
  const { room } = await open();
  const m = said(room, true);
  const more = findAll(room.tree(), (v) => v.act === "msgmenu" && v.data?.["id"] === m.id)[0]!;
  assert.equal(more.attrs?.["id"], "rm-more-" + m.id);
});
