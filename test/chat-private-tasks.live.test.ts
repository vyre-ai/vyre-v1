// A question asked in a chat becomes a task. It carries the chat's own words, so it is for whoever that chat lets in: not for a colleague outside it, not for an agent that acts for one, and no longer for somebody who left.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, clock, connect, seededDir } from "./memory-live-kit.ts";
import { okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type J = Record<string, unknown>;
const [noah, owner] = ["usr_noah", "usr_olivia"] as const;
const engine = (async () => ({ warm: true, async *send() { yield { type: "text", text: "Fine." }; yield { type: "done" }; }, sendToolResult() {}, inject() {}, async cancel() {}, async close() {} })) as never;
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  if (id.startsWith("agt_")) {
    const [agent, actingFor] = id.split("+");
    return { space: "spc_core", principal: { kind: "agent", id: agent }, actingFor, device: "mac" };
  }
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};
const start = (dir: string): Promise<Daemon> => boot(dir, engine, undefined, { providerFetch, session } as never);
let n = 0;
const key = (): string => `cpt${++n}`;
const raw = async (d: Daemon, who: string, cap: string, input: J): Promise<{ status: number; text: string }> => {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who}` }, body: JSON.stringify(input) });
  return { status: r.status, text: await r.text() };
};
const settle = async (d: Daemon): Promise<void> => {
  for (let k = 0; k < 8; k++) {
    clock.t += 1000;
    await d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 50));
  }
};
/** Every way a person can meet a task: open it, its history, the lists, the search. */
const sees = async (d: Daemon, who: string, id: string, word: string): Promise<Record<string, boolean>> => {
  const has = async (cap: string, input: J, what: string): Promise<boolean> => {
    const r = await raw(d, who, cap, input);
    assert.equal(r.status, 200, `${cap} answers: ${r.text.slice(0, 200)}`);
    return r.text.includes(what);
  };
  return {
    open: (await raw(d, who, "tasks.get", { taskId: id })).status === 200,
    history: (await raw(d, who, "tasks.history", { taskId: id })).status === 200,
    list: await has("tasks.list", { scope: "all", limit: 500 }, id),
    search: await has("search.query", { q: word }, id),
  };
};
const all = { open: true, history: true, list: true, search: true };
const none = { open: false, history: false, list: false, search: false };

test("a task made from a chat is for whoever the chat lets in", { timeout: 300_000 }, async () => {
  const dir = seededDir();
  let d = await start(dir);
  try {
    await connect(d);
    const ears = (await okAs(d, owner, "agents.create", { name: "Ears", role: "Listens", sharing: "everyone", idempotencyKey: key() })).agent.agentId as string;
    const own = (await okAs(d, owner, "chat.start", { kind: "chat", agentIds: [ears], idempotencyKey: key() })).thread.threadId as string;
    const quiet = (await okAs(d, owner, "channels.create", { name: "quiet", visibility: "invite" })).channel;
    const hall = (await okAs(d, owner, "channels.create", { name: "all-hands", visibility: "public" })).channel;
    const ask = async (threadId: string, word: string): Promise<string> => {
      await okAs(d, `${ears}+${owner}`, "chat.question.ask", { threadId, prompt: `Raise ${word}?`, mode: "single", options: [{ key: "a", label: "Yes" }, { key: "b", label: "No" }] });
      await settle(d);
      const made = d.db!.all("SELECT id FROM tasks_core WHERE title LIKE ?", `%${word}%`) as { id: string }[];
      assert.equal(made.length, 1, `the question about ${word} became one task`);
      return made[0]!.id;
    };
    const mine = await ask(own, "Quollamine");
    const second = await ask(own, "Quollasecond");
    const closed = await ask(quiet.mainThreadId, "Quollaquiet");
    const open = await ask(hall.mainThreadId, "Quollahall");

    assert.deepEqual(await sees(d, owner, mine, "Quollamine"), all, "the chat's own person");
    for (const who of [noah, `${ears}+${noah}`]) {
      assert.deepEqual(await sees(d, who, mine, "Quollamine"), none, `${who}: a private chat`);
      assert.deepEqual(await sees(d, who, closed, "Quollaquiet"), none, `${who}: a channel by invitation`);
    }
    assert.deepEqual(await sees(d, noah, open, "Quollahall"), all, "a colleague and a public channel");

    await okAs(d, owner, "channels.members.add", { channelId: quiet.channelId, personIds: [noah] });
    await settle(d);
    assert.deepEqual(await sees(d, noah, closed, "Quollaquiet"), all, "a member of the channel");
    await okAs(d, owner, "channels.members.remove", { channelId: quiet.channelId, personId: noah });
    await settle(d);
    assert.deepEqual(await sees(d, noah, closed, "Quollaquiet"), none, "somebody who was removed from it");

    await okAs(d, owner, "tasks.assign", { taskId: second, slot: "reviewer", to: { kind: "person", id: noah }, idempotencyKey: key() });
    await settle(d);
    assert.equal((await sees(d, noah, second, "Quollasecond"))["open"], true, "the person who is put on the task opens it");
    assert.deepEqual(await sees(d, noah, mine, "Quollamine"), none, "and no other task of that chat");
    await okAs(d, owner, "threads.members.add", { threadId: own, personId: noah });
    await settle(d);
    assert.deepEqual(await sees(d, noah, mine, "Quollamine"), none, "somebody who joins does not get the tasks from before");
    const later = await ask(own, "Quollalater");
    assert.deepEqual(await sees(d, noah, later, "Quollalater"), all, "but one made since then");

    // as it was before: straight under the Space
    const rows = d.db!.all("SELECT id, type, label, owner_id, parent_id FROM access_resources") as { id: string; type: string; parent_id: string | null }[];
    const space = rows.find((r) => r.type === "space" && r.parent_id === null)!.id;
    for (const id of [mine, open]) d.log!.append({ type: "resource.created", sv: 1, trace_id: "ab".repeat(16), actor: "svc_host", vis: "space", entity: "resource", entity_id: id, payload: { ...rows.find((r) => r.id === id)!, parent_id: space } } as never);
    for (const when of ["the first start", "the second start"]) {
      await d.stop();
      d = await start(dir);
      assert.equal((await raw(d, noah, "tasks.get", { taskId: mine })).status, 404, `an old task is closed after ${when}`);
      assert.equal((await raw(d, owner, "tasks.get", { taskId: mine })).status, 200, `its own person has it after ${when}`);
      assert.equal((await raw(d, noah, "tasks.get", { taskId: open })).status, 200, `the public one stays open after ${when}`);
    }
  } finally {
    await d.stop();
  }
});
