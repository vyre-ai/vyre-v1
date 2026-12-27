// Leaving, following, guests and every other route that writes the seats tell the door in the same call (b10's check), and no file but the known writers touches chat_thread_member.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { consumers, handlers } from "../impl.ts";
import { INTAKE, LEO, MAYA, harness } from "../fixtures/harness.ts";
import type { Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: never, input: Loose) => Promise<Loose>>;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("a person who leaves a narrowed thread loses the door's grant in the same call", async () => {
  const hn = harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_a" } }),
      "projects.members.list": () => ({ members: ["usr_dana", MAYA, LEO].map((p) => ({ principal: p, role: "member", kind: "person" })) }),
    },
  });
  const id = (await h["threads.start"]!(hn.ctx as never, { kind: "chat", agentIds: [INTAKE], projectId: "prj_a", reach: "people", people: [MAYA], idempotencyKey: "l1" })).thread.threadId as string;
  hn.clear();
  await h["threads.leave"]!(hn.as({ kind: "person", id: MAYA }) as never, { threadId: id, idempotencyKey: "l2" });
  const gone = hn.callLog.filter((c) => c.cap === "access.reach_grant").flatMap((c) => (c.input as { revoke?: string[] }).revoke ?? []);
  assert.deepEqual(gone, [MAYA]);
});

test("only the known files write chat_thread_member: a new route must go through a wrapped capability, which flushes the seats", () => {
  const writers = new Set<string>();
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === "tests" || e.name === "fixtures") continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".ts") && /(INSERT INTO|UPDATE|DELETE FROM)\s+"?chat_thread_member/.test(readFileSync(p, "utf8"))) writers.add(p.slice(root.length + 1));
    }
  };
  walk(root);
  const known = ["handlers/addsheet.ts","handlers/archive.ts","handlers/continue-seated.ts","handlers/departures.ts","handlers/follow.ts","handlers/fold.ts","handlers/g24a.ts","handlers/g24b.ts","handlers/hand-on-channels.ts","handlers/handed.ts","handlers/link.ts","handlers/owned.ts","handlers/reach.ts","handlers/taken-out.ts","handlers/task-lockout.ts","impl.ts","projections.ts"];
  for (const w of writers) assert.ok(known.includes(w), `${w} writes the seats: list it here after checking that its capability is wrapped (handlers/index.ts flushSeats wraps all of them)`);
});

test("a person who leaves the Space loses the grant on a narrowed thread through the consumer, in the same run", async () => {
  const hn = harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_a" } }),
      "projects.members.list": () => ({ members: ["usr_dana", MAYA, LEO].map((p) => ({ principal: p, role: "member", kind: "person" })) }),
    },
  });
  await h["threads.start"]!(hn.ctx as never, { kind: "chat", agentIds: [INTAKE], projectId: "prj_a", reach: "people", people: [MAYA], idempotencyKey: "c1" });
  hn.clear();
  await consumers["chat.person_left"].run(hn.as({ kind: "service", id: "svc_host" }) as never, { payload: { personId: MAYA } } as never);
  const gone = hn.callLog.filter((c) => c.cap === "access.reach_grant").flatMap((c) => (c.input as { revoke?: string[] }).revoke ?? []);
  assert.deepEqual(gone, [MAYA]);
});

test("a call that wrote the seats of one thread syncs that thread and not every narrowed thread (R-4)", async () => {
  const hn = harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_a" } }),
      "projects.members.list": () => ({ members: ["usr_dana", MAYA, LEO].map((p) => ({ principal: p, role: "member", kind: "person" })) }),
    },
  });
  const a = (await h["threads.start"]!(hn.ctx as never, { kind: "chat", agentIds: [INTAKE], projectId: "prj_a", reach: "people", people: [MAYA], idempotencyKey: "r1" })).thread.threadId as string;
  const b = (await h["threads.start"]!(hn.ctx as never, { kind: "chat", agentIds: [INTAKE], projectId: "prj_a", reach: "people", people: [MAYA], idempotencyKey: "r2" })).thread.threadId as string;
  // b's seat changes behind the door's back (not through a capability), so only a sweep would find it
  hn.db.run("UPDATE chat_thread_member SET deleted_at = ? WHERE thread = ? AND principal = ?", 5, b, MAYA);
  hn.clear();
  await h["threads.members.add"]!(hn.ctx as never, { threadId: a, personId: LEO, idempotencyKey: "r3" });
  const seen = hn.callLog.filter((c) => c.cap === "access.reach_grant").map((c) => (c.input as { threadId: string }).threadId);
  assert.deepEqual([...new Set(seen)], [a], "only the thread that was written");
  assert.ok(seen.every((id) => id !== b));
});

test("every write to chat_thread_member names its thread (a thread column bound, or a seat row id), so flushSeats syncs the one thread and never has to sweep (R-5)", () => {
  const stmt = /(?:INSERT INTO|UPDATE|DELETE FROM)\s+"?chat_thread_member"?[\s\S]*?(?=[`"](?:,|\)|;|\s*$))/g;
  const binds = /(?:"?thread"?\s*=\s*\?|\(\s*id\s*,\s*thread\s*,|"?id"?\s*=\s*\?)/;
  const bad: string[] = [];
  let seen = 0;
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === "tests" || e.name === "fixtures") continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".ts"))
        for (const m of readFileSync(p, "utf8").matchAll(stmt)) if (++seen > 0 && !binds.test(m[0])) bad.push(`${p.slice(root.length + 1)}: ${m[0].slice(0, 90)}`);
    }
  };
  walk(root);
  assert.ok(seen >= 15, `the scan found ${seen} statements: it should find every write`);
  assert.deepEqual(bad, [], "a write that names no thread would make flushSeats sweep every narrowed thread; bind the thread");
});
