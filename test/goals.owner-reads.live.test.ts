// On a booted Space: a member's goal cannot count a list that is closed to them (guard's finding ym3k6te7), not by the clock, not by an admin's refresh, and not once the member is suspended.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { assistantReady, bootHour, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let shift = 0,
  k = 0;
let h: Hour, ben: Person;
const own = (cap: string, input: Any = {}): Promise<Any> =>
  h.owner.call(cap, { idempotencyKey: `gor-${++k}`, ...input }) as Promise<Any>;
const asBen = async (cap: string, input: Any = {}): Promise<Any> => {
  const r = (await ben.attempt(cap, { idempotencyKey: `gor-${++k}`, ...input })) as Any;
  assert.ok(r.ok, `${cap}: ${JSON.stringify(r.error)}`);
  return r.data;
};
const list = async (type: string): Promise<void> => {
  await own("schema.apply", {
    ops: [
      {
        op: "type.create",
        type,
        def: {
          title: type,
          plural: `${type}s`,
          icon: "table",
          titleField: "name",
          fields: [{ key: "name", type: "text", title: "Name" }],
        },
      },
    ],
  });
  for (const name of ["Falcon", "Heron"]) await own("records.create", { type, fields: { name } });
};
const goal = async (type: string): Promise<string> =>
  (
    await asBen("goals.create", {
      title: `Count ${type}`,
      finish: { kind: "number", line: "Enough of them", target: 1000, source: { kind: "records", type } },
      deadline: Date.now() + 9e8,
      leadAgentId: h.agentId,
      start: true,
    })
  ).goal.id;
const later = async (): Promise<void> => {
  shift += 20 * 60_000;
  await h.d.hooks!.runPeriodic("goals.clock");
};

before(
  async () => {
    h = await bootHour("goals-owner-reads", { now: () => Date.now() + shift });
    const roles = (await own("access.roles.list")).roles as Any[];
    ben = h.person("ben", "ben", "ben@firm.test", "ben horse battery staple 9");
    const inv = await own("members.invites.create", {
      role: roles.find((r) => r.name === "Member").id,
      email: ben.email,
    });
    await join(h, ben, decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!), { device: "web" });
    await assistantReady(ben);
  },
  { timeout: 300_000 },
);
after(async () => {
  await h.stop();
});

test("a goal counts only what its owner may read", { timeout: 300_000 }, async () => {
  await list("open_deal");
  await list("secret_deal");
  await own("access.audience_set", { resource: { type: "record_type", id: "secret_deal" }, audience: "added" });
  const open = await goal("open_deal"),
    secret = await goal("secret_deal");
  await later();
  const read = async (goalId: string): Promise<Any> => asBen("goals.progress", { goalId });
  assert.equal((await read(open)).progress.value, 2, "a list the member may read still counts");
  const check = async (): Promise<void> => {
    const p = await read(secret);
    assert.equal(p.progress.value, undefined, JSON.stringify(p));
    assert.ok(p.progress.error);
    assert.ok(p.readings.every((r: Any) => r.value === undefined));
  };
  await check();
  shift += 20 * 60_000;
  // a member's goal with no project is not there for the admin, so their refresh reads nothing
  await assert.rejects(own("goals.progress", { goalId: secret, refresh: true }), /That goal does not exist/);
  await check();

  // once the owner is suspended, their goals read nothing more
  await own("records.create", { type: "open_deal", fields: { name: "Kestrel" } });
  const { goal: mine } = await asBen("goals.get", { goalId: open });
  await assert.rejects(own("goals.get", { goalId: open }), /That goal does not exist/);
  await own("members.suspend", { personId: mine.owner });
  await later();
  const after = (await own("goals.progress", { goalId: open })).progress;
  assert.equal(after.value, 2, "the third row is not counted");
  assert.ok(after.error, JSON.stringify(after));
});
