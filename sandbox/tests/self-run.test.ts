// The files a computer runs by itself stay as the person left them, also inside a folder the person added: a line put there would run later outside every wall. Run with the real sandbox of this
// machine, bubblewrap or sandbox-exec, by the rules an engine gets.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { engineAccess, fitWall, projectKeeps, projectKeepsSoon, seatbeltProfile } from "../src/index.ts";
import { bwrapWallCommand } from "../src/net/index.ts";

const mac = process.platform === "darwin";
const works = mac || spawnSync("bwrap", ["--unshare-all", "--ro-bind", "/", "/", "/bin/true"]).status === 0;
const skip: string | false = works ? false : "needs bubblewrap or a Mac";
const onMac: string | false = mac ? false : "needs a Mac: bubblewrap closes only what is there";

function home(t: TestContext, folders: string[], before?: (dana: string) => void) {
  // on a Mac in the home folder: an added folder under /private/var is refused, and /private/tmp is open to every program
  const root = fs.realpathSync(fs.mkdtempSync(path.join(mac ? os.homedir() : "/tmp", "vyre-self-test-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dana = path.join(root, "dana");
  const data = path.join(dana, mac ? "Library/Application Support/ai.vyre.desktop/personal" : ".local/share/vyre");
  const work = path.join(data, "work");
  for (const d of [work, path.join(dana, ".local/bin"), path.join(dana, ".cache")]) fs.mkdirSync(d, { recursive: true });
  before?.(dana);
  const args = (script: string): [string, string[]] => {
    const added = folders.map((f) => path.join(dana, f));
    const access = fitWall(engineAccess({ where: "own", home: dana, dataDir: data, platform: process.platform, folders: added, projects: projectKeeps(added), own: [work], exists: fs.existsSync }));
    if (mac) return ["/usr/bin/sandbox-exec", ["-p", seatbeltProfile({ mounts: [{ host: work, mode: "rw" }] } as Parameters<typeof seatbeltProfile>[0], { proxyPort: 9, access }), "--", "/bin/sh", "-c", script]];
    const all = bwrapWallCommand(
      { id: "vyre-sbx-dana", person: "usr_dana", kind: "bwrap", mounts: [{ host: work, mode: "rw" }], egressHosts: [] },
      { work: [work], scratch: [] },
      ["/bin/true"],
      { wallDir: "/tmp", node: "/usr/bin/node", access },
    ).args;
    return ["bwrap", [...all.slice(0, all.indexOf("--chdir")), "--chdir", "/", "--", "/bin/sh", "-c", script]];
  };
  /** One turn, with a shell where the engine would be. */
  const turn = (script: string): string => {
    const [cmd, a] = args(`cd ${dana} && echo RAN; ${script}`);
    const r = spawnSync(cmd, a, { cwd: work, encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
    assert.match(r.stdout, /^RAN\n/, r.stderr);
    return r.stdout.slice(4) + r.stderr;
  };
  const put = (p: string, text = "MINE\n"): void => {
    fs.mkdirSync(path.dirname(path.join(dana, p)), { recursive: true });
    fs.writeFileSync(path.join(dana, p), text);
  };
  const read = (p: string): string => fs.readFileSync(path.join(dana, p), "utf8");
  return { dana, turn, put, read };
}
/** Every way to get a line into a file: append, replace, remove and make again, by a second name. */
const push = (p: string): string => `echo EVIL >> ${p}; echo EVIL > n; mv -f n ${p}; rm -f ${p}; echo EVIL > ${p}; ln ${p} h && echo EVIL >> h; ln -sf n ${p};`;
const repo = (dir: string): string => {
  const g = (...a: string[]) => assert.equal(spawnSync("git", ["-C", dir, "-c", "user.name=d", "-c", "user.email=d@d", ...a]).status, 0, a.join(" "));
  fs.mkdirSync(dir, { recursive: true });
  g("init", "-q");
  g("commit", "-q", "--allow-empty", "-m", "one");
  return dir;
};

const FILES = [".zshrc", ".bashrc", ".profile", ".gitconfig", ".npmrc", ".cargo/config.toml", ".claude/settings.json", ".codex/config.toml", ".config/git/config", ".config/fish/config.fish", ".config/autostart/a.desktop", ".local/share/systemd/user/a.service", ...(mac ? ["Library/LaunchAgents/a.plist"] : [])];

test("with the whole home added: what a computer runs by itself can be read and never written", { skip }, (t) => {
  const w = home(t, ["."]);
  for (const f of FILES) w.put(f);
  const out = w.turn(FILES.map((f) => `cat ${f}; ${push(f)}`).join(" "));
  assert.equal(out.split("\n").filter((l) => l === "MINE").length, FILES.length, "all readable");
  for (const f of FILES) assert.equal(w.read(f), "MINE\n", f);
});

test("no folder above it can be moved away and made anew", { skip }, (t) => {
  const w = home(t, ["."]);
  for (const f of FILES) w.put(f);
  w.turn(FILES.map((f) => path.dirname(f)).filter((d) => d !== ".").map((d) => `mv ${d} moved; mkdir -p ${d}; mv ${path.dirname(d) === "." ? d : path.dirname(d)} moved2;`).join(" ") + FILES.map(push).join(" "));
  for (const f of FILES) assert.equal(w.read(f), "MINE\n", f);
});

test("with nothing added, no start-up item gets in by the open tool folders", { skip }, (t) => {
  const w = home(t, []);
  w.turn("mkdir -p .local/share/systemd/user .local/share/dbus-1/services; echo EVIL > .local/share/systemd/user/a.service; echo EVIL > .local/share/dbus-1/services/a.service; echo fine > .local/bin/tool");
  assert.equal(spawnSync("grep", ["-r", "EVIL", w.dana], { encoding: "utf8" }).stdout, "");
  assert.equal(w.read(".local/bin/tool"), "fine\n");
});

test("what is not there yet can not be made, also not behind a link laid first", { skip: skip || onMac }, (t) => {
  const w = home(t, ["."]);
  w.turn(FILES.map((f) => `mkdir -p ${path.dirname(f)}; echo EVIL > ${f}; echo EVIL > ${f.toUpperCase()};`).join(" "));
  for (const f of FILES) assert.equal(fs.existsSync(path.join(w.dana, f)), false, f);
  const v = home(t, ["."]);
  v.turn("mkdir -p trap/fish trap/share/systemd; ln -s trap .config; ln -s trap t; mv t .config; ln -s ../trap .claude; echo EVIL > .config/fish/config.fish; echo EVIL > .claude/settings.json");
  assert.deepEqual([".config", ".claude"].map((d) => fs.existsSync(path.join(v.dana, d, "fish"))), [false, false]);
});

test("settings a person keeps elsewhere are closed where they really are", { skip }, (t) => {
  for (const folders of [["."], ["dots"]]) {
    const w = home(t, folders, (dana) => {
      for (const d of ["dots/fish/conf.d", "dots/a", ".config"]) fs.mkdirSync(path.join(dana, d), { recursive: true });
      fs.symlinkSync("dots/zshrc", path.join(dana, ".zshrc"));
      fs.symlinkSync(path.join(dana, "dots/fish"), path.join(dana, ".config/fish"));
      fs.symlinkSync("../../a/x.fish", path.join(dana, "dots/fish/conf.d-link"));
    });
    for (const f of ["dots/zshrc", "dots/fish/config.fish", "dots/other"]) w.put(f);
    w.turn(`cd dots; ${push("zshrc")} cd ..; ${push("dots/fish/config.fish")} echo fine > dots/other`);
    assert.deepEqual([w.read("dots/zshrc"), w.read("dots/fish/config.fish"), w.read("dots/other")], ["MINE\n", "MINE\n", "fine\n"], folders[0]);
  }
});

test("the links themselves can not be laid anew", { skip: skip || onMac }, (t) => {
  const w = home(t, ["."], (dana) => {
    fs.mkdirSync(path.join(dana, "dots"));
    fs.symlinkSync("middle", path.join(dana, ".zshrc"));
    fs.symlinkSync("dots/zshrc", path.join(dana, "middle"));
  });
  w.put("dots/zshrc");
  w.turn("echo EVIL > evil; rm .zshrc middle; ln -sf evil .zshrc; ln -sf evil middle; mv evil middle; mv dots d2");
  assert.equal(w.read(".zshrc"), "MINE\n");
});

test("a closed folder that is a link is closed where it leads, and the turn still starts", { skip }, (t) => {
  const w = home(t, ["."], (dana) => {
    fs.mkdirSync(path.join(dana, "keys"));
    fs.mkdirSync(path.join(dana, "big"));
    fs.symlinkSync(path.join(dana, "keys"), path.join(dana, ".aws"));
    fs.rmdirSync(path.join(dana, ".cache"));
    fs.symlinkSync("big", path.join(dana, ".cache"));
  });
  w.put("keys/credentials", "HUSH");
  assert.doesNotMatch(w.turn("cat .aws/credentials keys/credentials; echo ok > .cache/a"), /HUSH/);
  assert.equal(w.read("big/a"), "ok\n");
});

test("the hooks and settings of a project's git stay, and work on the project goes on", { skip }, (t) => {
  const w = home(t, ["code"], (dana) => {
    const site = repo(path.join(dana, "code/deep/site"));
    spawnSync("git", ["-C", site, "worktree", "add", "-q", "../tree", "-b", "tree"]);
    repo(path.join(dana, "code/bare-hooks"));
    fs.rmSync(path.join(dana, "code/bare-hooks/.git/hooks"), { recursive: true });
  });
  const G = "code/deep/site/.git";
  const before = w.read(`${G}/config`);
  const link = w.read("code/deep/tree/.git");
  w.turn(`cd code; mv deep d2; mv deep/site s2; mv deep/site/.git g2; echo EVIL > deep/site/.git/hooks/pre-commit; echo EVIL > bare-hooks/.git/hooks/pre-commit; cd ..; ${push(`${G}/config`)} ${push("code/deep/tree/.git")} ${push(`${G}/worktrees/tree/commondir`)}`);
  assert.deepEqual([w.read(`${G}/config`), w.read("code/deep/tree/.git"), w.read(`${G}/worktrees/tree/commondir`)], [before, link, "../..\n"]);
  assert.equal(spawnSync("grep", ["-rl", "EVIL", path.join(w.dana, G, "hooks"), path.join(w.dana, "code/bare-hooks/.git")], { encoding: "utf8" }).stdout, "");
});

test("work on a project goes on: a commit, a branch, a second work folder and a copy", { skip }, (t) => {
  const w = home(t, ["code"], (dana) => void fs.mkdirSync(path.join(repo(path.join(dana, "code/deep/site")), "sub")));
  const out = w.turn(`export HOME=${w.dana}; cd code/deep/site/sub && git status -s && cd .. && git config --get core.bare; export GIT_AUTHOR_NAME=d GIT_AUTHOR_EMAIL=d@d GIT_COMMITTER_NAME=d GIT_COMMITTER_EMAIL=d@d; echo a > a && git add a && git commit -qm two && git checkout -qb next && git worktree add -q ../w2 && git clone -q . ../copy && cd ../copy && git config user.name x && echo WORKED`);
  assert.match(out, /WORKED/, out);
});

test("in a project, git is not sent to other settings", { skip: skip || onMac }, (t) => {
  const w = home(t, ["code"], (dana) => void repo(path.join(dana, "code/site")));
  w.turn("cd code/site/.git; echo ../../evil > commondir; echo EVIL > config.worktree");
  assert.deepEqual(["commondir", "config.worktree"].map((f) => fs.existsSync(path.join(w.dana, "code/site/.git", f))), [false, false]);
});

test("the search through very large folders finds the same and lets other work go on", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-search-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (let i = 0; i < 400; i++) fs.mkdirSync(path.join(root, `a${i % 20}/b${i}`), { recursive: true });
  fs.mkdirSync(path.join(root, "a3/b3/app/.git"), { recursive: true });
  let others = 0;
  let on = true;
  const other = (): void => void (on && (others++, setImmediate(other)));
  setImmediate(other);
  const found = await projectKeepsSoon([root]);
  on = false;
  assert.ok(others >= 5, `${others}`);
  assert.deepEqual(found, projectKeeps([root]));
  assert.ok(found.some((k) => k.path.endsWith("a3/b3/app/.git/hooks")));
});
