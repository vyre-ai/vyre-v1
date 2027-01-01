// On a booted Space: a goal counts from what a real automation run answered, and a member's goal shows nothing the member could not open directly.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { assistantReady, bootHour, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let shift = 0,
  k = 0;
let h: Hour, ben: Person;
const own = (cap: string, input: Any = {}): Promise<Any> =>
  h.owner.call(cap, { idempotencyKey: `gas-${++k}`, ...input }) as Promise<Any>;
const succeeded = async (automationId: string): Promise<number> =>
  (
    await own("runs.list", {
      scope: "subject",
      subject: { type: "automation", id: automationId },
      kinds: ["automation"],
      statuses: ["succeeded"],
    })
  ).runs.length;
/** Press run and wait until that run is done. */
const run = async (automationId: string): Promise<void> => {
  const had = await succeeded(automationId);
  await own("automations.run", { automationId, payload: {} });
  const end = Date.now() + 30_000;
  while ((await succeeded(automationId)) <= had) {
    assert.ok(Date.now() < end, "the run did not finish");
    await new Promise((r) => setImmediate(r));
  }
};

before(
  async () => {
    h = await bootHour("goals-automation-source", { now: () => Date.now() + shift });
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

test(
  "a goal counts what an automation answered, as far as the goal's owner may open it",
  { timeout: 300_000 },
  async () => {
    await own("schema.apply", {
      ops: [
        {
          op: "type.create",
          type: "signup",
          def: {
            title: "Signup",
            plural: "Signups",
            icon: "table",
            titleField: "name",
            fields: [{ key: "name", type: "text", title: "Name" }],
          },
        },
      ],
    });
    for (const name of ["Falcon", "Heron"]) await own("records.create", { type: "signup", fields: { name } });
    const made = await own("automations.create", {
      name: "Count signups",
      definition: {
        triggers: [{ key: "manual" }],
        nodes: [{ id: "n1", key: "records.find", input: { type: "signup" } }],
        start: ["n1"],
      },
    });
    const automationId = (made.automation ?? made).id as string;
    await own("automations.set_enabled", { automationId, enabled: true });
    await run(automationId);

    const goal = {
      title: "Signups",
      finish: {
        kind: "number",
        line: "Enough signups",
        target: 1000,
        source: { kind: "automation", automationId, path: "count" },
      },
      deadline: Date.now() + 9e8,
      leadAgentId: h.agentId,
      start: true,
    };
    const mine = (await own("goals.create", goal)).goal.id;
    // Ben can not see the owner's automation: naming it reads like naming one that does not exist
    const own_try = (await ben.attempt("goals.create", { idempotencyKey: `gas-${++k}`, ...goal })) as Any;
    assert.deepEqual([own_try.ok, own_try.error?.code], [false, "permission.not_found"], JSON.stringify(own_try));
    // and a goal somebody else made for Ben shows them nothing more
    const bens = (await own("goals.create", { ...goal, owner: ben.personId })).goal.id;
    const progress = async (goalId: string): Promise<Any> =>
      (await own("goals.progress", { goalId, refresh: true })).progress;
    const first = await progress(mine);
    assert.equal(first.value, 2, JSON.stringify(first));

    await own("records.create", { type: "signup", fields: { name: "Kestrel" } });
    await run(automationId);
    shift += 20 * 60_000;
    await h.d.hooks!.runPeriodic("goals.clock");
    assert.equal((await own("goals.progress", { goalId: mine })).progress.value, 3, "the newest run counts");

    // nobody but Vyre writes down what an automation did: neither a made-up run, nor a step in a real one
    const subject = { type: "automation", id: automationId };
    const refused = async (who: Person, cap: string, input: Any): Promise<void> => {
      const r = (await who.attempt(cap, { idempotencyKey: `gas-${++k}`, ...input })) as Any;
      assert.equal(r.ok, false, `${who.label} ${cap}`);
      assert.match(r.error.code, /^permission\./, `${who.label} ${cap}`);
    };
    const real = (await own("runs.list", { scope: "subject", subject, kinds: ["automation"], limit: 1 })).runs[0].id;
    for (const who of [ben, h.owner]) {
      await refused(who, "runs.start", { kind: "automation", owner: who.personId, name: "x", subject });
      await refused(who, "runs.record_step", { runId: real, step: "zz", attempt: 1, state: "succeeded" });
      await refused(who, "runs.finish", { runId: real, status: "failed" });
    }
    shift += 20 * 60_000;
    const still = await progress(mine);
    assert.deepEqual([still.value, still.error], [3, undefined], "the owner's number stays");

    // a goal is no way around: the member's goal has the number only when the member may open that run themselves
    shift += 20 * 60_000;
    // Ben's goal has no project, so it is Ben's own: the owner who made it for Ben no longer reads it
    await assert.rejects(progress(bens), /That goal does not exist/);
    const pressed = ((await ben.attempt("goals.progress", { idempotencyKey: `gas-${++k}`, goalId: bens, refresh: true })) as Any).data?.progress;
    const runs = await own("runs.list", {
      scope: "subject",
      subject: { type: "automation", id: automationId },
      kinds: ["automation"],
      limit: 1,
    });
    const direct = (await ben.attempt("runs.step_io", { runId: runs.runs[0].id, step: "n1" })) as Any;
    assert.equal(direct.ok, false, "Ben may not open the run");
    // Ben can not agree to what it counts either, which is what would let it be read in Ben's name
    const agree = (await ben.attempt("goals.update", { idempotencyKey: `gas-${++k}`, goalId: bens, finish: goal.finish })) as Any;
    assert.deepEqual([agree.ok, agree.error?.code], [false, "permission.not_found"], JSON.stringify(agree));
    assert.equal(pressed.value, undefined, JSON.stringify(pressed));
  },
);
