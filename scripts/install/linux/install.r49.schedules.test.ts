// rc.49, lane server, items 3 and 6: the daily backup exists and is on, the daily update check is on by default (a Mac whose installer found an older updater had left it off for good), and `vyre-server`
// speaks to the Docker this server lives in, not the one in use when the command was typed. Fixtures: install.round8-kit.test.ts. The commands that change the machine (systemctl, launchctl, id) are fakes
// that record what they were asked; the functions are sourced and called directly.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MAC_ENV, SAME, SERVER, mkSpace, read, sh, tmp, world } from "./install.round8-kit.test.ts";

function fakes(dir: string): Record<string, string> {
  const env = world(dir, SAME);
  const bin = path.join(dir, "fakebin");
  const log = path.join(dir, "ctl.log");
  // id -u answers 0 (Linux) or 501 (Mac), whatever user the test runs as
  fs.writeFileSync(
    path.join(bin, "id"),
    `#!/bin/sh\n[ "$1" = -u ] && { [ -n "$FAKE_UID" ] && echo "$FAKE_UID" || echo 0; exit 0; }\nexec /usr/bin/id "$@"\n`,
    { mode: 0o755 },
  );
  // enabled / loaded state lives in files, so a second call sees what the first did
  fs.writeFileSync(
    path.join(bin, "systemctl"),
    `#!/bin/sh\necho "systemctl $*" >>"${log}"\ncase "$1" in\n  is-enabled) [ -e "${dir}/enabled-$2" ] ;;\n  enable) : >"${dir}/enabled-$3" ;;\nesac\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(bin, "launchctl"),
    `#!/bin/sh\necho "launchctl $*" >>"${log}"\ncase "$1" in\n  print) [ -e "${dir}/loaded-\${2##*/}" ] ;;\n  bootstrap) b=\${3##*/}; : >"${dir}/loaded-\${b%.plist}" ;;\n  bootout) rm -f "${dir}/loaded-\${2##*/}" ;;\nesac\n`,
    { mode: 0o755 },
  );
  return {
    ...env,
    VYRE_TEST_SCHEDULES: "1",
    VYRE_SYSTEMD_DIR: path.join(dir, "units"),
    VYRE_LAUNCHD_DIR: path.join(dir, "agents"),
    VYRE_BIN_DIR: path.join(dir, "bin"),
    HOME: dir,
  };
}

test("on Linux the daily backup timer is written and enabled, the update timer is enabled when it was off, and a second run changes nothing", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "T");
    const env = fakes(dir);
    fs.mkdirSync(path.join(dir, "units"));
    fs.writeFileSync(path.join(dir, "units", "vyre-server-update.timer"), "[Timer]\n");
    const a = sh(SERVER, `ensure_schedules`, env);
    assert.equal(a.status, 0, a.stderr);
    const svc = read(path.join(dir, "units", "vyre-server-backup.service"));
    assert.match(
      svc,
      new RegExp(
        `ExecStart=${path.join(dir, "bin", "vyre-server").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} backup --scheduled`,
      ),
    );
    assert.match(read(path.join(dir, "units", "vyre-server-backup.timer")), /OnCalendar=\*-\*-\* 03:00:00/);
    const log = read(path.join(dir, "ctl.log"));
    assert.match(log, /^systemctl daemon-reload$/m);
    assert.match(log, /^systemctl enable --now vyre-server-backup\.timer$/m);
    assert.match(log, /^systemctl enable --now vyre-server-update\.timer$/m, "the update check was off: on now");
    fs.rmSync(path.join(dir, "ctl.log"));
    assert.equal(sh(SERVER, `ensure_schedules`, env).status, 0);
    assert.doesNotMatch(
      read(path.join(dir, "ctl.log")),
      /daemon-reload|enable --now/,
      "nothing to change the second time",
    );
    // a person who turned the update check off keeps it off
    fs.rmSync(path.join(dir, "enabled-vyre-server-update.timer"));
    fs.writeFileSync(path.join(dir, "auto-update-off"), "");
    fs.rmSync(path.join(dir, "ctl.log"));
    sh(SERVER, `ensure_schedules`, env);
    assert.doesNotMatch(read(path.join(dir, "ctl.log")), /vyre-server-update\.timer/, "the opt-out file is honoured");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a person who is not root changes nothing on Linux, and a test run never touches the machine's schedules", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "T");
    const env = fakes(dir);
    assert.equal(sh(SERVER, `ensure_schedules`, { ...env, FAKE_UID: "1000" }).status, 0);
    assert.equal(read(path.join(dir, "ctl.log")), "");
    const { VYRE_TEST_SCHEDULES: _x, ...off } = env;
    assert.equal(sh(SERVER, `ensure_schedules`, off).status, 0);
    assert.equal(read(path.join(dir, "ctl.log")), "");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("on a Mac both launchd agents are written and loaded, an update agent that was switched off is switched on, and the opt-out file keeps it off", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "M");
    const env = { ...fakes(dir), ...MAC_ENV, FAKE_UID: "501" };
    const a = sh(SERVER, `ensure_schedules`, env);
    assert.equal(a.status, 0, a.stderr);
    const upd = read(path.join(dir, "agents", "ai.vyre.server-update.plist"));
    const bak = read(path.join(dir, "agents", "ai.vyre.server-backup.plist"));
    assert.match(upd, /<string>update<\/string>\s*<string>--yes<\/string>/);
    assert.match(upd, /<key>Hour<\/key><integer>4<\/integer>/);
    assert.match(bak, /<string>backup<\/string>\s*<string>--scheduled<\/string>/);
    assert.match(bak, /<key>Hour<\/key><integer>3<\/integer>/);
    const log = read(path.join(dir, "ctl.log"));
    for (const l of ["ai.vyre.server-update", "ai.vyre.server-backup"]) {
      assert.match(
        log,
        new RegExp(`^launchctl enable gui/501/${l}$`, "m"),
        `${l} enabled (an agent the installer disabled is switched on)`,
      );
      assert.match(log, new RegExp(`^launchctl bootstrap gui/501 .*${l}\\.plist$`, "m"), `${l} loaded`);
    }
    fs.rmSync(path.join(dir, "ctl.log"));
    assert.equal(sh(SERVER, `ensure_schedules`, env).status, 0);
    assert.doesNotMatch(
      read(path.join(dir, "ctl.log")),
      /bootstrap|enable|bootout/,
      "loaded and unchanged: left alone",
    );
    // the opt-out
    fs.rmSync(path.join(dir, "loaded-ai.vyre.server-update"));
    fs.writeFileSync(path.join(dir, "auto-update-off"), "");
    fs.rmSync(path.join(dir, "ctl.log"));
    sh(SERVER, `ensure_schedules`, env);
    assert.doesNotMatch(read(path.join(dir, "ctl.log")), /server-update/, "kept off");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** A docker whose engine is the context in use: `colima` holds this install's containers, `default` holds none. */
function dockerContexts(dir: string): void {
  fs.writeFileSync(
    path.join(dir, "fakebin", "docker"),
    `#!/bin/sh\nctx="\${DOCKER_CONTEXT:-default}"\nif [ "$1" = --context ]; then ctx=$2; shift 2; fi\necho "docker[$ctx] $*" >>"${dir}/docker.log"\ncase "$1" in\n  context) case "$2" in ls) printf 'default\\ncolima\\n' ;; inspect) [ "$3" = colima ] || [ "$3" = default ] ;; esac ;;\n  ps) [ "$ctx" != colima ] || echo abc123 ;;\n  info) echo ok ;;\nesac\nexit 0\n`,
    { mode: 0o755 },
  );
}

test("a command run from the wrong Docker finds the one this server is in, uses it, and remembers it", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "C");
    const env = { ...world(dir, SAME), ...MAC_ENV };
    dockerContexts(dir);
    const first = sh(SERVER, `select_docker_context; echo "ctx=\${DOCKER_CONTEXT:-}"; docker ps -aq`, env);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /^ctx=colima$/m);
    assert.match(first.stdout, /abc123/, "the next docker call went to the Docker of the server");
    assert.equal(read(path.join(dir, "state", "docker-context")).trim(), "colima");
    // a later run reads the record, without looking at every engine again
    fs.rmSync(path.join(dir, "docker.log"));
    const again = sh(SERVER, `select_docker_context; echo "ctx=\${DOCKER_CONTEXT:-}"`, env);
    assert.match(again.stdout, /^ctx=colima$/m);
    assert.doesNotMatch(read(path.join(dir, "docker.log")), /ps -aq/, "no search");
    // a context the person named for this run wins, and is recorded when none is
    fs.rmSync(path.join(dir, "state", "docker-context"));
    const named = sh(SERVER, `select_docker_context; echo "ctx=$DOCKER_CONTEXT"`, { ...env, DOCKER_CONTEXT: "colima" });
    assert.match(named.stdout, /ctx=colima/);
    assert.equal(read(path.join(dir, "state", "docker-context")).trim(), "colima");
    // Linux has one engine: nothing is looked for
    fs.rmSync(path.join(dir, "state", "docker-context"));
    const linux = sh(SERVER, `select_docker_context; echo "ctx=\${DOCKER_CONTEXT:-none}"`, {
      ...env,
      VYRE_TEST_OS: "Linux",
    });
    assert.match(linux.stdout, /ctx=none/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
