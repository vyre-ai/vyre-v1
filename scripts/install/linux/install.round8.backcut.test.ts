// The power goes at any step while the server goes back to the release before: by hand, and while it recovers from an earlier cut. After the restart the old process number belongs to another program, and the
// release that starts may be 1.0.1, which does not know that (its lock has no lock_before_restart). It must start, on one version, the one that was asked for. Fixtures: install.round8-kit.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { install, everyCut } from "./install.round8.backcut-kit.test.ts";

test("the power goes at any step while a person goes back: after the restart it runs on one version, and asking again never brings the new version back", () => {
  everyCut("by hand", "cmd_rollback", () => {});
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
