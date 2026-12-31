import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { slimText } from "./chat-slim.ts";
import { appendRows, cutOldResults, loadRows } from "./cli-sessions.ts";
import { forgetSlimmed, slimRestingSessions } from "./chat-slim-files.ts";

const DAY = 24 * 3600 * 1000;
const NOW = Date.parse("2027-03-01T00:00:00Z");
const long = "x".repeat(9000);
const row = (at: number, content: unknown, more = {}) => JSON.stringify({ type: "user", uuid: "u" + at, timestamp: new Date(at).toISOString(), message: { role: "user", content }, ...more });
const result = (at: number) => row(at, [{ type: "tool_result", tool_use_id: "t", content: [{ type: "text", text: long }, { type: "image", source: { type: "base64", data: long } }] }], { toolUseResult: { stdout: long } });

test("a resting chat loses the records, the second copy and the pictures; words and decisions stay", () => {
  const file = [
    row(NOW - 60 * DAY, "we decided on the blue one " + long),
    JSON.stringify({ type: "api-request-blob", data: long }),
    result(NOW - 60 * DAY),
    result(NOW - 2 * DAY),
    "not json at all",
    "",
  ].join("\n");
  const out = slimText(file, NOW, 30).split("\n");
  assert.equal(out.length, 5);
  assert.ok(out[0]!.includes("we decided on the blue one " + long), "a person's words are never cut");
  assert.ok(!out.join("").includes("base64") && !out.join("").includes("toolUseResult"));
  assert.ok(out[1]!.length < 3000, "an old result is cut");
  assert.ok(out[2]!.includes(long), "a new result stays whole");
  assert.equal(out[3], "not json at all");
  assert.ok(slimText(file, NOW, 0).split("\n")[1]!.includes(long), "0 days keeps results for good");
  assert.equal(slimText(slimText(file, NOW, 30), NOW, 30), slimText(file, NOW, 30));
});

test("only rested files are rewritten, and a link is not followed", { skip: process.platform !== "linux" }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "slim-"));
  const dir = path.join(home, ".claude", "projects", "p");
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const rested = path.join(dir, "old.jsonl");
  const running = path.join(dir, "new.jsonl");
  const outside = path.join(home, "outside.jsonl");
  for (const f of [rested, running, outside]) fs.writeFileSync(f, result(now - 2 * DAY) + "\n", { mode: 0o600 });
  const then = new Date(now - 3 * DAY);
  for (const f of [rested, outside]) fs.utimesSync(f, then, then);
  fs.symlinkSync(outside, path.join(dir, "link.jsonl"));
  const before = fs.statSync(rested).size;
  forgetSlimmed();
  const sum = await slimRestingSessions(home, now, 30);
  assert.ok(fs.statSync(rested).size < before && sum.after < sum.before);
  assert.equal(fs.statSync(rested).mode & 0o777, 0o600);
  assert.equal(Math.round(fs.statSync(rested).mtimeMs), then.getTime());
  assert.equal(fs.statSync(running).size, before);
  assert.equal(fs.statSync(outside).size, before);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes("vyre-slim")), []);
  fs.rmSync(home, { recursive: true, force: true });
});

/** A home with one rested chat file. */
function rested(lines: string[]): { home: string; file: string } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "slim-"));
  const dir = path.join(home, ".claude", "projects", "p");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "a.jsonl");
  fs.writeFileSync(file, lines.join("\n") + "\n");
  const then = new Date(Date.now() - 3 * 24 * 3600 * 1000);
  fs.utimesSync(file, then, then);
  forgetSlimmed();
  return { home, file };
}

test("a new file swapped for a link changes nothing outside", { skip: process.platform !== "linux" }, async () => {
  const { home, file } = rested(Array.from({ length: 20000 }, () => JSON.stringify({ type: "user", toolUseResult: 1, message: { content: "x".repeat(200) } })));
  const secret = path.join(home, "secret");
  fs.writeFileSync(secret, "keep", { mode: 0o600 });
  const before = fs.statSync(secret);
  fs.chmodSync(file, 0o666);
  const run = slimRestingSessions(home, Date.now(), 30);
  const tmp = `${file}.vyre-slim`;
  while (!fs.existsSync(tmp)) await new Promise((r) => setImmediate(r));
  fs.rmSync(tmp);
  fs.symlinkSync(secret, tmp);
  await run;
  const after = fs.statSync(secret);
  assert.equal(after.mode, before.mode);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.equal(fs.lstatSync(file).isSymbolicLink(), false);
  fs.rmSync(home, { recursive: true, force: true });
});

test("a pasted line separator does not break a saved message", { skip: process.platform !== "linux" }, async () => {
  const words = `first${String.fromCharCode(0x2028)}second${String.fromCharCode(0x2029)}third`;
  const { home, file } = rested([JSON.stringify({ type: "user", message: { content: words } }), JSON.stringify({ type: "api-request-blob" })]);
  await slimRestingSessions(home, Date.now(), 30);
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]!).message.content, words);
  fs.rmSync(home, { recursive: true, force: true });
});

test("a result read again today is whole, though the same one was cut for its age", () => {
  const sql = new DatabaseSync(":memory:");
  const db = { run: (q: string, ...p: never[]) => sql.prepare(q).run(...p), all: (q: string, ...p: never[]) => sql.prepare(q).all(...p) } as unknown as Parameters<typeof appendRows>[0];
  const now = Date.now();
  const long = "file text ".repeat(5000);
  const key = (threadId: string) => ({ threadId, agentId: "a", person: "p" }) as Parameters<typeof appendRows>[1];
  const row = (toolCallId: string) => [{ kind: "msg", msg: { role: "tool", toolCallId, content: long } }] as Parameters<typeof appendRows>[2];
  appendRows(db, key("t1"), row("1"), now - 60 * 24 * 3600 * 1000);
  cutOldResults(db, now, 30);
  appendRows(db, key("t2"), row("2"), now);
  const [got] = loadRows(db, key("t2")) as unknown as Array<{ msg: { content: string } }>;
  assert.equal(got!.msg.content, long);
});
