// An agent brought back from the Trash gets its seat in a project chat that was made while it lay there, and a seat left over from an agent erased for good is gone after the next start.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let bea: Person;
const key = () => globalThis.crypto.randomUUID();
let projectId: string, desk: string, extra: string;

async function until(what: string, done: () => Promise<boolean>, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await done())) {
    assert.ok(Date.now() < end, `never happened: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
const chat = async (): Promise<{ channelId: string; mainThreadId: string; agents: Array<{ agentId: string }> }> => {
  const channelId = (await bea.call("projects.get", { projectId })).project.channelId as string;
  return (await bea.call("channels.get", { channelId })).channel;
};
const agentsIn = async (): Promise<string[]> => (await chat()).agents.map((a) => a.agentId);
const make = async (name: string): Promise<string> =>
  (await bea.call("agents.create", { name, role: "Help.", sharing: "me", idempotencyKey: key() })).agent.agentId as string;

before(async () => {
  h = await bootHour("projagentback");
  bea = h.person("bea", "bea", "bea@firm.test", "bea horse battery staple 9");
  await join(h, bea, await invite(h, bea.email), { device: "web" });
  desk = await make("Desk");
  extra = await make("Extra");
  projectId = (await bea.call("projects.create", { type: "project", title: "Probate launch", members: [{ principal: desk, role: "member" }], idempotencyKey: key() })).projectId as string;
});
after(async () => {
  await h.stop();
});

test("the chat is erased while the agent is in the Trash: it has no seat in the new one until it is restored, then it has", async () => {
  const old = (await chat()).channelId;
  await bea.call("agents.delete", { agentId: desk });
  // the chat is private to its project: to anybody outside it the server answers that there is no such chat, so the one who erases it is put on the project
  await bea.call("projects.members.set", { projectId, principal: h.owner.personId, role: "member", idempotencyKey: key() });
  assert.deepEqual(await h.owner.call("channels.erase", { channelId: old }), { erased: true });
  await until("a new chat", async () => {
    try {
      return (await chat()).channelId !== old;
    } catch {
      return false;
    }
  });
  assert.equal((await agentsIn()).includes(desk), false);
  await bea.call("agents.restore", { agentId: desk });
  await until("the restored agent is seated", async () => (await agentsIn()).includes(desk));
});

test("a seat left by an agent erased for good is gone after the next start, and the others stay", async () => {
  await bea.call("agents.delete", { agentId: extra });
  await bea.call("agents.delete_for_good", { agentId: extra });
  await until("erased", async () => JSON.stringify(await bea.call("agents.erased", {})).includes(extra));
  const thread = (await chat()).mainThreadId;
  const seats = (db: DatabaseSync) => db.prepare("SELECT agentId FROM chat_thread_agent WHERE thread = ?").all(thread).map((r) => String(r["agentId"]));
  await h.restart(() => {
    const db = new DatabaseSync(path.join(h.dir, "modules.db"));
    try {
      const row = db.prepare("SELECT * FROM chat_thread_agent WHERE thread = ? AND agentId = ?").get(thread, desk) as Record<string, string | number | null>;
      const stale: Record<string, string | number | null> = { ...row, id: `${row["id"]}x`, agentId: extra, mode: "listen" };
      const cols = Object.keys(stale);
      db.prepare(`INSERT INTO chat_thread_agent (${cols.map((c) => `"${c}"`).join()}) VALUES (${cols.map(() => "?").join()})`).run(...cols.map((c) => stale[c]!));
      assert.ok(seats(db).includes(extra), "the stale seat is there before the start");
    } finally {
      db.close();
    }
  });
  await until("the stale seat is taken out", async () => {
    const db = new DatabaseSync(path.join(h.dir, "modules.db"), { readOnly: true });
    try {
      return !seats(db).includes(extra) && seats(db).includes(desk);
    } finally {
      db.close();
    }
  });
});
