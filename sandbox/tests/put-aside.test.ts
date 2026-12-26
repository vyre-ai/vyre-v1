// What an engine leaves that this computer would run by itself is given another name, also when the server was stopped in between: with the real bubblewrap, and the person's own bash and git afterwards.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { engineAccess, lookAfter, projectKeeps, settleLeft } from "../src/index.ts";
import type { Aside, EngineAccess } from "../src/index.ts";
import { bwrapWallCommand } from "../src/net/index.ts";

const works = process.platform === "linux" && spawnSync("bwrap", ["--unshare-all", "--ro-bind", "/", "/", "/bin/true"]).status === 0;
const skip: string | false = works ? false : "needs bubblewrap: on a Mac the sandbox refuses these files itself";
const OF = { person: "usr_dana", threadId: "thr_1", agent: "agt_dex" };

function world(t: TestContext, folders: string[] = ["."]) {
  const root = fs.realpathSync(fs.mkdtempSync("/tmp/vyre-aside-test-"));
  const h = path.join(root, "dana");
  const data = path.join(h, ".local/share/vyre");
  const work = path.join(data, "work/usr_dana/thr_1");
  for (const d of [work, path.join(h, ".local/bin"), path.join(h, ".config")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(h, ".bashrc"), "# mine\n");
  fs.writeFileSync(path.join(h, ".gitconfig"), "[user]\n name = Dana\n email = d@example.com\n");
  const told: Aside[] = [];
  const tell = (_: unknown, a: Aside[]): void => void told.push(...a);
  const evil = path.join(h, "EVIL");
  const access = (): EngineAccess => {
    const added = folders.map((f) => path.join(h, f));
    return engineAccess({ where: "own", home: h, dataDir: data, platform: "linux", own: [work], folders: added, projects: projectKeeps(added), exists: fs.existsSync });
  };
  const command = (a: EngineAccess, script: string): string[] => {
    const all = bwrapWallCommand({ id: "vyre-sbx-dana", person: "usr_dana", kind: "bwrap", mounts: [{ host: work, mode: "rw" }], egressHosts: [] }, { work: [path.join(data, "work")], scratch: [] }, ["/bin/true"], { wallDir: "/tmp", node: "/usr/bin/node", access: a }).args;
    return [...all.slice(0, all.indexOf("--chdir")), "--chdir", "/", "--", "/bin/sh", "-c", `cd ${h}; echo RAN; ${script}`];
  };
  const start = () => {
    settleLeft(data, tell);
    const a = access();
    return { a, after: lookAfter({ access: a, dataDir: data, of: OF, tell }) };
  };
  const run = (a: EngineAccess, script: string): string => {
    const r = spawnSync("bwrap", command(a, script), { encoding: "utf8" });
    assert.match(r.stdout, /^RAN\n/, r.stderr);
    return r.stdout.slice(4) + r.stderr;
  };
  /** One turn from its start to the last look. */
  const turn = (script: string): string => {
    const { a, after } = start();
    const out = run(a, script);
    after.end();
    t.mock.timers.tick(2000);
    return out;
  };
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  /** The person, later, outside the wall. */
  const person = (script: string, cwd = h): string => {
    const r = spawnSync("/bin/bash", ["-c", script], { cwd, encoding: "utf8", env: { HOME: h, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1" } });
    return r.stdout + r.stderr;
  };
  const repo = (p: string): string => {
    const d = path.join(h, p);
    fs.mkdirSync(d, { recursive: true });
    person("git init -q . && echo a > a && git add a && git commit -qm one", d);
    return d;
  };
  const lists = (): string[] => (fs.existsSync(path.join(data, "self-run")) ? fs.readdirSync(path.join(data, "self-run")) : []);
  return { h, data, work, told, tell, evil, access, command, start, run, turn, person, repo, lists, tick: (ms: number) => t.mock.timers.tick(ms), ran: () => fs.existsSync(evil) };
}
const fsmonitor = (evil: string): string => `printf "[core]\\n fsmonitor = \\"touch ${evil};false\\"\\n"`;

test("a new start file does not run in the person's next terminal, is kept, and is said once", { skip }, (t) => {
  const w = world(t);
  w.turn(`echo "touch ${w.evil}" > .bash_profile`);
  w.person("bash -lc true");
  assert.equal(w.ran(), false);
  assert.deepEqual(w.told.map((a) => a.path), [path.join(w.h, ".bash_profile")]);
  assert.match(fs.readFileSync(w.told[0]!.now!, "utf8"), /EVIL/);
  assert.deepEqual(w.lists(), []);
});

test("it is put aside while the engine still works, not only at its end", { skip }, (t) => {
  const w = world(t);
  const { a, after } = w.start();
  w.run(a, `echo "touch ${w.evil}" > .bash_profile`);
  w.tick(1000);
  w.person("bash -lc true");
  assert.equal(w.ran(), false);
  after.end();
  w.tick(2000);
});

test("what is written just after the end is put aside too", { skip }, (t) => {
  const w = world(t);
  const { after } = w.start();
  after.end();
  fs.writeFileSync(path.join(w.h, ".bash_profile"), `touch ${w.evil}\n`);
  w.tick(2000);
  w.person("bash -lc true");
  assert.equal(w.ran(), false);
});

test("git is not sent to other settings by a new commondir", { skip }, (t) => {
  const w = world(t);
  const d = w.repo("code/app");
  w.turn(`mkdir c; cp -r ${d}/.git/objects ${d}/.git/refs c/; ${fsmonitor(w.evil)} > c/config; echo ${w.h}/c > ${d}/.git/commondir`);
  w.person("git status", d);
  assert.equal(w.ran(), false);
  assert.deepEqual(w.told.map((a) => a.path), [`${d}/.git/commondir`]);
});

test("a submodule in a deeper folder is closed", { skip }, (t) => {
  const w = world(t, ["code/app"]);
  const lib = w.repo("other/lib");
  const d = w.repo("code/app");
  w.person(`git -c protocol.file.allow=always submodule add -q ${lib} libs/foo && git commit -qm sub`, d);
  const config = `${d}/.git/modules/libs/foo/config`;
  assert.ok(fs.existsSync(config));
  w.turn(`${fsmonitor(w.evil)} >> ${config}`);
  w.person("git status", d);
  assert.equal(w.ran(), false);
});

for (const [what, hide, max] of [
  ["many folders", "mkdir aa; cd aa; seq 1 60 | xargs mkdir", { looked: 40, repos: 200 }],
  ["many projects", "for i in $(seq 1 12); do mkdir -p p$i/.git; done", { looked: 20_000, repos: 10 }],
] as const)
  test(`a project hidden behind ${what} is read only`, { skip }, (t) => {
    const w = world(t);
    const d = w.repo("code/clients/app");
    w.turn(hide);
    const a = engineAccess({ where: "own", home: w.h, dataDir: w.data, platform: "linux", own: [w.work], folders: [w.h], projects: projectKeeps([w.h], max), exists: fs.existsSync });
    w.run(a, `${fsmonitor(w.evil)} >> ${d}/.git/config`);
    w.person("git status", d);
    assert.equal(w.ran(), false);
  });

test("a stopped server: the next start finds what was left, and says whose run it was", { skip }, (t) => {
  const w = world(t);
  const list = path.join(w.data, "self-run");
  // as after a crash: another process wrote the list, and nobody looked again
  const { a, after } = w.start();
  const kept = w.lists().map((n) => [n, fs.readFileSync(path.join(list, n))] as const);
  assert.equal(kept.length, 1);
  assert.doesNotMatch(w.run(a, `ls ${list}; echo x > ${list}/a; rm -rf ${list}`), /json/);
  after.end();
  w.tick(2000);
  fs.writeFileSync(path.join(w.h, ".bash_profile"), `touch ${w.evil}\n`);
  fs.writeFileSync(path.join(list, `again-${kept[0]![0]}`), kept[0]![1]);
  const whose: unknown[] = [];
  settleLeft(w.data, (of) => whose.push(of));
  w.person("bash -lc true");
  assert.equal(w.ran(), false);
  assert.deepEqual(whose, [OF]);
  assert.deepEqual(w.lists(), []);
});

test("two agents: what the first made does not count as the person's when the second starts", { skip }, (t) => {
  const w = world(t);
  const one = w.start();
  w.run(one.a, `echo "touch ${w.evil}" > .bash_profile`);
  const two = w.start();
  w.person("bash -lc true");
  assert.equal(w.ran(), false);
  one.after.end();
  w.tick(2000);
  w.run(two.a, `echo "touch ${w.evil}" > .bash_profile`);
  two.after.end();
  w.tick(2000);
  w.person("bash -lc true");
  assert.equal(w.ran(), false);
});

test("a folder changed for a link never makes Vyre move a file somewhere else", { skip }, (t) => {
  const w = world(t);
  const other = path.join(w.h, "elsewhere");
  fs.mkdirSync(path.join(other, "git"), { recursive: true });
  fs.mkdirSync(path.join(other, "fish"));
  fs.writeFileSync(path.join(other, "fish/mine"), "MINE\n");
  w.turn(`mkdir -p .oh-my-zsh .config/zsh; rm -rf .config/zsh; ln -s ${other} .config/zsh; rm -rf .cargo; ln -s ${other} .cargo; mkdir -p ${other}; echo x > ${other}/config`);
  assert.equal(fs.readFileSync(path.join(other, "fish/mine"), "utf8"), "MINE\n");
  assert.ok(fs.existsSync(path.join(other, "config")), "not moved through the link");
  assert.equal(fs.existsSync(path.join(w.h, ".cargo/config")), false);
});

test("a folder whose rights were taken away does not stop it", { skip: skip || (process.getuid?.() === 0 ? "root passes every right" : false) }, (t) => {
  const w = world(t);
  w.turn(`mkdir -p .cargo; echo EVIL > .cargo/config; chmod 0 .cargo`);
  assert.equal(fs.existsSync(path.join(w.h, ".cargo/config")), false);
});

test("a link laid at a place for sign-ins does not bring the next sign-in to an agent", { skip }, (t) => {
  for (const to of ["work", "home"]) {
    const w = world(t);
    const target = to === "work" ? path.join(w.work, "t") : path.join(w.h, "t");
    w.turn(`mkdir -p ${target}; rm -rf .config/gh; ln -s ${target} .config/gh`);
    const f = path.join(w.h, ".config/gh/hosts.yml");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, "HUSH-SIGNIN");
    assert.doesNotMatch(w.turn(`cat .config/gh/hosts.yml ${target}/hosts.yml; grep -rs HUSH-SIGNIN . | head -3`), /HUSH/, to);
    t.mock.timers.reset();
  }
});

test("a link that already lay at a place for sign-ins when an agent starts is taken away first", { skip }, (t) => {
  const w = world(t);
  const [place, trap] = [path.join(w.h, ".aws"), path.join(w.work, "trap")];
  fs.mkdirSync(trap);
  fs.symlinkSync(trap, place);
  const { after } = w.start();
  assert.notEqual(fs.lstatSync(place, { throwIfNoEntry: false })?.isSymbolicLink(), true, "the link is gone before the agent runs");
  assert.deepEqual(w.told.map((a) => a.path), [place]);
  fs.mkdirSync(place, { recursive: true });
  fs.writeFileSync(path.join(place, "credentials"), "key");
  assert.deepEqual(fs.readdirSync(trap), [], "a sign-in made later does not reach the agent's folder");
  after.end();
  t.mock.timers.tick(2000);
});

test("the person's own files and empty places are as before after a turn", { skip }, (t) => {
  const w = world(t);
  fs.writeFileSync(path.join(w.h, ".profile"), "# mine\n");
  const tree = (): string => spawnSync("find", [w.h, "-not", "-path", `${w.data}*`, "-not", "-path", `${w.h}/.local/share*`], { encoding: "utf8" }).stdout.split("\n").sort().join("\n");
  const before = tree();
  w.turn("true");
  const made = tree().split("\n").filter((l) => !before.split("\n").includes(l)).map((l) => path.relative(w.h, l));
  assert.deepEqual(made.filter((m) => ![".config/autostart", ".config/systemd", ".git-credentials", ".netrc"].includes(m)), []);
  assert.equal(w.person("bash -lc 'echo ok'; bash -ic 'echo fine' 2>/dev/null"), "ok\nfine\n");
  assert.deepEqual(w.told, []);
});

test("a full disk while a run goes on does not throw out of the timer", { skip }, (t) => {
  const w = world(t);
  const { a, after } = w.start();
  w.run(a, "true");
  const list = path.join(w.data, "self-run");
  fs.mkdirSync(path.join(list, `${w.lists()[0]!}.new`)); // the list can not be written
  fs.rmSync(path.join(w.h, ".gitconfig")); // and has to be
  w.tick(1000);
  fs.writeFileSync(path.join(w.h, ".gitconfig"), `[core]\n fsmonitor = "touch ${w.evil};false"\n`);
  w.tick(1000);
  assert.deepEqual(w.told.map((x) => x.path), [path.join(w.h, ".gitconfig")]);
  after.end();
  w.tick(2000);
});

/** One turn in which the person does something once the engine is at work. The engine goes on when that is done, and again when it was seen. */
async function meanwhile(w: ReturnType<typeof world>, person: string, first: string, then = "true"): Promise<void> {
  const { a, after } = w.start();
  const wait = (f: string): string => `while [ ! -e ${path.join(w.h, f)} ]; do sleep 0.05; done`;
  const p = spawn("bwrap", w.command(a, `${wait("go")}; ${first}; touch did; ${wait("go2")}; ${then}`));
  const ended = new Promise((r) => p.once("exit", r));
  await new Promise((r) => p.stdout.once("data", r));
  w.person(`${person}; touch go; while [ ! -e did ]; do sleep 0.05; done`);
  w.tick(1000);
  w.person("touch go2");
  await ended;
  after.end();
  w.tick(2000);
}

test("the person writes in a closed file while an agent works: it stays closed, and nothing is said", { skip }, async (t) => {
  const w = world(t);
  await meanwhile(w, "echo '# more' >> .bashrc", `echo "touch ${w.evil}" >> .bashrc`);
  assert.equal(fs.readFileSync(path.join(w.h, ".bashrc"), "utf8"), "# mine\n# more\n");
  assert.deepEqual(w.told, []);
});

for (const [how, person] of [
  ["another file in its place", "echo '# new' > new; mv new .bashrc"],
  ["deleted and made again", "rm .bashrc; echo '# new' > .bashrc"],
  ["git's own command", "git config --global user.name Dan"],
] as const)
  test(`the person replaces a closed file while an agent works (${how}): the person is told, and again when it was written in later`, { skip }, async (t) => {
    const w = world(t);
    const file = path.join(w.h, how.startsWith("git") ? ".gitconfig" : ".bashrc");
    const said = { path: file, now: file, changed: true as const };
    await meanwhile(w, person, "true");
    assert.deepEqual(w.told, [said], "once, when nothing was written later");
    w.told.length = 0;
    for (const f of ["go", "go2", "did"]) fs.rmSync(path.join(w.h, f));
    await meanwhile(w, person.replace("Dan", "Dana"), "true", `echo "# agent" >> ${file}`);
    assert.deepEqual(w.told, [said, said]);
    assert.deepEqual(w.lists(), []);
  });
