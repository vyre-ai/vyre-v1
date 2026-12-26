// The try of a release's own package before anything is signed: the last beta's server starts, gets a little data, is stopped in the middle of an answer and becomes the new version, and then a person
// goes on working on it. Everything runs from the packages themselves (compose file, Caddy file, images by digest), as on a customer's server.
//   node scripts/release/try.ts --new <folder with the new server package> --old <folder with the last beta's> [--keep] [--dev-license]
// Exit 0 when every step held, 1 at the first that did not (with the server's last lines). It ends itself after five minutes and removes what it started. Needs Linux, Docker with compose and the
// packages of the repository (npm ci); no key and no secret: the agents are answered by a stand-in on this machine (try-model.ts).
// Not covered: `vyre-server update` itself (signature, backup, going back), which scripts/install has its own tests for. The switch here is the one it makes: stop, then start from the new files.
import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { makeBundle } from "../../client/src/crypto/keys.ts";
import { isServerTarball } from "./pack.ts";
import { answerTo, MODEL, startModel } from "./try-model.ts";
import type { TryModel } from "./try-model.ts";

const LIMIT_MS = 5 * 60_000;
/** Whether agents may work in this try. A release build lets none work without a license, and there is none for a try: then the steps that need an agent are left out, and said by name. */
const agents = process.argv.includes("--dev-license");
type Json = Record<string, any>; // standard-ok: answers of a running server, read by a release tool

const run = promisify(execFile);
const arg = (name: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  const v = at < 0 ? undefined : process.argv[at + 1];
  if (v === undefined || v.startsWith("--")) {
    console.error("usage: node scripts/release/try.ts --new <folder> --old <folder> [--keep] [--dev-license]");
    process.exit(2);
  }
  return v;
};
const dirs = { old: arg("old"), new: arg("new") };
const space = `spc_${crypto.randomBytes(12).toString("hex")}`; // the installer names the Space before the first start; the new version is told the same
const project = `vyre-try-${process.pid}`;
const modelNet = `${project}-model`;
const work = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-try-"));
const rand = (n: number): string => crypto.randomBytes(n).toString("base64url");

// ---- the package: unpacked, and run with its own compose file

interface Package {
  dir: string;
  version: string;
}
function unpack(which: "old" | "new"): Package {
  const found = fs.readdirSync(dirs[which]).filter(isServerTarball);
  if (found.length !== 1) throw new Error(`${dirs[which]} holds ${found.length} server packages, not one`);
  const file = path.join(dirs[which], found[0]!);
  const to = path.join(work, which);
  fs.mkdirSync(to);
  execFileSync("tar", ["-xzf", file, "-C", to]);
  const top = fs.readdirSync(to);
  if (top.length !== 1) throw new Error(`${file} holds ${top.length} folders, not one`);
  const dir = path.join(to, top[0]!);
  // what the installer writes: the images by digest, and ports of this machine only
  fs.writeFileSync(
    path.join(dir, "compose.env"),
    `${fs.readFileSync(path.join(dir, "images.lock"), "utf8")}VYRE_SPACE=${space}\nVYRE_BIND=${bind}\nVYRE_PORT=${port}\n`,
  );
  // agents need a license. A build that is not a release may run without one when told so (kernel/src/license/dev.ts); a release build refuses to start with this flag
  if (agents) fs.writeFileSync(path.join(dir, "vyre.env"), "VYRE_DEV_LICENSE=1\n");
  // the one thing beside the package: a second network, where the stand-in model answers
  fs.writeFileSync(
    path.join(dir, "try.yml"),
    `services:\n  vyred:\n    networks: [default, model]\nnetworks:\n  model:\n    external: true\n    name: ${modelNet}\n`,
  );
  return { dir, version: fs.readFileSync(path.join(dir, "VERSION"), "utf8").trim() };
}
/** Goes off when the try is told to end: whatever Docker is still doing for a step is ended first, so nothing starts again behind the cleaning. */
const halt = new AbortController();
const compose = (p: Package, ...args: string[]): Promise<{ stdout: string }> => composeUntil(p, halt.signal, ...args);
const composeUntil = (p: Package, signal: AbortSignal | undefined, ...args: string[]): Promise<{ stdout: string }> =>
  run(
    "docker",
    ["compose", "-p", project, "--env-file", "compose.env", "-f", "compose.server.yml", "-f", "try.yml", ...args],
    { cwd: p.dir, maxBuffer: 64 << 20, ...(signal ? { signal } : {}) },
  );
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
const port = await freePort();
const bind = `127.${10 + (process.pid % 200)}.${(process.pid >> 8) % 250}.7`; // an address of this machine only, so ports 80 and 443 meet nobody else's
const base = `http://127.0.0.1:${port}`;

/** A network of its own for the stand-in, in 192.88.99.0/24: a retired range no real server has, and the packaged server sees an endpoint on the internet, as a customer's is. Not one of the three
 * ranges kept for documentation: the sandbox tests use those, and a try left standing there made them fail for everybody (25 Dec 2026). */
let netMade = false;
function makeModelNet(): string {
  for (let i = 0; i < 32; i++) {
    const at = ((process.pid + i) % 32) * 8;
    try {
      execFileSync(
        "docker",
        ["network", "create", "--subnet", `192.88.99.${at}/29`, "--gateway", `192.88.99.${at + 1}`, modelNet],
        { stdio: "pipe" },
      );
      netMade = true;
      return `192.88.99.${at + 1}`;
    } catch (e) {
      if (!/overlap/i.test(String((e as { stderr?: unknown }).stderr))) throw e;
    }
  }
  throw new Error("no free network for the stand-in model");
}

// ---- the server, asked the way the app asks it

let token = "";
async function api(cap: string, input: Json = {}): Promise<Json> {
  const r = await fetch(`${base}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ idempotencyKey: `try-${rand(9)}`, ...input }),
    signal: AbortSignal.timeout(30_000),
  });
  const b = (await r.json().catch(() => ({}))) as Json;
  if (r.status !== 200) throw new Error(`${cap} answered ${r.status}: ${JSON.stringify(b.error ?? b).slice(0, 400)}`);
  return b.data as Json;
}
/** This runs outside a server, so there is no kernel clock to ask. */
const clock = (): number => Date.now(); // standard-ok: a release script beside the server, no kernel clock here
async function until<T>(what: string, seconds: number, look: () => Promise<T | null | undefined | false>): Promise<T> {
  const end = clock() + seconds * 1000;
  for (;;) {
    const v = await look();
    if (v) return v;
    if (clock() > end) throw new Error(`${what}: not after ${seconds} seconds`);
    await wait(250);
  }
}
/** Up, and healthy by the package's own check (which counts Caddy). */
async function up(p: Package): Promise<void> {
  await compose(p, "up", "-d", "--remove-orphans", "--wait", "--wait-timeout", "120");
  const h = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(10_000) });
  if (h.status !== 200) throw new Error(`the health page answered ${h.status}`);
}
const same = (what: string, got: unknown, want: unknown): void => {
  if (JSON.stringify(got) !== JSON.stringify(want))
    throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
};

// ---- a person and an agent

const me = { username: "jordan", password: `${rand(9)}-${rand(9)}` };
let agentId = "";
let chat = "";
let model: TryModel | undefined;
const messages = async (): Promise<Json[]> =>
  (await api("chat.messages.list", { threadId: chat, limit: 200 })).messages as Json[];
const bodies = async (): Promise<string[]> =>
  (await messages()).map((m) => String(m.body ?? "")).filter((b) => b !== "");

async function claim(p: Package): Promise<void> {
  const text = await until("the claim link", 30, async () =>
    compose(p, "exec", "-T", "vyred", "sh", "-c", "cat /data/logs/claim-link.txt 2>/dev/null || true").then((r) =>
      r.stdout.trim(),
    ),
  );
  const link = new URL(text);
  const spaceId = new URLSearchParams(link.hash.slice(1)).get("s") ?? "";
  const made = await makeBundle(me.password, "ABCDEFGH-JKMNPQRS-TVWXYZ23-456789AB", { spaceId });
  await api("identity.claim_owner", {
    code: decodeURIComponent(link.pathname.split("/").pop() ?? ""),
    spaceId,
    ...me,
    displayName: "Jordan Lee",
    deviceName: "Release try",
    deviceClass: "web",
    keys: {
      personKeyByPassword: made.personKeyByPassword,
      ...(made.personKeyByRecovery ? { personKeyByRecovery: made.personKeyByRecovery } : {}),
      publicKey: made.publicKey,
      privateKeyWrapped: made.privateKeyWrapped,
      spaceKeys: made.spaceKeys,
    },
  });
}
async function signIn(): Promise<void> {
  token = "";
  const r = await api("identity.sign_in", { ...me, deviceName: "Release try", deviceClass: "web" });
  token = String(r.session?.token ?? "");
  if (token === "") throw new Error("signing in gave no session");
}
/** Say something to the agent. */
const say = (body: string): Promise<Json> =>
  api("chat.post", { threadId: chat, body, mentions: [{ kind: "agent", id: agentId }] });
async function ask(word: string): Promise<void> {
  await say(`Please echo ${word}`);
  await until(`the answer to "${word}"`, 60, async () =>
    (await messages()).some((m) => m.author?.kind === "agent" && String(m.body).includes(answerTo(`echo ${word}`))),
  );
}
/** A long answer that has really begun: the model is sending it. */
async function askSlow(word: string): Promise<TryModel["asked"][number]> {
  await say(`SLOW please echo ${word}`);
  return until(`the long answer "${word}" to begin`, 60, async () =>
    model!.asked.find((a) => a.words.includes(`echo ${word}`)),
  );
}

// ---- the steps

const t0 = clock();
let last: Package | undefined;
async function step(what: string, f: () => Promise<unknown>): Promise<void> {
  const t = clock();
  const secs = (): string => `${((clock() - t) / 1000).toFixed(1).padStart(5)} s`;
  try {
    halt.signal.throwIfAborted(); // told to end: no step begins behind the cleaning
    await f();
    console.log(`ok   ${secs()}  ${what}`);
  } catch (e) {
    console.log(`RED  ${secs()}  ${what}\n     ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
}
const leftOut: string[] = [];
/** A step that needs an agent at work. */
async function agentStep(what: string, f: () => Promise<unknown>): Promise<void> {
  if (agents) return step(what, f);
  leftOut.push(what);
  console.log(`LEFT OUT     ${what} (no license)`);
}
let cleaning: Promise<void> | undefined;
/** Once, however many ask: the end of the walk, the time limit and a signal may come together. */
const clean = (): Promise<void> => (cleaning ??= takeDown());
async function takeDown(): Promise<void> {
  halt.abort();
  await model?.close();
  if (process.argv.includes("--keep")) {
    console.log(`kept: ${work}, project ${project}, ${base}`);
    return;
  }
  if (last)
    await composeUntil(last, undefined, "down", "-v", "--remove-orphans", "-t", "5").catch((e: unknown) =>
      console.log(`could not remove the try's server: ${String(e)}`),
    );
  if (netMade)
    await run("docker", ["network", "rm", modelNet]).catch((e: unknown) =>
      console.log(`could not remove the try's network: ${String(e)}`),
    );
  fs.rmSync(work, { recursive: true, force: true });
}
async function serverLog(): Promise<void> {
  if (!last) return;
  const log = await compose(last, "logs", "--no-color", "--tail", "60").catch((e: unknown) => ({ stdout: String(e) }));
  console.log(`---- the server's last lines\n${log.stdout}`);
  const own = await compose(
    last,
    "exec",
    "-T",
    "vyred",
    "sh",
    "-c",
    "cat /data/logs/*.log /data/logs/*.jsonl 2>/dev/null | grep -E '\"level\":(40|50|60)' | tail -25",
  ).catch((e: unknown) => ({ stdout: String(e) }));
  console.log(`---- its own warnings and errors\n${own.stdout}`);
  if (chat === "") return;
  const said = await messages().catch((e: unknown) => [{ body: `the chat could not be read: ${String(e)}` }] as Json[]);
  console.log(
    `---- the chat\n${said.map((m) => `${m.author?.kind ?? "?"}: ${JSON.stringify(m).slice(0, 700)}`).join("\n")}`,
  );
  console.log(`---- the stand-in model was asked\n${JSON.stringify(model?.asked)}`);
}

async function walk(): Promise<void> {
  let old!: Package;
  let fresh!: Package;
  let before: string[] = [];
  let projectId = "";
  await step("the two packages open", async () => {
    old = unpack("old");
    fresh = unpack("new");
    console.log(`     from ${old.version} to ${fresh.version}`);
    last = old;
  });
  for (const p of [old, fresh])
    await step(`the images of ${p.version} are here`, () => compose(p, "pull", "--policy", "missing", "-q"));
  await step("the stand-in model listens", async () => {
    model = await startModel(makeModelNet());
  });
  await step(`${old.version} starts`, () => up(old));
  await step("a person claims it and signs in", async () => {
    await claim(old);
    await signIn();
  });
  await step("an agent and a chat with a message", async () => {
    const added = await api("providers.custom_add", {
      name: "Stand-in",
      baseUrl: model!.base,
      models: [MODEL],
      scope: "shared",
    });
    const made = await api("agents.create", { name: "Mira", role: "You answer short questions." });
    agentId = String(made.agent.agentId);
    chat = String(
      (await api("chat.start", { kind: "chat", agentIds: [agentId], title: "Release try chat" })).thread.threadId,
    );
    const accountRef = String(added.provider.handle ?? added.provider.itemId);
    await api("engine.set_model", { threadId: chat, agentId, model: MODEL, provider: added.endpoint.key, accountRef });
    if (!agents) await say("A message without an answer");
  });
  await agentStep("a project, and the agent answers", async () => {
    projectId = String(
      (await api("projects.create", { type: "project", title: "Release try project" })).projectId ?? "",
    );
    await ask("before");
  });
  await agentStep("a long answer has begun", () => askSlow("halfway"));
  await step(`${old.version} is stopped${agents ? " in the middle of it" : ""}`, async () => {
    before = await bodies();
    await compose(old, "stop");
  });
  last = fresh;
  await step(`${fresh.version} starts on the same data`, () => up(fresh));
  await step("the same sign-in still works, and everything is there", async () => {
    const now = await bodies();
    for (const b of before)
      if (!/^Line 1 /.test(b) && !now.includes(b)) throw new Error(`a message is gone: ${b.slice(0, 120)}`);
    same("the agent", (await api("agents.get", { agentId })).agent.name, "Mira");
    if (before.length === 0) throw new Error("there was no message to lose, so this step proves nothing");
    if (agents && !JSON.stringify(await api("projects.list", {})).includes("Release try project"))
      throw new Error(`the project ${projectId} is gone`);
  });
  await step("signing in again with the password", signIn);
  await agentStep("the agent answers", () => ask("after"));
  await agentStep("an answer is stopped, and the next one comes", async () => {
    const one = await askSlow("endless");
    await api("engine.stop", { threadId: chat });
    await until("the model to be told to stop", 15, async () => one.state === "hung up");
    await ask("again");
  });
  await step("the app opens again and shows the same", async () => {
    // as a browser asks for it: the server gives its page only to a request that wants one
    const page = await fetch(`${base}/`, { headers: { accept: "text/html" }, signal: AbortSignal.timeout(10_000) });
    const html = await page.text();
    const script = /<script[^>]+src="([^"]+)"/.exec(html)?.[1];
    if (page.status !== 200 || !script) throw new Error(`the app's page answered ${page.status} without its script`);
    const js = await fetch(new URL(script, `${base}/`), { signal: AbortSignal.timeout(10_000) });
    if (js.status !== 200 || (await js.arrayBuffer()).byteLength < 1000)
      throw new Error(`the app's script answered ${js.status}`);
    const now = await bodies();
    for (const w of agents ? ["before", "after", "again"] : [])
      same(`answers to "${w}"`, now.filter((b) => b.includes(answerTo(`echo ${w}`))).length, 1);
  });
}

// stopped from outside, or the connection it was started over is gone: it still takes down what it started
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const)
  process.on(signal, () => {
    console.log(`RED  stopped with ${signal}`);
    void clean().finally(() => process.exit(1));
  });
for (const out of [process.stdout, process.stderr])
  out.on("error", () => {
    // nobody reads any more, so there is nobody to tell
    void clean().finally(() => process.exit(1));
  });
const limit = setTimeout(() => {
  console.log(`RED  not done after ${LIMIT_MS / 60_000} minutes`);
  void serverLog()
    .then(clean)
    .finally(() => process.exit(1));
}, LIMIT_MS);
let red = false;
try {
  await walk();
} catch {
  red = true; // the step said why
  await serverLog();
}
clearTimeout(limit);
await clean();
if (leftOut.length > 0) console.log(`NOT TRIED, because agents need a license: ${leftOut.join("; ")}`);
console.log(`${red ? "RED" : "All good in what was tried"}, ${((clock() - t0) / 1000).toFixed(0)} seconds`);
process.exit(red ? 1 : 0);
