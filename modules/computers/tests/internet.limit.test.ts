// Saving the Space's internet limit stops the agent computers that are already awake (engine.egress).
import test from "node:test";
import assert from "node:assert/strict";
import { collectHooks } from "../../../host/src/daemon/consumers.ts";
import * as impl from "../impl.ts";
import { provision, sleepForInternetLimit, takeOver, wake } from "../handlers/lifecycle.ts";
import { recordStart } from "../handlers/record.ts";
import { bindSpaceBrowser } from "../sbrowser/port.ts";
import { assertSpaceOpen, bindSpaceInternet, NO_BROWSER_LINE } from "../walled.ts";
import { harness } from "../fixtures/harness.ts";

test("an awake computer goes to sleep when the internet is limited, and only for that setting", async (t) => {
  t.after(() => bindSpaceInternet(undefined));
  const h = harness();
  const id = (await provision(h.ctx, { agentId: "agt_dex", idempotencyKey: "k-dex" })).computer.computerId;
  await wake(h.ctx, { computerId: id });
  const state = (): unknown => h.rows("SELECT state FROM computers_computers")[0]?.["state"];
  const hook = collectHooks("computers", impl as unknown as Record<string, unknown>).consumers.find((c) => c.name === "computers.internet_limit");
  assert.ok(hook, "nothing listens for the setting");
  const run = impl.consumers["computers.internet_limit"].run;
  bindSpaceInternet(() => false);
  await run(h.ctx, { payload: { key: "core.display_name" } });
  assert.equal(state(), "working");
  await run(h.ctx, { payload: { key: "engine.egress" } });
  assert.equal(state(), "asleep");
});

test("handing the computer host over tells joined machines the Space's setting", (t) => {
  t.after(() => impl.setComputerHost(null));
  impl.setComputerHost({ internetOpen: () => false, dataDir: "/nonexistent", version: "test", space: { id: "spc_test", personal: true } } as never);
  assert.throws(assertSpaceOpen, { message: NO_BROWSER_LINE });
});

async function awake(o: Parameters<typeof harness>[0] = {}) {
  const h = harness(o);
  const id = (await provision(h.ctx, { agentId: "agt_dex", idempotencyKey: "k-dex" })).computer.computerId;
  await wake(h.ctx, { computerId: id });
  const row = (): Record<string, unknown> => h.rows("SELECT state, takeover_by FROM computers_computers")[0] ?? {};
  return { h, id, row };
}

test("a computer a person has the controls of stops too", async () => {
  const { h, id, row } = await awake();
  await takeOver(h.ctx, { computerId: id });
  assert.equal(row()["state"], "takeover");
  await sleepForInternetLimit(h.ctx);
  assert.deepEqual({ ...row() }, { state: "asleep", takeover_by: null });
});

test("a computer that would not stop is stopped on the next idle pass", async (t) => {
  t.after(() => bindSpaceInternet(undefined));
  const { h, row } = await awake();
  const stop = h.fake.host.stop.bind(h.fake.host);
  let failing = true;
  h.fake.host.stop = async (a) => {
    if (failing) throw new Error("docker is busy");
    return stop(a);
  };
  bindSpaceInternet(() => false);
  await impl.periodic["computers.idle"].run(h.ctx);
  assert.equal(row()["state"], "error");
  failing = false;
  await impl.periodic["computers.idle"].run(h.ctx);
  assert.equal(row()["state"], "asleep");
});

test("a recording that cannot be finished keeps neither its computer nor the next one online", async () => {
  const { h, id } = await awake();
  const other = (await provision(h.ctx, { agentId: "agt_ren", idempotencyKey: "k-ren" })).computer.computerId;
  await wake(h.ctx, { computerId: other });
  await takeOver(h.ctx, { computerId: id });
  await recordStart(h.ctx, { computerId: id });
  h.fake.host.record = async () => {
    throw new Error("the agent in the computer is gone");
  };
  await sleepForInternetLimit(h.ctx);
  assert.deepEqual(
    h.rows("SELECT state, recording_id FROM computers_computers").map((r) => ({ ...r })),
    [
      { state: "asleep", recording_id: null },
      { state: "asleep", recording_id: null },
    ],
  );
  assert.equal(h.rows("SELECT * FROM computers_recordings").length, 0, "no recording is left claiming to run");
});

test("running agent browsers stop, and one that will not does not keep the others", async (t) => {
  t.after(() => bindSpaceBrowser(null));
  const h = harness();
  const stopped: string[] = [];
  bindSpaceBrowser({
    available: async () => true,
    profiles: async () => ({ profiles: [{ profileId: "a", running: true }, { profileId: "b", running: true }, { profileId: "c", running: false }] }),
    stop: async (id: string) => {
      if (id === "a") throw new Error("no");
      stopped.push(id);
    },
  } as never);
  await sleepForInternetLimit(h.ctx);
  assert.deepEqual(stopped, ["b"]);
});
