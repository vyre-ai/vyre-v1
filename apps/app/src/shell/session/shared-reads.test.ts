import assert from "node:assert/strict";
import { test } from "node:test";
import { createSharedReads } from "./shared-reads.ts";

const rig = () => {
  let t = 0;
  const sent: string[] = [];
  const waiting: { ok(v: unknown): void; no(e: unknown): void }[] = [];
  const s = createSharedReads({
    read: (cap) => {
      sent.push(cap);
      return new Promise((ok, no) => waiting.push({ ok, no }));
    },
    isRead: (cap) => cap.endsWith(".get"),
    now: () => t,
  });
  return { s, sent, waiting, at: (ms: number) => (t = ms) };
};

test("shared reads: the same read asked twice at once is sent once", async () => {
  const r = rig();
  const a = r.s.read("files.get", { fileId: "f", as: "x" });
  const b = r.s.read("files.get", { as: "x", fileId: "f" });
  r.waiting[0]!.ok(1);
  assert.deepEqual([await a, await b, r.sent.length], [1, 1, 1]);
});

test("shared reads: asked again just after the answer it is not sent; after a moment it is", async () => {
  const r = rig();
  const a = r.s.read("files.get", { fileId: "f" });
  r.waiting[0]!.ok(1);
  await a;
  r.at(500);
  assert.equal(await r.s.read("files.get", { fileId: "f" }), 1);
  assert.equal(r.sent.length, 1);
  r.at(900);
  void r.s.read("files.get", { fileId: "f" });
  assert.equal(r.sent.length, 2);
});

test("shared reads: after a change a read is sent again, also while the old one is still on its way", () => {
  const r = rig();
  void r.s.read("files.get", { fileId: "f" });
  r.s.drop();
  void r.s.read("files.get", { fileId: "f" });
  assert.equal(r.sent.length, 2);
});

test("shared reads: a seeded answer is shared for a moment, then the Space is asked again", async () => {
  const r = rig();
  r.s.seed([{ cap: "files.get", input: { fileId: "f" }, data: 1 }]);
  assert.equal(await r.s.read("files.get", { fileId: "f" }), 1);
  assert.equal(r.sent.length, 0);
  r.at(900);
  const asked = r.s.read("files.get", { fileId: "f" });
  assert.equal(r.sent.length, 1);
  r.waiting[0]!.ok(2);
  assert.equal(await asked, 2);
});

test("shared reads: a failure is not kept, a change is never shared, nor a read that can be cancelled", async () => {
  const r = rig();
  const a = r.s.read("files.get", {});
  r.waiting[0]!.no(new Error("no"));
  await assert.rejects(a);
  void r.s.read("files.get", {});
  void r.s.read("files.move", {});
  void r.s.read("files.move", {});
  void r.s.read("chats.get", {}, { signal: new AbortController().signal });
  void r.s.read("chats.get", {}, { signal: new AbortController().signal });
  assert.equal(r.sent.length, 6);
});
