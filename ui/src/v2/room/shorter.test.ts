// The chat of an agent still named by its description offers one press to a short name.
import test from "node:test";
import assert from "node:assert/strict";
import { textOf } from "./vnode.ts";
import { createSampleData } from "./sample.ts";
import { acts, boot, settle } from "./test-boot.ts";

const LONG = "Use for recording transactions, reconciling accounts and kee";

test("one press renames the agent, and nothing is renamed before it", async () => {
  const sample = createSampleData();
  const done: unknown[] = [];
  let name = LONG;
  const get = sample.data.get.bind(sample.data) as (n: string, i: unknown) => Promise<unknown>;
  const act = sample.data.act.bind(sample.data) as (n: string, i: unknown) => Promise<unknown>;
  sample.data.get = (async (n: string, i: unknown) => {
    if (n === "room.agent") return { name, role: LONG + "ping the books", kind: "agent", ownerId: "someone" };
    if (n === "room.role") return "owner";
    const got = await get(n, i);
    return n === "room.people" ? (got as { agent: boolean; name: string }[]).map((p) => (p.agent ? { ...p, name } : p)) : got;
  }) as never;
  sample.data.act = (async (n: string, i: unknown) => {
    if (n !== "room.rename") return act(n, i);
    done.push(i);
    name = (i as { name: string }).name;
    return { ok: true };
  }) as never;
  const { room } = await boot({ data: sample.data });
  await settle();
  const offer = acts(room, "shorter")[0]!;
  assert.match(textOf(offer), /^Rename to Bookkeeper/);
  assert.equal(done.length, 0);
  await room.act("shorter", offer.data as Record<string, string>);
  await settle();
  assert.equal(done.length, 1);
  assert.equal(acts(room, "shorter").length, 0);
});

test("an ordinary name is offered nothing", async () => {
  const { room } = await boot();
  await settle();
  assert.equal(acts(room, "shorter").length, 0);
});

test("the new name stands at once, though the app\x27s list of names is refreshed only later", async () => {
  const sample = createSampleData();
  const get = sample.data.get.bind(sample.data) as (n: string, i: unknown) => Promise<unknown>;
  const act = sample.data.act.bind(sample.data) as (n: string, i: unknown) => Promise<unknown>;
  const rows = (await get("room.people", { project: "calls" })) as { id: string; name: string; agent: boolean }[];
  const me = rows.find((p) => !p.agent)!;
  // as on a real server: who is who comes from the app\x27s own list, which still has the old name right after the rename
  sample.data.get = (async (n: string, i: unknown) => {
    if (n === "room.people") return null;
    if (n === "session.me") return { id: me.id, name: me.name };
    if (n === "session.principals") return rows.map((p) => ({ id: p.id, name: p.id === "mira" ? LONG : p.name, kind: p.agent ? "agent" : "person" }));
    if (n === "room.agent") return { name: LONG, role: LONG + "ping the books", kind: "agent", ownerId: "someone" };
    if (n === "room.role") return "owner";
    return get(n, i);
  }) as never;
  sample.data.act = (async (n: string, i: unknown) => (n === "room.rename" ? { ok: true } : act(n, i))) as never;
  const { room } = await boot({ data: sample.data });
  await settle();
  assert.ok(JSON.stringify(room.tree()).includes(LONG), "the old name is on the screen before the press");
  await room.act("shorter", acts(room, "shorter")[0]!.data as Record<string, string>);
  await settle();
  assert.ok(!JSON.stringify(room.tree()).includes(LONG), "the old name is gone from the screen");
});
