import test from "node:test";
import assert from "node:assert/strict";
import { placed, posted } from "./posted.ts";
import type { Message } from "./queries.ts";

const row = (o: Record<string, unknown>) => ({ postId: "pst_1", agentId: "agt_rook", place: "everyone", reply: false, createdAt: 20, takenBack: false, ...o });
const said = (ts: number): Message => ({ k: "m", id: "m" + ts, day: "", at: "", ts, by: "usr_a", text: "hi" });
const lines = async (rows: unknown[]) => (await posted(async () => ({ posts: rows }), "th_1")).map((m) => (m.k === "line" ? [m.text, m.post] : []));

test("each thing an agent posted for others is one line that says where it went and whether it was taken back", async () => {
  assert.deepEqual(await lines([row({}), row({ postId: "pst_2", place: "project", projectId: "prj_a", takenBack: true }), row({ postId: "pst_3", place: "topic", topic: "News", reply: true })]), [
    ["posted to everyone", { id: "pst_1", by: "agt_rook", back: false }],
    ["posted in the project", { id: "pst_2", by: "agt_rook", back: true }],
    ["replied in News", { id: "pst_3", by: "agt_rook", back: false }],
  ]);
});

test("a chat that cannot be asked shows no lines, and opens all the same", async () => {
  assert.deepEqual(await posted(async () => Promise.reject(new Error("no")), "th_1"), []);
});

test("a line stands where it happened, and one older than the messages shown waits for the older page", async () => {
  const [line] = await posted(async () => ({ posts: [row({})] }), "th_1");
  const ids = (all: Message[]) => all.map((m) => m.id);
  assert.deepEqual(ids(placed([said(10), said(30)], [line!], false)), ["m10", "post:pst_1", "m30"]);
  assert.deepEqual(ids(placed([said(10)], [line!], false)), ["m10", "post:pst_1"]);
  assert.deepEqual(ids(placed([said(30)], [line!], true)), ["m30"]);
  assert.deepEqual(ids(placed([said(30)], [line!], false)), ["post:pst_1", "m30"]);
});
