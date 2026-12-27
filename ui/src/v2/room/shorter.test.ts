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
