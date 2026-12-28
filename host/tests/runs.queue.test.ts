// P-L6_24: the host's queue for Run drives: an event asks and returns, at most eight Runs are driven at once, one Run is never driven twice at the same time, and an ask that comes while a Run is
// being driven makes one more pass after it (the wait it just parked on may already be over).
import test from "node:test";
import assert from "node:assert/strict";
import { createRunsHost, MAX_DRIVES } from "../src/seams/runs.ts";
import { isKeptForRestart } from "../src/routes/errors.ts";

function rig() {
  const started: string[] = [];
  const release = new Map<string, () => void>();
  let active = 0,
    peak = 0;
  const call = (name: string, input: unknown): Promise<unknown> => {
    if (name === "runs.interrupted") return Promise.resolve(["run_old1", "run_old2"]);
    if (name !== "runs.drive_run") return Promise.resolve([]);
    const id = (input as { runId: string }).runId;
    started.push(id);
    active += 1;
    peak = Math.max(peak, active);
    return new Promise((resolve) =>
      release.set(id, () => {
        active -= 1;
        resolve("ok");
      }),
    );
  };
  const host = createRunsHost({ call });
  const finish = async (id: string): Promise<void> => {
    release.get(id)?.();
    release.delete(id);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { host, started, finish, peak: () => peak };
}

test("at most eight Runs are driven at once and the rest wait their turn", async () => {
  const t = rig();
  const ids = Array.from({ length: 12 }, (_, i) => `run_${i}`);
  for (const id of ids) t.host.enqueue(id);
  assert.equal(t.started.length, MAX_DRIVES, "eight started, four queued");
  await t.finish("run_0");
  assert.equal(t.started.length, MAX_DRIVES + 1, "a finished drive lets the next in");
  for (const id of ids) await t.finish(id);
  assert.deepEqual([...t.started].sort(), [...ids].sort(), "every Run was driven once");
  assert.equal(t.peak(), MAX_DRIVES);
});

test("one Run is never driven twice at once, and an ask made meanwhile is one more pass afterwards", async () => {
  const t = rig();
  t.host.enqueue("run_a");
  t.host.enqueue("run_a");
  t.host.enqueue("run_a");
  assert.deepEqual(t.started, ["run_a"], "one drive");
  await t.finish("run_a");
  assert.deepEqual(t.started, ["run_a", "run_a"], "the asks that came meanwhile are one more pass, not three");
  await t.finish("run_a");
  assert.equal(t.started.length, 2);
});

test("recover queues what the last server left, and shutdown does not wait for ever", async () => {
  const t = rig();
  assert.equal(await t.host.recover(), 2);
  assert.deepEqual(t.started.sort(), ["run_old1", "run_old2"]);
  const began = Date.now();
  await t.host.settle(50);
  assert.ok(Date.now() - began < 1000, "settle gave up after its limit although two drives never finished");
});

test("a step denied because its person was removed or suspended fails the Run with the catalogued code and the reason, whatever the step's own error rule says", async () => {
  const denied = (reason: string, code: string) =>
    Promise.reject({ error: { code, message: "denied", retryable: true, details: { reason } } });
  for (const [reason, code] of [
    ["not_a_member", "auth.unauthenticated"],
    ["suspended", "permission.suspended"],
    ["revoked", "permission.revoked"],
  ] as const) {
    const host = createRunsHost({
      call: (name) => {
        if (name === "automations.run_plan")
          return Promise.resolve({
            link: { principal: { kind: "person", id: "usr_noah" }, automationId: "aut_1" },
            definition: { nodes: [{ id: "a", key: "records.create", input: {}, onError: { mode: "continue" } }] },
          });
        return denied(reason, code);
      },
    });
    const r = await host.resolve({ id: "run_1" });
    assert.ok(r);
    await assert.rejects(
      r.exec({ id: "a" }, { attempt: 1, key: "k" } as never),
      (e: { error?: { code?: string; details?: { reason?: string }; retryable?: boolean } }) =>
        e.error?.code === code && e.error?.details?.reason === reason && e.error?.retryable === false,
      `${reason} is refused, not swallowed by "continue"`,
    );
  }
});

// A drive that never answers, or throws before it returns a promise, used to keep its slot for ever (the field fault of 17 Nov: nothing started, the server idle).
test("a drive that never answers is ended with a reason and frees its slot; one that throws at once frees it too", async () => {
  const started: string[] = [];
  const stopped: { runId: string; reason: string }[] = [];
  const logs: string[] = [];
  const call = (name: string, input: unknown): Promise<unknown> => {
    if (name === "runs.stop") {
      stopped.push(input as { runId: string; reason: string });
      return Promise.resolve({});
    }
    const id = (input as { runId: string }).runId;
    started.push(id);
    if (id === "run_hang") return new Promise(() => undefined);
    if (id === "run_throw") throw new Error("not even a promise");
    return Promise.resolve("ok");
  };
  const host = createRunsHost({ call, max: 1, deadlineMs: 30, log: (m) => logs.push(m) });
  host.enqueue("run_throw");
  host.enqueue("run_hang");
  host.enqueue("run_after");
  const until = async (ok: () => boolean): Promise<void> => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  };
  await until(() => started.includes("run_after"));
  assert.deepEqual(started, ["run_throw", "run_hang", "run_after"], "every Run behind the stuck one was driven");
  assert.equal(stopped[0]?.runId, "run_hang");
  assert.match(stopped[0]?.reason ?? "", /did not finish/);
  assert.ok(logs.includes("runs.drive_stuck"));
});

test("once the server stops, no Run begins, and the stop waits for a stuck one only once", async () => {
  const t = rig();
  const ids = Array.from({ length: MAX_DRIVES + 1 }, (_, i) => `run_${i}`);
  for (const id of ids) t.host.enqueue(id);
  const stopped = t.host.close(50);
  await t.finish("run_0");
  t.host.enqueue("run_new");
  await stopped;
  assert.deepEqual(t.started, ids.slice(0, MAX_DRIVES), "neither the one that waited nor the new one was begun");
  const began = Date.now();
  await t.host.close(10_000);
  assert.ok(Date.now() - began < 1000, "a second close does not wait again");
});

test("a step cut off by the stop is kept for the next start, whatever its own error rule says; one that fails by itself still fails", async () => {
  let refuse: (e: unknown) => void = () => undefined;
  const host = createRunsHost({
    call: (name) =>
      name === "automations.run_plan"
        ? Promise.resolve({
            link: { principal: { kind: "person", id: "usr_noah" }, automationId: "aut_1" },
            definition: { nodes: [{ id: "a", key: "records.create", input: {}, onError: { mode: "continue" } }] },
          })
        : name === "steps-core.run_step"
          ? new Promise((_, reject) => {
              refuse = reject;
            })
          : Promise.resolve([]),
  });
  const r = await host.resolve({ id: "run_1" });
  assert.ok(r);
  assert.equal(r.opts.stopping(), false);
  const closedStore = { error: { code: "internal.unavailable", message: "The Space store is closed.", retryable: true } };
  const begin = async (): Promise<{ p: Promise<{ e?: unknown }> }> => {
    const p: Promise<{ e?: unknown }> = r.exec({ id: "a" }, { attempt: 1, key: "k" } as never).then(
      () => ({}),
      (e: unknown) => ({ e }),
    );
    await new Promise((res) => setTimeout(res, 0));
    return { p }; // in an object, or the await of begin() would wait for the step
  };
  const own = await begin();
  refuse(closedStore);
  assert.equal((await own.p).e, undefined, "before the stop its own rule decides: go on");
  const cut = await begin();
  await host.close(10);
  assert.equal(r.opts.stopping(), true);
  refuse(closedStore);
  assert.ok(isKeptForRestart((await cut.p).e), "kept, not failed and not passed over");
});

for (const key of ["loop", "parallel"])
  test(`a ${key} step cut off by the stop is kept for the next start too`, async () => {
    let refuse: (e: unknown) => void = () => undefined;
    const host = createRunsHost({
      call: (name) =>
        name === "automations.run_plan"
          ? Promise.resolve({
              link: { principal: { kind: "person", id: "usr_noah" }, automationId: "aut_1" },
              definition: { nodes: [{ id: "a", key, input: {} }] },
            })
          : name === "steps-core.run_step"
            ? new Promise((_, reject) => {
                refuse = reject;
              })
            : Promise.resolve([]),
    });
    const r = await host.resolve({ id: "run_1" });
    assert.ok(r);
    const cut: Promise<unknown> = r.exec({ id: "a" }, { attempt: 1, key: "k" } as never).then(
      () => undefined,
      (e: unknown) => e,
    );
    await new Promise((res) => setTimeout(res, 0));
    await host.close(10);
    refuse({ error: { code: "internal.unavailable", message: "The Space store is closed.", retryable: true } });
    assert.ok(isKeptForRestart(await cut));
  });

test("a loop wakes a round before it marks it as released, so a stop between the two leaves none waiting for ever", async () => {
  const asked: string[] = [];
  const host = createRunsHost({
    call: (name) => {
      asked.push(name);
      if (name === "automations.run_plan")
        return Promise.resolve({
          link: { principal: { kind: "person", id: "usr_noah" }, automationId: "aut_1" },
          definition: { nodes: [{ id: "a", key: "loop", input: {} }] },
        });
      if (name === "automations.child_links")
        return Promise.resolve([{ runId: "run_kid", scope: { containerNodeId: "a", iterationKey: "1", iterationIndex: 1, held: true } }]);
      if (name === "runs.get") return Promise.resolve({ run: { status: "waiting" } });
      return Promise.resolve({});
    },
  });
  const r = await host.resolve({ id: "run_1" });
  await r!.exec({ id: "a" }, { attempt: 1, key: "k" } as never);
  const woke = asked.indexOf("runs.resume");
  assert.ok(woke >= 0 && woke < asked.indexOf("automations.patch_scope"), asked.join(" "));
});
