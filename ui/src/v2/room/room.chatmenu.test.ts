// The chat's own menu in the head of the computer room: what it offers, the question before it takes something away, and Undo.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { acts, boot, q, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { Room } from "./room.ts";

const calls: { name: string; input: Record<string, unknown> }[] = [];
async function menuRoom(row: Record<string, unknown> = {}, refuse = "") {
  calls.length = 0;
  const sample = createSampleData();
  const data = {
    ...sample.data,
    get: (name: string, input?: Record<string, unknown>) =>
      name === "chatmenu.chat" ? Promise.resolve({ threadId: input?.["threadId"], title: "Version 3 copy", members: [], ...row }) : sample.data.get(name, input),
    act: (name: string, input: Record<string, unknown>) => {
      if (!name.startsWith("chatmenu.")) return sample.data.act(name, input);
      calls.push({ name, input });
      return refuse ? Promise.reject(Object.assign(new Error(refuse), { sentence: refuse })) : Promise.resolve({ ok: true });
    },
  };
  const b = await boot({ data });
  return b;
}
const panel = (room: Room): string => (q(room, "rm-chat")[0] ? textOf(q(room, "rm-chat")[0] as VNode) : "");
const press = async (room: Room, act: string, data: Record<string, string> = {}): Promise<void> => {
  await room.act(act, data);
  await settle();
};

test("the head has one Chat options button, and pressing it lists what can be done", async () => {
  const { room } = await menuRoom();
  assert.equal(acts(room, "cmopen").length, 1);
  assert.equal(panel(room), "");
  await press(room, "cmopen");
  assert.deepEqual(acts(room, "cmact").map((n) => n.data?.["k"]).filter((k) => k === "rename" || k === "archive" || k === "delete"), ["rename", "archive", "delete"]);
  await press(room, "cmopen");
  assert.equal(panel(room), "", "a second press closes it");
});

test("delete asks first, Cancel does nothing, yes deletes and Undo brings it back", async () => {
  const { room } = await menuRoom();
  await press(room, "cmopen");
  await press(room, "cmact", { k: "delete" });
  assert.match(panel(room), /Delete this chat\?/);
  await press(room, "cmx");
  assert.deepEqual(calls, []);
  await press(room, "cmopen");
  await press(room, "cmact", { k: "delete" });
  await press(room, "cmyes");
  const id = room.state.view?.thread.id;
  assert.deepEqual(calls, [{ name: "chatmenu.delete", input: { threadId: id } }]);
  assert.match(panel(room), /Chat deleted\./);
  await press(room, "cmundo");
  assert.deepEqual(calls[1], { name: "chatmenu.restore", input: { threadId: id } });
  assert.equal(panel(room), "");
  assert.equal(room.state.view?.thread.id, id, "still on the same chat");
});

test("Done after a delete leaves the chat that is gone", async () => {
  const { room } = await menuRoom();
  const id = room.state.view?.thread.id;
  await press(room, "cmopen");
  await press(room, "cmact", { k: "delete" });
  await press(room, "cmyes");
  await press(room, "cmx");
  assert.notEqual(room.state.view?.thread.id, id);
});

test("rename: the typed name is sent, Enter saves, Escape closes", async () => {
  const { room } = await menuRoom();
  await press(room, "cmopen");
  await press(room, "cmact", { k: "rename" });
  assert.equal(q(room, "rm-cmname")[0]?.attrs?.["value"], "Version 3 copy");
  room.input("cmname", "  Version 4  ");
  assert.equal(room.key("menu", "Enter"), true);
  await settle();
  assert.deepEqual(calls[0]?.input, { threadId: room.state.view?.thread.id, title: "Version 4" });
  assert.match(panel(room), /Renamed\./);
  assert.equal(room.key("menu", "Escape"), true);
  assert.equal(panel(room), "");
});

test("a refusal is said in the menu and nothing is claimed", async () => {
  const { room } = await menuRoom({}, "You cannot archive this chat.");
  await press(room, "cmopen");
  await press(room, "cmact", { k: "archive" });
  assert.match(panel(room), /You cannot archive this chat\./);
  assert.doesNotMatch(panel(room), /Archived/);
});

test("opening the thread list or pressing outside closes the chat menu", async () => {
  const { room } = await menuRoom();
  await press(room, "cmopen");
  await press(room, "menu");
  assert.equal(panel(room), "");
  await press(room, "cmopen");
  assert.equal(room.state.menu.open, false, "one menu at a time");
  await press(room, "dismiss");
  assert.equal(panel(room), "");
});

const SOLO = 'Rename this chat';
const id = (room: Room): string => room.state.view!.thread.id;
const renames = (): unknown[] => calls.filter((c) => c.name === "chatmenu.rename").map((c) => c.input["title"]);

test("pressing the title opens the name ready to change, and leaving it saves once", async () => {
  const { room } = await menuRoom();
  await press(room, "cmtitle");
  const chat = room.state.chat!;
  assert.equal(chat.title, true);
  assert.equal(chat.text, "Version 3 copy");
  assert.ok(acts(room, "cmact").some((n) => n.data?.["k"] === "delete"), "the other things stay below the name");
  assert.ok(!acts(room, "cmact").some((n) => n.data?.["k"] === "rename"), "the name itself is the rename");
  chat.text = "  Launch plan  ";
  void room.act("cmleft");
  await press(room, "cmleft");
  assert.deepEqual(renames(), ["Launch plan"]);
  assert.equal(panel(room), "");
});

test("Enter saves the name, Escape puts the old one back", async () => {
  const { room } = await menuRoom();
  await press(room, "cmtitle");
  room.state.chat!.text = "Kept";
  room.key("menu", "Enter", {});
  await settle();
  assert.deepEqual(renames(), ["Kept"]);
  await press(room, "cmtitle");
  room.state.chat!.text = "Thrown away";
  room.key("menu", "Escape", {});
  await settle();
  assert.deepEqual(renames(), ["Kept"]);
  assert.equal(panel(room), "");
});

test("a name that was not changed, or was emptied, is not sent", async () => {
  const { room } = await menuRoom();
  await press(room, "cmtitle");
  await press(room, "cmleft");
  await press(room, "cmtitle");
  room.state.chat!.text = "   ";
  await press(room, "cmleft");
  assert.deepEqual(renames(), []);
});

test("a name half typed is saved before the line pressed below it", async () => {
  const { room } = await menuRoom();
  await press(room, "cmtitle");
  room.state.chat!.text = "Old campaign";
  await press(room, "cmact", { k: "delete" });
  assert.deepEqual(renames(), ["Old campaign"]);
  assert.match(panel(room), /Delete this chat\?/);
  assert.equal(room.state.view !== null, true);
  assert.equal(calls.length, 1, "nothing is deleted before the yes");
});

test("who may rename sees the title as a button, and a project chat has the line in its list", async () => {
  const { room } = await menuRoom();
  assert.equal(room.state.renamable, id(room));
  await press(room, "menu");
  assert.equal(q(room, "rm-rename").map((n) => textOf(n as VNode)).join(), SOLO);
});

test("someone who may not rename sees plain text", async () => {
  const { room } = await menuRoom({ kind: 'channel', channelId: 'ch1', members: [], mayManage: false });
  assert.equal(room.state.renamable, undefined);
  assert.equal(acts(room, "cmtitle").length, 0);
  await press(room, "menu");
  assert.equal(q(room, "rm-rename").length, 0);
});
