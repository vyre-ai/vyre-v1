// The work of a chat has one home: rows under the last message, or the side view. Never both.
import test from "node:test";
import assert from "node:assert/strict";
import { keepDraftsIn } from "../kept-words.ts";
import { createSampleData } from "./sample.ts";
import { findAll, textOf, type VNode } from "./vnode.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Crew, ThreadView } from "./queries.ts";
import { boot, q, settle } from "./test-boot.ts";

const CREW: Crew = { total: 3, done: 1, working: 1, needs: 1, members: [
  { id: "h1", agent: "mira", title: "Read the contracts", state: "working", step: "Reading Harbor.pdf", chat: true },
  { id: "h2", agent: "mira", title: "Check the prices", state: "needs_you", chat: true },
] };

const within = (v: VNode, c: string): VNode[] => findAll(v, (n) => String(n.cls ?? "").split(" ").includes(c));
const inChat = (room: Awaited<ReturnType<typeof boot>>["room"], c: string): VNode[] => within(q(room, "rm-conv")[0] as VNode, c);

async function working(more: Partial<SurfaceCtx["data"]> = {}) {
  const sample = createSampleData();
  const got = await boot({ data: { ...sample.data, ...more } });
  await got.room.act("thread", { id: "list" });
  await settle();
  return got;
}

test("the working line stands under the last message, not above the box", async () => {
  keepDraftsIn(null);
  const { room } = await working();
  assert.match(textOf(inChat(room, "wr-said")[0] as VNode), /^Sage is checking 94 new emails, 61 done$/);
  assert.equal(q(room, "wk-line").length, 0);
  assert.equal(q(room, "wk-dock").length, 0);
});

test("a press on the line unfolds it with its steps, its Stop being the one in the box, and a second press folds it", async () => {
  const { room } = await working();
  const id = (inChat(room, "wr-line")[0] as VNode).data?.["fly"] as string;
  assert.equal(inChat(room, "wr-in").length, 0);
  await room.act("row-unfold", { id });
  assert.equal(inChat(room, "wr-in").length, 1);
  assert.equal(findAll(inChat(room, "wr-in")[0]!, (n) => n.act === "work-stop").length, 0);
  await room.act("row-unfold", { id });
  assert.equal(inChat(room, "wr-in").length, 0);
});

test("the icon beside huddle moves the work to the side; the chat keeps only the line", async () => {
  keepDraftsIn(null);
  const { room } = await working({ get: async (name, i) => (name === "room.crew" ? CREW : createSampleData().data.get(name, i)) });
  assert.equal(inChat(room, "wr-item").length >= 2, true, "helpers are rows in the chat");
  assert.equal(q(room, "wr-side").length, 0, "it never opens by itself");
  await room.act("work-side");
  assert.equal(inChat(room, "wr-item").length, 0);
  assert.equal(inChat(room, "rm-crew").length, 0);
  assert.equal(inChat(room, "wr-line").length, 1);
  const side = q(room, "wr-side")[0] as VNode;
  assert.match(textOf(within(side, "wr-title")[0] as VNode), /^Sage is checking 94 new emails, 61 done$/, "the one who leads is the heading");
  assert.deepEqual(within(side, "wr-name").map(textOf), ["Read the contracts", "Check the prices"], "and is not a row under it");
  await room.act("work-close");
  assert.equal(q(room, "wr-side").length, 0);
  assert.equal(inChat(room, "wr-item").length >= 2, true);
});

test("Escape closes the side before it stops anything", async () => {
  keepDraftsIn(null);
  const { room, sample } = await working();
  await room.act("work-side");
  assert.equal(room.key("field", "Escape"), true);
  assert.equal(q(room, "wr-side").length, 0);
  assert.equal(sample.log.filter((l) => l.a === "room.stop").length, 0);
});

test("the side stays open for this chat after a reload", async () => {
  const disk = new Map<string, string>();
  keepDraftsIn({ getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => void disk.set(k, v) });
  const first = await working();
  await first.room.act("work-side");
  const again = await working();
  assert.equal(q(again.room, "wr-side").length, 1);
  await again.room.act("work-close");
  assert.equal(q((await working()).room, "wr-side").length, 0);
  keepDraftsIn(null);
});

test("a row that opens does not say its own line a second time", async () => {
  keepDraftsIn(null);
  const base = createSampleData().data;
  const also = [{ by: "otto", text: "", now: "Checking the send list", steps: [{ label: "Checking the send list", state: "live" as const }] }];
  const { room } = await working({ get: async (name, i) => {
    const got = await base.get(name, i);
    return name === "room.thread" ? { ...(got as ThreadView), live: { by: "mira", text: "", now: "Writing the email", also } } : got;
  } });
  const otto = inChat(room, "wr-item")[0] as VNode;
  await room.act("row-unfold", { id: otto.data?.["fly"] as string });
  const opened = inChat(room, "wr-item")[0] as VNode;
  assert.equal(textOf(opened).split("Checking the send list").length - 1, 1);
  assert.equal(findAll(opened, (n) => n.act === "work-stop").length, 1, "Stop is still there");
});

test("a command left running is a row with its own Stop, in the chat or at the side, never both", async () => {
  keepDraftsIn(null);
  const left = [{ id: "run_1", by: "mira", began: 0, mayStop: true }, { id: "run_2", by: "otto", began: 0, mayStop: false }];
  const base = createSampleData().data;
  const { room } = await working({ get: async (name, i) => (name === "room.running" ? left : base.get(name, i)) });
  await settle();
  const rows = (v: VNode) => within(v, "wk-left");
  const chat = rows(q(room, "rm-conv")[0] as VNode);
  assert.equal(chat.length, 2);
  assert.match(textOf(chat[0]!), /Running in the background/);
  assert.equal(findAll(chat[0]!, (n) => n.act === "bg-stop").length, 1, "Stop without unfolding");
  assert.equal(findAll(chat[0]!, (n) => n.act === "row-unfold").length, 0, "nothing to unfold");
  assert.equal(findAll(chat[1]!, (n) => n.act === "bg-stop").length, 0, "no Stop for who may not stop it");
  await room.act("work-side");
  assert.equal(rows(q(room, "rm-conv")[0] as VNode).length, 0);
  assert.equal(rows(q(room, "wr-side")[0] as VNode).length, 2);
  keepDraftsIn(null);
});

test("Move to background stands on the line without unfolding it", async () => {
  keepDraftsIn(null);
  const base = createSampleData().data;
  const { room } = await working({ get: async (name, i) => {
    const got = await base.get(name, i);
    return name === "room.thread" ? { ...(got as ThreadView), live: { by: "mira", text: "", now: "Running a command", flow: [{ k: "step" as const, id: "s1", label: "Running a command", state: "live" as const, cmd: true as const }] } } : got;
  } });
  const line = inChat(room, "wr-line")[0] as VNode;
  assert.deepEqual(findAll(line, (n) => n.act === "queued-move").map((n) => n.data?.["agent"]), ["mira"]);
});

test("the working line carries the turning mark and the agent's colour while it works", async () => {
  keepDraftsIn(null);
  const { room } = await working();
  const line = inChat(room, "wr-line")[0] as VNode;
  assert.equal(within(line, "wr-sign").length, 1);
  assert.equal(within(line, "wr-shine").length, 1);
  assert.ok((line.vars as Record<string, string> | undefined)?.["--walk"], "it is drawn in the agent's own colour");
});
