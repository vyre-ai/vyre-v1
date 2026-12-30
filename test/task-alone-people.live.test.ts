// Who reads a task in no project, one test per kind of person (ticket 765): its maker, who has it, who was added, who holds the role or is in the group it is given to, and an agent working for one of them. Nobody else.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, clock, connect, seededDir } from "./memory-live-kit.ts";
import { okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type J = Record<string, unknown>;
const [owner, noah, mia, sana, tess] = ["usr_olivia", "usr_noah", "usr_mia", "usr_sana", "usr_tess"] as const;
const WORD = "Zebrafinch";
const engine = (async () => ({ warm: true, async *send() { yield { type: "text", text: "Fine." }; yield { type: "done" }; }, sendToolResult() {}, inject() {}, async cancel() {}, async close() {} })) as never;
/** "agt_x+usr_y" is that agent working for that person. */
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  if (id.startsWith("agt_")) {
    const [agent, actingFor] = id.split("+");
    return { space: "spc_core", principal: { kind: "agent", id: agent }, actingFor, device: "mac" };
  }
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};

let n = 0;
const key = (): string => `tap${++n}`;
const settle = async (d: Daemon): Promise<void> => {
  for (let k = 0; k < 8; k++) {
    clock.t += 1000;
    await d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 50));
  }
};
const raw = async (d: Daemon, who: string, cap: string, input: J): Promise<{ status: number; text: string }> => {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who}` }, body: JSON.stringify(input) });
  return { status: r.status, text: await r.text() };
};

interface Made {
  taskId: string;
  threadId: string;
}
/** Every way in: open it, its history, the list, the search, its chat. All true or all false. */
async function reads(d: Daemon, who: string, t: Made): Promise<Record<string, boolean>> {
  const found = async (cap: string, input: J): Promise<boolean> => {
    const r = await raw(d, who, cap, input);
    assert.equal(r.status, 200, `${who} ${cap} answers: ${r.text.slice(0, 200)}`);
    return r.text.includes(t.taskId);
  };
  return {
    open: (await raw(d, who, "tasks.get", { taskId: t.taskId })).status === 200,
    history: (await raw(d, who, "tasks.history", { taskId: t.taskId })).status === 200,
    list: await found("tasks.list", { scope: "all", limit: 500 }),
    search: await found("search.query", { q: WORD }),
    chat: (await raw(d, who, "chat.messages.list", { threadId: t.threadId })).status === 200,
  };
}
const all = { open: true, history: true, list: true, search: true, chat: true };
const none = { open: false, history: false, list: false, search: false, chat: false };

interface World {
  d: Daemon;
  /** an agent everybody may use: it works for whoever the session says */
  helper: string;
  make(title: string, more: J): Promise<Made>;
  yes(who: string, t: Made, why: string): Promise<void>;
  no(who: string, t: Made, why: string): Promise<void>;
}
async function world(run: (w: World) => Promise<void>): Promise<void> {
  const d = await boot(seededDir(), engine, undefined, { providerFetch, session } as never);
  try {
    await connect(d);
    const helper = (await okAs(d, owner, "agents.create", { name: "Juno", role: "Helps", sharing: "everyone", idempotencyKey: key() })).agent.agentId as string;
    // Tess is in the seed with no role: a member, so that "another member" means what it says
    const member = ((await okAs(d, owner, "access.roles.list", {})).roles as { id: string; name: string }[]).find((r) => r.name === "Member")!.id;
    await okAs(d, owner, "access.roles.assign", { subject: person(tess), roleId: member, idempotencyKey: key() });
    await settle(d);
    const check = async (who: string, t: Made, want: Record<string, boolean>, why: string): Promise<void> => {
      assert.deepEqual(await reads(d, who, t), want, `${why}: ${who}`);
    };
    await run({
      d,
      helper,
      async make(title, more) {
        const taskId = (await okAs(d, noah, "tasks.create", { title: `${WORD} ${title}`, why: "w", kind: "work", idempotencyKey: key(), ...more })).task.id as string;
        await settle(d);
        const threadId = (await okAs(d, noah, "tasks.get", { taskId })).task.threadId as string;
        assert.ok(threadId, `${title} has a chat`);
        return { taskId, threadId };
      },
      yes: (who, t, why) => check(who, t, all, why),
      no: (who, t, why) => check(who, t, none, why),
    });
  } finally {
    await d.stop();
  }
}
const person = (id: string): J => ({ kind: "person", id });

test("the maker reads it, and nobody else: not a member, not the Space owner", { timeout: 300_000 }, () =>
  world(async (w) => {
    const t = await w.make("own", { assigned: person(noah) });
    await w.yes(noah, t, "its maker");
    await w.no(mia, t, "another member");
    await w.no(owner, t, "the Space owner");
    await w.yes(`${w.helper}+${noah}`, t, "an agent working for the maker");
    await w.no(`${w.helper}+${mia}`, t, "an agent working for somebody else");
  }));

test("who has it and who was added read it", { timeout: 300_000 }, () =>
  world(async (w) => {
    const t = await w.make("shared", { assigned: person(mia), reviewer: person(sana) });
    await w.yes(mia, t, "who has it");
    await w.yes(sana, t, "who was added");
    await w.yes(noah, t, "its maker still");
    await w.yes(`${w.helper}+${mia}`, t, "an agent working for who has it");
    await w.no(tess, t, "another member");
    await w.no(`${w.helper}+${tess}`, t, "an agent working for another member");
  }));

test("a task given to a role is read by who holds the role, only while they hold it", { timeout: 300_000 }, () =>
  world(async (w) => {
    const roles = (await okAs(w.d, owner, "access.roles.list", {})).roles as { id: string; name: string }[];
    const admin = roles.find((r) => r.name === "Admin")!.id;
    await okAs(w.d, owner, "access.roles.assign", { subject: person(tess), roleId: admin, idempotencyKey: key() });
    const t = await w.make("for the admins", { assigned: { kind: "role", id: "admin" } });
    await w.yes(tess, t, "an admin");
    await w.yes(owner, t, "the owner, who is asked what the admins are asked");
    await w.yes(`${w.helper}+${tess}`, t, "an agent working for an admin");
    await w.no(mia, t, "a member without the role");
    await okAs(w.d, owner, "access.roles.unassign", { subject: person(tess), roleId: admin, idempotencyKey: key() });
    await settle(w.d);
    await w.no(tess, t, "no longer an admin");
  }));

test("a task given to a group is read by who is in the group, only while they are in it", { timeout: 300_000 }, () =>
  world(async (w) => {
    const groupId = (await okAs(w.d, owner, "access.groups.create", { name: "Design", idempotencyKey: key() })).group.id as string;
    await okAs(w.d, owner, "access.groups.add_member", { groupId, member: person(mia), idempotencyKey: key() });
    const t = await w.make("for the team", { assigned: { kind: "group", id: groupId } });
    await w.yes(mia, t, "in the group");
    await w.yes(`${w.helper}+${mia}`, t, "an agent working for one of the group");
    await w.no(tess, t, "not in the group");
    await okAs(w.d, owner, "access.groups.remove_member", { groupId, member: person(mia), idempotencyKey: key() });
    await settle(w.d);
    await w.no(mia, t, "taken out of the group");
  }));

test("an agent gets no more than the person it works for, and nothing when it works for nobody", { timeout: 300_000 }, () =>
  world(async (w) => {
    // an agent somebody else made: it reads for the person it works for, never for whoever made it
    const theirs = (await okAs(w.d, owner, "agents.create", { name: "Pim", role: "Helps", sharing: "everyone", idempotencyKey: key() })).agent.agentId as string;
    const t = await w.make("capped", { assigned: person(noah) });
    await w.yes(`${theirs}+${noah}`, t, "a colleague's agent, working for the maker");
    await w.no(`${theirs}+${mia}`, t, "the same agent working for a colleague who is not on it");
    assert.notEqual((await raw(w.d, w.helper, "tasks.get", { taskId: t.taskId })).status, 200, "working for nobody");
    const retitle = (who: string): Promise<{ status: number; text: string }> => raw(w.d, who, "tasks.update", { taskId: t.taskId, title: `${WORD} changed`, idempotencyKey: key() });
    await okAs(w.d, noah, "access.share", { resource: { type: "task", id: t.taskId }, subject: person(tess), level: "view", idempotencyKey: key() });
    await settle(w.d);
    assert.equal((await raw(w.d, `${w.helper}+${tess}`, "tasks.get", { taskId: t.taskId })).status, 200, "it looks for who may look");
    assert.notEqual((await retitle(`${w.helper}+${tess}`)).status, 200, "and does not change it for them");
  }));

test("taken off the task, the agent loses it with its person", { timeout: 300_000 }, () =>
  world(async (w) => {
    const t = await w.make("handed on", { assigned: person(mia) });
    await w.yes(`${w.helper}+${mia}`, t, "while it is theirs");
    await okAs(w.d, noah, "tasks.assign", { taskId: t.taskId, slot: "assigned", to: person(tess), idempotencyKey: key() });
    await settle(w.d);
    await w.no(mia, t, "taken off");
    await w.no(`${w.helper}+${mia}`, t, "and their agent");
    await w.yes(`${w.helper}+${tess}`, t, "the agent of who has it now");
  }));
