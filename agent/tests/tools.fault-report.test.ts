// The automatic feedback entry (ticket 739): the same Vyre action failing twice in one turn files one entry, with ids and codes only.
import test from "node:test";
import assert from "node:assert/strict";
import { HostError, makeError } from "../../host/src/routes/errors.ts";
import { createToolSession } from "../src/tools/index.ts";
import { ctx, loadGenerated } from "../src/tools/harness.ts";

const TRACE = "a".repeat(32);
const WORDS = "Remind Pat Example about the lease";

function setup(code: string) {
  const loaded = loadGenerated();
  const tool = loaded.catalog.all.find((t) => loaded.defaults.has(t.name) && t.cap === "tasks.create")!;
  const faults: unknown[] = [];
  const seeds: unknown[] = [];
  const invoke = (async (cap: string, input: unknown, seed: { principal: unknown }) => {
    if (cap === "reports.fault") {
      seeds.push(seed.principal);
      faults.push(input);
      return { status: "ok", output: { count: 1 } };
    }
    throw new HostError(makeError(code as never, TRACE));
  }) as never;
  const session = createToolSession({
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    invoke,
    levelFor: () => null,
    canEngineer: () => false,
    traceId: () => TRACE,
  });
  const run = (turnId: string, title: string) => session.call(ctx({ turnId }), tool.name, { title });
  return { run, faults, seeds };
}

test("an internal failure twice in one turn files one entry, with the action, the code and the trace only", async () => {
  const { run, faults, seeds } = setup("internal.unexpected");
  await run("t1", WORDS);
  assert.equal(faults.length, 0, "one failure is not yet an entry");
  await run("t1", `${WORDS} today`);
  await run("t1", `${WORDS} now`);
  assert.deepEqual(faults, [{ action: "tasks.create", code: "internal.unexpected", traceId: TRACE }]);
  assert.deepEqual(seeds, [{ kind: "service", id: "svc_host" }], "the server files it, not the agent");
});

test("two different turns, or a refusal that is not our fault, file nothing", async () => {
  const ours = setup("internal.unexpected");
  await ours.run("t1", WORDS);
  await ours.run("t2", WORDS);
  assert.equal(ours.faults.length, 0);
  const theirs = setup("validation.not_found");
  await theirs.run("t1", `${WORDS} one`);
  await theirs.run("t1", `${WORDS} two`);
  assert.equal(theirs.faults.length, 0);
});
