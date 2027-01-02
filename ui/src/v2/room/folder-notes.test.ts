// The line under the message box that says the chat's folder and which folder notes it follows.
import assert from "node:assert/strict";
import test from "node:test";
import type { SurfaceCtx } from "../surface.ts";
import { folderNotesMap } from "./folder-notes.ts";
import { createSampleData } from "./sample.ts";
import { acts, boot, q, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";

type Folder = { name: string; parentId?: string; closed?: boolean; files: [string, string][] };

/** A room whose folder reads run the product's own walk over these folders. The chat is a side thread: its folder is its parent's. */
async function room(folders: Record<string, Folder>, chatFolder: string | null = "sales", main = false) {
  const words = new Map<string, string>();
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    const i = input as { threadId?: string; folderId?: string; folder?: string; fileId?: string };
    if (cap === "threads.get" && main) return { thread: { kind: "channel", folderId: chatFolder } };
    if (cap === "threads.get") return { thread: i.threadId === "up" ? { ...(chatFolder ? { folderId: chatFolder } : {}) } : { parentThreadId: "up" } };
    if (cap === "files.folder.get") {
      const f = folders[i.folderId!];
      if (!f || f.closed) throw new Error("permission.denied");
      return { folder: { name: f.name, parentId: f.parentId } };
    }
    if (cap === "files.list")
      return { files: folders[i.folder!]!.files.map(([name, body]) => (words.set(`${i.folder}/${name}`, body), { fileId: `${i.folder}/${name}`, name })) };
    if (cap === "files.read") return { base64: Buffer.from(words.get(i.fileId!)!).toString("base64") };
    throw new Error("unexpected " + cap);
  };
  const sample = createSampleData();
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: (n, i) =>
      n === "room.folder_notes"
        ? (call("threads.get", folderNotesMap.input!(i)).then((raw) => folderNotesMap.out!(raw, i, undefined, call)) as Promise<never>)
        : sample.data.get(n, i),
  };
  const b = await boot({ data });
  await settle();
  return b;
}

const TWO: Record<string, Folder> = {
  clients: { name: "Clients", files: [["agents.MD", "Be brief."], ["other.md", "no"]] },
  sales: { name: "Sales", parentId: "clients", files: [["CLAUDE.md", "Quote in dollars."]] },
};

test("the line lists two levels, the outer folder first", async () => {
  const { room: r } = await room(TWO);
  assert.equal(textOf(q(r, "rm-follows")[0]!), "In Sales · Follows agents.MD in Clients, CLAUDE.md in Sales");
});

test("pressing a name opens that file", async () => {
  const { room: r, opened } = await room(TWO);
  const b = acts(r, "open-file").find((v) => textOf(v) === "CLAUDE.md in Sales")!;
  await r.act("open-file", b.data);
  assert.deepEqual(opened.at(-1), { kind: "file", id: "sales/CLAUDE.md" });
});

test("a folder with no notes is still named, and pressing it opens the folder; a chat with no folder has no line", async () => {
  const { room: r, opened } = await room({ sales: { name: "Sales", files: [["a.md", "x"]] } });
  assert.equal(textOf(q(r, "rm-follows")[0]!), "In Sales");
  await r.act("open-chat-folder", acts(r, "open-chat-folder")[0]!.data);
  assert.deepEqual(opened.at(-1), { kind: "files", id: "sales" });
  assert.equal(q((await room(TWO, null)).room, "rm-follows").length, 0);
});

test("a project's main chat does not name its folder, and still lists the notes it follows", async () => {
  const { room: r } = await room(TWO, "sales", true);
  assert.equal(textOf(q(r, "rm-follows")[0]!), "Follows agents.MD in Clients, CLAUDE.md in Sales");
  assert.equal(q((await room({ sales: { name: "Sales", files: [] } }, "sales", true)).room, "rm-follows").length, 0);
});

test("a parent the person may not open is not listed", async () => {
  const { room: r } = await room({ ...TWO, clients: { ...TWO["clients"]!, closed: true } });
  assert.equal(textOf(q(r, "rm-follows")[0]!), "In Sales · Follows CLAUDE.md in Sales");
});

test("more than four shows the nearest four and counts the rest", async () => {
  const both = (n: string): [string, string][] => [["CLAUDE.md", n + " one"], ["AGENTS.md", n + " two"]];
  const { room: r } = await room({ a: { name: "A", files: both("a") }, b: { name: "B", parentId: "a", files: both("b") }, sales: { name: "C", parentId: "b", files: both("c") } });
  assert.equal(textOf(q(r, "rm-follows")[0]!), "In C · Follows CLAUDE.md in B, AGENTS.md in B, CLAUDE.md in C, AGENTS.md in C and 2 more");
});

test("back from Files the chat was only hidden: a removed note leaves the line", async (t) => {
  const heard = new Map<string, () => void>();
  const page = globalThis as Record<string, unknown>;
  page["addEventListener"] = (name: string, f: () => void) => void heard.set(name, f);
  page["removeEventListener"] = (name: string) => void heard.delete(name);
  t.after(() => (delete page["addEventListener"], delete page["removeEventListener"]));
  const folders: Record<string, Folder> = { ...TWO, sales: { ...TWO["sales"]!, files: [...TWO["sales"]!.files] } };
  const { room: r } = await room(folders);
  folders["sales"]!.files = [];
  heard.get("popstate")!();
  await settle();
  assert.equal(textOf(q(r, "rm-follows")[0]!), "In Sales · Follows agents.MD in Clients");
  r.destroy();
  assert.equal(heard.has("popstate"), false);
});

test("the open chat pressed again reads its notes again", async () => {
  const folders: Record<string, Folder> = { ...TWO, sales: { ...TWO["sales"]!, files: [...TWO["sales"]!.files] } };
  const { room: r } = await room(folders);
  folders["sales"]!.files = [];
  r.setCtx({ view: r.state.view!.thread.id });
  await settle();
  assert.equal(textOf(q(r, "rm-follows")[0]!), "In Sales · Follows agents.MD in Clients");
});

test("the folder stays on its own line under the box, and the computer is said in the model menu", async () => {
  const { room: r } = await room(TWO);
  r.state.stamps = Object.fromEntries(r.state.view!.messages.map((m) => [m.id, { model: "m", on: "the Harbor Co server" }]));
  assert.match(textOf(q(r, "rm-follows")[0]!), /^In Sales · Follows /);
  assert.equal(q(r, "rm-follows").length, 1);
  assert.equal(q(r, "rm-follows")[0]!.tag, "p");
  assert.equal(q(r, "rm-runs").length, 0);
  assert.doesNotMatch(textOf(q(r, "rm-foot")[0]!), /Runs on/);
  await r.act("pop", { kind: "ai" });
  await settle();
  assert.equal(q(r, "runs").length, 1);
  assert.equal(textOf(q(r, "runs")[0]!), "Runs onThe Harbor Co server");
});
