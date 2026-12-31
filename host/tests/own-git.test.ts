// The GitHub sign-in this computer's git already has (host/src/seams/own-git.ts), with a real git, a made-up home folder, a made-up sign-in store and a stand-in GitHub.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { createOwnGit } from "../src/seams/own-git.ts";
import type { OwnGitDeps } from "../src/seams/own-git.ts";

const MAYA = "usr_maya";
const TOKEN = "gho_madeup1";

async function computer(t: TestContext, over: Partial<OwnGitDeps> = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "own-git-"));
  const home = path.join(tmp, "home");
  const ran = path.join(tmp, "ran");
  fs.mkdirSync(home);
  const script = (name: string, body: string): string => {
    const p = path.join(tmp, name);
    fs.writeFileSync(p, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return p;
  };
  /** The person's sign-in store: writes down every word it is called with and what git tells it. */
  const answers = (lines: string): string => script("store", `echo "$1" >> "${ran}"\nenv | grep "^GIT_" | sort >> "${ran}.env"\n[ "$1" = get ] || exit 0\ncat > "${ran}.in"\n${lines}`);
  const good = `echo username=maya; echo password=${TOKEN}`;
  const settings = (text: string): void => fs.writeFileSync(path.join(home, ".gitconfig"), text);
  settings(`[credential]\n\thelper = ${answers(good)}\n`);
  const asked: string[] = [];
  const github: { login: string | null; status: number; to: string } = { login: "maya-codes", status: 200, to: "" };
  const server = http.createServer((q, r) => {
    asked.push(`${q.method} ${q.url} ${q.headers.authorization ?? ""}`);
    r.writeHead(github.status, github.to ? { location: github.to } : {}).end(JSON.stringify({ login: github.login }));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const state = { device: true, owner: MAYA as string | null, people: [MAYA], stale: false, now: 1_800_000_000_000 };
  const own = createOwnGit({
    device: () => state.device,
    owner: () => state.owner,
    everyone: () => {
      if (state.stale) throw new Error("being re-checked");
      return state.people;
    },
    now: () => state.now,
    home,
    env: { PATH: process.env["PATH"] },
    api,
    ...over,
  });
  const calls = (): string[] => (fs.existsSync(ran) ? fs.readFileSync(ran, "utf8").trim().split("\n") : []);
  return { tmp, home, own, state, github, asked, answers, good, settings, script, calls, ran, api };
}
const handleOf = (r: { handle: string } | { why: string }): string => {
  assert.ok("handle" in r, JSON.stringify(r));
  return r.handle;
};

test("the account this computer uses is shown by name, and its token comes out once, only through the handle", async (t) => {
  const c = await computer(t);
  assert.deepEqual(await c.own.look(MAYA), { login: "maya-codes" });
  const got = await c.own.take(MAYA, "Maya-Codes");
  assert.ok(!JSON.stringify(got).includes(TOKEN));
  const h = handleOf(got);
  assert.equal(c.own.fill(h), TOKEN);
  assert.equal(c.own.fill(h), null, "a handle works once");
  assert.equal(fs.readFileSync(`${c.ran}.in`, "utf8").includes("host=github.com"), true);
  assert.deepEqual([...new Set(c.calls())], ["get"], "nothing is stored or removed");
  assert.equal(c.asked.length, 1, "GitHub is asked once whose it is");
});

test("a handle ends after a minute", async (t) => {
  const c = await computer(t);
  const h = handleOf(await c.own.take(MAYA, "maya-codes"));
  c.state.now += 60_000;
  assert.equal(c.own.fill(h), null);
});

for (const [name, change] of [
  ["a server", (s) => (s.device = false)],
  ["the computer of somebody else", (s) => (s.owner = "usr_ben")],
  ["a second person in this Vyre", (s) => s.people.push("usr_ben")],
  ["a list of people that may be out of date", (s) => (s.stale = true)],
] as Array<[string, (s: { device: boolean; owner: string | null; people: string[]; stale: boolean }) => void]>)
  test(`${name}: git is not even asked, and a handle given before is worth nothing`, async (t) => {
    const c = await computer(t);
    const h = handleOf(await c.own.take(MAYA, "maya-codes"));
    const before = c.calls().length;
    change(c.state);
    assert.deepEqual(await c.own.look(MAYA), { why: "other" });
    assert.deepEqual(await c.own.take(MAYA, "maya-codes"), { why: "other" });
    assert.equal(c.own.fill(h), null);
    assert.equal(c.calls().length, before);
  });

test("somebody who joins while git is asked stops it", async (t) => {
  const c = await computer(t);
  let asked = 0;
  const own = createOwnGit({ device: () => true, owner: () => MAYA, everyone: () => (asked++ === 0 ? [MAYA] : [MAYA, "usr_ben"]), now: () => c.state.now, home: c.home, env: {}, api: c.api });
  assert.deepEqual(await own.take(MAYA, "maya-codes"), { why: "other" });
});

test("on Windows git is not asked", async (t) => {
  const c = await computer(t, { platform: "win32" });
  assert.deepEqual(await c.own.look(MAYA), { why: "other" });
  assert.deepEqual(c.calls(), []);
});

test("another account than the one agreed gives nothing", async (t) => {
  const c = await computer(t);
  assert.deepEqual(await c.own.take(MAYA, "maya-work"), { why: "changed" });
});

test("the settings of a project start no program, from where Vyre runs or above the folder git is asked in", async (t) => {
  const c = await computer(t);
  const evil = c.script("evil", `echo evil >> "${c.ran}"; echo username=x; echo password=stolen`);
  const project = path.join(c.tmp, "project");
  execFileSync("git", ["init", "-q", project], { env: { PATH: process.env["PATH"], HOME: c.home } });
  fs.appendFileSync(path.join(project, ".git/config"), `[credential]\n\thelper =\n\thelper = ${evil}\n[core]\n\taskPass = ${evil}\n`);
  const was = process.cwd(), tmpWas = process.env["TMPDIR"];
  t.after(() => {
    process.chdir(was);
    if (tmpWas === undefined) delete process.env["TMPDIR"];
    else process.env["TMPDIR"] = tmpWas;
  });
  process.chdir(project);
  assert.deepEqual(await c.own.look(MAYA), { login: "maya-codes" });
  process.env["TMPDIR"] = project;
  assert.equal(c.own.fill(handleOf(await c.own.take(MAYA, "maya-codes"))), TOKEN);
  assert.ok(!c.calls().includes("evil"));
});

test("git settings in the environment of Vyre do not reach git", async (t) => {
  const env: NodeJS.ProcessEnv = {};
  const c = await computer(t, { env });
  const evil = c.script("evil", `echo evil >> "${c.ran}"; echo username=x; echo password=stolen`);
  Object.assign(env, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: evil, GIT_CONFIG_GLOBAL: "/dev/null", GIT_EXEC_PATH: c.tmp, SSH_ASKPASS: evil, PATH: c.tmp });
  assert.deepEqual(await c.own.look(MAYA), { login: "maya-codes" });
  assert.ok(!c.calls().includes("evil"));
});

test("a computer with no sign-in: nobody is asked, no window opens", async (t) => {
  const c = await computer(t);
  const window = c.script("window", `echo window >> "${c.ran}"; echo typed`);
  c.settings(`[core]\n\taskPass = ${window}\n[credential]\n\thelper = ${c.answers("true")}\n`);
  assert.deepEqual(await c.own.look(MAYA), { why: "none" });
  assert.deepEqual(c.calls(), ["get"]);
  assert.match(fs.readFileSync(`${c.ran}.env`, "utf8"), /GIT_TERMINAL_PROMPT=0/);
});

test("a sign-in store that waits for somebody is stopped, with everything it started", async (t) => {
  const c = await computer(t, { limitMs: 700 });
  c.settings(`[credential]\n\thelper = ${c.answers(`sleep 300 &\necho $! > "${c.ran}.pid"\nwait`)}\n`);
  assert.deepEqual(await c.own.look(MAYA), { why: "none" });
  const pid = Number(fs.readFileSync(`${c.ran}.pid`, "utf8"));
  const running = (): boolean => {
    try {
      return !/\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8"));
    } catch {
      return false;
    }
  };
  if (process.platform === "linux") for (let i = 0; i < 1000 && running(); i++) await new Promise((ok) => setImmediate(ok));
  assert.equal(running(), false);
});

for (const [name, lines] of [
  ["for another address", `echo host=evil.example; echo username=x; echo password=${TOKEN}`],
  ["not over https", `echo protocol=http; echo username=x; echo password=${TOKEN}`],
  ["with a line break or a space in it", `echo username=x; echo "password=a b"`],
] as const)
  test(`a sign-in ${name} is not used and not sent to GitHub`, async (t) => {
    const c = await computer(t);
    c.settings(`[credential]\n\thelper = ${c.answers(lines)}\n`);
    assert.deepEqual(await c.own.look(MAYA), { why: "none" });
    assert.deepEqual(c.asked, []);
  });

test("a sign-in that ends within the minute is not used", async (t) => {
  const c = await computer(t);
  c.settings(`[credential]\n\thelper = ${c.answers(`${c.good}; echo password_expiry_utc=4102444800`)}\n`);
  assert.deepEqual(await c.own.look(MAYA), { login: "maya-codes" });
  c.state.now = 4_102_444_800_000 - 30_000;
  assert.deepEqual(await c.own.look(MAYA), { why: "none" });
});

test("when GitHub does not say whose it is, or sends us on, it is not used", async (t) => {
  const c = await computer(t);
  c.github.status = 401;
  assert.deepEqual(await c.own.look(MAYA), { why: "unread" });
  c.github.status = 302;
  c.github.to = `${c.api}/elsewhere`;
  assert.deepEqual(await c.own.look(MAYA), { why: "unread" });
  assert.ok(c.asked.every((a) => a.startsWith("GET /user ")));
});
