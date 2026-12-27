// A step an agent wrote asks its person before it opens a web address, also when it is only tested. A step a person wrote goes on without a question. A real server; only the model is scripted.
import test from "node:test";
import assert from "node:assert/strict";
import { bootReach } from "./support/reach-kit.ts";
import { waitFor } from "./support/eco-live.ts";

type Out = Record<string, { text?: string } | undefined>;

test("Team: a test of an agent-written step asks before it opens a web address", { timeout: 300_000 }, async () => {
  const r = await bootReach();
  try {
    const O = "owner";
    const bot = (await r.must(O, "agents.create", { name: "Botty", role: "You help.", sharing: "everyone" })).agent.agentId as string;
    const definition = (path: string): object => ({ triggers: [{ key: "manual" }], nodes: [{ id: "y", key: "http_request", input: { method: "GET", url: `https://outpost.example.test/${path}` } }] });
    const end = async (runId: string | undefined, name: string): Promise<string> => {
      assert.ok(runId, `${name}: the test began`);
      return waitFor(async () => {
        await r.d.hooks?.pump?.();
        const s = JSON.stringify((await r.as(O, "runs.get", { runId })).data);
        return /"(succeeded|failed|stopped|waiting)"/.test(s) ? s : null;
      }, 20_000);
    };
    const holds = async (): Promise<string> => JSON.stringify((await r.as(O, "gate.holds.list", { states: ["held"] })).data);
    const asked = async (): Promise<number> => ((await holds()).match(/"automations\.http_read"/g) ?? []).length;

    const o = (await r.chain(O, [
      { k: "m", tool: "automations_create", input: () => ({ name: "Agents own", definition: definition("agent") }) },
      { k: "r", tool: "automations_test", input: (x: Out) => ({ automationId: /aut_[a-z0-9]+/.exec(x["m"]?.text ?? "")?.[0] }) },
    ] as never, undefined, bot)) as Out;
    const byAgent = await end(/run_[a-z0-9]+/.exec(o["r"]?.text ?? "")?.[0], "agent " + JSON.stringify(o));
    assert.match(byAgent, /"waiting"/, "the agent tests its own step: it waits: " + byAgent);
    assert.ok((await asked()) > 0, "and its person is asked: " + (await holds()));

    const theirs = /aut_[a-z0-9]+/.exec(o["m"]?.text ?? "")![0];
    const byPerson = await end((await r.must(O, "automations.test", { automationId: theirs })).runId, "person");
    assert.match(byPerson, /"waiting"/, "a person tests the step an agent wrote: it waits too: " + byPerson);

    const before = await asked();
    const hers = (await r.must(O, "automations.create", { name: "Olivias own", definition: definition("person") })) as object;
    const own = await end((await r.must(O, "automations.test", { automationId: /aut_[a-z0-9]+/.exec(JSON.stringify(hers))![0] })).runId, "own");
    assert.doesNotMatch(own, /"waiting"/, "a person tests a step of their own: no question: " + own);
    assert.equal(await asked(), before, "and nobody is asked");
  } finally {
    await r.stop();
  }
});
