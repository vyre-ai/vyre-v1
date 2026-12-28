// What an agent made opens from the chat: a file is the card a sent file has, a task is a line to press, and what may not be opened says so.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps as phoneMaps } from "../phone/live.ts";
import { maps, messagesOf } from "./live.ts";
import { opensAs } from "../md.ts";
import type { ThreadView } from "./queries.ts";
import { boot, settle } from "./test-boot.ts";
import { msgView } from "./view.ts";
import { findAll, textOf } from "./vnode.ts";

type Row = Parameters<typeof messagesOf>[0];
const row = (over: Record<string, unknown>): Row => ({ messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: 1, depth: 0, attachments: [], reactions: [], pinned: false, blocks: [], ...over }) as unknown as Row;
const card = (type: string, id: string, title: string, extra: Record<string, unknown> = {}) => ({ type: "link_card", v: 1, id: "b_" + id, traceId: "t", data: { icon: type, lead: type === "file" ? "File" : "Task", title, target: { type, id }, ...extra } });

async function read(rows: Row[]): Promise<{ view: ThreadView; asked: string[] }> {
  const asked: string[] = [];
  const client = { call: async (cap: string, input: { fileId?: string }) => {
    if (cap === "chat.messages.list") return { messages: rows, hasMore: false };
    if (cap === "files.get") { asked.push(input.fileId ?? ""); return { file: { name: "Spring card.md", size: 2048 } }; }
    if (cap === "files.read") return { base64: "", truncated: true, mime: "text/markdown" };
    throw new Error("not here: " + cap);
  } } as unknown as LiveClient;
  const data = createLiveProvider(client, maps);
  const view = (await data.get("room.thread", { thread: "thr_1" })) as ThreadView;
  await settle();
  return { view, asked };
}

const drawn = async (rows: Row[]) => {
  const { view, asked } = await read(rows);
  const { room } = await boot();
  const trees = view.messages.map((m) => msgView(room.state, m, null));
  return { text: trees.map(textOf).join(" "), presses: trees.flatMap((t) => findAll(t, (v) => v.act === "open-file" || v.act === "open-ref")).map((v) => [v.act, v.data?.["id"]]), asked };
};

test("a file an agent made is the card of a sent file, and pressing it opens the file", async () => {
  const made = await drawn([row({ body: "Saved it.", blocks: [card("file", "fil_spring01", "Spring card.md")] })]);
  const sent = await drawn([row({ body: "Saved it.", attachments: ["fil_spring01"] })]);
  assert.equal(made.text, sent.text);
  assert.match(made.text, /Spring card\.md/);
  assert.doesNotMatch(made.text, /Link:/);
  assert.deepEqual(made.presses, [["open-file", "fil_spring01"]]);
});

test("a file made and also attached is shown once, and a message of the card alone is still a message", async () => {
  const got = await drawn([row({ attachments: ["fil_spring01"], blocks: [card("file", "fil_spring01", "Spring card.md")] })]);
  assert.deepEqual(got.presses, [["open-file", "fil_spring01"]]);
  const alone = await drawn([row({ blocks: [card("file", "fil_spring01", "Spring card.md")] })]);
  assert.deepEqual(alone.presses, [["open-file", "fil_spring01"]]);
});

test("a task an agent made opens from its line", async () => {
  const got = await drawn([row({ body: "Added it.", blocks: [card("task", "tsk_dana0001", "Call Dana")] })]);
  assert.match(got.text, /Task: Call Dana/);
  assert.deepEqual(got.presses, [["open-ref", "tsk_dana0001"]]);
});

test("the line Vyre writes about a task opens it too", async () => {
  const got = await drawn([row({ kind: "system", author: { kind: "person", id: "usr_a" }, body: "Task created: Call Dana", blocks: [card("task", "tsk_dana0001", "Call Dana")] })]);
  assert.match(got.text, /Task created: Call Dana/);
  assert.deepEqual(got.presses, [["open-ref", "tsk_dana0001"]]);
});

test("somebody who may not open it reads that, is not told its name, and has nothing to press", async () => {
  const got = await drawn([row({ body: "Done.", blocks: [card("file", "fil_secret01", "Pay list.md", { reach: "none" }), card("task", "tsk_secret01", "Let Sam go", { reach: "none" })] })]);
  assert.match(got.text, /A file you may not open/);
  assert.match(got.text, /A task you may not open/);
  assert.doesNotMatch(got.text, /Pay list|Let Sam go/);
  assert.deepEqual(got.presses, []);
  assert.deepEqual(got.asked, []);
});

test("the phone gets the same file and the same line to press", async () => {
  const rows = [row({ body: "Saved it.", blocks: [card("file", "fil_spring01", "Spring card.md"), card("task", "tsk_dana0001", "Call Dana")] })];
  const client = { call: async (cap: string) => {
    if (cap === "chat.messages.list") return { messages: rows, hasMore: false };
    if (cap === "files.get") return { file: { name: "Spring card.md", size: 2048 } };
    if (cap === "files.read") return { base64: "", truncated: true, mime: "text/markdown" };
    throw new Error("not here: " + cap);
  } } as unknown as LiveClient;
  const got = (await createLiveProvider(client, phoneMaps).get("phone.thread", { id: "c:thr_1" })) as { messages: { k: string; t?: string; files?: { id?: string }[]; open?: { kind: string; id: string } }[] };
  await settle();
  assert.deepEqual(got.messages.flatMap((m) => m.files ?? []).map((f) => f.id), ["fil_spring01"]);
  assert.deepEqual(got.messages.flatMap((m) => (m.open ? [[m.open.kind, m.open.id, m.t]] : [])), [["task", "tsk_dana0001", "Task: Call Dana"]]);
});

test("a page an agent published opens from its line, on the computer and on the phone", async () => {
  const rows = [row({ kind: "text", blocks: [{ type: "artifact", v: 1, id: "b_p", data: { artifactId: "sit_price0001", title: "Sourdough price letter" } }] })];
  const got = await drawn(rows);
  assert.match(got.text, /Made Sourdough price letter/);
  assert.deepEqual(got.presses, [["open-ref", "sit_price0001"]]);
  assert.deepEqual(got.asked, []);
  const client = { call: async (cap: string) => {
    if (cap === "chat.messages.list") return { messages: rows, hasMore: false };
    throw new Error("not here: " + cap);
  } } as unknown as LiveClient;
  const phone = (await createLiveProvider(client, phoneMaps).get("phone.thread", { id: "c:thr_1" })) as { messages: { t?: string; open?: { kind: string; id: string } }[] };
  assert.deepEqual(phone.messages.flatMap((m) => (m.open ? [[m.open.kind, m.open.id, m.t]] : [])), [["file", "sit_price0001", "Made Sourdough price letter"]]);
  assert.equal(opensAs("sit_price0001"), "file");
});
