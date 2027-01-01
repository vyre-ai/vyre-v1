// A Forum post made into a job on a real server: the job is made once, and one made of a private post stays its person's.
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
test("a private post made into a job is made once and stays its person's", { timeout: 300_000 }, async () => {
  const d = await start(seededDir());
  try {
    await connect(d);
    const { postId } = (await okAs(d, owner, "forum.post", { body: "Quollaprivate pay note", place: "me", idempotencyKey: key() })).post;
    const { job } = await okAs(d, owner, "forum.make_job", { postId, idempotencyKey: key() });
    assert.equal((await okAs(d, owner, "forum.make_job", { postId, idempotencyKey: key() })).job.taskId, job.taskId, "a second press");
    await settle(d);
    assert.equal((await okAs(d, owner, "forum.get", { postId })).job.taskId, job.taskId);
    assert.deepEqual(await sees(d, owner, job.taskId, "Quollaprivate"), all);
    assert.deepEqual(await sees(d, noah, job.taskId, "Quollaprivate"), none);
  } finally {
    await d.stop();
  }
});
