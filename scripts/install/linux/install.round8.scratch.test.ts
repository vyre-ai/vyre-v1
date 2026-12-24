// The engine's scratch folder on a Mac (Larkin, 1 Dec 2026): the data folder is the Mac's own folder shared into Docker's virtual machine, whose file system refuses chmod of a unix socket, so every agent
// turn failed with engine.mcp_unavailable. The installer's server command puts scratch on a named volume inside the VM (compose.scratch.yml), gives it to the server's user from the VM before the server
// starts on it, and doctor says when it is still on the shared folder. Fixtures: install.round8-kit.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SERVER, tmp, SAME, sh, world, MAC_ENV, mkSpace, releases, macDoctor } from "./install.round8-kit.test.ts";

const IMAGE = /ghcr\.io\/vyre-ai\/vyred@sha256:1{64}/;

test("on a Mac compose.scratch.yml puts scratch on a volume inside the VM, is rewritten only when it changes, and a Linux server has no such file", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "S");
    releases(dir);
    const env = { ...world(dir, SAME), ...MAC_ENV };
    const f = path.join(dir, "compose.scratch.yml");
    const r = sh(SERVER, `DATA_DIR="${dir}/data"; ensure_scratch_compose`, env);
    assert.equal(r.status, 0, r.stderr);
    const txt = fs.readFileSync(f, "utf8");
    assert.match(
      txt,
      /^volumes:\n {2}vyre-scratch:\n {4}name: vyre-scratch$/m,
      "a volume of the VM, named, not a folder of the Mac",
    );
    assert.match(txt, /^ {6}- vyre-scratch:\/data\/scratch$/m, "mounted over the data folder's scratch");
    assert.doesNotMatch(txt, /device:|type: none/, "no bind to the Mac's folder");
    const t0 = fs.statSync(f).mtimeMs;
    assert.equal(sh(SERVER, `DATA_DIR="${dir}/data"; ensure_scratch_compose`, env).status, 0);
    assert.equal(fs.statSync(f).mtimeMs, t0, "unchanged, so not rewritten");
    // a Linux server: its data folder is a local disk; a file left from a Mac-style install is removed and no -f is passed
    const lin = { ...world(dir, SAME), VYRE_TEST_OS: "Linux" };
    assert.equal(sh(SERVER, `DATA_DIR="${dir}/data"; ensure_scratch_compose`, lin).status, 1);
    assert.ok(!fs.existsSync(f));
    const calls = sh(SERVER, `DATA_DIR="${dir}/data"; docker(){ printf '%s\\n' "$*"; }; dc config`, lin);
    assert.doesNotMatch(calls.stdout, /compose\.scratch\.yml/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("on a Mac `up` gives the volume to the server's user from the VM first (a one-shot root container of the server's own image), then starts compose with the scratch file after the backups file", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "U");
    releases(dir);
    const env = { ...world(dir, SAME), ...MAC_ENV };
    const r = sh(
      SERVER,
      `DATA_DIR="${dir}/data"; docker(){ printf '%s\\n' "docker $*" >>"${dir}/order.log"; return 0; }; dc up -d --wait`,
      env,
    );
    assert.equal(r.status, 0, r.stderr);
    const log = fs.readFileSync(path.join(dir, "order.log"), "utf8").trim().split("\n");
    const own = log.findIndex((l) => l.includes("vyre-scratch:/scratch"));
    const up = log.findIndex((l) => l.startsWith("docker compose") && / up -d --wait/.test(l));
    assert.ok(own >= 0 && up > own, `the volume is given away before the server starts on it:\n${log.join("\n")}`);
    assert.match(log[own]!, /^docker run --rm --network none --user 0 -v vyre-scratch:\/scratch --entrypoint sh /);
    assert.match(log[own]!, IMAGE);
    assert.match(log[own]!, /chown 1000:1000 \/scratch && chmod 700 \/scratch/);
    assert.match(
      log[up]!,
      /-f \S+\/compose\.override\.yml -f \S+\/compose\.backups\.yml -f \S+\/compose\.scratch\.yml up -d --wait/,
    );
    // every other compose call carries the file but does not run the container
    fs.rmSync(path.join(dir, "order.log"));
    sh(
      SERVER,
      `DATA_DIR="${dir}/data"; docker(){ printf '%s\\n' "docker $*" >>"${dir}/order.log"; return 0; }; dc ps`,
      env,
    );
    const ps = fs.readFileSync(path.join(dir, "order.log"), "utf8");
    assert.match(ps, /compose\.scratch\.yml ps/);
    assert.doesNotMatch(ps, /vyre-scratch:\/scratch/);
    // a Linux server never does it
    fs.rmSync(path.join(dir, "order.log"));
    sh(
      SERVER,
      `DATA_DIR="${dir}/data"; docker(){ printf '%s\\n' "docker $*" >>"${dir}/order.log"; return 0; }; dc up -d`,
      { ...world(dir, SAME), VYRE_TEST_OS: "Linux" },
    );
    assert.doesNotMatch(fs.readFileSync(path.join(dir, "order.log"), "utf8"), /vyre-scratch/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("when the volume cannot be given away the server still starts, saying so once with the command to run; when the file cannot be written the server starts without it, saying so", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "F");
    releases(dir);
    const env = { ...world(dir, SAME), ...MAC_ENV };
    const noOwn = sh(
      SERVER,
      `DATA_DIR="${dir}/data"; docker(){ case "$1" in run) return 1 ;; esac; echo "docker $*"; return 0; }; dc up -d; dc up -d`,
      env,
    );
    assert.equal(noOwn.status, 0, noOwn.stdout + noOwn.stderr);
    assert.match(noOwn.stdout, /docker compose .* up -d/);
    assert.equal(
      (noOwn.stderr.match(/could not give the scratch volume to the server user/g) ?? []).length,
      1,
      "said once",
    );
    assert.match(noOwn.stderr, /chown 1000:1000 \/scratch && chmod 700 \/scratch/);
    // the file cannot be written (a folder sits where it is first written): no -f for it, one line saying why
    fs.rmSync(path.join(dir, "compose.scratch.yml"), { force: true });
    fs.mkdirSync(path.join(dir, "compose.scratch.yml.new"));
    const noFile = sh(
      SERVER,
      `DATA_DIR="${dir}/data"; docker(){ echo "docker $*"; return 0; }; dc config; dc config`,
      env,
    );
    assert.equal(noFile.status, 0, noFile.stderr);
    assert.doesNotMatch(noFile.stdout, /compose\.scratch\.yml/);
    assert.equal((noFile.stderr.match(/could not write .*compose\.scratch\.yml/g) ?? []).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("doctor on a Mac: scratch on a volume inside the VM is ok, scratch left on the shared folder is a warning that names the symptom and the fix", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "D");
    releases(dir);
    const ok = macDoctor(dir, { filevault: "Yes" });
    assert.match(
      ok.stdout,
      /^ok {3}host\.scratch +Scratch \(the engine's sockets and homes\) is on a volume inside Docker's virtual machine/m,
      ok.stdout,
    );
    // the file cannot be made, so scratch stays where the data is
    fs.rmSync(path.join(dir, "compose.scratch.yml"), { force: true });
    fs.mkdirSync(path.join(dir, "compose.scratch.yml.new"));
    const bad = macDoctor(dir, { filevault: "Yes" });
    assert.match(
      bad.stdout,
      /^warn host\.scratch +Scratch is on the Mac folder shared into Docker's virtual machine.*engine\.mcp_unavailable/m,
      bad.stdout,
    );
    assert.match(bad.stdout, /Fix: vyre-server restart/);
    // a Linux server says nothing about it
    const lin = sh(SERVER, `DATA_DIR="${dir}/data"; cmd_doctor`, {
      ...world(dir, { running: true }),
      VYRE_TEST_HEALTH_URL: `file://${dir}/healthy`,
    });
    assert.doesNotMatch(lin.stdout, /host\.scratch/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
