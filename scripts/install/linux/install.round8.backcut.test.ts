// The power goes at any step while the server goes back to the release before: by hand, and while it recovers from an earlier cut. After the restart the old process number belongs to another program, and the
// release that starts may be 1.0.1, which does not know that (its lock has no lock_before_restart). It must start, on one version, the one that was asked for. Fixtures: install.round8-kit.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SERVER, read, tmp, SAME, sh, world, releases } from "./install.round8-kit.test.ts";
import type { Out } from "./install.round8-kit.test.ts";

const image = (v: string): string => (v === "1.0.0" ? "1" : "2").repeat(64);
const STUBS = "dc(){ :; }; docker(){ :; }; up_stack(){ :; }; wait_healthy(){ :; }; ensure_userns(){ :; }; ensure_userns_vm(){ :; }; ensure_schedules(){ :; }; ensure_metadata_block(){ :; }; space_serves_domain(){ return 1; }; trap cleanup EXIT;";

/** 1.1.0 runs; 1.0.0 is the release before it, with the lock as 1.0.1 has it. */
function install(): { dir: string; run: (body: string, o?: { cut?: number; boot?: string }) => Out; current: () => string } {
  const dir = tmp();
  const now = read(SERVER);
  const old = now.replace(/^ *! lock_before_restart "\$owner" \|\| drop_lock\n/m, "").replace(/^.*NOBODY.*owner=.*\n/m, "");
  assert.notEqual(old, now, "the fixture found the newer lock to take out");
  releases(dir, { old, new: now });
  fs.rmSync(path.join(dir, "current"));
  fs.symlinkSync("releases/1.1.0", path.join(dir, "current"));
  fs.mkdirSync(path.join(dir, "state"), { recursive: true });
  const env = world(dir, { running: true, ...SAME });
  fs.writeFileSync(path.join(dir, "compose.env"), `VYRE_IMAGE=ghcr.io/vyre-ai/vyred@sha256:${image("1.1.0")}\n`);
  fs.writeFileSync(path.join(dir, "previous"), "releases/1.0.0\n");
  const current = (): string => read(path.join(dir, "current/VERSION")).trim();
  const run = (body: string, o: { cut?: number; boot?: string } = {}): Out => {
    // `cut`: everything stops right before the program's n-th step on the disk
    const steps = path.join(dir, "steps");
    fs.writeFileSync(steps, "");
    const cut = o.cut === undefined ? "" : ["cp", "mv", "ln", "rm", "sync"].map((c) => `${c}(){ echo x >>"${steps}"; [ "$(wc -l <"${steps}")" -lt ${o.cut} ] || { kill -9 $$; exit 9; }; command ${c} "$@"; };`).join(" ");
    const boot = path.join(dir, "boot-id");
    fs.writeFileSync(boot, `${o.boot ?? "first"}\n`);
    return sh(path.join(dir, "current/bin/vyre-server"), `DATA_DIR="${dir}/data"; ${STUBS} ${cut} ${body}`, { ...env, VYRE_TEST_BOOT_ID_FILE: boot });
  };
  return { dir, run, current };
}

/** After a restart the numbers in the lock belong to somebody else's program, which runs. */
function numbersInUseAgain(dir: string): void {
  for (const f of ["pid", "child"].map((n) => path.join(dir, "state/update.lock", n)))
    if (Number(read(f)) > 0 && Number(read(f)) <= 4194304) fs.writeFileSync(f, `${process.pid}\n`);
  const boot = path.join(dir, "state/update.boot");
  if (fs.existsSync(boot)) fs.writeFileSync(boot, read(boot).replace(/^\d+/, String(process.pid)));
}

function everyCut(what: string, body: string, before: (dir: string) => void): void {
  let n = 0;
  for (;;) {
    const w = install();
    try {
      before(w.dir);
      n++;
      const cut = w.run(body, { cut: n });
      if (cut.status === 0) break;
      assert.equal(cut.status, null, `${what}, cut ${n}: ${cut.stderr}`);
      const noted = fs.existsSync(path.join(w.dir, "state/update.pending")) || w.current() === "1.0.0";
      numbersInUseAgain(w.dir);
      const up = w.run("cmd_start", { boot: "second" });
      assert.equal(up.status, 0, `${what}, cut ${n}: the server starts: ${up.stderr}`);
      assert.equal(w.current(), noted ? "1.0.0" : "1.1.0", `${what}, cut ${n}: the version asked for`);
      assert.ok(read(path.join(w.dir, "compose.env")).includes(image(w.current())), `${what}, cut ${n}: the program and the image are of one version`);
      numbersInUseAgain(w.dir);
      const again = w.run("cmd_rollback", { boot: "third" });
      if (w.current() !== "1.0.0") assert.fail(`${what}, cut ${n}: asked again to go back, it went to ${w.current()}: ${again.stdout}${again.stderr}`);
    } finally {
      fs.rmSync(w.dir, { recursive: true, force: true });
    }
  }
  assert.ok(n > 5, `${what}: ${n} steps were cut`);
}

test("the power goes at any step while a person goes back: after the restart it runs on one version, and asking again never brings the new version back", () => {
  everyCut("by hand", "cmd_rollback", () => {});
});

test("the power goes a second time, at any step while the server recovers from the first: it still starts, on the release before", () => {
  everyCut("recovery", "cmd_start", (dir) => {
    fs.writeFileSync(path.join(dir, "state/update.pending"), "releases/1.0.0\n");
    fs.mkdirSync(path.join(dir, "state/update.lock"));
    fs.writeFileSync(path.join(dir, "state/update.lock/pid"), `${process.pid}\n`);
    fs.writeFileSync(path.join(dir, "state/update.boot"), `${process.pid} the-one-before\n`);
  });
});

test("going back and forth by hand still works, and an earlier release without its images is refused with nothing changed", () => {
  const w = install();
  try {
    assert.equal(w.run("cmd_rollback").status, 0);
    assert.equal(w.current(), "1.0.0");
    assert.equal(w.run("cmd_rollback").status, 0);
    assert.equal(w.current(), "1.1.0");
    fs.writeFileSync(path.join(w.dir, "releases/1.0.0/images.lock"), "");
    const no = w.run("cmd_rollback");
    assert.match(no.stderr, /image of 1\.0\.0 could not be set.*nothing was changed/);
    assert.equal(w.current(), "1.1.0");
    assert.equal(w.run("cmd_start").status, 0);
    assert.equal(w.current(), "1.1.0", "no note is left behind that goes back at the next start");
  } finally {
    fs.rmSync(w.dir, { recursive: true, force: true });
  }
});
