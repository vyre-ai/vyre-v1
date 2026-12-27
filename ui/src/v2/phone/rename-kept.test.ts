// A name given to a chat while it is open stays when the chat is read again. No browser.
import assert from "node:assert/strict";
import test from "node:test";
import { emptyData, loadScreen } from "./screens.ts";
import type { Ui } from "./screens.ts";
import type { SurfaceCtx } from "../surface.ts";

test("a chat renamed on the phone keeps its new name when the next message arrives", async () => {
  // a read of one chat carries no name: the list it was opened from has it
  const read = (ids: string[]) => ({ project: { id: "c", n: "c" }, thread: { id: "th1", n: "", who: [], line: "", at: "", st: "active", q: "" }, messages: ids.map((id) => ({ k: "m", id, by: "usr_me", at: "", t: id })) });
  let arrives: (x: unknown) => void = () => undefined;
  const data = {
    get: (q: string) => Promise.resolve(q === "phone.thread" ? read(["m1"]) : q === "session.me" ? { id: "usr_me" } : /threads|chats/.test(q) ? { project: { id: "c", n: "Chat" }, threads: [{ id: "th1", n: "Old name", who: [] }] } : null),
    watch: (q: string, _i: unknown, on: (x: unknown) => void) => { if (q === "phone.thread") arrives = on; return () => undefined; },
    act: () => Promise.resolve({ ok: true }),
  };
  const D = emptyData();
  await loadScreen("thread", { ctx: () => ({ data, id: "c:th1", now: () => 0, onOpen: () => undefined }) as unknown as SurfaceCtx, tokens: () => [], D, u: { draft: "" } as Ui, render: () => {}, setOff: () => {}, shut: () => {} });
  assert.equal(D.thread?.thread.n, "Old name");
  // what the rename sheet does once the server has taken the name
  D.thread = { ...D.thread!, thread: { ...D.thread!.thread, n: "New name" } };
  arrives(read(["m1", "m2"]));
  assert.equal(D.thread?.thread.n, "New name");
});

/** One chat open on the phone, with a hand on the list it was opened from. */
async function open(): Promise<{ D: ReturnType<typeof emptyData>; list: (n: string) => void }> {
  const threads = (n: string) => ({ project: { id: "c", n: "Chat" }, threads: [{ id: "th1", n, who: [] }] });
  let listed: (x: unknown) => void = () => undefined;
  const data = {
    get: (q: string) => Promise.resolve(q === "phone.thread" ? { project: { id: "c", n: "c" }, thread: { id: "th1", n: "", who: [], line: "", at: "", st: "active", q: "" }, messages: [] } : q === "session.me" ? { id: "usr_me" } : /threads|chats/.test(q) ? threads("Fixing the printer") : null),
    watch: (q: string, _i: unknown, on: (x: unknown) => void) => { if (q === "phone.threads") listed = on; return () => undefined; },
    act: () => Promise.resolve({ ok: true }),
  };
  const D = emptyData();
  await loadScreen("thread", { ctx: () => ({ data, id: "c:th1", now: () => 0, onOpen: () => undefined }) as unknown as SurfaceCtx, tokens: () => [], D, u: { draft: "" } as Ui, render: () => {}, setOff: () => {}, shut: () => {} });
  return { D, list: (n) => listed(threads(n)) };
}

test("a name that changes by itself while the chat is open shows on the phone, a new one and the one that replaces a name taken off", async () => {
  const { D, list } = await open();
  list("Train to Oslo");
  assert.equal(D.thread?.thread.n, "Train to Oslo");
  list("Assistant");
  assert.equal(D.thread?.thread.n, "Assistant");
});

test("a list that still says the old name does not undo a rename made on the phone", async () => {
  const { D, list } = await open();
  D.thread = { ...D.thread!, thread: { ...D.thread!.thread, n: "New name" } };
  list("Fixing the printer");
  assert.equal(D.thread?.thread.n, "New name");
});
