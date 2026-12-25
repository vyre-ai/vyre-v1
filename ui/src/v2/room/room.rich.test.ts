// What a chat answer shows beyond plain Markdown: coloured code with a Copy button, names in place of [[Name]] and ids, pictures seen in the chat.
import test from "node:test";
import assert from "node:assert/strict";
import { mdHtml, mdNodes } from "../md.ts";
import { findAll, h, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps } from "./live.ts";
import { copyCode } from "./copy.ts";
import { createRoom } from "./room.ts";
import { settle } from "./test-boot.ts";

const all = (nodes: VNode[]): VNode => h("div", null, nodes);
const CODE = "```ts\nconst a = \"x\"; // why\n```";

test("code is coloured and keeps every character", () => {
  const tree = all(mdNodes(CODE));
  assert.equal(textOf(findAll(tree, (v) => v.tag === "pre")[0] as VNode), "const a = \"x\"; // why");
  assert.deepEqual(findAll(tree, (v) => (v.cls ?? "").startsWith("tk-")).map((v) => v.cls), ["tk-kw", "tk-str", "tk-cm"]);
});

test("the chat puts a Copy button on a code block; other places do not", () => {
  const buttons = (o: Parameters<typeof mdNodes>[1]) => findAll(all(mdNodes(CODE, o)), (v) => v.tag === "button").map(textOf);
  assert.deepEqual(buttons({ copy: true }), ["Copy"]);
  assert.deepEqual(buttons({}), []);
  assert.ok(!mdHtml(CODE).includes("<button"));
});

test("[[Name]] and ids are shown as what they are called, never inside code", () => {
  const name = (target: string): string | null => ({ agt_1a2b: "Mira", "Pricing page": "Pricing page" })[target] ?? null;
  const text = (s: string) => textOf(all(mdNodes(s, { name })));
  assert.equal(text("Ask agt_1a2b about [[Pricing page]]."), "Ask Mira about Pricing page.");
  assert.equal(text("See [[Old notes|the notes]] and [[Nowhere]]."), "See the notes and Nowhere.");
  assert.equal(text("A `[[raw]] agt_1a2b` stays."), "A [[raw]] agt_1a2b stays.");
  assert.equal(text("The id usr_zzz9 is not known."), "The id usr_zzz9 is not known.");
});

const file = (fileId: string) => ({ fileId, name: fileId === "fil_pic" ? "shot.png" : "notes.pdf", size: 2048 });
async function chatWith(mime: string, body = "Here") {
  const row = { threadId: "th_1", kind: "chat", title: "Pictures", agents: [], members: [], createdAt: 1, lastMessageAt: 2, unread: 0, scopeType: "project", scopeId: "p", listed: true, planMode: false };
  const message = { messageId: "msg_1", threadId: "th_1", seq: 1, kind: "text", author: { kind: "agent", id: "agt_1" }, body, blocks: [], mentions: [], attachments: ["fil_pic"], createdAt: 2 };
  const client: LiveClient = {
    session: { read: (k: "me" | "space" | "principals") => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "usr_me", name: "Jordan", kind: "person" }] : { id: "sp_1", kind: "team", name: "Demo" }), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [row] });
      if (cap === "threads.get") return Promise.resolve({ thread: row });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: [message], hasMore: false });
      if (cap === "files.get") return Promise.resolve({ file: file((input as { fileId: string }).fileId) });
      if (cap === "files.read") return Promise.resolve({ base64: "AAAA", mime, size: 3, version: 1, truncated: false });
      return Promise.resolve({});
    },
  };
  const clock = createTestClock(10);
  const ctx: SurfaceCtx = { view: "room", id: "p", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  for (let k = 0; k < 4; k++) await settle();
  return room.tree();
}

test("a picture someone sent is seen in the chat; another file stays a file by name", async () => {
  const shot = await chatWith("image/png");
  assert.equal(findAll(shot, (v) => v.tag === "img")[0]?.attrs?.["alt"], "shot.png");
  for (const mime of ["application/pdf", "image/svg+xml"]) {
    const other = await chatWith(mime);
    assert.deepEqual(findAll(other, (v) => v.tag === "img"), []);
    assert.ok(findAll(other, (v) => hasCls(v, "file")).length === 1, mime);
  }
});

test("a name in an answer keeps to the line: it does not borrow the style of the continued from line", async () => {
  const tree = await chatWith("image/png", "Ask [[Jordan]]");
  assert.ok(findAll(tree, (v) => hasCls(v, "mref")).length === 1);
  assert.deepEqual(findAll(tree, (v) => hasCls(v, "ref")), []);
});

test("pressing Copy puts exactly that code on the clipboard and says so; where it can not, the button says that", async () => {
  const press = async (copy?: (text: string) => Promise<void>) => {
    const later: (() => void)[] = [];
    const b = { textContent: "Copy", parentElement: { querySelector: () => ({ textContent: "const a = 1;" }) } } as unknown as HTMLElement;
    copyCode(b, { ...(copy ? { copy } : {}), later: (_ms: number, run: () => void) => (later.push(run), () => {}) });
    await settle();
    const said = b.textContent;
    later.forEach((run) => run());
    return [said, b.textContent];
  };
  const copied: string[] = [];
  assert.deepEqual(await press((t) => (copied.push(t), Promise.resolve())), ["Copied", "Copy"]);
  assert.deepEqual(copied, ["const a = 1;"]);
  assert.deepEqual(await press(() => Promise.reject(new Error("no"))), ["Could not copy", "Copy"]);
  assert.deepEqual(await press(), ["Select it to copy", "Copy"]);
});
