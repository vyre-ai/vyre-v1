import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { endChild } from "../host/src/daemon/end-child.ts";

const timers = (): number => process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
const forever = (): ReturnType<typeof spawn> => spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });

test("a child that is ended leaves no timer behind, so the server that ended it can exit at once", async () => {
  const child = forever();
  child.unref();
  const before = timers();
  await endChild(child, 60_000);
  assert.equal(child.signalCode ?? child.exitCode, "SIGTERM");
  assert.equal(timers(), before);
});

test("a child that already ended by a signal is not waited for", async () => {
  const child = forever();
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGKILL");
  await gone;
  let waited = false;
  const turn = new Promise<void>((r) => setImmediate(() => { waited = true; r(); }));
  await endChild(child, 60_000);
  assert.equal(waited, false);
  await turn;
});
