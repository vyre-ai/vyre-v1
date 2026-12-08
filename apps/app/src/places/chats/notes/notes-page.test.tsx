// The Notes page drawn over a scripted runtime: Pinned above Others, a pin and a delete reach the notes capabilities (the delete with Undo), Take a note saves what was typed and drops an
// empty one, the search narrows the grid, and the opened note offers its three actions.
import test from "node:test";
import { act } from "react";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { installDom, mount, press, find, flush, textOf, typeInto } from "../../../onboarding/test-dom.ts";
import type { Node } from "../../../onboarding/test-dom.ts";
import { NotesPage } from "./NotesPage.tsx";
import { createNotesStore } from "./data.ts";
import type { Note } from "./model.ts";
import { notices } from "../../../shell/noticeslot/model.ts";
import type { ShellRuntime } from "../../../shell/providers/runtime.tsx";

const T0 = Date.UTC(2026, 10, 3, 4, 0);
const note = (id: string, o: Partial<Note> = {}): Note => ({
  noteId: id,
  owner: "usr_me",
  title: "",
  body: "",
  color: "",
  pinned: false,
  labels: [],
  hasImage: false,
  linked: [],
  share: { people: [], space: "off" },
  mine: true,
  canEdit: true,
  createdAt: T0,
  updatedAt: T0,
  ...o,
});

function scripted(): { rt: ShellRuntime; calls: { cap: string; input: Record<string, unknown> }[] } {
  let rows: Note[] = [
    note("n1", { title: "Lab 8 run of show", pinned: true, labels: ["Lab 8"] }),
    note("n2", { title: "Weinberger intake call", body: "Joe wants PI leads routed by county", labels: ["Clients"] }),
    note("n3", { title: "GT+ pricing", labels: ["Sales"] }),
  ];
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    const i = input as Record<string, unknown> & { noteId: string };
    calls.push({ cap, input: i });
    if (cap === "notes.list")
      return {
        notes: rows,
        labels: [
          { name: "Lab 8", count: 1 },
          { name: "Clients", count: 1 },
          { name: "Sales", count: 1 },
        ],
      };
    if (cap === "notes.pin") {
      rows = rows.map((n) => (n.noteId === i.noteId ? { ...n, pinned: i["pinned"] === true } : n));
      return { note: rows.find((n) => n.noteId === i.noteId) };
    }
    if (cap === "notes.delete") return { deleted: true, undo: { noteId: i.noteId } };
    if (cap === "notes.restore") return { note: rows.find((n) => n.noteId === i.noteId) };
    if (cap === "agents.list")
      return { agents: [{ agentId: "agt_assistant", ownerId: "usr_me", kind: "assistant", name: "Assistant" }] };
    // the thread never answers here: the test reads what was asked for, and the conversation itself has its own tests
    if (cap === "chat.start") return new Promise(() => undefined);
    if (cap === "notes.create") {
      const made = note("n9", { title: String(i["title"] ?? ""), body: String(i["body"] ?? "") });
      rows = [made, ...rows];
      return { note: made };
    }
    throw new Error(`no answer for ${cap}`);
  };
  const people = { status: "ready" as const, data: [{ id: "usr_me", name: "Imran Ibarra", kind: "person" as const }] };
  const rt = {
    call,
    me: { id: "usr_me", name: "Imran Ibarra" },
    space: { id: "northwind", kind: "team", name: "Northwind Academy" },
    assistant: { id: "agt_assistant", name: "Assistant" },
    principals: { subscribe: () => () => undefined, getSnapshot: () => people },
    clock: () => ({ now: T0 + 60_000, offsetMin: 300 }),
    open: () => undefined,
    openUrl: () => undefined,
  } as unknown as ShellRuntime;
  return { rt, calls };
}

const ids = (n: Node | string, prefix: string, out: string[] = []): string[] => {
  if (typeof n === "string") return out;
  const t = n.props["data-testid"] ?? n.props["testID"];
  if (typeof t === "string" && t.startsWith(prefix) && !out.includes(t)) out.push(t);
  for (const c of n.children ?? []) ids(c, prefix, out);
  return out;
};
const cardsIn = (root: Node, section: string): string[] => {
  const s = find(root, section);
  return s ? ids(s, "note-").filter((t) => /^note-n\d+$/.test(t)) : [];
};

test("the grid: Pinned above Others, a pin and a delete with Undo reach the notes capabilities", async () => {
  installDom();
  const { rt, calls } = scripted();
  const store = createNotesStore(
    (c, i) => rt.call(c, i),
    () => undefined,
    () => T0,
  );
  const root = await mount(
    createRoot,
    <NotesPage rt={rt} nameOf={(id) => (id === "usr_me" ? "Imran Ibarra" : id)} store={store} />,
  );
  await flush();
  assert.deepEqual(cardsIn(root, "notes-pinned"), ["note-n1"]);
  assert.deepEqual(cardsIn(root, "notes-others"), ["note-n2", "note-n3"]);
  assert.match(textOf(find(root, "notes-page")), /3 · private unless you share/);

  await press(find(root, "note-pin-n2"));
  await flush();
  assert.deepEqual(
    calls.filter((c) => c.cap === "notes.pin").map((c) => c.input),
    [{ noteId: "n2", pinned: true }],
  );
  assert.deepEqual(cardsIn(root, "notes-pinned"), ["note-n1", "note-n2"], "a pinned note moves up at once");

  await press(find(root, "note-more-n3"));
  await flush();
  await press(find(root, "menu-item-Delete"));
  await flush();
  assert.ok(calls.some((c) => c.cap === "notes.delete" && c.input.noteId === "n3"));
  assert.deepEqual(cardsIn(root, "notes-others"), [], "the note leaves the grid");
  const line = notices.getSnapshot().live.find((n) => n.kind === "passing");
  assert.match(line?.text ?? "", /Note deleted/, "the line is said in the title bar");
  assert.equal(line?.action?.label, "Undo");
  await act(async () => line?.action?.run());
  await flush();
  assert.ok(calls.some((c) => c.cap === "notes.restore" && c.input.noteId === "n3"));
  assert.deepEqual(cardsIn(root, "notes-others"), ["note-n3"], "Undo brings it back");
});

test("Take a note saves what was typed; an empty one is dropped; the search narrows the grid", async () => {
  installDom();
  const { rt, calls } = scripted();
  const store = createNotesStore(
    (c, i) => rt.call(c, i),
    () => undefined,
    () => T0,
  );
  const root = await mount(createRoot, <NotesPage rt={rt} nameOf={(id) => id} store={store} />);
  await flush();
  await press(find(root, "take-closed"));
  assert.ok(find(root, "take-open"), "the bar opens in place");
  await press(find(root, "take-close"));
  await flush();
  assert.equal(calls.filter((c) => c.cap === "notes.create").length, 0, "an empty note is dropped");
  assert.ok(find(root, "take-closed"));

  await press(find(root, "take-closed"));
  await typeInto(find(root, "take-title"), "JCS Law, Windows setup");
  // the note text is the shared Markdown editor; its Markdown view is the field a test can type into
  assert.ok(find(find(root, "take-body")!, "markdown-editor-host"), "the note body is the shared Markdown editor");
  await press(find(root, "md-view-raw"));
  await typeInto(find(root, "markdown-editor-raw-text"), "Send Josh the installer link.");
  await press(find(root, "take-close"));
  await flush();
  const made = calls.filter((c) => c.cap === "notes.create");
  assert.equal(made.length, 1);
  assert.equal(made[0]!.input["title"], "JCS Law, Windows setup");
  assert.equal(made[0]!.input["body"], "Send Josh the installer link.");
  assert.equal(typeof made[0]!.input["idempotencyKey"], "string");
  assert.ok(ids(root, "note-").includes("note-n9"), "the new note is in the grid");

  await typeInto(find(root, "notes-search"), "county");
  await flush();
  assert.deepEqual([...cardsIn(root, "notes-pinned"), ...cardsIn(root, "notes-others")], ["note-n2"]);
  await typeInto(find(root, "notes-search"), "nothing like it");
  await flush();
  assert.ok(find(root, "notes-no-match"));
});

test("an opened note offers Ask about this note, Turn into task and Turn into record", async () => {
  installDom();
  const { rt } = scripted();
  const store = createNotesStore(
    (c, i) => rt.call(c, i),
    () => undefined,
    () => T0,
  );
  const root = await mount(
    createRoot,
    <NotesPage rt={rt} nameOf={(id) => id} store={store} initial={{ open: "n2" }} />,
  );
  await flush();
  const dialog = find(root, "note-dialog");
  assert.ok(dialog);
  for (const id of ["note-dialog-ask", "note-dialog-task", "note-dialog-record"]) assert.ok(find(dialog, id), id);
  await press(find(root, "note-dialog-close"));
  await flush();
  assert.equal(find(root, "note-dialog"), null);
});

test("Ask about this note opens the person's own Ask thread scoped to that note, with the note on top and the privacy line at the foot", async () => {
  installDom();
  const { rt, calls } = scripted();
  const store = createNotesStore(
    (c, i) => rt.call(c, i),
    () => undefined,
    () => T0,
  );
  const root = await mount(createRoot, <NotesPage rt={rt} nameOf={(id) => id} store={store} initial={{ ask: "n2" }} />);
  await flush();
  await flush();
  const start = calls.find((c) => c.cap === "chat.start");
  assert.ok(start, "an Ask thread is started, not the chat open elsewhere");
  assert.equal(start!.input["kind"], "ask");
  assert.deepEqual(start!.input["agentIds"], ["agt_assistant"]);
  assert.equal(start!.input["scopeType"], "note");
  assert.equal(start!.input["scopeId"], "n2");
  assert.equal(
    start!.input["idempotencyKey"],
    "note-ask-usr_me-n2",
    "one thread per person and note, so asking again returns to it",
  );
  const order = ids(root, "notes-ask-").filter((t) => t === "notes-ask-about" || t === "notes-ask-vis");
  assert.deepEqual(order, ["notes-ask-about", "notes-ask-vis"], "the note on top, the privacy line at the foot");
  assert.match(textOf(find(root, "notes-ask-vis")), /Your own chat, so Vyre can read this private note here/);
});

import { fromLine } from "./model.ts";
test("the opened note says where it was saved from, with a way to the message; a chat its owner can no longer read keeps only the time", () => {
  const now = Date.UTC(2026, 10, 3, 12, 0);
  const at = Date.UTC(2026, 10, 3, 9, 12);
  assert.deepEqual(
    fromLine(
      { from: { threadId: "thr_1", messageId: "msg_1", title: "Weinberger Law prep", at, readable: true } },
      now,
    ),
    { text: "From: Weinberger Law prep, 9:12", open: { threadId: "thr_1", messageId: "msg_1" } },
  );
  assert.deepEqual(fromLine({ from: { at, readable: false } }, now), {
    text: "From a chat you can no longer read, 9:12",
    open: null,
  });
  assert.equal(fromLine({}, now), null);
});

test("a note's menu lists what fits it with the keys that work, and Pin reaches notes.pin", async () => {
  installDom();
  const { rt, calls } = scripted();
  const store = createNotesStore(
    (c, i) => rt.call(c, i),
    () => undefined,
    () => T0,
  );
  const root = await mount(createRoot, <NotesPage rt={rt} nameOf={(id) => id} store={store} />);
  await flush();
  await press(find(root, "note-more-n2"));
  await flush();
  const labels = ids(root, "menu-item-").map((t) => t.slice("menu-item-".length));
  assert.deepEqual(labels, [
    "Open",
    "Pin",
    "Colour",
    "Labels",
    "Share",
    "Ask about this note",
    "Turn into task",
    "Turn into record",
    "Copy link",
    "Make a copy",
    "Delete",
  ]);
  await press(find(root, "menu-item-Pin"));
  await flush();
  assert.deepEqual(
    calls.filter((c) => c.cap === "notes.pin").map((c) => c.input),
    [{ noteId: "n2", pinned: true }],
  );
});

test("a save refused because the note changed meanwhile says so in the words a task uses, and the note is put back", async () => {
  const said: string[] = [];
  const n = note("n1", { body: "before" });
  const store = createNotesStore(
    async (cap) => {
      if (cap === "notes.update") throw Object.assign(new Error("conflict"), { code: "validation.version_conflict" });
      return { notes: [n], labels: [], total: 1 };
    },
    (t) => said.push(t),
    () => T0,
  );
  await store.load();
  await store.update("n1", { body: "mine" });
  assert.deepEqual(said, ["This note changed while you were editing it. Your change was not saved."]);
  assert.equal(store.get().notes[0]?.body, "before");
});
