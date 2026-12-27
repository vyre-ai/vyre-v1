// Words an agent put into an automation go out in a person's name. The chat shows them as the agent's, with a small line saying whose automation sent them, and the person can still edit them.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps, messagesOf } from "./live.ts";
import { createRoom } from "./room.ts";
import { msgView } from "./view.ts";
import { msgOf } from "../phone/live.ts";
import { textOf } from "./vnode.ts";

const row = (filledBy?: string): never =>
  ({ messageId: "m1", threadSeq: 2, kind: "text", author: { kind: "person", id: "usr_me" }, body: "The price list has 3 lines.", createdAt: 5, ...(filledBy ? { filledBy } : {}) }) as never;

const room = (me: string) => {
  const client = { call: () => new Promise(() => {}), session: { read: () => null, subscribe: () => () => {} } } as unknown as LiveClient;
  const clock = createTestClock(1797498000000);
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const r = createRoom(ctx, () => {});
  r.state.me = me;
  return r.state;
};

test("words an agent put into my automation stand under the agent, and say they came through it for me", () => {
  const v = msgView(room("usr_me"), messagesOf(row("agt_lena"))[0]!, null);
  assert.equal(v.props?.["cls"] ?? (v as { cls?: string }).cls, "msg", "not on my side");
  assert.match(textOf(v), /through an automation, for you/);
});

test("somebody else reads whose automation it was, never that it was for them", () => {
  assert.doesNotMatch(textOf(msgView(room("usr_other"), messagesOf(row("agt_lena"))[0]!, null)), /for you/);
  assert.match(textOf(msgView(room("usr_other"), messagesOf(row("agt_lena"))[0]!, null)), /through an automation, for /);
});

test("my own words stay mine and say nothing of an automation", () => {
  assert.doesNotMatch(textOf(msgView(room("usr_me"), messagesOf(row())[0]!, null)), /automation/);
});

test("a phone gets the same: the agent's name, and who it was sent for", () => {
  const m = msgOf(messagesOf(row("agt_lena"))[0]!);
  assert.deepEqual(m.k === "m" ? [m.by, m.sentFor] : [], ["agt_lena", "usr_me"]);
});
