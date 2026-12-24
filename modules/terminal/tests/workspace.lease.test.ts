// A job keeps its computer awake on a lease that real use renews; the times of last use are saved, so a restart does not start the clocks again.
// @reads /modules/terminal/migrations/0011_idle_cleanup.sql
import test from "node:test";
import assert from "node:assert/strict";
import { createDockerApi } from "../../../sandbox/src/docker.ts";
import { JOB_LEASE_MS, JOBS_CLI, MAX_BUSY_AWAKE_MS, createWorkspaceManager } from "../workspace.ts";
import { syncUseClock, newUseClock, forgetUse } from "../use-clock.ts";
import type { UseClock } from "../use-clock.ts";
import { fakeDocker } from "../fixtures/fake-docker.ts";
import { harness } from "../fixtures/harness.ts";

const AGENT = "agt_dex";
const DAY = 24 * 60 * 60_000;

function rig(uses: UseClock = newUseClock()) {
  const jobs: string[] = [];
  const dk = fakeDocker({
    onExec: (_box, argv) => {
      if (argv[1] !== JOBS_CLI) return undefined;
      if (argv[2] === "write") jobs.push("job_aaaaaaaaaaaa");
      const rows = jobs.map((id) => ({ id, spec: { name: "bot", command: "node bot.js" }, status: { state: "running" }, tail: "" }));
      return { code: 0, stdout: argv[2] === "list" ? JSON.stringify(rows) : "", stderr: "" };
    },
    procs: () => "4242 node bot.js",
  });
  const clock = { t: 1_000_000 };
  const start = () =>
    createWorkspaceManager({
      api: createDockerApi(dk.http),
      http: dk.http,
      now: () => clock.t,
      sleep: async (ms) => {
        clock.t += ms;
      },
      idleMs: 600_000,
      uses,
    });
  return { dk, clock, start };
}
const startBot = (m: ReturnType<typeof createWorkspaceManager>) =>
  m.jobStart(AGENT, { name: "bot", command: "node bot.js", restart: "always" });

test("real use renews the lease; when it runs out the job no longer keeps the computer awake, and it says so", async () => {
  const r = rig();
  const m = r.start();
  await startBot(m);
  r.clock.t += JOB_LEASE_MS - DAY;
  assert.deepEqual(await m.sweep(), []);
  await m.exec(AGENT, ["true"]);
  r.clock.t += JOB_LEASE_MS - DAY;
  assert.deepEqual(await m.sweep(), [], "the command renewed it");
  r.clock.t += 2 * DAY;
  assert.deepEqual(await m.sweep(), [AGENT]);
  const status = await m.status(AGENT);
  assert.equal(status.state, "asleep");
  assert.match(status.line ?? "", /7 days.*bot.*stopped keeping it awake/);
  assert.match(m.takeNote(AGENT) ?? "", /7 days.*bot.*jobs start again/);
  await m.exec(AGENT, ["true"]);
  assert.doesNotMatch((await m.status(AGENT)).line ?? "", /Asleep/, "used again: nothing more to say");
});

test("the time of last use is saved, so a restart does not start the lease or the 12 hour limit again", async () => {
  const hn = harness();
  const before = newUseClock();
  const r = rig(before);
  const m = r.start();
  await startBot(m);
  syncUseClock(hn.db, before);
  m.close();
  r.clock.t += JOB_LEASE_MS + DAY;
  const after = newUseClock();
  const again = createWorkspaceManager({
    api: createDockerApi(r.dk.http),
    http: r.dk.http,
    now: () => r.clock.t,
    idleMs: 600_000,
    uses: after,
  });
  // the first look after a restart gives an idle period and notes the workspace, then the saved time arrives
  assert.deepEqual(await again.sweep(), []);
  syncUseClock(hn.db, after);
  r.clock.t += 700_000;
  assert.deepEqual(await again.sweep(), [AGENT], "the lease ran out while the process was down");
});

test("a workspace never used since a restart keeps the time it was first seen", async () => {
  const hn = harness();
  const first = newUseClock();
  first.seen.set(AGENT, 5);
  syncUseClock(hn.db, first);
  const later = newUseClock();
  later.seen.set(AGENT, 5 + MAX_BUSY_AWAKE_MS);
  syncUseClock(hn.db, later);
  assert.equal(later.touched.get(AGENT), 5);
});

test("a deleted agent's time of last use is not written back by the next save", () => {
  const hn = harness();
  const clock = newUseClock();
  clock.touched.set(AGENT, 5);
  clock.seen.set(AGENT, 3);
  syncUseClock(hn.db, clock);
  forgetUse(hn.db, clock, AGENT);
  syncUseClock(hn.db, clock);
  assert.deepEqual(hn.db.all("SELECT agent_id FROM terminal_last_use"), []);
});
