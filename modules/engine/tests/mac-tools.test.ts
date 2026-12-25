// git, make, clang and Apple's python in a real turn on a Mac, with the developer folder this Mac has chosen and the wall every engine gets.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { accessHere } from "../session.ts";
import { sandboxWrap, workFolder } from "../sandbox.ts";

const onMac = process.platform === "darwin";
const hasTools = onMac && spawnSync("/usr/bin/xcode-select", ["-p"]).status === 0;
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-engine-tools-")));
after(() => fs.rmSync(root, { recursive: true, force: true }));

function turn(script: string) {
  const data = path.join(root, "data");
  const home = path.join(root, "home");
  for (const d of [data, home]) fs.mkdirSync(d, { recursive: true });
  const cwd = workFolder(data, "usr_dana", "thr_1", "agt_1");
  const access = accessHere(data, cwd, { where: "own", folders: [] }, { home, platform: "darwin", sshAuthSock: undefined });
  const plan = { sandbox: { kind: "seatbelt" as const, proxyPort: 9 }, dataDir: data, egressHosts: [] };
  const argv = sandboxWrap(plan, { access })(["/bin/sh", "-c", script], { env: {}, cwd });
  return { argv, cwd, access };
}

test("the tools keep their list of programs in the turn's own temporary folder", () => {
  const { argv } = turn("true");
  const tmp = argv.find((a) => a.startsWith("TMPDIR="))!.slice("TMPDIR=".length);
  assert.ok(argv.includes(`xcrun_db=${path.join(tmp, "xcrun_db")}`));
});

test("git, make, clang and python start and work, and say nothing about a temporary folder", { skip: hasTools ? false : "needs a Mac with developer tools" }, () => {
  const { argv, cwd, access } = turn(
    `set -e; git --version; make --version; /usr/bin/python3 -c 'print("PY")'; printf 'int main(){return 0;}' > a.c; clang a.c -o a; ./a; git init -q r; cd r; git -c user.name=t -c user.email=t@t commit -q --allow-empty -m x; git log --oneline; echo FINE`,
  );
  const r = spawnSync(argv[0]!, argv.slice(1), { cwd, encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /git version[\s\S]*GNU Make[\s\S]*PY[\s\S]*FINE/);
  assert.doesNotMatch(r.stderr, /confstr|license|sandbox blocked/i);
  assert.ok((access.tools ?? []).length > 0);
});
