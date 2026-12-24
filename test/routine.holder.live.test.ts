// A person who was handed a routine, and may only use its agent, can always stop it: switch it off, delete it, hand it back. They cannot change it, make another, or hand it on.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { connect, newAgent, seededDir } from "./memory-live-kit.ts";
import { Month } from "./support/month.ts";

const O = "usr_olivia", N = "usr_noah";
interface Said { status: number; data: { agent: { agentId: string }; routine: { routineId: string } }; error?: { code: string; message: string } }
const JOB = { title: "Daily", cron: "0 9 * * *", prompt: "Send the numbers." };

test("the holder of a routine who may only use the agent can stop it, and nothing more", { timeout: 200_000 }, async () => {
  const dir = seededDir();
  const m = new Month(dir, 50);
  let k = 0;
  const as = async (who: string, cap: string, input: object): Promise<Said> => {
    const r = await fetch(`${m.d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `h${++k}`, ...input }),
    });
    const b = (await r.json()) as Omit<Said, "status">;
    return { status: r.status, data: b.data, ...(b.error ? { error: b.error } : {}) };
  };
  const ok = async (who: string, cap: string, input: object): Promise<Said["data"]> => {
    const r = await as(who, cap, input);
    assert.equal(r.status, 200, `${cap} as ${who}: ${JSON.stringify(r.error)}`);
    return r.data;
  };
  await m.start();
  try {
    await connect(m.d);
    const ann = await newAgent(m.d, "Ann");
    const bob = await newAgent(m.d, "Bob");
    const shut = (await ok(O, "agents.create", { name: "Diary", sharing: "me" })).agent.agentId as string;
    for (const x of [ann, bob])
      await ok(O, "access.share", { resource: { type: "agent", id: x.id }, subject: { kind: "role", id: "rol_member" }, level: "use" });
    const handed = async (): Promise<string> => {
      const id = (await ok(O, "agents.routine.save", { agentId: ann.id, ...JOB })).routine.routineId as string;
      await ok(O, "agents.routine.delegate", { agentId: ann.id, routineId: id, to: { kind: "person", id: N } });
      return id;
    };
    const row = (id: string) => m.rows<{ ownerId: string; enabled: number; prompt: string; cron: string }>("SELECT ownerId, enabled, prompt, cron FROM agents_routine WHERE id = ?", id)[0]!;

    const routineId = await handed();
    const mine = { agentId: ann.id, routineId };
    assert.equal(row(routineId).enabled, 0, "it arrives switched off"); // 23 Dec 2026: routine.handed.live.test.ts
    // what stays closed, in words that are true
    for (const [what, cap, input] of [
      ["new words", "agents.routine.save", { ...mine, ...JOB, prompt: "Something else." }],
      ["another hour", "agents.routine.save", { ...mine, ...JOB, cron: "0 10 * * *" }],
      ["new words while switching off", "agents.routine.save", { ...mine, ...JOB, prompt: "Something else.", enabled: false }],
      ["a routine of their own", "agents.routine.save", { agentId: ann.id, ...JOB }],
      ["handing on to an agent", "agents.routine.delegate", { ...mine, to: { kind: "agent", id: bob.id } }],
      ["handing on to a person", "agents.routine.delegate", { ...mine, to: { kind: "person", id: O } }],
      ["renaming the agent", "agents.update", { agentId: ann.id, patch: { name: "Mine" } }],
    ] as [string, string, object][]) {
      const r = await as(N, cap, input);
      assert.equal(r.error?.code, "permission.no_grant", `${what}: ${JSON.stringify(r)}`);
      assert.doesNotMatch(r.error!.message, /does not exist/, what);
    }
    // an agent they may not see still answers like one nobody ever made
    const said = async (agentId: string, cap: string, input: object): Promise<string> => {
      const r = await as(N, cap, { ...input, agentId });
      return JSON.stringify([r.status, r.error]).replaceAll(agentId, "ID").replace(/"traceId":"[^"]*"/, "");
    };
    for (const [cap, input] of [
      ["agents.routine.save", JOB],
      ["agents.routine.save", { ...JOB, routineId, enabled: false }],
      ["agents.routine.delete", { routineId }],
      ["agents.routine.delegate", { routineId, undo: true }],
      ["agents.update", { patch: { name: "Mine" } }],
    ] as [string, object][])
      assert.equal(await said(shut, cap, input), await said("agt_7q3z9x4k000001", cap, input), `hidden agent, ${cap}`);

    // stopping, and starting again as it was
    await ok(N, "agents.routine.save", { ...mine, ...JOB, enabled: false });
    assert.equal(row(routineId).enabled, 0, "switched off");
    await ok(N, "agents.routine.save", { ...mine, ...JOB, enabled: true });
    assert.equal(row(routineId).enabled, 1, "switched on again, unchanged");
    await ok(N, "agents.routine.delegate", { ...mine, undo: true });
    assert.equal(row(routineId).ownerId, O, "handed back");
    // no longer theirs: they cannot touch it
    assert.notEqual((await as(N, "agents.routine.delete", mine)).status, 200);
    assert.notEqual((await as(N, "agents.routine.save", { ...mine, ...JOB, enabled: false })).status, 200);
    assert.equal(row(routineId).enabled, 1);

    const second = await handed();
    await ok(N, "agents.routine.delete", { agentId: ann.id, routineId: second });
    assert.equal(row(second), undefined, "deleted");
  } finally {
    await m.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
