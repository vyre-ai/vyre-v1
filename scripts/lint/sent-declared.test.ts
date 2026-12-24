import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readSent } from "./sent-declared.ts";

const text = { type: "string" };
const cap = (name: string, ...fields: string[]) => [name, { name, input: { type: "object", properties: Object.fromEntries(fields.map((f) => [f, text])) } }] as const;
const caps = new Map([cap("chat.start", "title"), cap("threads.start", "title", "projectId"), cap("server.code", "key"), cap("mine.code", "key", "nickname")]);

/** One small screen, read the way the real ones are: what is lost, and the calls that could not be read. */
const read = (t: test.TestContext, src: string): { lost: string[]; perhaps: string[]; unread: string[] } => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sent-declared-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "screen.ts");
  fs.writeFileSync(file, `declare function call(cap: string, input: unknown): Promise<unknown>;\n${src}`);
  const r = readSent([file], caps as never, {}, dir);
  return { lost: r.lost.map((l) => `${l.cap} ${l.field}`), perhaps: r.perhaps.map((l) => `${l.cap} ${l.field}`), unread: r.unread.map((u) => u.cap) };
};

test("sent-declared: a detail the action does not declare is found, and the action that declares it is clean", (t) => {
  assert.deepEqual(read(t, `void call("chat.start", { title: "a", projectId: "p" });`).lost, ["chat.start projectId"]);
  assert.deepEqual(read(t, `void call("threads.start", { title: "a", projectId: "p" });`), { lost: [], perhaps: [], unread: [] });
});

test("sent-declared: a detail added later, spread in, or sent by a map of a new screen is found", (t) => {
  assert.deepEqual(read(t, `const i: Record<string, unknown> = { title: "a" }; i.projectId = "p"; void call("chat.start", i);`).lost, ["chat.start projectId"]);
  assert.deepEqual(read(t, `declare const on: boolean; void call("chat.start", { title: "a", ...(on ? { projectId: "p" } : {}) });`).lost, ["chat.start projectId"]);
  assert.deepEqual(read(t, `export const maps = { "room.new": { cap: "chat.start", input: (i: { p: string }) => ({ projectId: i.p }) } };`).lost, ["chat.start projectId"]);
});

test("sent-declared: the action's name is followed when it comes from a function, a variable or the caller", (t) => {
  const names = `const names = (s: boolean): { code: string } => (s ? { code: "server.code" } : { code: "mine.code" });`;
  assert.deepEqual(read(t, `${names} declare const s: boolean; void call(names(s).code, { key: "k", nickname: "n" });`).perhaps, ["server.code nickname"]);
  assert.deepEqual(read(t, `const go = (cap: string, p: string) => call(cap, { projectId: p }); void go("chat.start", "p");`).lost, ["chat.start projectId"]);
});

test("sent-declared: an action whose name can not be worked out is said, not passed over", (t) => {
  assert.deepEqual(read(t, `declare const other: string; void call("chat.start", { title: "a" }); void call(other, { projectId: "p" });`).unread, ["?"]);
});
