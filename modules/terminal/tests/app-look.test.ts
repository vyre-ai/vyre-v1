// The look itself, run for real on this machine with programs made for the test: it finds an app and a command by the name a person says, and a strange name runs nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { lookAtApp } from "../app-look.ts";
import type { Machine } from "../device-files.ts";

/** Runs it as a computer does for a clean command: no start-up file, and a home that is not there (host/src/seams/terminal-host.ts). */
function machine(home: string): Machine {
  return {
    home,
    run: (a) =>
      new Promise((ok) => {
        const c = spawn("/bin/bash", ["--noprofile", "--norc", "-p", "-c", a.command], { cwd: a.cwd, env: { PATH: "/usr/bin:/bin", ...a.env, HOME: "/nonexistent" } });
        c.stdout.on("data", (d: Buffer) => a.onData(d.toString()));
        c.on("close", (exitCode) => ok({ exitCode }));
      }),
  };
}

test("an app and a command are found by name, and a strange name is only a name", { skip: process.platform !== "linux" && "the test app is a Linux one" }, async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "vyre-look-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(path.join(home, ".local/share/applications"), { recursive: true });
  mkdirSync(path.join(home, ".local/bin"), { recursive: true });
  writeFileSync(path.join(home, ".local/share/applications/zeta.desktop"), "[Desktop Entry]\nName=Zeta Paint\nExec=zeta %F\nMimeType=image/zeta;x-scheme-handler/zeta;\n");
  writeFileSync(path.join(home, ".local/bin/zeta-cli"), "#!/bin/sh\n");
  chmodSync(path.join(home, ".local/bin/zeta-cli"), 0o755);
  const m = machine(home);
  const look = (name: string): Promise<string> => lookAtApp(m, name, AbortSignal.timeout(20_000));

  const app = await look("zeta paint");
  assert.match(app, /^app: Zeta Paint$/m);
  assert.match(app, /^starts with: zeta %F$/m);
  assert.match(app, /^opens or saves: image\/zeta$/m);
  assert.match(app, /^links: zeta:$/m);
  assert.match(await look("zeta-cli"), /^commands: .*\/\.local\/bin\/zeta-cli/m);
  assert.match(await look(""), /Zeta Paint/);
  assert.equal(await look("no such thing 123"), "Nothing by that name is on this computer.");

  const mark = path.join(home, "ran");
  await look(`x"; touch ${mark}; $(touch ${mark}) '`);
  await look(`$(touch ${mark})`);
  assert.equal(existsSync(mark), false);
});
