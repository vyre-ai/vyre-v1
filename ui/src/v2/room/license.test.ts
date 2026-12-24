// The line Vyre leaves in a chat when the Space has no license: said once, with a button for the person who can enter the code, and nobody else.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx, SurfaceTarget } from "../surface.ts";
import { maps, messagesOf } from "./live.ts";
import { createRoom } from "./room.ts";
import { msgView } from "./view.ts";
import { msgOf } from "../phone/live.ts";
import { findAll, textOf } from "./vnode.ts";

const row = (fix?: string): never =>
  ({ messageId: "m9", threadSeq: 9, kind: "system", author: { kind: "service", id: "svc_host" }, body: "This Space has no Vyre license yet. Enter your license code in Settings, under General.", createdAt: 5, blocks: [{ id: "blk_1", type: "turn_status", v: 1, state: "done", data: { state: "failed", turnId: "trn_1", code: "engine.license", detail: "x", ...(fix ? { fix } : {}) } }] }) as never;

const ctx = (opened: SurfaceTarget[]): SurfaceCtx => {
  const client = { call: () => new Promise(() => {}), session: { read: () => null, subscribe: () => () => {} } } as unknown as LiveClient;
  const clock = createTestClock(1797498000000);
  return { view: "room", id: "calls", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: (t) => opened.push(t) };
};

test("the license line is said once, and only the one who can enter the code gets the button, which opens Settings there", async () => {
  const messages = messagesOf(row("usr_me"));
  assert.equal(messages.length, 1, "one line, not a note and a failure");
  const opened: SurfaceTarget[] = [];
  const room = createRoom(ctx(opened), () => {});
  room.state.me = "usr_me";
  const mine = msgView(room.state, messages[0]!, null);
  assert.match(textOf(mine), /no Vyre license yet/);
  const [button] = findAll(mine, (v) => v.act === "license");
  assert.equal(textOf(button!), "Enter the code");
  await room.act("license", {});
  assert.deepEqual(opened, [{ kind: "settings", view: "general" }]);

  room.state.me = "usr_other";
  assert.equal(findAll(msgView(room.state, messages[0]!, null), (v) => v.act === "license").length, 0);
  assert.equal(findAll(msgView(room.state, messagesOf(row())[0]!, null), (v) => v.act === "license").length, 0);
});

test("the license line offers Try again for the message that waited, since a license can also come back by itself", () => {
  const room = createRoom(ctx([]), () => {});
  const [retry] = findAll(msgView(room.state, messagesOf(row())[0]!, null), (v) => v.act === "retry");
  assert.equal(textOf(retry!), "Try again");
  assert.equal(retry!.data?.["turn"], "trn_1");
});

test("on a phone the line says where to enter the code, and nothing about a computer", () => {
  const mine = msgOf(messagesOf(row("usr_me"))[0]!);
  assert.equal(mine.k === "fail" ? mine.t : "", "This Space has no Vyre license yet. Enter your license code in Settings, under General.");
  const theirs = msgOf(messagesOf(row())[0]!);
  assert.equal(theirs.k === "fail" && theirs.t.includes("computer"), false);
});

test("somebody who cannot enter the code gets one press that asks the owner and opens that chat", async () => {
  const sent: Array<[string, Record<string, unknown>]> = [];
  const opened: SurfaceTarget[] = [];
  const c = ctx(opened);
  c.data = { ...c.data, act: async (name: string, input: unknown) => (sent.push([name, input as Record<string, unknown>]), { thread: "thr_dm", ok: true }) } as never;
  const room = createRoom(c, () => {});
  room.state.me = "usr_ben";
  const message = messagesOf({ ...(row() as object), blocks: [{ id: "blk_1", type: "turn_status", v: 1, state: "done", data: { state: "failed", turnId: "trn_1", code: "engine.no_license", ask: "usr_ivan", askName: "Ivan Ivers" } }] } as never)[0]!;
  const [button] = findAll(msgView(room.state, message, null), (v) => v.act === "askowner");
  assert.equal(textOf(button!), "Ask Ivan");
  await room.act("askowner", { person: button!.data!["person"]! });
  assert.deepEqual(sent.map((s) => s[0]), ["room.ask_person", "room.send"]);
  assert.match(String(sent[1]![1]["text"]), /license code/);
  assert.deepEqual(opened, [{ kind: "chat", id: "thr_dm" }]);
});
