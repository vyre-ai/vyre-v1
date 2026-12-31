// What an agent saves with its own tool goes when the person deletes the message it was answering, and no agent can make memory forget a message that still stands.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { boot, call, close, connect, hostLog, newAgent, say, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type Fact = { text: string };
type Open = typeof standIn;
let DIR = "";

async function world(f: (d: Daemon, agent: string, known: (w: string) => Promise<number>) => Promise<void>, open: Open = standIn): Promise<void> {
  const dir = seededDir();
  DIR = dir;
  const d = await boot(dir, open);
  try {
    await connect(d);
    const agent = (await newAgent(d, "Keeper")).id;
    const set = await call(d, "agents.update", { agentId: agent, patch: { captureMode: "auto_low_risk" }, idempotencyKey: "mode" });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    await f(d, agent, async (w) => {
      const r = await call(d, "memory.facts.list", { agentId: agent, status: ["current"], fromMe: true });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return (r.data.facts as Fact[]).filter((x) => x.text.includes(w)).length;
    });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const remember = (text: string): string => `Keep this in mind.\nTOOL memory_remember ${JSON.stringify({ layer: "person", kind: "preference", text, idempotencyKey: "keep" })}`;
const until = (d: Daemon, f: () => Promise<boolean>): Promise<true> =>
  waitFor(async () => (await d.hooks?.pump?.(), (await f()) ? true : null), 30_000, () => hostLog(d));

test("a fact an agent saved with its tool is forgotten when the message it answered is deleted", () =>
  world(async (d, agent, known) => {
    const first = await say(d, agent, remember("Olivia wants teal folders for invoices."), "s1");
    await until(d, async () => (await known("teal folders")) === 1);
    const gone = await call(d, "chat.delete_message", { threadId: first.threadId, messageId: first.messageId, idempotencyKey: "del" });
    assert.equal(gone.status, 200, JSON.stringify(gone.data));
    assert.equal(await known("teal folders"), 0);
    const later = await say(d, agent, "which folders do I want for invoices?", "s2");
    assert.doesNotMatch(later.reply, /teal folders/, "and no later chat hears it");
  }));

test("deleted while the agent is still answering: the save after it keeps nothing", () => {
  let go!: () => void;
  let began = false;
  let ended = false;
  let heard = "";
  const gate = new Promise<void>((r) => (go = r));
  const slow = (async (...a: Parameters<Open>) => {
    const s = await standIn(...a);
    const send = s.send.bind(s);
    s.send = async function* (i: Parameters<typeof send>[0]) {
      const held = JSON.stringify(i).includes("amber folders");
      if (held) {
        began = true;
        await gate;
      }
      try {
        for await (const e of send(i)) {
          if (held) heard += JSON.stringify(e);
          yield e;
        }
      } finally {
        if (held) ended = true;
      }
    } as typeof s.send;
    return s;
  }) as Open;
  return world(async (d, agent, known) => {
    const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agent], idempotencyKey: "s" })).data.thread.threadId as string;
    const p = await call(d, "chat.post", { threadId, body: remember("Olivia wants amber folders for invoices."), mentions: [{ kind: "agent", id: agent }], idempotencyKey: "p" });
    await until(d, async () => began);
    const gone = await call(d, "chat.delete_message", { threadId, messageId: p.data.message.messageId, idempotencyKey: "del" });
    assert.equal(gone.status, 200, JSON.stringify(gone.data));
    await d.hooks?.pump?.();
    go();
    await until(d, async () => ended);
    assert.match(heard, /TOOL RESULT failed.*was deleted/, "the save was tried, and refused");
    assert.equal(await known("amber folders"), 0);
  }, slow);
});

test("an agent told to wipe what a standing message taught is refused, and so is the person's own direct call", () =>
  world(async (d, agent, known) => {
    const first = await say(d, agent, "I prefer purple folders for client invoices.", "w1");
    await close(d, first.threadId);
    await until(d, async () => (await known("purple folders")) === 1);
    const at = { threadId: first.threadId, messageId: first.messageId };
    const direct = await call(d, "memory.source_removed", { ...at, idempotencyKey: "c1" });
    assert.equal(direct.status, 403, JSON.stringify(direct.data));
    await say(d, agent, `TOOL memory_source_removed ${JSON.stringify(at)}`, "w2");
    assert.equal(await known("purple folders"), 1);
  }));

test("what a deleted message took away is not there for an agent: not in Trash, not in what was learned, not to restore; the person still can", () =>
  world(async (d, agent, known) => {
    const first = await say(d, agent, remember("Olivia wants coral folders for invoices."), "r1");
    await until(d, async () => (await known("coral folders")) === 1);
    const gone = await call(d, "chat.delete_message", { threadId: first.threadId, messageId: first.messageId, idempotencyKey: "del" });
    assert.equal(gone.status, 200, JSON.stringify(gone.data));
    const trash = await call(d, "memory.trash.search", {});
    const id = (trash.data.facts as Array<Fact & { factId: string }>).find((x) => x.text.includes("coral folders"))?.factId;
    assert.ok(id, "the person finds it in Trash");
    const looked = await say(d, agent, "TOOL memory_search_trash {}", "r2");
    assert.doesNotMatch(looked.reply, /coral folders/, "an agent does not find it");
    const learnt = await say(d, agent, "TOOL memory_learned {}", "r3");
    assert.doesNotMatch(learnt.reply, /coral folders/, "nor in what was learned");
    const tried = await say(d, agent, `TOOL memory_restore ${JSON.stringify({ factId: id })}`, "r4");
    assert.match(tried.reply, /no such fact/i, tried.reply);
    assert.equal(await known("coral folders"), 0);
    // give it the place a fact learned from a chat carries, so the list of what a place remembers would show it
    const { DatabaseSync } = await import("node:sqlite");
    let planted = 0;
    for (const file of (fs.readdirSync(DIR, { recursive: true }) as string[]).filter((x) => /\.(db|sqlite)$/.test(x))) {
      const db = new DatabaseSync(path.join(DIR, file));
      // only the database that holds memory has the table
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'memory_facts'").get())
        planted += Number(db.prepare("UPDATE memory_facts SET place_kind = 'chat', place_id = ? WHERE id = ?").run(first.threadId, id).changes);
      db.close();
    }
    assert.equal(planted, 1);
    const mine = await call(d, "memory.place.list", { placeKind: "chat", placeId: first.threadId, history: true });
    assert.match(JSON.stringify(mine.data), /coral folders/, "the person sees it in the history of the chat");
    const placed = await say(d, agent, `TOOL memory_place_list ${JSON.stringify({ placeKind: "chat", placeId: first.threadId, history: true })}`, "r6");
    assert.doesNotMatch(placed.reply, /coral folders/, "nor in what the chat remembers");
    const byId = await say(d, agent, `TOOL memory_fact_get ${JSON.stringify({ factId: id })}`, "r7");
    assert.doesNotMatch(byId.reply, /coral folders/, "nor by its id");
    const back = await call(d, "memory.restore", { factId: id, idempotencyKey: "mine" });
    assert.equal(back.status, 200, JSON.stringify(back.data));
    assert.equal(await known("coral folders"), 1, "the person brought it back");
    const after = await say(d, agent, "which folders do I want for invoices?", "r5");
    assert.match(after.reply, /coral folders/, "and then a later chat hears it again");
  }));
