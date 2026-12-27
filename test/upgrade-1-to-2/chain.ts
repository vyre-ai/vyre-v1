// A company with a past, started on one version after another, each on the data the one before it left. Every version must come up, and so must the last one a second time.
//   node test/upgrade-1-to-2/chain.ts <company .tar.gz made by 1.0> <1.0 checkout> <later checkout>... [--keep] [--no-chats]
// In every release two people also talk with an agent, and the newest version must go on with those chats (chats.ts). --no-chats leaves that out: only chain.test.ts does, whose servers are stand-ins.
// Why more than two versions: a start repairs old data, and the next version may undo what that repair wrote. Beta 6 did not start at a customer for that reason (26 Dec 2026), and a new company never shows it.
// "try:<checkout>" is a release that is known not to start on such a company: it gets its try, and the next version must take over from whatever it left.
// On 1.0 a member first asks for somebody's yes, because the saved companies hold no such request. The company is unpacked in a folder of its own, and the saved file is never touched.
import { spawn, execFileSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { OldChats, aiStarts, lostTools, standIn } from "./chats.ts";

type Json = Record<string, any>; // standard-ok: JSON of unknown shape, read by a test tool
const args = process.argv.slice(2).filter((a) => a !== "--keep" && a !== "--no-chats");
const keep = process.argv.includes("--keep");
const withChats = !process.argv.includes("--no-chats");
const [company, ...versions] = args;
if (!company || versions.length < 2) {
  console.error("usage: node test/upgrade-1-to-2/chain.ts <company .tar.gz> <1.0 checkout> <later checkout>... [--keep]");
  process.exit(2);
}
const START_MS = 10 * 60_000;
const SETTLE_MS = 20 * 60_000;
// not in /tmp: the sandbox an agent runs in lays an empty /tmp over it, and the AI program inside the company's data would be gone
const work = fs.mkdtempSync(path.join("/var/tmp", "vyre-chain-"));
const data = path.join(work, "data");
execFileSync("tar", ["-C", work, "-xzf", company]);
const witness = JSON.parse(fs.readFileSync(path.join(work, "WITNESS.json"), "utf8")) as Json;
// nothing else is on the PATH, so a real Claude Code on this machine is never started
const PATH = `${path.dirname(process.execPath)}:/usr/bin:/bin`;

/** The folder's name: before-tag.sh names each checkout after its release. */
const nameOf = (dir: string): string => path.basename(dir);

interface Server {
  base: string;
  stop: () => Promise<void>;
}
let running: ChildProcess | null = null;
async function start(dir: string, log: string): Promise<Server> {
  const out = fs.openSync(log, "w");
  const child = spawn(
    process.execPath,
    ["host/src/daemon/main.ts", "--role", "space", "--data-dir", data, "--space", String(witness["spaceId"]), "--space-kind", "team", "--space-name", "Fixture", "--host", "127.0.0.1", "--port", "0"],
    { cwd: dir, stdio: ["ignore", out, out], env: { ...process.env, VYRE_DEV_LICENSE: "1", PATH } },
  );
  fs.closeSync(out);
  running = child;
  const gone = (): boolean => child.exitCode !== null || child.signalCode !== null;
  let base = "";
  const end = performance.now() + START_MS;
  for (;;) {
    if (gone()) throw new Error(`the server ended by itself. Its last lines:\n${fs.readFileSync(log, "utf8").trim().split("\n").slice(-12).join("\n")}`);
    // the server picks its own port and names it in its first line, in every release since 1.0
    base = / listening on (http:\/\/\S+)\n/.exec(fs.readFileSync(log, "utf8"))?.[1] ?? "";
    if (base && (await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false))) break;
    if (performance.now() > end) throw new Error(`no answer after ${START_MS / 60_000} minutes`);
    await wait(250);
  }
  return {
    base,
    stop: async () => {
      const ended = new Promise((done) => child.once("exit", done));
      child.kill("SIGTERM");
      await ended;
      running = null;
    },
  };
}

async function call(base: string, token: string | null, cap: string, input: Json): Promise<Json> {
  const r = await fetch(`${base}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ idempotencyKey: `chain:${crypto.randomUUID()}`, ...input }),
  });
  const b = (await r.json().catch(() => ({}))) as Json;
  if (r.status !== 200) throw new Error(`${cap}: ${r.status} ${JSON.stringify(b["error"] ?? b).slice(0, 300)}`);
  return (b["data"] ?? {}) as Json;
}
async function signIn(base: string, who: string): Promise<string> {
  const { username, password } = witness["people"][who] as Json;
  const r = await call(base, null, "identity.sign_in", { username, password, deviceName: "Chain", deviceClass: "web" });
  return String(r["session"]["token"]);
}
/** A member wants the owner's agent to remember something: that waits for the owner's yes. */
async function askForYes(base: string): Promise<string> {
  const { agent } = await call(base, await signIn(base, "owner"), "agents.create", { name: "Spark", role: "You help the team." });
  const priya = await signIn(base, "priya");
  const { fact } = await call(base, priya, "memory.remember", { layer: "person", text: "Dana likes quokkas" });
  const { taskId } = await call(base, priya, "memory.promote", { factId: fact.factId, toLayer: "agent", agentId: agent.agentId ?? agent.id });
  if (!/^tsk_/.test(String(taskId))) throw new Error("no request for a yes was made, so this run would prove nothing");
  return String(taskId);
}
/**
 * Waits until every background job of the server has read all that happened before now. The largest saved company was packed in the middle of its work, with some 150,000 changes still to read,
 * and a server lets agents wait until that is done. A company that ran for months has no such pile, so 1.0 clears it before anything is measured.
 */
async function settled(): Promise<number> {
  const from = performance.now();
  const one = (file: string, sql: string): number => {
    const db = new DatabaseSync(path.join(data, file), { readOnly: true });
    try {
      return Number((db.prepare(sql).get() as { n: number }).n);
    } finally {
      db.close();
    }
  };
  const head = one("events.db", "SELECT max(seq) AS n FROM events");
  for (;;) {
    const behind = one("modules.db", `SELECT count(*) AS n FROM host_hook_cursor WHERE seq < ${head}`);
    if (behind === 0) return performance.now() - from;
    if (performance.now() - from > SETTLE_MS) throw new Error(`${behind} background jobs had not read everything after ${SETTLE_MS / 60_000} minutes`);
    await wait(1000);
  }
}
/** How many rights the starts so far gave and took away on requests. Read with the server stopped. */
function repairs(): string {
  const db = new DatabaseSync(path.join(data, "events.db"), { readOnly: true });
  try {
    const rows = db.prepare(`SELECT type, count(*) AS n FROM events WHERE id LIKE 'evt\\_res\\_named\\_%' ESCAPE '\\' GROUP BY type ORDER BY type`).all() as { type: string; n: number }[];
    return rows.map((r) => `${r.type} ${r.n}`).join(", ") || "none";
  } finally {
    db.close();
  }
}

const row = [...versions, versions.at(-1)!];
let red = false;
let request = "";
const chats = new OldChats(witness, call);
/** The chats of this start: made on a release, gone on with on the newest version. */
async function talk(base: string, i: number, name: string): Promise<string[]> {
  if (!withChats) return [];
  chats.longest = 0;
  if (i < versions.length - 1) await chats.begin(base, name);
  else return chats.goOn(base, i === versions.length - 1 ? "at once" : "a second time");
  return [];
}
try {
  for (const [i, word] of row.entries()) {
    const mayFail = word.startsWith("try:");
    const dir = mayFail ? word.slice("try:".length) : word;
    const name = `${i + 1}. ${nameOf(dir)}${i === row.length - 1 ? ", a second time" : ""}`;
    const t0 = performance.now();
    try {
      if (withChats) standIn(data, dir);
      const s = await start(dir, path.join(work, `server-${i + 1}.log`));
      const took = ((performance.now() - t0) / 1000).toFixed(1);
      if (i === 0) request = await askForYes(s.base);
      if (i > 0) for (const who of ["owner", "priya"]) await call(s.base, await signIn(s.base, who), "tasks.get", { taskId: request });
      if (i === 0 && withChats) console.log(`     1.0 read what was left over in the saved company in ${((await settled()) / 1000).toFixed(1)} s`);
      const faults = await talk(s.base, i, nameOf(dir));
      await s.stop();
      if (withChats && i >= versions.length - 1) faults.push(...new Set(lostTools(aiStarts(data))));
      if (faults.length > 0) throw new Error(`the chats of before:\n  ${faults.join("\n  ")}`);
      console.log(`ok   ${name}: up after ${took} s${withChats ? `; longest wait for an answer ${(chats.longest / 1000).toFixed(1)} s` : ""}; rights on tasks written by starts so far: ${repairs()}`);
    } catch (e) {
      if (mayFail && i < versions.length - 1) {
        running?.kill("SIGKILL");
        console.log(`fail ${name}: as known. ${(e as Error).message.split("\n").at(-1)}`);
        continue;
      }
      red = true;
      console.log(`RED  ${name}: ${(e as Error).message}`);
      break;
    }
  }
} finally {
  running?.kill("SIGKILL");
  if (keep) console.log(`kept: ${work}`);
  else fs.rmSync(work, { recursive: true, force: true });
}
console.log(red ? "RED: this version does not start on a company with a past, or does not go on with its chats" : `All started, and the request made on the first version still opens for the one who asked and the owner${withChats ? `. The ${chats.made.length} chats of before go on` : ""}`);
process.exit(red ? 1 : 0);
