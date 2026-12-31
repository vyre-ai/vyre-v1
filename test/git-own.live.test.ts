// The GitHub sign-in a person's own computer already has, on a booted daemon: looked at when they ask, used after their yes, and a real `git clone` and `git push` from a session go through with it.
// Real: the daemon on a computer of one person, the github module, the git door, the sign-in reader (own-git.ts), git on both ends, and git's own sign-in store in a made-up home folder.
// Stand-ins: the computer calls itself a Mac, GitHub's API answers one address, and GitHub's git server is real bare repositories behind git http-backend. Nothing is ever connected in Vyre here.
// @reads /host/src/seams/own-git.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fakePlatform } from "../host/src/platform/index.ts";
import type { FetchFn } from "../host/src/platform/probes.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../host/src/daemon/daemon.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { githubEnv } from "../modules/engine/github-session.ts";
import { fakeGithubGit } from "../host/tests/helpers/fake-github-git.ts";
import { ownAgent } from "../fixtures/own-agent.ts";

const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const PASSWORD = "correct horse battery staple 9";
const REPO = "dana-codes/notes";
const TOKEN = "gho_madeup_live";
type J = any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(
  d: Daemon,
  token: string | null,
  cap: string,
  input: unknown,
): Promise<{ status: number; data: J; body: J }> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as J;
  return { status: r.status, data: body.data ?? body, body };
}

test("own computer: one yes in Settings, then git in a chat clones and pushes with the sign-in that is already there", { timeout: 120_000 }, async () => {
  const SECRET = "dana-codes/secret";
  const gh = await fakeGithubGit([REPO, SECRET]);
  gh.tokens.set(TOKEN, "write");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-gitown-"));
  const dir = path.join(tmp, "data"), home = path.join(tmp, "home"), ran = path.join(tmp, "ran"), store = path.join(tmp, "store");
  for (const x of [dir, home, path.join(tmp, "work-home")]) fs.mkdirSync(x);
  fs.writeFileSync(store, `#!/bin/sh\necho "$1" >> "${ran}"\n[ "$1" = get ] && echo username=dana && echo password=${TOKEN}\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(home, ".gitconfig"), `[credential]\n\thelper = ${store}\n`);
  const asked = (): string[] => (fs.existsSync(ran) ? fs.readFileSync(ran, "utf8").trim().split("\n") : []);
  let login = "dana-codes";
  const api = http.createServer((q, r) => r.writeHead(q.headers.authorization === `Bearer ${TOKEN}` ? 200 : 401).end(JSON.stringify({ login })));
  await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok));
  const quiet: J = async () => ({ status: 200, ok: true, headers: { get: () => null }, text: async () => "{}", json: async () => ({ apps: { http: {} } }), arrayBuffer: async () => new ArrayBuffer(0) });
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_gitown", "--space-name", "Dana", "--space-kind", "personal"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({ os: "darwin", hostname: "danas-mac", free: 80e9, commands: { "fdesetup status": { stdout: "FileVault is On.\n" } } }),
    fetch: quiet as FetchFn,
    http: quiet,
    seams: { fetch: quiet },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    gitUpstream: gh.url,
    gitParkMs: 6_000,
    gitOwn: { home, api: `http://127.0.0.1:${(api.address() as AddressInfo).port}` },
  } as never);
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    const claimed = await call(d, null, "identity.claim_owner", { code, spaceId: "spc_gitown", username: "dana", displayName: "Dana Reyes", password: PASSWORD, ...device, keys: KEYS });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
    const token = (await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data.session.token as string;
    const me = (await call(d, token, "identity.whoami", {})).data.principal.id as string;
    const agentId = await ownAgent((cap, input) => call(d, token, cap, input).then((r) => r.data));
    const chat = await call(d, token, "chat.start", { kind: "chat", agentIds: [agentId], title: "Notes", idempotencyKey: "o-chat" });
    const threadId = chat.data.thread.threadId as string;
    assert.equal((await call(d, token, "chat.post", { threadId, body: `Please work on https://github.com/${REPO}`, idempotencyKey: "o-named" })).status, 200);

    const session = await githubEnv({ call: async (cap: string, input: unknown) => {
      const r = await call(d, token, cap, input);
      if (r.status !== 200) throw new Error(`${cap}: ${JSON.stringify(r.body)}`);
      return r.data;
    }, git: d.gitPort }, me, threadId, agentId);
    assert.equal(JSON.stringify(session.env).includes(TOKEN), false, "the sign-in is never in a session");
    const env = {
      PATH: process.env["PATH"] ?? "", HOME: path.join(tmp, "work-home"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...session.env,
    };
    const git = (cwd: string, ...args: string[]) => new Promise<{ code: number; out: string }>((done) => {
      const p = spawn("git", args, { cwd, env });
      let out = "";
      for (const s of [p.stdout, p.stderr]) s.on("data", (c) => (out += String(c)));
      p.on("close", (c) => done({ code: c ?? -1, out }));
    });
    const url = `https://github.com/${REPO}.git`, work = path.join(tmp, "work");

    // before the yes: offered, not looked at, and git gets nothing
    assert.deepEqual((await call(d, token, "github.me.own.get", {})).data, { available: true, on: false });
    assert.notEqual((await git(tmp, "clone", url, path.join(tmp, "early"))).code, 0);
    assert.deepEqual(asked(), [], "nobody looked at the sign-in");

    const looked = await call(d, token, "github.me.own.get", { look: true });
    assert.deepEqual(looked.data, { available: true, on: false, found: "dana-codes" }, JSON.stringify(looked.body));
    const yes = await call(d, token, "github.me.own.set", { login: "dana-codes" });
    assert.deepEqual(yes.data, { on: true, login: "dana-codes" }, JSON.stringify(yes.body));
    assert.equal((await call(d, token, "github.me.status", {})).data.own, "dana-codes");

    // after it: a clone and a branch push land, and nothing was asked
    const cloned = await git(tmp, "clone", url, work);
    assert.equal(cloned.code, 0, cloned.out);
    await git(work, "checkout", "-b", "feature");
    fs.writeFileSync(path.join(work, "a.txt"), "a");
    await git(work, "add", ".");
    assert.equal((await git(work, "commit", "-m", "a")).code, 0);
    const pushed = await git(work, "push", "origin", "feature");
    assert.equal(pushed.code, 0, pushed.out);
    assert.equal(gh.ref(REPO, "refs/heads/feature"), (await git(work, "rev-parse", "HEAD")).out.trim());
    assert.deepEqual([...new Set(asked())], ["get"], "nothing stored, nothing removed");
    assert.equal((cloned.out + pushed.out).includes(TOKEN), false);
    const used = (await call(d, token, "github.me.usage", {})).data;
    assert.ok(JSON.stringify(used).includes(REPO), "shown under Used by");

    // a private repository written into a project's folder is not opened by that: a chat of that project, where nobody named it, has to be told yes
    const project = (await call(d, token, "projects.create", { title: "Site", type: "project", idempotencyKey: "o-prj" })).data;
    const projectId = (project.project?.projectId ?? project.projectId) as string;
    const folderId = (await call(d, token, "projects.get", { projectId })).data.project.folderId as string;
    assert.equal((await call(d, token, "git.init", { folderId, idempotencyKey: "o-init" })).status, 200);
    const secret = `https://github.com/${SECRET}.git`;
    assert.equal((await call(d, token, "git.remote_add", { folderId, name: "extra", url: secret, idempotencyKey: "o-remote" })).status, 200);
    const inProject = (await call(d, token, "chat.start", { kind: "chat", agentIds: [agentId], scopeType: "project", scopeId: projectId, idempotencyKey: "o-chat2" })).data.thread.threadId as string;
    const there = await githubEnv({ call: async (cap: string, input: unknown) => (await call(d, token, cap, input)).data, git: d.gitPort }, me, inProject, agentId);
    assert.ok(there.env["VYRE_GIT_TOKEN"]);
    Object.assign(env, there.env);
    const asProject = await git(tmp, "clone", secret, path.join(tmp, "secret2"));
    assert.notEqual(asProject.code, 0, asProject.out);
    assert.match(asProject.out, /opening dana-codes\/secret did not happen/, "the chat was asked, and nobody said yes");
    Object.assign(env, session.env);

    // another account on this computer: git gets nothing until the person chooses again (the known account is asked again after ten minutes, so it is a new token here)
    login = "somebody-else";
    fs.writeFileSync(store, fs.readFileSync(store, "utf8").replace(TOKEN, "gho_madeup_two"), { mode: 0o755 });
    assert.notEqual((await git(work, "fetch", "origin")).code, 0);
    fs.writeFileSync(store, fs.readFileSync(store, "utf8").replace("gho_madeup_two", TOKEN), { mode: 0o755 });
    assert.equal((await git(work, "fetch", "origin")).code, 0);

    // somebody is on the way in: from that moment it is closed
    const cols = d.db!.all(`PRAGMA table_info(members_joins)`) as Array<{ name: string; type: string; notnull: number }>;
    const row = cols.filter((c) => c.notnull || ["person_id", "state"].includes(c.name)).map((c) => [c.name, c.name === "person_id" ? "usr_newcomer" : c.name === "state" ? "pending" : c.type === "INTEGER" ? 1 : `x-${c.name}`] as const);
    d.db!.run(`INSERT INTO members_joins (${row.map(([n]) => `"${n}"`).join(", ")}) VALUES (${row.map(() => "?").join(", ")})`, ...row.map(([, v]) => v));
    assert.deepEqual((await call(d, token, "github.me.own.get", { look: true })).data, { available: false, on: false });
    const before = asked().length;
    assert.notEqual((await git(work, "fetch", "origin")).code, 0);
    assert.equal(asked().length, before, "the sign-in is not even asked for");
    d.db!.run(`DELETE FROM members_joins WHERE "person_id" = ?`, "usr_newcomer");

    // off
    assert.deepEqual((await call(d, token, "github.me.own.set", {})).data, { on: false });
    assert.notEqual((await git(work, "fetch", "origin")).code, 0);
    session.end();
  } finally {
    await d.stop();
    await gh.close();
    api.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
