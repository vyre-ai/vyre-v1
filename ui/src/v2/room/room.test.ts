// The head and the messages on the sample provider, with no document: the prototype's own checks read off the trees.
import test from "node:test";
import assert from "node:assert/strict";
import { headFit, layout } from "./model.ts";
import { askView, huddleSign } from "./view.ts";
import type { Message, ThreadView } from "./queries.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { acts, boot, q, settle } from "./test-boot.ts";

/* ---- the head ---- */
test("the head reads project, then the thread's name, with the thread list's button; opening a project lands in the thread that needs you", async () => {
  const { room } = await boot();
  const head = q(room, "rm-head")[0] as VNode;
  assert.equal(textOf(q(room, "rm-proj")[0] as VNode), "Demo calls");
  const th = q(room, "rm-thread")[0] as VNode;
  assert.equal(textOf(th), "Version 3 copy");
  assert.equal(findAll(th, (v) => v.tag === "svg").length, 0, "the name has no chevron");
  assert.equal(th.act, undefined, "the name is not the way to the threads");
  room.setWidth(560);
  const narrow = q(room, "rm-tlist");
  assert.equal(narrow.length, 1, "one button for the threads");
  assert.deepEqual([narrow[0]!.act, narrow[0]!.attrs?.["aria-haspopup"], narrow[0]!.attrs?.["aria-label"]], ["menu", "listbox", "Threads"]);
  room.setWidth(1200);
  const wide = q(room, "rm-tlist");
  assert.equal(wide.length, 1);
  assert.equal(wide[0]!.act, "list-toggle");
  assert.ok(findAll(head, (v) => hasCls(v, "face")).length >= 3, "faces");
  assert.match(textOf(head), /3 of 10 demos booked/);
});

test("what drops as the head narrows: trend, state word, number, then the project's name; each drop keeps the ones before it dropped", () => {
  let prev = headFit(2000);
  for (let w = 2000; w >= 200; w -= 10) {
    const f = headFit(w);
    if (!prev.trend) assert.equal(f.trend, false);
    if (!prev.state) assert.equal(f.state, false);
    if (!prev.number) assert.equal(f.number, false);
    if (!prev.longName) assert.equal(f.longName, false);
    if (f.trend) assert.ok(f.state, "trend implies state");
    if (f.state) assert.ok(f.number, "state implies number");
    if (f.number) assert.ok(f.longName, "number implies the long name");
    prev = f;
  }
  assert.deepEqual(headFit(900), { trend: true, state: true, number: true, longName: true, centre: true });
  assert.deepEqual(headFit(560), { trend: false, state: false, number: true, longName: true, centre: false });
  assert.deepEqual(headFit(420), { trend: false, state: false, number: false, longName: false, centre: false });
});

/* ---- messages ---- */
test("a day marker comes before the first item of every day, in every sample thread", async () => {
  const { sample } = await boot();
  for (const id of ["v3", "replies", "list", "followup", "bounce"]) {
    const v = (await sample.data.get("room.thread", { thread: id })) as ThreadView;
    const l = layout(v);
    assert.equal(l[0]?.kind, "day", id + " starts with a day marker");
    let day = "";
    l.forEach((e, i) => {
      if (e.kind === "item") {
        if (e.msg.day !== day) assert.equal(l[i - 1]?.kind === "day" || (l[i - 1]?.kind === "since" && l[i - 2]?.kind === "day"), true, "marker before " + e.msg.id);
        day = e.msg.day;
      }
      if (e.kind === "day") day = e.label;
    });
  }
});

test("the sample is the prototype's: five threads, the same names and state lines, spend adding up", async () => {
  const { sample } = await boot();
  const t = (await sample.data.get("room.threads", { project: "calls" })) as { id: string; name: string; status: string; state: string }[];
  assert.deepEqual(t.map((x) => [x.id, x.name, x.status]), [["v3", "Version 3 copy", "needs"], ["replies", "Replies and bookings", "needs"], ["list", "List of 94 new clinics", "active"], ["followup", "Day 3 follow-up", "active"], ["bounce", "Bounce cleanup", "done"]]);
  assert.equal(t[2]?.state, "Sage checking, 61 of 94");
  assert.equal(t[4]?.state, "Done yesterday");
  const { CALLS } = await import("./threads-data.ts");
  assert.equal(CALLS.threads.reduce((n, x) => n + x.spend, 0), CALLS.spend);
});

test("Since you were here sits after its day marker and before the first new item, never first", async () => {
  const { room } = await boot();
  const l = layout(room.state.view as ThreadView);
  const i = l.findIndex((e) => e.kind === "since");
  assert.ok(i > 0);
  assert.equal(l[0]?.kind, "day", "the day marker still comes first");
  assert.equal(l[i - 1]?.kind, "item", "it divides old from new");
  assert.equal(l[i + 1]?.kind === "item" && (l[i + 1] as { msg: Message }).msg.id, "v3-6");
  assert.match(textOf(q(room, "since")[0] as VNode), /Since you were here/);
});

test("a note is one quiet line that opens Why, Used, Allowed by, Checked, with no cost and no duration", async () => {
  const { room } = await boot();
  const note = q(room, "note").find((n) => n.attrs?.["aria-expanded"] === "false") as VNode;
  assert.ok(note);
  assert.equal(q(room, "noteb").length, 0, "closed by default");
  await room.act("note", note.data as Record<string, string>);
  const body = q(room, "noteb")[0] as VNode;
  assert.deepEqual(findAll(body, (v) => v.tag === "dt").map(textOf), ["Why", "Used", "Allowed by", "Checked"]);
  assert.doesNotMatch(textOf(body), /\$|\bmin\b|seconds|cost/i);
  await room.act("note", note.data as Record<string, string>);
  assert.equal(q(room, "noteb").length, 0);
});

test("quiet lines: a handover, subagents, and a line that opens the other thread", async () => {
  const { room } = await boot();
  await room.act("thread", { id: "list" });
  const t = textOf(room.tree());
  assert.match(t, /Mira passed this to Sage, who is checking them/);
  assert.match(t, /Sage started 3 subagents to check 94 addresses/);
  const back = q(room, "ref").find((r) => r.act === "beside") as VNode;
  assert.equal(back.data?.["id"], "replies");
  assert.match(textOf(back), /Moved here from Replies and bookings/);
});

test("blocks: email, file and pictures in a message; a table; a held send", async () => {
  const { room } = await boot();
  const v3 = room.tree();
  assert.match(textOf(findAll(v3, (v) => hasCls(v, "mail"))[0] as VNode), /Fewer no-shows at \{clinic\}/);
  assert.equal(findAll(v3, (v) => hasCls(v, "file")).length, 1);
  assert.equal(findAll(findAll(v3, (v) => hasCls(v, "pics"))[0] as VNode, (v) => v.tag === "figure").length, 3);
  await room.act("thread", { id: "replies" });
  assert.equal(q(room, "tbl").length, 1);
  await room.act("thread", { id: "followup" });
  assert.match(textOf(q(room, "held")[0] as VNode), /held until Monday 09:00/);
});

test("a person's message sits on the right, the last one shows who has seen it", async () => {
  const { room } = await boot();
  assert.equal(q(room, "mine").length, 2);
  const marks = q(room, "rm-ticks");
  assert.equal(marks.length, 1, "only the last of mine");
  assert.match(String(marks[0]!.attrs?.["aria-label"]), /^Read by \w+/);
  assert.ok(findAll(marks[0]!, (v) => v.tag === "path").length > 0, "the ticks are drawn");
});

test("the live line shows while an agent works; the composer shows stop while the box is empty and send once something is written", async () => {
  const { room, sample } = await boot();
  assert.equal(q(room, "wr-line").length, 0);
  await room.act("thread", { id: "list" });
  assert.match(textOf(q(room, "wr-line")[0] as VNode), /Sage is checking 94 new emails, 61 done/);
  assert.equal(acts(room, "stop").length, 1);
  assert.equal(acts(room, "send").length, 0, "nothing to send, so only stop");
  room.input("field", "wait");
  assert.equal(acts(room, "stop").length, 0, "one button: what is written can be sent");
  assert.equal(acts(room, "send").length, 1);
  room.input("field", "");
  await room.act("stop");
  assert.ok(sample.log.some((l) => l.a === "room.stop"));
  assert.equal(q(room, "wr-line").length, 0);
  assert.equal(acts(room, "send").length, 1);
});

/* ---- the decision card ---- */
test("the decision card is one form: the question, what happens, two buttons, a price only when real money is spent", async () => {
  const { room } = await boot();
  const card = q(room, "askc")[0] as VNode;
  const t = textOf(card);
  assert.match(t, /Send version 3 to 120 dental clinics\?/);
  assert.match(t, /Nothing goes out until you approve/);
  assert.match(t, /Sending costs about \$3/);
  assert.deepEqual(findAll(card, (v) => v.tag === "button" && v.attrs?.["hidden"] === undefined).map(textOf), ["Allow", "Not yet"]);
  await room.act("thread", { id: "replies" });
  assert.doesNotMatch(textOf(q(room, "askc")[0] as VNode), /costs about/, "no real money, no price line (the email's own words may mention one)");
});

test("a decision card without a price names none", async () => {
  const { room } = await boot();
  const ask = (room.state.view as ThreadView).messages.find((m) => m.k === "ask") as Extract<Message, { k: "ask" }>;
  delete ask.price;
  assert.doesNotMatch(textOf(askView(room.state, ask)), /\$/);
});

test("answering Allow removes the card, writes one line, and the thread no longer needs you", async () => {
  const { room, sample, actions } = await boot();
  const yes = findAll(q(room, "askc")[0] as VNode, (v) => v.act === "answer")[0] as VNode;
  await room.act("answer", yes.data as Record<string, string>);
  assert.ok(sample.log.some((l) => l.a === "room.answer"));
  await settle();
  assert.equal(q(room, "askc").length, 0);
  assert.match(textOf(room.tree()), /You approved: Send version 3 to 120 dental clinics\?/);
  assert.equal(room.state.threads.find((t) => t.id === "v3")?.status, "active");
  assert.equal(actions.filter((a) => a.type === "needs").pop()?.["count"], 1, "Replies and bookings still needs you");
});


test("firstUnread: the divider goes before the first unread message, never first, never when nothing is unread", async () => {
  const { firstUnread } = await import("./model.ts");
  const m = (id: string): Message => ({ k: "m", id, day: "Today", at: "", by: "a", text: "" });
  const list = [m("a"), m("b"), m("c"), m("d")];
  assert.equal(firstUnread(list, 2), "c");
  assert.equal(firstUnread(list, 1), "d");
  assert.equal(firstUnread(list, 4), undefined, "everything is new: no divider");
  assert.equal(firstUnread(list, 0), undefined);
  assert.equal(firstUnread(list, undefined), undefined);
});

test("a chat named like its project has its name said once; a chat with its own name has both", async () => {
  const { room } = await boot();
  const said = (words: string): number => textOf(q(room, "rm-mid")[0] as VNode).split(words).length - 1;
  const hd = room.state.head!;
  assert.equal(q(room, "rm-thread").length, 1);
  assert.equal(said(hd.thread.name), 1);
  room.state.head = { ...hd, thread: { ...hd.thread, name: hd.project.name } };
  assert.equal(q(room, "rm-thread").length, 0);
  assert.equal(said(hd.project.name), 1);
});

test("the Huddle faces are filled by their own paths, so the shared icon style cannot empty them", () => {
  const paths = huddleSign().children as VNode[];
  assert.equal(paths.length, 2);
  for (const p of paths) assert.deepEqual([p.attrs?.["fill"], p.attrs?.["stroke"]], ["currentColor", "none"]);
});

test("Chat options has a Huddle row that opens the huddle of this thread", async () => {
  const { room, opened } = await boot();
  assert.equal(acts(room, "huddle").length, 0, "not a button of the head");
  await room.act("cmopen", {});
  const b = acts(room, "huddle");
  assert.equal(b.length, 1);
  assert.equal(textOf(b[0]!), "Huddle");
  await room.act("huddle", {});
  assert.deepEqual(opened.at(-1), { kind: "huddle", id: room.state.view!.thread.id, view: "huddle" });
});

test("a link to a chat that is gone, or not yours, says so and is never a blank page", async () => {
  const { createSampleData } = await import("./sample.ts");
  const sample = createSampleData();
  const refused = async (): Promise<never> => { throw new Error("There is no thread called thr_x that you can see."); };
  const { room } = await boot({ id: "c:thr_x", data: { ...sample.data, get: ((q: string, i: unknown) => (q === "room.thread" || q === "room.head" ? refused() : sample.data.get(q, i as never))) as typeof sample.data.get } });
  assert.match(textOf(room.tree()), /This chat is not here, or you may not see it\./);
});
