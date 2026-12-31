// Ticket 774: the safety copy before an update leaves out the copy an earlier format upgrade made (as big as the data itself), and a restore carries that copy across instead of deleting it.
// Fixtures: install.round8-kit.test.ts (a fake docker that runs the real node with /data mapped to the Space folder).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { SAME, SERVER, mkSpace, read, sh, tmp, valueIn, world } from "./install.round8-kit.test.ts";

const COPY = "pre-upgrade-format-1-to-2-20261226-101500";
function space(dir: string, marker: string): string {
  mkSpace(dir, marker);
  const s = path.join(dir, "data", "space");
  const put = (rel: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(s, rel)), { recursive: true });
    fs.writeFileSync(path.join(s, rel), text);
  };
  put(`backups/${COPY}/RESTORE.txt`, "how");
  fs.copyFileSync(path.join(s, "events.db"), path.join(s, "backups", COPY, "events.db"));
  // the same kind of name anywhere else, and another folder of the same place, are a person's own: they stay in every backup
  put(`files/backups/${COPY}/mine.txt`, "mine");
  put(`files/${COPY}/mine.txt`, "mine");
  put("backups/pre-upgrade-format-notes/mine.txt", "mine");
  return s;
}
const entries = (file: string): string[] => spawnSync("tar", ["-tzf", file], { encoding: "utf8" }).stdout.split("\n");
const backup = (dir: string, env: Record<string, string>): string => {
  const r = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; backup_data manual live; echo "$BACKUP_FILE"`, env);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return r.stdout.trim().split("\n").pop()!;
};
const restore = (dir: string, env: Record<string, string>, file: string, more = ""): ReturnType<typeof sh> =>
  sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; wait_healthy(){ :; }; ${more} cmd_restore "${file}" --yes`, env);

for (const [way, extra] of [
  ["streamed", {}],
  ["staged", { VYRE_BACKUP_STAGED: "1" }],
] as const)
  test(`a ${way} backup leaves out the upgrade copy and nothing else, and restoring it keeps the copy`, () => {
    const dir = tmp();
    try {
      const s = space(dir, "OLD");
      const env = { ...world(dir, SAME), ...extra };
      const file = backup(dir, env);
      const list = entries(file);
      assert.ok(!list.some((n) => n.startsWith(`space/backups/${COPY}`)), "the upgrade copy is left out");
      for (const want of [
        "space/events.db",
        `space/files/backups/${COPY}/mine.txt`,
        `space/files/${COPY}/mine.txt`,
        "space/backups/pre-upgrade-format-notes/mine.txt",
      ])
        assert.ok(list.includes(want), `${want} is in the backup`);
      fs.writeFileSync(path.join(s, "files", COPY, "mine.txt"), "changed since");
      const r = restore(dir, env, file);
      assert.equal(r.status, 0, r.stderr + r.stdout);
      assert.equal(read(path.join(s, "files", COPY, "mine.txt")), "mine", "the backup was put back");
      assert.equal(valueIn(path.join(s, "events.db")), "OLD");
      assert.equal(read(path.join(s, "backups", COPY, "RESTORE.txt")), "how", "the copy is still there");
      assert.equal(valueIn(path.join(s, "backups", COPY, "events.db")), "OLD");
      assert.ok(!fs.readdirSync(path.join(dir, "data")).some((n) => n.startsWith("space.replaced-")));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("a restore onto a damaged Space, and one that is undone, both keep the upgrade copy", () => {
  const dir = tmp();
  try {
    const s = space(dir, "K");
    const env = world(dir, SAME);
    const file = backup(dir, env);
    const undone = restore(dir, env, file, "wait_healthy(){ return 1; };");
    assert.notEqual(undone.status, 0);
    assert.match(undone.stderr, /is back/);
    assert.equal(read(path.join(s, "backups", COPY, "RESTORE.txt")), "how", "undone: the copy is where it was");
    fs.writeFileSync(path.join(s, "modules.db"), "SQLite format 3\0 broken".padEnd(4096, "x"));
    const r = restore(dir, env, file);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /damaged data it replaced is kept/);
    assert.equal(read(path.join(s, "backups", COPY, "RESTORE.txt")), "how", "damaged: the copy moved to the Space in use");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("packing uses pigz when it is there, and a copy it breaks off is never kept", () => {
  const dir = tmp();
  try {
    space(dir, "P");
    const env = world(dir, SAME);
    const pigz = path.join(dir, "fakebin", "pigz");
    fs.writeFileSync(pigz, `#!/bin/sh\necho "$*" >>"${dir}/pigz.log"\nexec gzip -c\n`, { mode: 0o755 });
    const file = backup(dir, env);
    assert.match(read(path.join(dir, "pigz.log")), /-c/);
    assert.ok(entries(file).includes("space/events.db"));
    // a packer that stops half way, saying so or not: the half file is never the backup. The slower staged way makes a whole one instead.
    for (const end of ["exit 1", "exit 0"]) {
      fs.writeFileSync(pigz, `#!/bin/sh\ngzip -c | head -c 300\n${end}\n`, { mode: 0o755 });
      const r = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; backup_data manual live; echo "$BACKUP_FILE"`, env);
      assert.equal(r.status, 0, r.stderr + r.stdout);
      assert.match(r.stdout, /staged copy instead/, `${end}: the half copy was noticed`);
      const whole = r.stdout.trim().split("\n").pop()!;
      assert.equal(spawnSync("gzip", ["-t", whole]).status, 0);
      assert.ok(entries(whole).includes("space/events.db"));
      assert.deepEqual(fs.readdirSync(path.join(dir, "backups")).filter((n) => n.endsWith(".part")), []);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const kept = (dir: string): string[] => fs.readdirSync(path.join(dir, "data")).filter((n) => n.startsWith("space.replaced-"));
test("a restore that cannot move the upgrade copy across keeps the data it replaced", () => {
  const dir = tmp(); try {
    space(dir, "A"); const env = world(dir, SAME); const file = backup(dir, env);
    const r = restore(dir, env, file, `mv(){ case "$1" in */backups/pre-upgrade-*) return 1;; esac; command mv "$@"; };`);
    assert.equal(r.status, 0, r.stderr + r.stdout); assert.match(r.stdout, /could not be moved over/);
    assert.equal(kept(dir).length, 1); assert.equal(read(path.join(dir, "data", kept(dir)[0]!, "backups", COPY, "RESTORE.txt")), "how");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
