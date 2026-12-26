// The package try cleans up after itself, however it ends, and keeps out of the addresses other tests use. Docker is a small script here that writes down what it is asked.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serverTarball } from "./pack.ts";

/** A try with two empty packages. `hang` is the Docker command that never answers. */
function start(t: TestContext, hang = "nothing") {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "try-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dirs = ["bin", "tmp", "vyre-server", "packages"].map((d) => path.join(home, d));
  for (const d of dirs) fs.mkdirSync(d);
  const [bin, tmp, server, packages] = dirs as [string, string, string, string];
  fs.writeFileSync(path.join(server, "VERSION"), "2.0.0-test\n");
  fs.writeFileSync(path.join(server, "images.lock"), "");
  execFileSync("tar", ["-czf", path.join(packages, serverTarball("2.0.0-test")), "-C", home, "vyre-server"]);
  const log = path.join(home, "asked");
  fs.writeFileSync(log, "");
  fs.writeFileSync(
    path.join(bin, "docker"),
    `#!/bin/sh\necho "$*" >> "${log}"\ncase "$*" in *" ${hang} "*) echo hanging >> "${log}"; exec tail -f /dev/null;; esac\n`,
    { mode: 0o755 },
  );
  const child = spawn(
    process.execPath,
    [path.join(import.meta.dirname, "try.ts"), "--new", packages, "--old", packages],
    {
      env: { ...process.env, PATH: `${bin}:${process.env["PATH"]}`, TMPDIR: tmp },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  t.after(() => child.kill("SIGKILL"));
  child.stdout.resume();
  child.stderr.resume();
  const asked = (): string => fs.readFileSync(log, "utf8");
  const hanging = async (): Promise<void> => {
    while (!asked().includes("hanging")) await new Promise((next) => setImmediate(next)); // the runner ends a wait that never ends
  };
  return { child, asked, hanging, left: () => fs.readdirSync(tmp).filter((f) => f.startsWith("vyre-try-")) };
}

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const)
  test(`stopped halfway with ${signal}, it still takes its server down and leaves no folder`, async (t) => {
    const s = start(t, "pull");
    await s.hanging();
    s.child.kill(signal);
    const [code] = await once(s.child, "exit");
    assert.notEqual(code, 0);
    assert.notEqual(code, null, "it ended itself, the signal did not");
    assert.match(s.asked(), / down -v /);
    assert.deepEqual(s.left(), []);
  });

test("when nobody listens any more, as after a lost connection, it still cleans up", async (t) => {
  const s = start(t);
  s.child.stdout.destroy();
  s.child.stderr.destroy();
  await once(s.child, "exit");
  assert.match(s.asked(), / down -v /);
  assert.deepEqual(s.left(), []);
});

test("its network is outside the three ranges the sandbox tests use, and goes when a step fails", async (t) => {
  const s = start(t);
  await once(s.child, "exit"); // the pretend network has no address on this machine, so the stand-in can not listen there
  const made = /network create --subnet (\S+)/.exec(s.asked())?.[1] ?? "";
  assert.match(made, /^192\.88\.99\.\d+\/29$/);
  assert.match(s.asked(), /network rm vyre-try-/);
});
