// The chat's own menu in the head of the computer room: what it offers, the question before it takes something away, and Undo.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { acts, boot, q, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";
import { linkMessagesWith } from "../message-link.ts";
import type { VNode } from "./vnode.ts";
import type { Room } from "./room.ts";

const calls: { name: string; input: Record<string, unknown> }[] = [];
async function menuRoom(row: Record<string, unknown> = {}, refuse = "", copy?: (text: string) => Promise<void>, more: { older?: () => Promise<unknown>; save?: (name: string, blob: Blob) => void } = {}) {
  calls.length = 0;
  const sample = createSampleData();
  const data = {
    ...sample.data,
    get: (name: string, input?: Record<string, unknown>) =>
      name === "room.older" && more.older
        ? more.older()
        : name === "room.thread" && more.older
          ? sample.data.get(name, input).then((v) => ({ ...(v as object), older: 5 }))
          : name === "chatmenu.chat" ? Promise.resolve({ threadId: input?.["threadId"], title: "Version 3 copy", members: [], ...row }) : sample.data.get(name, input),
    act: (name: string, input: Record<string, unknown>) => {
      if (!name.startsWith("chatmenu.")) return sample.data.act(name, input);
      calls.push({ name, input });
      return refuse ? Promise.reject(Object.assign(new Error(refuse), { sentence: refuse })) : Promise.resolve({ ok: true });
    },
  };
  const b = await boot({ data, ...(copy ? { copy } : {}), ...(more.save ? { save: more.save } : {}) });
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

test("adding a person: from now on, or with everything so far", async () => {
  const { room } = await menuRoom();
  // the sample names carry no person ids, and only a person can be added
  room.state.people.set("usr_ana", { id: "usr_ana", name: "Ana", color: "#6B7FD7", agent: false });
  const add = async (how?: string) => {
    await press(room, "cmopen");
    await press(room, "cmact", { k: "add" });
    const b = acts(room, "cmwho").find((n) => n.data?.["how"] === how) as VNode;
    const said = textOf(b);
    await press(room, "cmwho", b.data);
    await press(room, "cmx");
    return said;
  };
  assert.match(await add(), /, from now on.*Earlier messages stay private/);
  assert.match(await add("all"), /, with everything so far.*Everything said here is shared/);
  assert.deepEqual(calls.map((c) => c.input["fromStart"]), [undefined, true]);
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

// every kind of chat the menu is opened on, old shared rooms too: what they held stays readable
const ROWS: Record<string, unknown>[] = [
  {},
  { members: [{ kind: "person", id: "usr_other" }] },
  { kind: "channel", channelId: "ch1", members: [{ kind: "person", id: "usr_other" }], mayManage: true },
  { kind: "channel", channelId: "ch1", members: [], mayManage: true },
  { kind: "channel", channelId: "ch1", members: [{ kind: "person", id: "usr_me" }], mayManage: false },
];
const seen = (n: VNode | string): string => (typeof n === "string" ? n : [n.attrs?.["aria-label"], n.attrs?.["placeholder"], n.attrs?.["title"], ...(n.kids ?? []).map((k) => seen(k as VNode))].join(" "));

test("no chat menu says channel anywhere, on any kind of chat or any step", async () => {
  for (const row of ROWS) {
    const { room } = await menuRoom({ title: "general", ...row });
    room.state.me = "usr_me";
    const words: string[] = [];
    const read = (): void => void words.push(q(room, "rm-chat").map((n) => seen(n as VNode)).join(" "));
    for (const title of ["cmopen", "cmtitle"]) {
      await press(room, title);
      read();
      const acted = acts(room, "cmact").map((n) => String(n.data?.["k"]));
      await press(room, "cmx");
      for (const k of acted) {
        await press(room, title);
        await press(room, "cmact", { k });
        read();
        if (acts(room, "cmyes").length) await press(room, "cmyes");
        else if (acts(room, "cmwho").length) await press(room, "cmwho", { id: String(acts(room, "cmwho")[0]!.data?.["id"]) });
        read();
        await press(room, "cmx");
      }
    }
    assert.doesNotMatch(words.join("\n"), /channel/i, JSON.stringify(row));
  }
});

test("the Enter that only picks a word, as in Japanese typing, saves no half name", async () => {
  const { room } = await menuRoom();
  await press(room, "cmtitle");
  room.state.chat!.text = "ni";
  assert.equal(room.key("menu", "Enter", { composing: true }), false);
  assert.deepEqual(renames(), []);
  assert.equal(room.state.chat!.title, true, "the field stays open");
});

test("a project's chat offers its agents too, not a private one, and a press puts one in the project", async () => {
  const { room } = await menuRoom({ kind: "channel", channelId: "ch_1", mayManage: true, members: [{ kind: "person", id: "jordan" }], project: { id: "prj_1", members: [], mayAdd: true } });
  room.state.people = new Map([
    ["jordan", { id: "jordan", name: "Jordan" }],
    ["agt_kit", { id: "agt_kit", name: "Kit", agent: true }],
    ["agt_diary", { id: "agt_diary", name: "Diary", agent: true, closed: true }],
  ] as never);
  await press(room, "cmopen");
  await press(room, "cmact", { k: "add" });
  assert.match(panel(room), /Add people and agents.*Kit/s);
  assert.doesNotMatch(panel(room), /Diary/);
  await press(room, "cmwho", { id: "agt_kit" });
  assert.deepEqual(calls, [{ name: "chatmenu.addProject", input: { projectId: "prj_1", principal: "agt_kit", role: "member" } }]);
  assert.match(panel(room), /Added to the project\./);
});

test("after somebody is taken out of an open project, one press limits it to added people", async () => {
  const { room } = await menuRoom({ kind: "channel", channelId: "ch1", mayManage: true, members: [{ kind: "person", id: "usr_sam" }], project: { id: "prj_1", members: ["usr_sam"], mayAdd: true, recordId: "rec_1", open: true } });
  await press(room, "cmopen");
  await press(room, "cmact", { k: "remove" });
  await press(room, "cmwho", { id: "usr_sam" });
  assert.match(panel(room), /They can still open the project, but not its chat\./);
  await press(room, "cmthen");
  assert.deepEqual(calls[1], { name: "chatmenu.limitProject", input: { resource: { type: "record", id: "rec_1" }, audience: "added" } });
  assert.match(panel(room), /Only added people can open it now\./);
  assert.equal(acts(room, "cmthen").length, 0);
});

test("Chrome is in the chat's menu for a chat of a project, and opens the project's", async () => {
  const { room, opened } = await menuRoom({ project: { id: "prj_1", members: [], mayAdd: false } });
  await press(room, "cmopen");
  assert.equal(acts(room, "chromeopen").length, 1);
  await press(room, "chromeopen", acts(room, "chromeopen")[0]?.data);
  assert.deepEqual(opened, [{ kind: "work", id: "prj_1" }]);
  assert.equal(panel(room), "", "the menu is closed");
});

test("a side chat kept to named people still opens its project Chrome", async () => {
  // what the menu is told of such a chat names no project: only the room around it knows which one it is
  const { room, opened } = await menuRoom();
  room.state.project = { id: "prj_1", name: "Version 3", main: null, lead: "", team: [], files: null };
  await press(room, "cmopen");
  await press(room, "chromeopen", acts(room, "chromeopen")[0]?.data);
  assert.deepEqual(opened, [{ kind: "work", id: "prj_1" }]);
});

test("a chat with no project and no agent of its own has no Chrome to open", async () => {
  const { room } = await menuRoom();
  await press(room, "cmopen");
  assert.equal(acts(room, "chromeopen").length, 0);
});

test("Mute asks how long, sends it, and Undo turns notifications back on", async () => {
  const { room } = await menuRoom();
  await press(room, "cmopen");
  await press(room, "cmact", { k: "mute" });
  assert.match(panel(room), /For 8 hours/);
  await press(room, "cmwho", { id: "480" });
  const id = room.state.view?.thread.id;
  assert.deepEqual(calls, [{ name: "chatmenu.mute", input: { target: { kind: "thread", id }, minutes: 480 } }]);
  assert.match(panel(room), /Muted\./);
  await press(room, "cmundo");
  assert.deepEqual(calls[1], { name: "chatmenu.unmute", input: { target: { kind: "thread", id } } });
});

test("Report a problem raises the app's event and closes the menu", async () => {
  const seen: string[] = [];
  const g = globalThis as { window?: EventTarget };
  const before = g.window;
  g.window = new EventTarget();
  g.window.addEventListener("vyre:report-problem", (e) => seen.push(e.type));
  try {
    const { room } = await menuRoom();
    await press(room, "cmopen");
    assert.match(panel(room), /Report a problem/);
    await press(room, "cmreport");
    assert.deepEqual(seen, ["vyre:report-problem"]);
    assert.equal(panel(room), "");
  } finally {
    if (before) g.window = before;
    else delete g.window;
  }
});

test("Copy link copies the chat's address and says so; with none it says why", async () => {
  const copied: string[] = [];
  const { room } = await menuRoom({}, "", async (t) => void copied.push(t));
  await press(room, "cmopen");
  await press(room, "cmlink");
  assert.match(panel(room), /There is no address to give yet\./);
  linkMessagesWith((thread) => `https://team.example/open/thread/${thread}`);
  try {
    await press(room, "cmlink");
    assert.deepEqual(copied, [`https://team.example/open/thread/${room.state.view?.thread.id}`]);
    assert.match(panel(room), /Link copied\./);
  } finally {
    linkMessagesWith(() => "");
  }
});

const early = { id: "old1", k: "m", by: "usr_x", day: "Monday", at: "09:00", text: "The very first words" };
const saver = () => {
  const saved: { name: string; blob: Blob }[] = [];
  return { saved, save: (name: string, blob: Blob) => void saved.push({ name, blob }) };
};

test("Export saves the whole chat, older messages included, as Markdown", async () => {
  const { saved, save } = saver();
  const { room } = await menuRoom({}, "", undefined, { older: () => Promise.resolve({ messages: [early], before: null }), save });
  await press(room, "cmopen");
  await press(room, "cmexport");
  assert.equal(saved.length, 1);
  assert.equal(saved[0]?.name, "Version 3 copy.md");
  const text = await saved[0]!.blob.text();
  assert.match(text, /^# Version 3 copy\n/);
  assert.match(text, /## Monday\n\n\*\*[^*]+\*\*, 09:00\n\nThe very first words/);
  const newest = room.state.view?.messages.findLast((m) => m.k === "m");
  assert.ok(newest?.k === "m" && text.includes(newest.text), "the newest is there too");
  assert.match(panel(room), /Saved as Markdown\./);
});

test("Export saves nothing when the older messages cannot be read", async () => {
  const { saved, save } = saver();
  const { room } = await menuRoom({}, "", undefined, { older: () => Promise.reject(new Error("no")), save });
  await press(room, "cmopen");
  await press(room, "cmexport");
  assert.deepEqual(saved, []);
  assert.match(panel(room), /nothing was saved/);
});
