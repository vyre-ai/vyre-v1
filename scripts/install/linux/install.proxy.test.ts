// `vyre-server proxy trust` and the doctor refuse a trusted hop on a daemon port that others can reach: a trusted hop is believed about who is calling, so the port it comes in on must be loopback only.
// The script is sourced with VYRE_SOURCE_ONLY=1 and its functions called with a fake docker on PATH.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "vyre-server");

function rig(published: string, network = "bridge") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-proxy-test-"));
  fs.mkdirSync(path.join(dir, "bin"));
  fs.mkdirSync(path.join(dir, "data"));
  fs.writeFileSync(
    path.join(dir, "bin", "docker"),
    `#!/bin/sh\ncase "$1" in\n  ps) echo cid1 ;;\n  inspect) echo ${network} ;;\n  port) echo "${published}" ;;\n  *) exit 1 ;;\nesac\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(path.join(dir, "compose.env"), "VYRE_PORT=8420\n");
  const run = (body: string) =>
    spawnSync("sh", ["-c", `. "${SERVER}"\nDIR="${dir}"; DATA_DIR="${dir}/data"\n${body}`], {
      encoding: "utf8",
      timeout: 60_000,
      env: {
        PATH: `${path.join(dir, "bin")}:${process.env.PATH ?? ""}`,
        VYRE_SOURCE_ONLY: "1",
        VYRE_TEST_MODE: "1",
      },
    });
  const env = () => fs.readFileSync(path.join(dir, "compose.env"), "utf8");
  return { dir, run, env };
}

test("proxy trust is refused, with the reason, while the daemon port is published beyond loopback; nothing is written", () => {
  for (const [published, network] of [
    ["0.0.0.0:8420", "bridge"],
    ["[::]:8420", "bridge"],
    ["192.168.1.5:8420", "bridge"],
    ["127.0.0.1:8420", "host"],
  ] as const) {
    const r = rig(published, network);
    const out = r.run("cmd_proxy trust 172.18.0.1,cf");
    assert.notEqual(out.status, 0, `${published} ${network}`);
    assert.match(out.stderr, /Not set: .*(published on|host's network)/, out.stderr);
    assert.doesNotMatch(r.env(), /VYRE_TRUSTED_PROXIES/);
  }
});

test("proxy trust works when the port is on loopback only, and none is always allowed", () => {
  const r = rig("127.0.0.1:8420");
  const ok = r.run("cmd_proxy trust 172.18.0.1,cf");
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(r.env(), /^VYRE_TRUSTED_PROXIES=172\.18\.0\.1,cf$/m);
  const exposed = rig("0.0.0.0:8420");
  fs.appendFileSync(path.join(exposed.dir, "compose.env"), "VYRE_TRUSTED_PROXIES=172.18.0.1\n");
  const none = exposed.run("cmd_proxy trust none");
  assert.equal(none.status, 0, none.stderr);
  assert.doesNotMatch(exposed.env(), /VYRE_TRUSTED_PROXIES/);
});

test("doctor reports a trusted hop on an exposed daemon port as down, and says nothing when it is on loopback", () => {
  const bad = rig("0.0.0.0:8420");
  fs.appendFileSync(path.join(bad.dir, "compose.env"), "VYRE_TRUSTED_PROXIES=172.18.0.1\n");
  const out = bad.run("cmd_doctor --json");
  assert.match(out.stdout, /"host\.proxy_exposed","state":"down"/, out.stdout.slice(0, 400));
  const good = rig("127.0.0.1:8420");
  fs.appendFileSync(path.join(good.dir, "compose.env"), "VYRE_TRUSTED_PROXIES=172.18.0.1\n");
  assert.doesNotMatch(good.run("cmd_doctor --json").stdout, /proxy_exposed/);
  const none = rig("0.0.0.0:8420");
  assert.doesNotMatch(none.run("cmd_doctor --json").stdout, /proxy_exposed/, "no trusted hop, nothing to refuse");
});

test("proxy trust refuses a network wider than /8 (IPv4) or /16 (IPv6), and takes the ones at the floor", () => {
  for (const wide of ["0.0.0.0/0", "0.0.0.0/1", "128.0.0.0/1", "10.0.0.0/7", "::/0", "::/1", "2000::/15"]) {
    const r = rig("127.0.0.1:8420");
    const out = r.run(`cmd_proxy trust ${wide}`);
    assert.notEqual(out.status, 0, wide);
    assert.match(out.stderr, /would trust every address/, `${wide}: ${out.stderr}`);
    assert.doesNotMatch(r.env(), /VYRE_TRUSTED_PROXIES/, wide);
  }
  for (const ok of ["10.0.0.0/8", "fd00::/16"]) {
    const r = rig("127.0.0.1:8420");
    const out = r.run(`cmd_proxy trust ${ok}`);
    assert.equal(out.status, 0, `${ok}: ${out.stderr}`);
  }
});
