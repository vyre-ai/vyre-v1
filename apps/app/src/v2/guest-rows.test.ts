import test from "node:test";
import assert from "node:assert/strict";
import { guestAt, guestRows, readGuestRows, standing } from "./guest-rows.ts";

test("a guest's list is the channels and chats they are in, each once", () => {
  const rows = guestRows({
    pinned: { rows: [{ threadId: "thr_1", title: "deal-room", kind: "channel", unread: 2 }] },
    channels: { rows: [{ threadId: "thr_1", title: "deal-room", kind: "channel" }] },
    chats: { rows: [{ threadId: "thr_2", title: "Price", kind: "chat" }] },
    needs: { items: [{ threadId: "thr_9" }] },
  });
  assert.deepEqual(rows.map((r) => [r.title, r.channel, r.unread]), [["deal-room", true, 2], ["Price", false, 0]]);
  assert.deepEqual(guestRows(null), []);
});

/** Answers like the server: 50 rows a page, and `next` names the last one when more follow. */
const paged = (n: number, asked: unknown[] = []) => (_: string, input: Record<string, unknown>) => {
  asked.push(input);
  const more = input["more"] as { section: string; after: string } | undefined;
  const page = (section: string, prefix: string, count: number) => {
    const from = more?.section === section ? Number(more.after.slice(2)) + 1 : 0;
    const rows = Array.from({ length: Math.max(0, Math.min(50, count - from)) }, (_x, i) => ({ threadId: `${prefix}${from + i}`, title: `${prefix} ${from + i}`, kind: "channel", unread: 0 }));
    return { total: count, rows, ...(from + rows.length < count ? { next: `${prefix}:${from + rows.length - 1}`.replace(/^.*:/, "x:") } : {}) };
  };
  return Promise.resolve({ pinned: page("pinned", "p", 0), channels: page("channels", "c", n), chats: page("chats", "t", 60) });
};

test("a long list is read to its end, each chat once and in order", async () => {
  const rows = await readGuestRows(paged(300));
  assert.equal(rows.length, 360);
  assert.equal(new Set(rows.map((r) => r.threadId)).size, 360);
  assert.deepEqual(rows.slice(49, 52).map((r) => r.threadId), ["c49", "c50", "c51"]);
});

test("a list that fits is asked for once, and an answer that never moves on does not go round for ever", async () => {
  const asked: unknown[] = [];
  const small = await readGuestRows((c, i) => (asked.push(i), Promise.resolve({ channels: { rows: [{ threadId: "a", title: "a", kind: "channel" }] } })));
  assert.deepEqual([small.length, asked.length], [1, 1]);
  let n = 0;
  await readGuestRows(() => (n++, Promise.resolve({ channels: { rows: [{ threadId: "a", title: "a" }], next: "x:1" } })));
  assert.ok(n <= 2, `asked ${n} times`);
});

test("the chat that stands open stays when a new one comes first, and gives way only when it is gone", () => {
  const row = (threadId: string) => ({ threadId, title: threadId, unread: 0, channel: true });
  assert.equal(standing([row("a"), row("b")], null), "a");
  assert.equal(standing([row("new"), row("a"), row("b")], "a"), "a");
  assert.equal(standing([row("new"), row("b")], "a"), "new");
  assert.equal(standing([], "a"), null);
});

test("an address opens the chat it names, and one that is not a guest's is never taken for another chat", () => {
  assert.deepEqual(guestAt("/v2"), { chat: null, notHere: false });
  assert.deepEqual(guestAt("/v2/c/thr_1"), { chat: "thr_1", notHere: false });
  for (const at of ["/v2/w/data/~rec_1", "/v2/w/sys/general", "/v2/p/gol_1", "/v2/settings", "/v2/c"]) assert.deepEqual(guestAt(at), { chat: null, notHere: true }, at);
});
