// A command a person said yes to, on their own computer (modules/terminal/yes-run.ts with the daemon's own way of running programs, and the plain shell used where tmux is not installed).
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTerminalHostSeam } from "../host/src/seams/terminal-host.ts";
import { createShellHost } from "../modules/terminal/impl.ts";
import { runApproved } from "../modules/terminal/yes-run.ts";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "yes-")));
fs.mkdirSync(path.join(home, "sub"));
after(() => fs.rmSync(home, { recursive: true, force: true }));
const seam = createTerminalHostSeam({ roles: ["device"], team: false, home, readAs: async () => null, computerOf: () => undefined });
const run = (command: string, env: Record<string, string> = {}, timeoutMs = 15_000) => runApproved(seam.exec, { command, env, timeoutMs }, home);

test("an approved command may print more than the daemon reads of anything else, and its end is kept", async () => {
  const r = await run("head -c 20000000 /dev/zero | tr '\\0' a; echo; echo END");
  assert.deepEqual([r.exitCode, r.late, r.output.endsWith("END")], [0, false, true]);
});

test("an approved command is waited for as long as it was allowed, and no longer", async () => {
  const waited: number[] = [];
  await runApproved(async (_argv, o) => (waited.push(o?.timeoutMs ?? 0), { code: 0, stdout: "", stderr: "" }), { command: "true", env: {}, timeoutMs: 120_000 }, home);
  assert.ok(waited[0]! > 120_000);
  // and the daemon's way of running it takes that time, not one of its own
  const cut = await seam.exec(["sh", "-c", "exec sleep 20"], { timeoutMs: 200 });
  assert.notEqual(cut.code, 0);
  assert.equal((await run("sleep 20", {}, 1000)).late, true);
});

test("an approved command is not waited for because a program it left running still holds its output", async () => {
  // in a session of its own, so the command's end does not take it along
  const stays = "perl -MPOSIX -e 'if (fork) { exit } POSIX::setsid(); sleep 12'";
  const from = performance.now();
  const r = await run(`${stays}; echo started`);
  assert.deepEqual([r.exitCode, r.output], [0, "started"]);
  assert.ok(performance.now() - from < 8_000, "answered while the program it left was still running");
});

test("a setting keeps its value whatever plain name it has, and a name that is not plain runs nothing", async () => {
  assert.equal((await run('echo "$k $v"', { k: "one", v: "two" })).output, "one two");
  const mark = path.join(home, "injected");
  await assert.rejects(run("true", { [`x) :;; esac; done; touch ${mark}; while false; do case a in b`]: "1" }), /not a name/);
  assert.equal(fs.existsSync(mark), false);
});

test("without tmux, an approved command runs in the folder its card named, not the one the session is in", async () => {
  const host = createShellHost({ run: seam.shell, home });
  await host.open({ terminalId: "t1", cwd: path.join(home, "sub") } as never);
  const where = async (cwd?: string) => (await host.run("t1", { command: "pwd", env: {}, clean: true, timeoutMs: 10_000, ...(cwd ? { cwd } : {}) })).output.trim();
  assert.equal(await where(), home);
  assert.equal(await where("~"), home);
  assert.equal(await where("sub"), path.join(home, "sub"));
  assert.equal(await where("~/sub"), path.join(home, "sub"));
});
