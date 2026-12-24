// What the event-loop guards count: the server holding its own loop, not other work holding the processors.
import test from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { startGuard } from "./support/loop-guard-kit.ts";

const held = async (hold: () => void): Promise<number> => {
  const g = startGuard(100);
  await new Promise((r) => setTimeout(r, 50));
  hold();
  await new Promise((r) => setTimeout(r, 50));
  g.stop();
  return g.blocks.length;
};

test("a wait that uses no processor still counts as holding the loop", async () => {
  assert.equal(await held(() => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)), 1);
});

test("time spent ready to run while other processes have the processor does not count", { skip: process.platform !== "linux" }, async () => {
  const cpu = /Cpus_allowed_list:\s*(\d+)/.exec(execSync("cat /proc/self/status").toString())![1]!;
  // this thread and six busy loops share one processor from here on: 60 ms of its own work takes several times that on the clock
  execSync(`taskset -pc ${cpu} ${process.pid} && for i in 1 2 3 4 5 6; do taskset -c ${cpu} timeout 3 sh -c "while :; do :; done" & done`, { stdio: "ignore" });
  const own = (): void => {
    const from = process.threadCpuUsage();
    const used = (): number => process.threadCpuUsage(from).user + process.threadCpuUsage(from).system;
    while (used() < 60_000);
  };
  assert.equal(await held(own), 0);
});
