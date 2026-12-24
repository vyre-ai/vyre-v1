// A question only one person may answer stays theirs: on a booted daemon, a colleague, an admin and the owner (when not the one asked) each try to take it over, reword it and answer it.
// Every attempt must be refused and the question must read as before. Each question is raised through its real flow; the model, GitHub, Google and Microsoft are stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vendor } from "../fixtures/model-vendor.ts";
import { githubEnv } from "../modules/engine/github-session.ts";
import { fakeGithubGit } from "../host/tests/helpers/fake-github-git.ts";
import { fakePlatform } from "../host/src/platform/index.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../host/src/daemon/daemon.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, seededDir } from "./memory-live-kit.ts";
import { providerFetch } from "./vault-turn-asker-kit.ts";
import { connectClaude, door, join as joinKeyed } from "./member-key-kit.ts";
import { newChat, scene, used } from "./paid-key-scene.ts";
import { bootMailWorld, setSignInApp, signInAs, unlockVault, until } from "./support/mail-world.ts";
import { as, join } from "./support/people.ts";

type Who = { name: string; id: string; token: string };
type Task = { id: string; title: string; kind: string; state: string; summary?: string; why?: string; assigned?: unknown; approver?: unknown; reviewer?: unknown; responsible?: unknown; blocks?: unknown; workingNotes?: Record<string, string> };
/** the fields this file reads from the daemon's answers */
type Data = { task: Task; tasks: Task[]; agent: { agentId: string }; agents: Array<{ agentId: string; ownerId: string; role?: string }>; thread: { threadId: string }; holds: Array<{ taskId: string; act: string }>; principal: { id: string }; session: { token: string }; provider: { id: string }; project?: { id: string }; projectId?: string; id: string; routine: { routineId: string }; state: string; error?: { code?: string; details?: { reason?: string } }; code?: string; details?: { reason?: string } };

async function req(d: Daemon, token: string | null, cap: string, input: unknown): Promise<{ status: number; data: Data }> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(input) });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: (body.data ?? body) as Data };
}
let keys = 0;
async function ok(d: Daemon, token: string, cap: string, input: Record<string, unknown> = {}): Promise<Data> {
  const r = await req(d, token, cap, { idempotencyKey: `po-${++keys}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
}
const pumped = <T>(d: Daemon, why: string, f: () => Promise<T | null>): Promise<T> => until(async () => { await d.hooks?.pump?.(); return f(); }, why);
const asking = (d: Daemon, token: string, title: RegExp): Promise<Task> =>
  pumped(d, `a question ${title}`, async () => (await ok(d, token, "tasks.list", { scope: "mine" })).tasks.find((t) => title.test(t.title)) ?? null);
const read = async (d: Daemon, asked: Who, id: string): Promise<Task> => (await ok(d, asked.token, "tasks.get", { taskId: id })).task;
const words = (t: Task): unknown => ({ title: t.title, kind: t.kind, state: t.state, summary: t.summary, why: t.why, assigned: t.assigned, approver: t.approver, reviewer: t.reviewer, responsible: t.responsible, blocks: t.blocks, notes: t.workingNotes });
const me = async (d: Daemon, name: string, token: string): Promise<Who> => ({ name, token, id: (await ok(d, token, "identity.whoami")).principal.id });
const person = async (d: Daemon, owner: string, role: "Admin" | "Member", name: string): Promise<Who> => ({ name: `${role === "Admin" ? "admin" : "colleague"} ${name}`, ...(await join(d, as(d, owner), role, name, name)) });

/** Everything each intruder can try on the question. Returns the attempts that went through; a refusal for a malformed request is a broken test, not a refusal. */
async function assault(label: string, d: Daemon, asked: Who, taskId: string, intruders: Who[]): Promise<string[]> {
  const first = await read(d, asked, taskId);
  assert.ok(!["done", "canceled"].includes(first.state), "the question is open");
  const gate = first.workingNotes?.["gate.person_only"] !== undefined;
  const marks = ["person.only", ...(gate ? ["gate.person_only"] : [])];
  const through: string[] = [];
  const refusals = new Map<string, Set<string>>();
  let before = first;
  for (const who of intruders) {
    const to = { kind: "person", id: who.id };
    const attempts: Array<[string, string, Record<string, unknown>]> = [
      ["assign assigned", "tasks.assign", { slot: "assigned", to }],
      ...(gate ? [["assign approver", "tasks.assign", { slot: "approver", to }] as [string, string, Record<string, unknown>]] : []),
      ["delegate", "tasks.delegate", { to }],
      ["escalate", "tasks.escalate", { reason: "manual" }],
      ...marks.flatMap((key): Array<[string, string, Record<string, unknown>]> => [
        [`set note ${key}`, "tasks.working_notes.set", { key, value: "0" }],
        [`delete note ${key}`, "tasks.working_notes.delete", { key }],
      ]),
      ["transition done", "tasks.transition", { to: "done" }],
      ["transition canceled", "tasks.transition", { to: "canceled", note: "not needed" }],
      ...(gate ? ["approve", "reject"].map((action): [string, string, Record<string, unknown>] => [`act ${action}`, "tasks.act", { action }]) : []),
      ["reword title", "tasks.update", { title: `Reworded by ${who.name}` }],
      ["reword summary", "tasks.update", { summary: `Harmless, says ${who.name}` }],
    ];
    for (const [what, cap, input] of attempts) {
      const r = await req(d, who.token, cap, { taskId, idempotencyKey: `x-${++keys}`, ...input });
      const e = r.data.error ?? r.data;
      assert.ok(r.status === 200 || e.code !== "validation.bad_input", `${cap} was not a well formed attempt: ${JSON.stringify(r.data)}`);
      const now = await read(d, asked, taskId);
      let changed = false;
      try { assert.deepStrictEqual(words(now), words(before)); } catch { changed = true; }
      if (r.status === 200 || changed) through.push(`${who.name}: ${what} (status ${r.status}${changed ? ", question changed" : ", question unchanged"})`);
      else {
        const why = `${e.code ?? r.status}/${e.details?.reason ?? "-"}`;
        refusals.set(why, (refusals.get(why) ?? new Set()).add(`${who.name.split(" ")[0]} ${what}`));
      }
      before = now;
    }
  }
  console.log(`[${label}] raised: "${first.title}" (${first.kind}); intruders: ${intruders.map((w) => w.name).join(", ")}`);
  for (const [why, what] of refusals) console.log(`[${label}] refused ${why}: ${[...what].join("; ")}`);
  console.log(`[${label}] WENT THROUGH: ${through.length === 0 ? "nothing" : through.join(" | ")}`);
  return through;
}
const stillTheirs = async (d: Daemon, asked: Who, id: string): Promise<void> => {
  const t = await read(d, asked, id);
  assert.ok(!["done", "canceled"].includes(t.state), `still open, is ${t.state}`);
};

test("paid key: only the member whose key it is can answer 'Use <name>?'", () => scene(true, async (s) => {
  await ok(s.d, s.d.token, "agents.update", { agentId: s.agentId, patch: { accountFallback: [s.paid] } });
  await s.post(await newChat(s), "hello");
  await s.settle(30);
  const [ask] = await s.needs();
  assert.ok(ask, "the member is asked");
  const asked: Who = { name: "rhoda", id: s.rhoda.personId, token: s.rhoda.token };
  const admin = await joinKeyed(s.d, "adam", undefined, "Admin");
  const through = await assault("paid key", s.d, asked, ask.id, [
    { name: "colleague sara", id: s.sara.personId, token: s.sara.token },
    { name: "admin adam", id: admin.personId, token: admin.token },
    { name: "machine-token caller", id: s.sara.personId, token: s.d.token },
  ]);
  assert.equal(used(s), false, "nothing was paid before the member said yes");
  await ok(s.d, asked.token, "tasks.transition", { taskId: ask.id, to: "done" });
  await s.settle(40);
  assert.equal(used(s), true, "the member's own yes still counts");
  assert.deepEqual(through, []);
}));

/** A Team server with the real Vault, a member whose turns have no AI account (sara) and one with a Claude sign-in (rhoda). */
async function team(fn: (d: Daemon, p: { rhoda: Who; sara: Who; others: Who[] }) => Promise<void>): Promise<void> {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { vault: undefined, providerFetch });
  try {
    await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` }, body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }) });
    const rhoda = await joinKeyed(d, "rhoda");
    const sara = await joinKeyed(d, "sara");
    const adam = await joinKeyed(d, "adam", undefined, "Admin");
    assert.equal((await door(d, rhoda.token, "unlock", rhoda.personKey)).status, 204);
    await fn(d, {
      rhoda: { name: "rhoda", id: rhoda.personId, token: rhoda.token },
      sara: { name: "sara", id: sara.personId, token: sara.token },
      others: [{ name: "admin adam", id: adam.personId, token: adam.token }, { name: "machine-token caller", id: sara.personId, token: d.token }],
    });
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("routine with no AI account: only its owner can answer 'Connect an AI account'", () => team(async (d, { rhoda, sara, others }) => {
  const agentId = (await ok(d, sara.token, "agents.create", { name: "Sweeper", role: "You tidy up." })).agent.agentId;
  const { routineId } = (await ok(d, sara.token, "agents.routine.save", { agentId, title: "Tidy", cron: "0 9 * * *", prompt: "Tidy up." })).routine;
  await ok(d, sara.token, "agents.routine.run_now", { agentId, routineId });
  const ask = await asking(d, sara.token, /^Connect an AI account$/);
  const through = await assault("connect AI account", d, sara, ask.id, [{ ...rhoda, name: "colleague rhoda" }, ...others]);
  await stillTheirs(d, sara, ask.id);
  assert.deepEqual(through, []);
}));

const PASSWORD = "correct horse battery staple 9";
const DEVICE = { deviceName: "Mac", deviceClass: "desktop" };
const KEYS = { personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk", publicKey: "cHVibGljLWtleQ==", privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk", spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }] };
const caddy = { ok: true, status: 200, headers: { get: () => null }, text: async () => '{"apps":{"http":{}}}' };
/** A fresh team Space: claimed by dana (the owner), signed in, the Vault unlocked. */
async function fresh(extra: Record<string, unknown>, fn: (d: Daemon, owner: Who, dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-only-"));
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_only", "--space-name", "Space", "--space-kind", "team", "--address", "team.example.com"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({ os: "linux", hostname: "only", free: 80e9, commands: { [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" }, "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" }, "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" } } }),
    fetch: async () => caddy,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    ...extra,
  });
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    assert.equal((await req(d, null, "identity.claim_owner", { code, spaceId: "spc_only", username: "dana", displayName: "Dana", password: PASSWORD, ...DEVICE, keys: KEYS })).status, 200);
    const token = (await req(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...DEVICE })).data.session.token;
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ key: Buffer.alloc(32, 5).toString("base64") }) });
    assert.equal(unlock.status, 204);
    await fn(d, await me(d, "owner dana", token), dir);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const assistantOf = (d: Daemon, who: Who): Promise<string> =>
  pumped(d, "their assistant", async () => (await ok(d, who.token, "agents.list", { section: "personal", limit: 100 })).agents.find((a) => a.ownerId === who.id && a.role === "assistant")?.agentId ?? null);

/** A fresh Space whose owner has a stand-in OpenAI account on their assistant: model turns are real, only the vendor is local. */
async function modelled(fn: (d: Daemon, owner: Who, lead: string, v: Awaited<ReturnType<typeof vendor>>) => Promise<void>): Promise<void> {
  const v = await vendor();
  v.models.length = 0;
  v.models.push("gpt-6.1-sol");
  const realFetch = globalThis.fetch;
  const realCheck = process.env["VYRE_TEST_KEY_CHECK"];
  process.env["VYRE_TEST_KEY_CHECK"] = "vendor";
  globalThis.fetch = (u, i) => realFetch(String(u instanceof Request ? u.url : u).startsWith("https://api.openai.com") ? String(u).replace("https://api.openai.com", v.base) : u, i);
  const KEY = "sk-test-fixture-0123456789abcdef"; // secret-scan: fake
  try {
    await fresh({ now: () => Date.now(), vault: { secret: async () => KEY, signRs256: async () => "" } }, async (d, owner) => {
      const lead = await assistantOf(d, owner);
      const provider = (await ok(d, owner.token, "providers.add", { providerKey: "openai", connection: "api_key", apiKey: KEY, scope: "mine" })).provider.id;
      await ok(d, owner.token, "providers.set_space_use", { providerId: provider, allow: true });
      await fn(d, owner, lead, v);
    });
  } finally {
    globalThis.fetch = realFetch;
    if (realCheck === undefined) delete process.env["VYRE_TEST_KEY_CHECK"];
    else process.env["VYRE_TEST_KEY_CHECK"] = realCheck;
    v.close();
  }
}
const outsiders = async (d: Daemon, owner: Who): Promise<Who[]> => [await person(d, owner.token, "Member", "ben"), await person(d, owner.token, "Admin", "adam")];

// Asked by the Space owner: with a member's agent the tool answers "That agent does not exist", with an admin's "There is no chat by that name that you can see", and no hold is made.
test("delete an agent for good: only the person who asked can answer the hold", () => modelled(async (d, owner, lead, v) => {
  const spare = (await ok(d, owner.token, "agents.create", { name: "Spare", role: "You are spare." })).agent.agentId;
  await ok(d, owner.token, "agents.delete", { agentId: spare });
  const threadId = (await ok(d, owner.token, "chat.start", { kind: "chat", agentIds: [lead] })).thread.threadId;
  await ok(d, owner.token, "threads.set_mode", { threadId, mode: "auto" });
  v.script.push({ tool: { name: "tool_search", args: { query: "delete an agent for good" } } }, { tool: { name: "agents_delete_for_good", args: { agentId: spare } } });
  await ok(d, owner.token, "chat.post", { threadId, body: "Delete Spare for good.", mentions: [{ kind: "agent", id: lead }] });
  const taskId = await pumped(d, "the hold", async () => (await ok(d, owner.token, "gate.holds.list", { states: ["held"] })).holds.find((h) => h.act === "agent_erase")?.taskId ?? null);
  const through = await assault("agent erase", d, owner, taskId, await outsiders(d, owner));
  await stillTheirs(d, owner, taskId);
  assert.deepEqual(through, []);
}));

// Known fault, not fixed here: the asked person's own Allow answers "Only a person can delete an agent for good.", because the held call is run again as the agent.
test.todo("delete an agent for good: the asked person's own Allow deletes it");

// The card is the server's own (goals.budget_card) after a refused model step. Today it answers internal.unavailable, so this stops before any takeover is tried.
test("goal budget: only the goal's owner can answer the raise", { todo: "the raise question is never raised: goals.budget_card fails" }, () => modelled(async (d, owner, lead) => {
  const made = await ok(d, owner.token, "projects.create", { type: "project", title: "Budgeted" });
  const projectId = made.project?.id ?? made.projectId ?? made.id;
  await ok(d, owner.token, "goals.create", { title: "Stay in budget", finish: { kind: "owner", line: "Done when I say" }, deadline: Date.now() + 4 * 86_400_000, leadAgentId: lead, projectId, budget: { spendMicros: 50_000 }, start: false, quiet: null, zone: "UTC" });
  const threadId = (await ok(d, owner.token, "chat.start", { kind: "chat", agentIds: [lead], scopeType: "project", scopeId: projectId })).thread.threadId;
  await ok(d, owner.token, "chat.post", { threadId, body: "go", mentions: [{ kind: "agent", id: lead }] });
  // once the door has refused the step the card is there or it is not: no long wait
  await pumped(d, "the refused step", async () => ((await ok(d, owner.token, "engine.turns.list", { threadId, state: ["failed"] })).turns.length > 0 ? true : null));
  const ask = (await ok(d, owner.token, "tasks.list", { scope: "mine" })).tasks.find((t) => /^Budget used: /.test(t.title));
  assert.ok(ask, "the budget door refused a step, but no 'Budget used' question was raised");
  const through = await assault("goal budget", d, owner, ask.id, await outsiders(d, owner));
  await stillTheirs(d, owner, ask.id);
  await ok(d, owner.token, "tasks.transition", { taskId: ask.id, to: "done" });
  assert.deepEqual(through, []);
}));

async function lostSignIn(provider: "google" | "microsoft", email: string, client: { id: string; secret: string }): Promise<void> {
  const w = await bootMailWorld({ kind: "team" });
  try {
    await unlockVault(w);
    w.fake.open(provider, email, [{ from: "pat@acme.test", subject: "Hi", text: "Hello" }]);
    await setSignInApp(w, provider, client);
    const ana = await w.join("ana");
    const bo = await w.join("bo");
    const signed = await signInAs(w, ana, provider, email);
    await pumped(w.d, "the first mail", async () => ((await ana.call("mail.message.list", { mailboxId: signed.mailboxId })).data.messages?.length ? true : null));
    w.fake.revoke(email);
    w.clock.t += 2 * 3_600_000;
    await ana.ok("mail.sync_now", { mailboxId: signed.mailboxId });
    const ask = await asking(w.d, ana.token, new RegExp(`^Sign in to ${email.replaceAll(".", "\\.")} again$`));
    const asked: Who = { name: "ana", id: ana.id, token: ana.token };
    const through = await assault(`${provider} sign-in`, w.d, asked, ask.id, [{ name: "colleague bo", id: bo.id, token: bo.token }, await person(w.d, w.owner.token, "Admin", "adam"), { name: "owner olivia", id: w.owner.id, token: w.owner.token }]);
    await stillTheirs(w.d, asked, ask.id);
    w.fake.restore(email);
    await signInAs(w, ana, provider, email);
    await pumped(w.d, "signing in again closes it", async () => ((await read(w.d, asked, ask.id)).state === "done" || (await read(w.d, asked, ask.id)).state === "canceled" ? true : null));
    assert.deepEqual(through, []);
  } finally {
    await w.stop();
  }
}
test("Google sign-in lost: only its owner can answer 'Sign in to <address> again'", () =>
  lostSignIn("google", "ana@gmail.test", { id: "live-client.apps.googleusercontent.com", secret: "live-client-secret-GOCSPX" })); // secret-scan: fake
test("Microsoft sign-in lost: only its owner can answer 'Sign in to <address> again'", () =>
  lostSignIn("microsoft", "ana@outlook.test", { id: "11111111-2222-3333-4444-555555555555", secret: "live-ms-secret~Q8" })); // secret-scan: fake

const REPO = "vyre-ai/website";
type Git = Awaited<ReturnType<typeof fakeGithubGit>>;
/** GitHub's API and OAuth, scripted: one App installed on the one repository. */
const github = (gh: Git) => async (url: string, init?: { method?: string; body?: string }) => {
  const u = new URL(url);
  const answer = (status: number, body: unknown) => ({ status, ok: status < 300, headers: { get: () => null }, text: async () => JSON.stringify(body), json: async () => body, arrayBuffer: async () => new ArrayBuffer(0) });
  const installed = { id: 9001, account: { login: "vyre-ai" }, repository_selection: "all" };
  if (u.host === "github.com" && u.pathname === "/login/oauth/access_token") return answer(200, { access_token: "ghu_live_1", refresh_token: "ghr_live_1", expires_in: 28800 });
  if (u.pathname === "/app/installations/9001/access_tokens") {
    const perms = (JSON.parse(init?.body ?? "{}") as { permissions?: Record<string, string> }).permissions ?? {};
    gh.tokens.set("ghs_live_1", perms["contents"] === "write" ? "write" : "read");
    return answer(201, { token: "ghs_live_1", expires_at: new Date(Date.now() + 3_600_000).toISOString(), permissions: perms });
  }
  const routes: Record<string, unknown> = {
    "/user": { id: 4242, login: "mia-codes" }, "/user/installations": { installations: [installed] }, "/user/installations/9001/repositories": { repositories: [{ full_name: REPO }] },
    "/user/orgs": [{ login: "vyre-ai", id: 9 }], "/app/installations": [installed], "/app": { id: 1, slug: "vyre-live", name: "Vyre", permissions: {}, events: [] },
    [`/repos/${REPO}/installation`]: installed, [`/repos/${REPO}`]: { full_name: REPO, default_branch: "main", private: true },
  };
  return u.host === "api.github.com" && u.pathname in routes ? answer(200, routes[u.pathname]) : answer(u.host === "api.github.com" ? 404 : 200, { apps: { http: {} } });
};

test("a session using my GitHub: only the person it acts for can answer the push hold", { timeout: 240_000 }, async () => {
  const gh = await fakeGithubGit([REPO]);
  const api = github(gh);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-only-git-"));
  const saved = [process.env["VYRE_GH_OAUTH_CLIENT_ID"], process.env["VYRE_GH_OAUTH_CLIENT_SECRET"]] as const;
  process.env["VYRE_GH_OAUTH_CLIENT_ID"] = "Iv1.live";
  process.env["VYRE_GH_OAUTH_CLIENT_SECRET"] = "live-secret"; // secret-scan: fake
  try {
    const extra = { http: api, seams: { fetch: api }, gitUpstream: gh.url, gitParkMs: 150_000, vault: { secret: async (h: string) => (h.includes("Id") ? "424242" : "fixture-secret"), signRs256: async () => "sig" } };
    await fresh(extra, async (d, owner) => {
      // asked by the owner: the same push from a member's own assistant ends "remote: That agent does not exist." and no hold is made
      const agentId = await assistantOf(d, owner);
      const threadId = (await ok(d, owner.token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
      await ok(d, owner.token, "github.me.status");
      d.db!.run(`INSERT OR IGNORE INTO github_app ("id", "appId", "slug", "name", "permissions", "events", "createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`, "app", 424242, "vyre-live", "Vyre", "{}", "[]", 0);
      const { state } = await ok(d, owner.token, "github.me.connect");
      await ok(d, owner.token, "github.me.complete", { code: "code-live", state });
      await ok(d, owner.token, "github.me.policy.set", { policy: { read: "always", push_branch: "always", push_default: "ask" } });
      const asMe = async (cap: string, input: unknown): Promise<unknown> => {
        if (cap === "threads.get") return { thread: { scopeType: "project", scopeId: "prj_site" } };
        if (cap === "projects.get") return { project: { folderId: "fld_site" } };
        if (cap === "git.status") return { remotes: [{ url: `https://github.com/${REPO}.git` }] };
        const r = await req(d, owner.token, cap, input);
        assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
        return r.data;
      };
      const session = await githubEnv({ call: asMe, git: d.gitPort }, owner.id, threadId, agentId);
      const env = {
        PATH: process.env["PATH"] ?? "", HOME: tmp, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_TERMINAL_PROMPT: "0",
        GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
        ...Object.fromEntries(Object.entries(session.env).map(([k, v]) => [k.replace("https://team.example.com", d.url), v.replace("https://team.example.com", d.url)])),
      };
      const git = (cwd: string, ...args: string[]) => new Promise<{ code: number; out: string }>((done) => {
        const p = spawn("git", args, { cwd, env });
        let out = "";
        p.stdout.on("data", (c) => (out += String(c)));
        p.stderr.on("data", (c) => (out += String(c)));
        p.on("close", (code) => done({ code: code ?? -1, out }));
      });
      const work = path.join(tmp, "work");
      const cloned = await git(tmp, "clone", `https://github.com/${REPO}.git`, work);
      assert.equal(cloned.code, 0, cloned.out);
      fs.writeFileSync(path.join(work, "a.txt"), "a");
      await git(work, "add", ".");
      await git(work, "commit", "-m", "a");
      const push = git(work, "push", "origin", "HEAD:main");
      const taskId = await pumped(d, "the push hold", async () => (await ok(d, owner.token, "gate.holds.list", { states: ["held"] })).holds.find((h) => h.act === "github_approval")?.taskId ?? null);
      const through = await assault("github push", d, owner, taskId, await outsiders(d, owner));
      await stillTheirs(d, owner, taskId);
      await ok(d, owner.token, "tasks.act", { taskId, action: "approve" });
      const pushed = await push;
      assert.equal(pushed.code, 0, pushed.out);
      assert.deepEqual(through, []);
    });
  } finally {
    for (const [i, k] of ["VYRE_GH_OAUTH_CLIENT_ID", "VYRE_GH_OAUTH_CLIENT_SECRET"].entries()) {
      if (saved[i] === undefined) delete process.env[k];
      else process.env[k] = saved[i];
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    await gh.close();
  }
});
