import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { readExport } from "./export.ts";

const node = (id: string, parent: string | null, role: string, text: string, more: object = {}) => ({ id, parent, message: { id: `m-${id}`, author: { role }, create_time: 1_700_000_100, content: { content_type: "text", parts: [text] }, recipient: "all", ...more } });
const gpt = [{
  conversation_id: "g1", title: "Trip plan", create_time: 1_700_000_000, current_node: "d",
  mapping: {
    root: { id: "root", parent: null, message: null },
    s: node("s", "root", "system", "hidden"),
    a: node("a", "s", "user", "Plan a week"),
    old: node("old", "a", "assistant", "A first try the person replaced"),
    t: node("t", "a", "assistant", "search(...)", { recipient: "browser" }),
    d: node("d", "t", "assistant", "Here is a week"),
  },
}];
const claude = [{ uuid: "c1", name: "Invoice", created_at: "2026-03-01T10:00:00Z", chat_messages: [
  { uuid: "x", sender: "human", text: "Write an invoice", created_at: "2026-03-01T10:00:00Z" },
  { uuid: "y", sender: "assistant", text: "", content: [{ type: "thinking", thinking: "no" }, { type: "text", text: "Here it is" }], created_at: "2026-03-01T10:01:00Z" },
] }, { uuid: "c2", name: "Empty", created_at: "2026-03-01T10:00:00Z", chat_messages: [] }];

/** A zip as the apps make it: packed entries, one of them in a folder, and a picture that is never read. */
function zip(files: [string, string][]): Blob {
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name), data = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(local, n, data); dir.push(c, n);
    at += 30 + n.length + data.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return new Blob([Buffer.concat([...parts, d, end])]);
}

test("a ChatGPT export gives the chat the person last saw, without tools or hidden words", async () => {
  const got = await readExport(zip([["photo.png", "x".repeat(99)], ["conversations.json", JSON.stringify(gpt)]]));
  assert.deepEqual(got.sources.map((s) => [s.provider, s.sessionKey, s.title]), [["chatgpt", "chatgpt:g1", "Trip plan"]]);
  assert.deepEqual(got.sessions.get("chatgpt:g1")!.messages.map((m) => [m.role, m.text]), [["user", "Plan a week"], ["assistant", "Here is a week"]]);
  assert.equal(got.sessions.get("chatgpt:g1")!.startedAt, 1_700_000_000_000);
});

test("a Claude export, as the json alone, leaves out thinking and empty chats", async () => {
  const got = await readExport(new Blob([JSON.stringify(claude)]));
  assert.deepEqual(got.sources.map((s) => s.sessionKey), ["claude_ai:c1"]);
  assert.deepEqual(got.sessions.get("claude_ai:c1")!.messages.map((m) => m.text), ["Write an invoice", "Here it is"]);
});

test("a history split in several files is read whole", async () => {
  const got = await readExport(zip([["data/conversations-000.json", JSON.stringify(gpt)], ["data/conversations-001.json", JSON.stringify(claude)]]));
  assert.equal(got.sources.length, 2);
});

test("another file says so in plain words", async () => {
  await assert.rejects(readExport(new Blob(["hello"])), /not a ChatGPT or Claude export/);
  await assert.rejects(readExport(zip([["readme.txt", "hi"]])), /not a ChatGPT or Claude export/);
  await assert.rejects(readExport(new Blob(["[]"])), /no chats/);
});
