// Ticket 765: an add or a yes that would open nothing says so, the card names who really reads a task, and tasks made before the rule close at the next start.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, clock, connect, seededDir } from "./memory-live-kit.ts";
import { looks, okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { taskReaders } from "../modules/gate/handlers/task-readers.ts";

type J = Record<string, unknown>;
// what a reply holds is read by name
type B = { data: B; requests?: B[]; items?: B[]; state: string; id: string; names: string[] };
const [owner, noah, mia, tess, sana] = ["usr_olivia", "usr_noah", "usr_mia", "usr_tess", "usr_sana"] as const;
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};
const person = (id: string): J => ({ kind: "person", id });
let n = 0;
const key = (): string => "letin" + ++n;
const settle = async (d: Daemon): Promise<void> => {
  for (let k = 0; k < 8; k++) {
    clock.t += 1000;
    await d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 40));
  }
};
const raw = async (d: Daemon, who: string, cap: string, input: J): Promise<{ status: number; body: B; text: string }> => {
  const r = await fetch(d.url + "/v1/" + cap.replaceAll(".", "/"), { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + who }, body: JSON.stringify(input) });
  const text = await r.text();
  return { status: r.status, body: JSON.parse(text) as B, text };
};
const make = async (d: Daemon, who: string, more: J): Promise<{ taskId: string; threadId: string }> => {
  const taskId = (await okAs(d, who, "tasks.create", { title: "Zebrafinch", why: "Why", kind: "work", idempotencyKey: key(), ...more })).task.id as string;
  await settle(d);
  return { taskId, threadId: (await okAs(d, who, "tasks.get", { taskId })).task.threadId as string };
};
const opens = async (d: Daemon, who: string, taskId: string): Promise<boolean> => (await raw(d, who, "tasks.get", { taskId })).status === 200;
const world = async (run: (d: Daemon, dir: string, restart: () => Promise<Daemon>) => Promise<void>): Promise<void> => {
  const dir = seededDir();
  const opts = { providerFetch, session } as never;
  let d = await boot(dir, looks, undefined, opts);
  try {
    await connect(d);
    await settle(d);
    await run(d, dir, async () => {
      await d.stop();
      d = await boot(dir, looks, undefined, opts);
      await settle(d);
      return d;
    });
  } finally {
    await d.stop();
  }
};

test("adding somebody who is not on a private task says it did not work, in its chat, as a follower and on a yes", { timeout: 300_000 }, () =>
  world(async (d) => {
    const t = await make(d, noah, { assigned: person(noah) });
    for (const [cap, input] of [["threads.members.add", { threadId: t.threadId, personId: mia }], ["tasks.followers.add", { taskId: t.taskId, follower: mia }]] as const) {
      const r = await raw(d, noah, cap, { ...input, idempotencyKey: key() });
      assert.equal(r.status === 200, false, cap);
      assert.match(r.text, /Put them on the task/, cap);
    }
    await okAs(d, mia, "access.request", { resource: { type: "thread", id: t.threadId }, level: "view", idempotencyKey: key() });
    await settle(d);
    const listed = (await raw(d, noah, "access.requests.list", {})).body.data;
    const asked = (listed.requests ?? listed.items)!.find((r) => r.state === "waiting")!;
    const yes = await raw(d, noah, "access.requests.approve", { requestId: asked.id, idempotencyKey: key() });
    assert.equal(yes.status === 200, false);
    assert.match(yes.text, /Put them on the task/);
    assert.equal(await opens(d, mia, t.taskId), false);
  }));

test("the card names everybody who opens a task that a shared agent has, and taking it back closes it", { timeout: 300_000 }, () =>
  world(async (d) => {
    const helper = (await okAs(d, owner, "agents.create", { name: "Juno", role: "Helps", sharing: "everyone", idempotencyKey: key() })).agent.agentId as string;
    await settle(d);
    const t = await make(d, noah, { assigned: { kind: "agent", id: helper } });
    assert.equal(await opens(d, mia, t.taskId), true, "it lies where the agent has it, and she is in no slot");
    const read = async (who: string, cap: string, input: J): Promise<unknown> => {
      const r = await raw(d, who, cap, input);
      if (r.status !== 200) throw r.body;
      return r.body.data;
    };
    const ctx = { call: (cap: string, i: J) => read(noah, cap, i), readAs: (w: { principal: { id: string } }, cap: string, i: J) => read(w.principal.id, cap, i), inSeat: () => false } as never;
    const card = await taskReaders(ctx, "tasks.update", { taskId: t.taskId, title: "x" }, undefined, noah);
    const miaName = (await okAs(d, noah, "access.principals.get", { principal: person(mia) })).principal.name as string;
    assert.ok(card!.names.includes(miaName) || card!.names.includes("everyone in the Space"), JSON.stringify(card!.names));
    await okAs(d, noah, "tasks.assign", { taskId: t.taskId, slot: "assigned", to: person(noah), idempotencyKey: key() });
    await settle(d);
    assert.equal(await opens(d, mia, t.taskId), false, "taken back from the agent, it is private again");
  }));

test("a task made before the rule, open to everybody, is closed at the next start", { timeout: 300_000 }, () =>
  world(async (d, _dir, restart) => {
    const t = await make(d, noah, { assigned: person(noah), reviewer: person(sana) });
    // as an old Space has it: under the Space itself, with no grant of its own
    const rows = d.db!.all("SELECT id, type, label, owner_id, parent_id FROM access_resources") as { id: string; type: string; parent_id: string | null }[];
    const space = rows.find((r) => r.type === "space" && r.parent_id === null)!.id;
    const put = (type: string, entity: string, id: string, payload: unknown) => d.log!.append({ type, sv: 1, trace_id: "ab".repeat(16), actor: "svc_host", vis: "space", entity, entity_id: id, payload } as never);
    await put("resource.created", "resource", t.taskId, { ...rows.find((r) => r.id === t.taskId)!, parent_id: space });
    for (const g of d.db!.all("SELECT * FROM access_grants") as { id: string }[]) if (JSON.stringify(g).includes(t.taskId)) await put("grant.revoked", "grant", g.id, { grantId: g.id });
    const next = await restart();
    for (const who of [noah, sana]) assert.equal(await opens(next, who, t.taskId), true, who);
    for (const who of [mia, tess, owner]) assert.equal(await opens(next, who, t.taskId), false, who);
  }));

const inChat = (d: Daemon, threadId: string): string[] =>
  (d.db!.all("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL", threadId) as { principal: string }[]).map((x) => x.principal);

test("whoever a private task is handed to, or made its approver, is put in its chat", { timeout: 300_000 }, () =>
  world(async (d) => {
    // Tess is in the seed without a role
    const role = ((await okAs(d, owner, "access.roles.list", {})).roles as J[]).find((r) => r["name"] === "Member")!["id"];
    await okAs(d, owner, "access.roles.assign", { subject: person(tess), roleId: role, idempotencyKey: key() });
    await settle(d);
    const t = await make(d, noah, { assigned: person(mia), reviewer: person(sana) });
    await okAs(d, noah, "tasks.assign", { taskId: t.taskId, slot: "assigned", to: person(tess), idempotencyKey: key() });
    await settle(d);
    assert.ok(inChat(d, t.threadId).includes(tess), "handed to Tess");
    await okAs(d, tess, "tasks.assign", { taskId: t.taskId, slot: "approver", to: person(owner), idempotencyKey: key() });
    await settle(d);
    assert.ok(inChat(d, t.threadId).includes(owner), "made approver");
  }));

test("following a private task under a private task does not say it worked for somebody it is closed to", { timeout: 300_000 }, () =>
  world(async (d) => {
    const top = await make(d, noah, { assigned: person(noah) });
    const sub = await make(d, noah, { assigned: person(noah), parentTaskId: top.taskId });
    const r = await raw(d, noah, "tasks.followers.add", { taskId: sub.taskId, follower: mia, idempotencyKey: key() });
    assert.equal(r.status === 200, false, r.text);
    assert.match(r.text, /Put them on the task/);
  }));

test("the card names everybody who opens a task from a chat that was linked to a project and unlinked", { timeout: 300_000 }, () =>
  world(async (d) => {
    const rec = (await okAs(d, noah, "projects.create", { type: "project", title: "Garden", idempotencyKey: key() })).recordId as string;
    const chat = (await okAs(d, noah, "chat.start", { kind: "chat", personId: mia, agentIds: [], title: "Pair", first: "hello", idempotencyKey: key() })) as J & { thread?: { threadId: string }; threadId?: string };
    const t = await make(d, noah, { assigned: person(noah), source: { kind: "chat", id: chat.thread?.threadId ?? chat.threadId } });
    await okAs(d, noah, "tasks.links.add", { taskId: t.taskId, recordId: rec, idempotencyKey: key() });
    await okAs(d, noah, "tasks.links.remove", { taskId: t.taskId, recordId: rec, idempotencyKey: key() });
    await settle(d);
    assert.equal(await opens(d, sana, t.taskId), true, "it lies where the project had it");
    const read = async (who: string, cap: string, input: J): Promise<unknown> => {
      const r = await raw(d, who, cap, input);
      if (r.status !== 200) throw r.body;
      return r.body.data;
    };
    const ctx = { call: (cap: string, i: J) => read(noah, cap, i), readAs: (w: { principal: { id: string } }, cap: string, i: J) => read(w.principal.id, cap, i), inSeat: () => false } as never;
    const card = await taskReaders(ctx, "tasks.update", { taskId: t.taskId, title: "x" }, undefined, noah);
    const sanaName = (await okAs(d, noah, "access.principals.get", { principal: person(sana) })).principal.name as string;
    assert.ok(card!.names.includes(sanaName) || card!.names.includes("everyone in the Space"), JSON.stringify(card!.names));
  }));

test("the card of a task from a public channel stops at everyone in the Space", { timeout: 300_000 }, () =>
  world(async (d) => {
    const made = (await okAs(d, noah, "channels.create", { name: "open-room", visibility: "public", idempotencyKey: key() })) as J & { channel?: J; thread?: J; threadId?: string; channelId?: string };
    const threadId = String(made.channel?.["mainThreadId"] ?? made.thread?.["threadId"] ?? made.threadId ?? made.channel?.["channelId"] ?? made.channelId);
    await settle(d);
    const t = await make(d, noah, { assigned: person(noah), source: { kind: "chat", id: threadId } });
    const read = async (who: string, cap: string, input: J): Promise<unknown> => {
      const r = await raw(d, who, cap, input);
      if (r.status !== 200) throw r.body;
      return r.body.data;
    };
    const ctx = { call: (cap: string, i: J) => read(noah, cap, i), readAs: (w: { principal: { id: string } }, cap: string, i: J) => read(w.principal.id, cap, i), inSeat: () => false } as never;
    const card = await taskReaders(ctx, "tasks.update", { taskId: t.taskId, title: "x" }, undefined, noah);
    assert.ok(card!.names.includes("everyone in the Space"), JSON.stringify(card!.names));
    const miaName = (await okAs(d, noah, "access.principals.get", { principal: person(mia) })).principal.name as string;
    assert.equal(card!.names.includes(miaName), false, JSON.stringify(card!.names));
  }));
