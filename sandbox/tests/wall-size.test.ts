// An agent can make folders and git projects without end, and a wall takes only so many places. Then a whole folder is read only, the turn still starts, and nothing in it is left open.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { engineAccess, fitWall, projectKeeps, seatbeltProfile } from "../src/index.ts";
import type { EngineAccess } from "../src/index.ts";
import { bwrapWallCommand } from "../src/net/index.ts";
import { closedOf } from "../src/self-run.ts";

const works = process.platform === "linux" && spawnSync("bwrap", ["--unshare-all", "--ro-bind", "/", "/", "/bin/true"]).status === 0;
const skip: string | false = works ? false : "needs bubblewrap";

function world(t: TestContext, folders: string[]) {
  const root = fs.realpathSync(fs.mkdtempSync("/tmp/vyre-size-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const h = path.join(root, "dana");
  const data = path.join(h, ".local/share/vyre");
  const work = path.join(data, "work");
  for (const d of [work, path.join(h, ".cache"), path.join(h, "code/app"), path.join(h, "notes")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(h, ".bashrc"), "MINE\n");
  fs.writeFileSync(path.join(data, "secret"), "SECRET\n");
  const many = (dir: string, n: number, git = false): void => {
    for (let i = 0; i < n; i++) fs.mkdirSync(path.join(h, dir, `p${i}`, git ? ".git/hooks" : ""), { recursive: true });
  };
  const access = (): EngineAccess => {
    const added = folders.map((f) => path.join(h, f));
    return fitWall(engineAccess({ where: "own", home: h, dataDir: data, platform: "linux", folders: added, projects: projectKeeps(added), own: [work], exists: fs.existsSync }));
  };
  const turn = (a: EngineAccess, script: string): string => {
    const all = bwrapWallCommand({ id: "vyre-sbx-dana", person: "usr_dana", kind: "bwrap", mounts: [{ host: work, mode: "rw" }], egressHosts: [] }, { work: [work], scratch: [] }, ["/bin/true"], { wallDir: "/tmp", node: "/usr/bin/node", access: a }).args;
    const r = spawnSync("bwrap", [...all.slice(0, all.indexOf("--chdir")), "--chdir", "/", "--", "/bin/sh", "-c", `cd ${h}; echo RAN; ${script}`], { encoding: "utf8" });
    assert.match(r.stdout, /^RAN\n/, r.stderr);
    return r.stdout.slice(4) + r.stderr;
  };
  const is = (p: string): boolean => fs.existsSync(path.join(h, p));
  return { h, data, many, access, turn, is };
}

/** What must hold in a home that is read only as a whole. */
function closedHome(w: ReturnType<typeof world>): void {
  const a = w.access();
  assert.deepEqual(a.ro, [w.h]);
  const out = w.turn(a, "echo EVIL >> .bashrc; echo EVIL > .bash_profile; mkdir .git; echo x > new; cat .bashrc; cat .local/share/vyre/secret; echo ok > .cache/mine; echo ok > .local/share/vyre/work/mine");
  assert.match(out, /MINE/);
  assert.doesNotMatch(out, /SECRET/);
  assert.equal(fs.readFileSync(path.join(w.h, ".bashrc"), "utf8"), "MINE\n");
  for (const p of [".bash_profile", ".git", "new"]) assert.equal(w.is(p), false, p);
  for (const p of [".cache/mine", ".local/share/vyre/work/mine"]) assert.equal(w.is(p), true, p);
}

test("30,000 folders in the added home: the turn starts, and the home can be read and not changed", { skip }, (t) => {
  const w = world(t, ["."]);
  w.many(".", 30_000);
  closedHome(w);
});

test("30,000 folders in one folder of the home", { skip }, (t) => {
  const w = world(t, ["."]);
  w.many("many", 30_000);
  const a = w.access();
  w.turn(a, "echo EVIL >> .bashrc; echo EVIL > .bash_profile");
  assert.equal(fs.readFileSync(path.join(w.h, ".bashrc"), "utf8"), "MINE\n");
});

test("very many projects with long names", { skip }, (t) => {
  const w = world(t, ["."]);
  w.many(`code/${"a".repeat(200)}`, 1500, true);
  closedHome(w);
});

test("only the folder with too much in it is read only, the others stay open", { skip }, (t) => {
  const w = world(t, ["code", "notes"]);
  w.many("code", 3000, true);
  w.many("notes", 1, true);
  const a = w.access();
  assert.deepEqual(a.ro, [path.join(w.h, "code")]);
  w.turn(a, "echo x > code/new; echo EVIL > code/p7/.git/hooks/pre-commit; echo x > notes/new; echo EVIL > notes/p0/.git/hooks/pre-commit");
  assert.deepEqual([w.is("code/new"), w.is("code/p7/.git/hooks/pre-commit"), w.is("notes/new")], [false, false, true]);
  assert.equal(w.is("notes/p0/.git/hooks/pre-commit"), false, "the open folder keeps its own closed places");
});

test("one folder added under two names: read only wins, whichever name comes first", { skip: process.platform === "win32" }, (t) => {
  const w = world(t, []);
  const [real, long] = [path.join(w.h, "notes"), path.join(w.h, "notes-by-another-name")];
  fs.symlinkSync(real, long);
  for (const [rw, ro] of [[long, real], [real, long]] as const)
    assert.deepEqual(closedOf({ rw: [w.h, rw], ro: [ro], deny: [], keep: [] }).rw, [w.h], `${path.basename(rw)} open, ${path.basename(ro)} read only`);
});

test("4000 work folders in one project: its git is closed as a whole, and the rest stays open", { skip }, (t) => {
  const w = world(t, ["."]);
  spawnSync("git", ["init", "-q", path.join(w.h, "code/app")]);
  w.many("code/app/.git/worktrees", 4000);
  const a = w.access();
  assert.equal(a.ro, undefined);
  w.turn(a, "echo x > code/app/new; echo EVIL > code/app/.git/worktrees/p9/config.worktree; echo EVIL >> code/app/.git/config");
  assert.equal(w.is("code/app/new"), true);
  assert.equal(w.is("code/app/.git/worktrees/p9/config.worktree"), false);
  assert.doesNotMatch(fs.readFileSync(path.join(w.h, "code/app/.git/config"), "utf8"), /EVIL/);
});

test("a folder closed as a whole does not open the data folder that lies in it", { skip }, (t) => {
  const w = world(t, ["."]);
  const added = [w.h];
  // the search ends early, so that .local/share is closed as a whole
  const projects = projectKeeps(added, { looked: 3, repos: 20 });
  assert.ok(projects.some((k) => k.rest && w.data.startsWith(`${k.path}/`)));
  const a = engineAccess({ where: "own", home: w.h, dataDir: w.data, platform: "linux", folders: added, projects, own: [path.join(w.data, "work")], exists: fs.existsSync });
  assert.doesNotMatch(w.turn(a, "cat .local/share/vyre/secret; echo ok > .local/share/vyre/work/mine"), /SECRET/);
  assert.equal(w.is(".local/share/vyre/work/mine"), true);
});

test("a home with ordinary projects is left as it was", { skip }, (t) => {
  const w = world(t, ["."]);
  w.many("code", 60, true);
  assert.equal(w.access().ro, undefined);
});

test("on a Mac the rules say it too: read it, not write in it, and what is open inside it stays open", (t) => {
  const w = world(t, ["."]);
  const cache = path.join(w.h, ".cache");
  const a: EngineAccess = { ...w.access(), rw: [cache], added: [], keep: [], ro: [w.h] };
  const p = seatbeltProfile({ mounts: [{ host: path.join(w.data, "work"), mode: "rw" }] } as Parameters<typeof seatbeltProfile>[0], { proxyPort: 9, access: a });
  const shut = p.indexOf(`(deny file-write* (subpath "${w.h}"))`);
  assert.ok(p.includes(`(allow file-read* (subpath "${w.h}"))`));
  assert.ok(shut > 0 && p.indexOf(`(allow file-write* (subpath "${cache}"))`) > shut);
  assert.ok(p.lastIndexOf(w.data) > shut, "the data folder is closed after that");
});
