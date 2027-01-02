// "Runs on" in the model menu: it names the computer, opens to the computers to choose from, and a chat that can not be moved says why.
import test from "node:test";
import assert from "node:assert/strict";
import type { VNode } from "./vnode.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import { placeName } from "./runs-on.ts";
import { boot, q, settle } from "./test-boot.ts";

type Room = Awaited<ReturnType<typeof boot>>["room"];
const group = (r: Room): VNode => q(r, "runs")[0] as VNode;
const line = (r: Room): string => textOf(findAll(group(r), (n) => hasCls(n, "ai-head"))[0] as VNode);
const why = (r: Room): string => textOf(findAll(group(r), (n) => hasCls(n, "ai-note"))[0] as VNode);
/** The model menu, and in it the part that lists the computers. */
const open = async (r: Room): Promise<void> => {
  await r.act("pop", { kind: "ai" });
  await settle();
  await r.act("ai-open", { id: "runs-on" });
};
const rows = (r: Room): VNode[] => findAll(q(r, "runs")[0] as VNode, (n) => hasCls(n, "opt"));

test("an agent's own chat: the computers are listed, one that is off cannot be picked, and a press moves the chat", async () => {
  const { room } = await boot({ id: "c:v3" });
  await settle();
  await room.act("pop", { kind: "ai" });
  await settle();
  assert.equal(line(room), "Runs onStudio");
  assert.equal(rows(room).length, 0, "the computers wait until the line is pressed");
  await room.act("ai-open", { id: "runs-on" });
  assert.deepEqual(rows(room).map((n) => textOf(n)), ["AutomaticNow: Studio", "StudioYour computer", "MacBook AirYour computer \u00b7 Off", "The Harbor Co server"]);
  assert.deepEqual(rows(room).map((n) => n.attrs?.["aria-checked"]), ["true", "false", "false", "false"]);
  assert.deepEqual(rows(room).map((n) => n.attrs?.["disabled"] !== undefined), [false, false, true, false]);
  await room.act("choose", { ...rows(room)[3]!.data } as Record<string, string>);
  await settle();
  assert.equal(room.state.pop, null);
  await open(room);
  assert.equal(line(room), "Runs onThe Harbor Co server");
  assert.deepEqual(rows(room).map((n) => n.attrs?.["aria-checked"]), ["false", "false", "false", "true"]);
  await room.act("choose", { ...rows(room)[0]!.data } as Record<string, string>);
  await settle();
  await open(room);
  assert.equal(line(room), "Runs onStudio");
});

test("a chat with other people has no choice, and the menu says why", async () => {
  const { room } = await boot();
  await settle();
  await open(room);
  assert.equal(rows(room).length, 0);
  assert.equal(why(room), "Chats with other people always run on the Space.");
});

test("a chat nobody answered in yet calls the Space's server by its name; a name that could not be read leaves the Space", async () => {
  const { room } = await boot({ id: "c:v3" });
  await settle();
  const places = room.state.places!;
  const onSpace = { ...places, read: { ...places.read!, effective: { target: "space" as const } } };
  room.state.places = onSpace;
  assert.equal(placeName(room.state, ""), "the Harbor Co server");
  assert.equal(placeName(room.state, "the Old Name server"), "the Harbor Co server", "a Space that was renamed");
  room.state.places = { ...onSpace, space: "" };
  assert.equal(placeName(room.state, ""), "the Space");
  assert.equal(placeName(room.state, "the Harbor Co server"), "the Harbor Co server", "the newest answer still knows it");
});

test("computers that could not be read are said, and the line keeps what is known", async () => {
  const { room } = await boot({ id: "c:v3" });
  await settle();
  await open(room);
  await settle();
  room.state.places = { thread: room.state.view!.thread.id, read: null };
  assert.match(why(room), /could not be read/);
  assert.equal(rows(room).length, 0);
  assert.equal(line(room), "Runs onStudio");
});
