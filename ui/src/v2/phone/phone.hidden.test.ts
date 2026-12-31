// A password the model was not given: the person's own message stays whole and says so, on a computer and on a phone.
import assert from "node:assert/strict";
import test from "node:test";
import { messagesOf } from "../room/live.ts";
import { createSampleData, ME } from "../room/sample.ts";
import { createRoom } from "../room/room.ts";
import { createTestClock } from "../clock.ts";
import { q, settle } from "../room/test-boot.ts";
import { textOf } from "../room/vnode.ts";
import { msgOf } from "./live.ts";
import { viewThread } from "./threads.ts";
import type { Thread } from "./types.ts";
import type { SurfaceCtx } from "../surface.ts";

const LINE = "Vault hid a password from the model";
const rows = (passwordHidden: boolean) => messagesOf({ messageId: "m1", threadSeq: 1, author: { kind: "person", id: "usr_a" }, kind: "text", body: "password: hunter2pass", createdAt: 1, ...(passwordHidden ? { passwordHidden: true, modelSaw: "password: [password hidden]" } : {}) } as unknown as Parameters<typeof messagesOf>[0]);

test("the phone shows the whole message and the line, and no line without the mark", () => {
  const page = (hidden: boolean): string => {
    const t: Thread = { project: { id: "p", n: "p" }, thread: { id: "t", n: "Chat", who: [], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: rows(hidden).map(msgOf) };
    return viewThread(t, {}, "", { me: "usr_a", names: {} });
  };
  assert.ok(page(true).includes("password: hunter2pass"));
  assert.ok(page(true).includes(LINE));
  assert.ok(!page(false).includes(LINE));
  assert.ok(page(true).includes("The model was given: password: [password hidden]"));
});

test("the computer chat shows the line under the marked message only", async () => {
  const sample = createSampleData();
  const clock = createTestClock();
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data: sample.data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {}, copy: async () => {} };
  let paint = (): void => {};
  const room = createRoom(ctx, () => paint());
  await room.ready;
  await room.act("thread", { id: "v3" });
  await settle();
  const mine = (room.state.view?.messages ?? []).filter((m) => m.k === "m" && m.by === ME).at(-1);
  assert.ok(mine && mine.k === "m");
  const drawn = (): string => textOf(q(room, "msg").find((v) => v.data?.["mk"] === mine.id)!);
  assert.ok(!drawn().includes(LINE));
  assert.ok("passwordHidden" in rows(true)[0]!);
  mine.passwordHidden = true;
  assert.ok(drawn().includes(LINE), drawn());
  mine.modelSaw = "password: [password hidden]";
  assert.ok(drawn().includes("The model was given: password: [password hidden]"), drawn());
});
