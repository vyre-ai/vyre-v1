// The phone says which folder notes a chat follows, in the same words as the computer, and each one opens.
import test from "node:test";
import assert from "node:assert/strict";
import { phoneFollows } from "./follows.ts";
import type { SurfaceData } from "../surface.ts";

const soon = (): Promise<void> => new Promise((r) => setImmediate(r));
const data = (answer: () => unknown, asked: unknown[] = []): SurfaceData => ({ get: async (q: string, i: unknown) => (asked.push([q, i]), answer()), act: async () => null, watch: () => () => {} }) as unknown as SurfaceData;
const chat = (id: string, messages = 1): { thread: { id: string }; messages: unknown[] } => ({ thread: { id }, messages: Array(messages).fill({}) });
const NOTES = [{ fileId: "fil_1", name: "CLAUDE.md", folderName: "Clients" }, { fileId: "fil_2", name: "AGENTS.md", folderName: "Sales <b>" }];
const TWO = { folder: null, files: NOTES };
const NONE = { folder: null, files: [] };
const text = (html: string): string => html.replace(/<[^>]*>/g, "");

test("the line names each file and its folder, and each name opens its file", async () => {
  let drawn = 0;
  const f = phoneFollows(() => data(() => TWO), () => drawn++);
  assert.equal(f.line(chat("thr_1")), "", "nothing before it is read");
  await soon();
  const html = f.line(chat("thr_1"));
  assert.equal(drawn, 1);
  assert.equal(text(html), "Follows CLAUDE.md in Clients, AGENTS.md in Sales &lt;b&gt;");
  assert.match(html, /<button type="button" data-a="file-line" data-id="fil_2">/);
});

test("read again when a message arrives, not on every draw, and never shown in another chat", async () => {
  const asked: unknown[] = [];
  let files = TWO;
  const f = phoneFollows(() => data(() => files, asked), () => {});
  f.line(chat("thr_1"));
  f.line(chat("thr_1"));
  await soon();
  assert.equal(asked.length, 1);
  assert.equal(f.line(chat("thr_2")).includes("Follows"), false);
  await soon();
  files = NONE;
  f.line(chat("thr_2", 2));
  await soon();
  assert.equal(f.line(chat("thr_2", 2)), "");
});

test("a chat opened again is read again, so a note that was removed is gone without a reload", async () => {
  let files = TWO;
  const f = phoneFollows(() => data(() => files), () => {});
  f.line(chat("thr_1"));
  await soon();
  files = NONE;
  f.line(null); // the person goes somewhere else
  f.line(chat("thr_1"));
  await soon();
  assert.equal(f.line(chat("thr_1")), "");
});

test("more than four shows the nearest four and counts the rest; a failed read shows nothing", async () => {
  const six = Array.from({ length: 6 }, (_, i) => ({ fileId: "fil_" + i, name: "n" + i, folderName: "F" }));
  const f = phoneFollows(() => data(() => ({ folder: null, files: six })), () => {});
  f.line(chat("thr_1"));
  await soon();
  assert.equal(text(f.line(chat("thr_1"))), "Follows n2 in F, n3 in F, n4 in F, n5 in F and 2 more");
  const g = phoneFollows(() => data(() => { throw new Error("no"); }), () => {});
  g.line(chat("thr_1"));
  await soon();
  assert.equal(g.line(chat("thr_1")), "");
});

test("back in the browser the notes are read again, with the chat still on screen", async () => {
  let files = TWO;
  const f = phoneFollows(() => data(() => files), () => {});
  f.line(chat("thr_1"));
  await soon();
  files = NONE;
  f.again();
  f.line(chat("thr_1"));
  await soon();
  assert.equal(f.line(chat("thr_1")), "");
});

test("the chat's folder stands first and opens it, with or without notes", async () => {
  let got: unknown = { folder: { id: "fld_1", name: "Sales <b>" }, files: [] };
  const f = phoneFollows(() => data(() => got), () => {});
  f.line(chat("thr_1"));
  await soon();
  assert.equal(text(f.line(chat("thr_1"))), "In Sales &lt;b&gt;");
  assert.match(f.line(chat("thr_1")), /<button type="button" data-a="folder-line" data-id="fld_1">/);
  got = { folder: { id: "fld_1", name: "Sales" }, files: NOTES.slice(0, 1) };
  f.line(chat("thr_1", 2));
  await soon();
  assert.equal(text(f.line(chat("thr_1", 2))), "In Sales · Follows CLAUDE.md in Clients");
});
