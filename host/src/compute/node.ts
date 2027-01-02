// A computer that joins a Space for compute (`vyred --role compute --server <address> --join <code>`). It is a guest: it dials out, holds no event log, no replica and no Vault, and keeps only two small
// files in its data directory, its own key and what the Space handed it. First run: make an Ed25519 key, ask to join with the one-time code, print the name and the 8-character fingerprint a person
// compares when they approve, then wait. Once approved it holds one credential and reports in on a short cycle; a 401 means it was removed, so it forgets everything and stops.
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { dialPort } from "../seams/port-fetch.ts";
import type { PortRequest } from "../seams/port-fetch.ts";

export type NodeFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string | Uint8Array; signal?: AbortSignal },
) => Promise<{ status: number; json(): Promise<unknown> }>;

export interface NodeDeps {
  server: string;
  join?: string | undefined;
  dataDir: string;
  name: string;
  fetch: NodeFetch;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  now(): number;
  log(line: string): void;
  facts(): { os: string; arch: string; docker: boolean; version: string };
  signal: AbortSignal;
  /** how often an unapproved computer asks, and an admitted one reports, in milliseconds */
  pollMs?: number;
  /** Opens a WebSocket (the live view). Default: the platform's WebSocket, which takes request headers on node. A test or another runtime passes its own. */
  socket?(url: string, headers?: Record<string, string>): NodeSocket;
  /** Makes what runs a job on this machine (the agent computers module's Docker host, behind its host seam). It gets the one door into an agent's home that a job's token opens. Without it the node takes no jobs. */
  makeHost?(link: HomeLink): { run(kind: string, input: unknown): Promise<unknown> };
  /**
   * Runs the CLI engine of a turn pinned to this computer. The Space sends the program, folder and environment over the live socket and gets the output back; the sign-in it fills into the
   * environment lives only in this process's environment, never on disk here. Without it this computer takes no turns.
   */
  cliLauncher?: NodeLauncher;
}
export type NodeEnd = "stopped" | "declined" | "removed";

/** A CLI engine process on this machine (structural: the host never imports the agent package). */
export interface NodeProc {
  readonly pid: number | undefined;
  readonly stdout: AsyncIterable<Uint8Array | string>;
  write(data: string): Promise<void>;
  endInput(): void;
  readonly exited: Promise<{ code: number | null; signal: string | null }>;
  stderrTail(): string;
  kill(signal?: "SIGTERM" | "SIGKILL"): void;
}
/** Starts a CLI engine process here, inside this machine's sandbox. Rejects with an `error.code` of engine.* when it cannot (not installed, no sandbox). */
export interface NodeLauncher {
  spawn(spec: { argv: readonly string[]; cwd?: string; at?: string; env: Readonly<Record<string, string>> }): Promise<NodeProc>;
  /** The folder an engine for this person and process works in, made if missing, laid out the way this machine's sandbox requires (modules/engine/sandbox.ts workFolder: short hashed
   *  segments on Windows). Without it: `<data dir>/work/<person>/<process>`, the Mac and Linux layout. */
  workFolder?(person: string, proc: string): string;
}
const LOOPBACK = /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+/g;
/** The environment variable a spawn carries its network rule in (sandbox/src/egress-policy.ts RULE_ENV); kept as a string here, the host does not import the sandbox. */
export const RULE_ENV = "VYRE_EGRESS_RULE";
/** A person or thread id as a folder name, the way the engine's sandbox names them (modules/engine/sandbox.ts part). */
const safePart = (id: string): string => {
  const s = id.replace(/[^a-zA-Z0-9_-]/g, "_");
  return s === "" || s === "." || s === ".." ? "node" : s;
};
/** The Space's address as "host:port", the way a rule's `space` holds it. */
export function spaceTargetOf(server: string): string | null {
  try {
    const u = new URL(server);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.hostname.toLowerCase()}:${u.port !== "" ? u.port : u.protocol === "https:" ? "443" : "80"}`;
  } catch {
    return null;
  }
}
/** The turn's network rule with the Space's own address added (or the default, anything public, with it). A rule that is not JSON is left as it is: the sandbox refuses it and the turn says why. */
export function withSpace(rule: string | undefined, server: string): string {
  const space = spaceTargetOf(server);
  let r: Record<string, unknown> = { egress: "public" };
  if (rule !== undefined && rule !== "") {
    try {
      const v = JSON.parse(rule) as unknown;
      if (v === null || typeof v !== "object" || Array.isArray(v)) return rule;
      r = v as Record<string, unknown>;
    } catch {
      return rule;
    }
  }
  return JSON.stringify(space === null ? r : { ...r, space });
}
const MAX_PROCS = 16;
/** Bytes of a response in one frame; base64 of this stays under the Space's frame limit. */
const PORT_CHUNK = 2 * 1024 * 1024;
/** The questions the Space may ask this machine over the live socket. Anything else is refused. */
const ASKS: ReadonlySet<string> = new Set(["siteLogs", "edge", "docker"]);

/**
 * A job that gives an agent computer its Vault channel carries the address to ask, as the Space sees itself (its Docker gateway); from this computer the Space is at the address it joined by.
 * Only the origin changes: the path, and the token, stay as the Space made them.
 */
export function withServerOrigin(input: unknown, server: string): unknown {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return input;
  const o = input as Record<string, unknown>;
  if (typeof o["fillUrl"] !== "string") return input;
  try {
    const u = new URL(o["fillUrl"]);
    return { ...o, fillUrl: `${server.replace(/\/+$/, "")}${u.pathname}${u.search}` };
  } catch {
    return input;
  }
}

/** The part of a WebSocket the live view uses. */
export interface NodeSocket {
  send(data: string | Uint8Array): void;
  close(): void;
  readonly bufferedAmount: number;
  onOpen(f: () => void): void;
  onMessage(f: (data: string | Uint8Array) => void): void;
  onClose(f: () => void): void;
}

interface PlatformSocket {
  binaryType: string;
  readonly bufferedAmount: number;
  send(data: string | Uint8Array): void;
  close(): void;
  addEventListener(type: string, f: (ev: { data?: unknown }) => void): void;
}
export function platformSocket(url: string, headers?: Record<string, string>): NodeSocket {
  const WS = (globalThis as unknown as { WebSocket: new (url: string, opts?: unknown) => PlatformSocket }).WebSocket;
  const ws = new WS(url, headers ? { headers } : undefined);
  ws.binaryType = "arraybuffer";
  return {
    send: (data) => ws.send(data),
    close: () => {
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    },
    get bufferedAmount() {
      return ws.bufferedAmount;
    },
    onOpen: (f) => ws.addEventListener("open", () => f()),
    onMessage: (f) =>
      ws.addEventListener("message", (ev) =>
        f(typeof ev.data === "string" ? ev.data : new Uint8Array(ev.data as ArrayBuffer)),
      ),
    onClose: (f) => {
      let done = false;
      const once = (): void => {
        if (!done) {
          done = true;
          f();
        }
      };
      ws.addEventListener("close", once);
      ws.addEventListener("error", once);
    },
  };
}

/** Up to this many bytes a file goes up inside a JSON home call (base64 must stay under the route's 4 MB). */
const INLINE_PUT = 2 * 1024 * 1024;
const VIEW_ID = /^viw_[a-f0-9]{32}$/;
const COMPUTER_ID = /^cmt_[a-z0-9]{1,64}$/;
const MAX_LIVE_VIEWS = 8;
const VIEW_BACKLOG = 2 * 1024 * 1024;

/** A job in a poll answer. The token is the job's own: it reaches this computer's home, as this agent, for the length of the job. */
export interface NodeJob {
  jobId: string;
  computerId: string;
  agentId: string;
  kind: string;
  input: unknown;
  token: string;
}

/** The home mirror's way back to the Space: a call on Files as the agent, and bytes to an upload slot. Both ride the token of the job being run, so neither works outside one. */
export interface HomeLink {
  call(agentId: string, cap: string, input: unknown): Promise<unknown>;
  put(url: string, bytes: Uint8Array): Promise<void>;
}

/** What the node keeps about each job: it was started, and how it ended. A job it has an answer for is never run again; one it started and has no answer for is reported as interrupted, not repeated. */
interface JobRecord {
  state: "started" | "done" | "failed";
  result?: unknown;
  error?: string;
  reported: boolean;
  at: number;
}
const JOB_KEEP_MS = 24 * 3_600_000;
const JOB_KEEP_MAX = 500;

const FP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const b64 = (b: ArrayBuffer | Uint8Array): string => Buffer.from(b as ArrayBuffer).toString("base64");

/** The same eight characters the Space shows its approver: a hash of the public key, as ABCD-EFGH. */
export async function fingerprintOf(publicKey: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", Buffer.from(publicKey, "base64")));
  const chars = Array.from(digest.slice(0, 8), (x) => FP_ALPHABET[x % FP_ALPHABET.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

interface KeyFile {
  privateKey: string;
  publicKey: string;
}
interface StateFile {
  serverId: string;
  fingerprint: string;
  credential?: string;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}
function writePrivate(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
}

async function loadKey(dir: string): Promise<{ key: KeyFile; sign(text: string): Promise<string> }> {
  const file = path.join(dir, "compute-key.json");
  let key = readJson<KeyFile>(file);
  if (!key) {
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    key = {
      privateKey: b64(await crypto.subtle.exportKey("pkcs8", pair.privateKey)),
      publicKey: b64(await crypto.subtle.exportKey("raw", pair.publicKey)),
    };
    writePrivate(file, key);
  }
  const priv = await crypto.subtle.importKey(
    "pkcs8",
    Buffer.from(key.privateKey, "base64"),
    { name: "Ed25519" },
    false,
    ["sign"],
  );
  return {
    key,
    sign: async (text) => b64(await crypto.subtle.sign({ name: "Ed25519" }, priv, new TextEncoder().encode(text))),
  };
}

/**
 * The engine processes a Space starts on this machine over its live socket (cli_spawn, cli_in, cli_end, cli_kill), shared by a server that joined (runComputeNode) and a person's own computer
 * (device-link.ts). `person`, when given, is the only person whose turns this machine runs: a spawn naming anyone else is refused here, the second lock after the Space's own.
 */
export function cliRelay(o: {
  launcher?: NodeLauncher;
  dataDir: string;
  server: string;
  log(line: string): void;
  person?: () => string | null;
}): {
  frame(m: Record<string, unknown>, say: (m: Record<string, unknown>) => void): void;
  killAll(): void;
  stopAll(): Promise<void>;
  running(): number;
} {
  const procs = new Map<string, NodeProc>();
  // every engine's run, from its spawn to its folder removed: stopAll waits for them all
  const runs = new Set<Promise<void>>();
  let stopping = false;
  /** The Space's loopback address means nothing here: its tools are reached at the address this computer joined by. */
  const toSpace = (v: string): string => v.replace(LOOPBACK, o.server);
  function frame(m: Record<string, unknown>, say: (m: Record<string, unknown>) => void): void {
    const proc = typeof m["proc"] === "string" && /^prc_[a-f0-9]{24}$/.test(m["proc"]) ? m["proc"] : "";
    if (!proc) return;
    if (m["t"] === "cli_spawn") {
      const argv = Array.isArray(m["argv"])
        ? (m["argv"] as unknown[]).filter((x): x is string => typeof x === "string")
        : [];
      const envIn = m["env"] && typeof m["env"] === "object" ? (m["env"] as Record<string, unknown>) : {};
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(envIn)) if (typeof v === "string") env[k] = toSpace(v);
      if (o.person) {
        const mine = o.person();
        if (mine === null || m["person"] !== mine) {
          say({
            t: "cli_failed",
            proc,
            code: "permission.no_grant",
            reason: "This computer runs only its own person's chats.",
          });
          return;
        }
      }
      // the engine reaches Vyre's tools at the Space's own address: the turn's network rule always lets it reach exactly that address and port (sandbox/src/egress-policy.ts `space`)
      env[RULE_ENV] = withSpace(env[RULE_ENV], o.server);
      if (!o.launcher || argv.length === 0 || procs.has(proc) || procs.size >= MAX_PROCS) {
        say({
          t: "cli_failed",
          proc,
          code: "engine.cli_failed",
          reason: "This computer cannot run an engine right now.",
        });
        return;
      }
      if (stopping) {
        say({ t: "cli_failed", proc, code: "engine.cli_failed", reason: "This computer is stopping." });
        return;
      }
      const launcher = o.launcher;
      const at = typeof m["at"] === "string" && m["at"] !== "" ? m["at"] : null;
      const run = (async () => {
        try {
          // the folder the Space named is the Space's own; an engine here works in a folder of this computer's, made per process, laid out the way this machine's sandbox requires:
          // the launcher's own (modules/engine/sandbox.ts workFolder: <data dir>\w\<hash>\<hash> on Windows, <data dir>/work/<person>/<process> elsewhere), so the engine module's own launcher
          // accepts it and nothing else is reachable
          const who = typeof m["person"] === "string" && m["person"] !== "" ? m["person"] : "node";
          let cwd: string;
          if (launcher.workFolder) cwd = launcher.workFolder(who, proc);
          else {
            cwd = path.join(o.dataDir, "work", safePart(who), proc);
            fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
          }
          // a chat that works in one of the person's own folders starts there; `cwd` stays this computer's own, and only that is removed at the end
          if (at !== null && !path.isAbsolute(at)) throw new Error("That folder is not one on this computer.");
          const p = await launcher.spawn({ argv: argv.map(toSpace), cwd, env, ...(at !== null ? { at } : {}) });
          procs.set(proc, p);
          if (stopping) p.kill("SIGKILL"); // started while this computer was stopping: it ends at once
          o.log(`engine ${proc} started: ${path.basename(String(argv[0]))}`);
          say({ t: "cli_started", proc, ...(p.pid !== undefined ? { pid: p.pid } : {}), ...(at !== null ? { at: true } : {}) });
          const out = (async () => {
            for await (const chunk of p.stdout)
              say({
                t: "cli_out",
                proc,
                data: Buffer.from(typeof chunk === "string" ? chunk : chunk).toString("base64"),
              });
          })();
          const exit = await p.exited;
          await out.catch(() => undefined);
          const tail = p.stderrTail();
          if (tail) say({ t: "cli_out", proc, err: true, data: Buffer.from(tail).toString("base64") });
          procs.delete(proc);
          fs.rmSync(cwd, { recursive: true, force: true });
          o.log(`engine ${proc} ended: ${exit.code ?? exit.signal ?? "unknown"}`);
          say({ t: "cli_exit", proc, code: exit.code, signal: exit.signal });
        } catch (e) {
          procs.delete(proc);
          const code =
            typeof (e as { code?: unknown }).code === "string" &&
            String((e as { code: string }).code).startsWith("engine.")
              ? (e as { code: string }).code
              : "engine.cli_failed";
          say({
            t: "cli_failed",
            proc,
            code,
            reason: (e instanceof Error ? e.message : "The engine could not start.").slice(0, 300),
          });
        }
      })();
      runs.add(run);
      void run.finally(() => runs.delete(run));
      return;
    }
    const p = procs.get(proc);
    if (!p) return;
    if (m["t"] === "cli_in" && typeof m["data"] === "string")
      void p.write(Buffer.from(m["data"], "base64").toString("utf8")).catch(() => undefined);
    else if (m["t"] === "cli_end") p.endInput();
    else if (m["t"] === "cli_kill") p.kill(m["signal"] === "SIGKILL" ? "SIGKILL" : "SIGTERM");
  }
  const killAll = (): void => {
    for (const p of procs.values()) p.kill("SIGKILL");
  };
  return {
    frame,
    killAll,
    running: () => procs.size,
    /** Ends every engine and waits until each has exited and its work folder is gone; no new one starts after. */
    async stopAll() {
      stopping = true;
      killAll();
      while (runs.size > 0) await Promise.all([...runs]);
    },
  };
}

export async function runComputeNode(d: NodeDeps): Promise<NodeEnd> {
  const server = d.server.replace(/\/+$/, "");
  const pollMs = d.pollMs ?? 3_000;
  const post = async (
    p: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; data: any }> => {
    // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await d.fetch(`${server}${p}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: d.signal,
    });
    const j = (await r.json().catch(() => ({}))) as { data?: unknown };
    return { status: r.status, data: j.data ?? j };
  };
  const stateFile = path.join(d.dataDir, "compute-state.json");
  const { key, sign } = await loadKey(d.dataDir);
  let state = readJson<StateFile>(stateFile);
  const forget = (): void => {
    try {
      fs.rmSync(stateFile, { force: true });
      fs.rmSync(path.join(d.dataDir, "compute-key.json"), { force: true });
    } catch {
      /* nothing to forget */
    }
  };

  if (!state) {
    if (!d.join)
      throw new Error(
        "this computer has not joined a Space yet: give --join with the one-time code from Console, Network, Add a computer",
      );
    const asked = await post("/v1/network/enroll", {
      code: d.join,
      publicKey: key.publicKey,
      name: d.name,
      facts: d.facts(),
    });
    if (asked.status !== 200)
      throw new Error(
        `the Space did not accept the join code (${asked.status}): ${String(asked.data?.error?.message ?? "the code is wrong, used or expired")}`,
      );
    state = { serverId: String(asked.data.serverId), fingerprint: String(asked.data.fingerprint) };
    writePrivate(stateFile, state);
    d.log(
      `Asked to join as "${d.name}". Fingerprint ${state.fingerprint}. Waiting for a person to approve it in Console, Network.`,
    );
  } else if (!state.credential) {
    d.log(`Waiting for approval. Fingerprint ${state.fingerprint}.`);
  }

  // waiting: ask, signed, until a person decides
  while (!state.credential) {
    if (d.signal.aborted) return "stopped";
    const at = d.now();
    const r = await post("/v1/network/enroll_status", {
      serverId: state.serverId,
      at,
      signature: await sign(`vyre-enroll:${state.serverId}:${at}`),
    }).catch(() => null);
    if (r && r.status === 200) {
      if (r.data.state === "declined") {
        d.log("The Space turned this computer away.");
        forget();
        return "declined";
      }
      if (r.data.state === "revoked") {
        d.log("This computer was removed from the Space.");
        forget();
        return "removed";
      }
      if (r.data.state === "approved" && typeof r.data.credential === "string") {
        state = { ...state, credential: r.data.credential };
        writePrivate(stateFile, state);
        d.log("Approved. This computer is part of the Space now.");
        break;
      }
    } else if (r && r.status >= 400 && r.status < 500) {
      d.log("The Space does not know this computer any more.");
      forget();
      return "removed";
    }
    await d.sleep(pollMs, d.signal).catch(() => undefined);
  }

  // admitted: report in on a short cycle, take the jobs the Space has for this computer, answer them; a plain 401 means it was removed
  const credential = state.credential as string;
  const jobsFile = path.join(d.dataDir, "compute-jobs.json");
  const records = new Map<string, JobRecord>(Object.entries(readJson<Record<string, JobRecord>>(jobsFile) ?? {}));
  const saveRecords = (): void => {
    const at = d.now();
    for (const [id, r] of records)
      if (r.state !== "started" && r.reported && at - r.at > JOB_KEEP_MS) records.delete(id);
    while (records.size > JOB_KEEP_MAX) records.delete(records.keys().next().value as string);
    const tmp = `${jobsFile}.tmp`;
    fs.mkdirSync(d.dataDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(records)), { mode: 0o600 });
    fs.renameSync(tmp, jobsFile);
  };
  const als = new AsyncLocalStorage<{ token: string; computerId: string }>();
  const door = (): { token: string; computerId: string } => {
    const at = als.getStore();
    if (!at) throw new Error("the home is reachable only from inside a job");
    return at;
  };
  const link: HomeLink = {
    async call(_agentId, cap, input) {
      const at = door();
      const r = await post(
        "/compute/home",
        { token: at.token, computerId: at.computerId, cap, input },
        { authorization: `Bearer ${credential}` },
      );
      if (r.status !== 200) throw new Error(String(r.data?.error?.message ?? `the Space refused ${cap} (${r.status})`));
      return r.data.output;
    },
    async put(url, bytes) {
      const at = door();
      if (bytes.length > INLINE_PUT) {
        // too big for a JSON home call: a recording's video goes raw to the recording route, which only a saveRecording job may use
        const q = new URLSearchParams({ token: at.token, computerId: at.computerId, url });
        const r = await d.fetch(`${server}/compute/recording?${q}`, {
          method: "POST",
          headers: { "content-type": "application/octet-stream", authorization: `Bearer ${credential}` },
          body: bytes as never,
          signal: d.signal,
        });
        if (r.status !== 200) throw new Error(`the Space refused the upload (${r.status})`);
        return;
      }
      const r = await post(
        "/compute/home",
        {
          token: at.token,
          computerId: at.computerId,
          cap: "put_upload",
          input: { url, base64: Buffer.from(bytes).toString("base64") },
        },
        { authorization: `Bearer ${credential}` },
      );
      if (r.status !== 200)
        throw new Error(String(r.data?.error?.message ?? `the Space refused the upload (${r.status})`));
    },
  };
  const host = d.makeHost?.(link);
  const wipeMirror = (agentId: string): void => {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(agentId)) return;
    try {
      fs.rmSync(path.join(d.dataDir, "computers", agentId), { recursive: true, force: true });
    } catch {
      /* a copy that could not be wiped is wiped at the next sleep */
    }
  };
  const forgetAll = (): void => {
    forget();
    try {
      fs.rmSync(jobsFile, { force: true });
      fs.rmSync(path.join(d.dataDir, "computers"), { recursive: true, force: true });
    } catch {
      /* nothing left to wipe */
    }
  };
  const inflight = new Set<string>();
  const lanes = new Map<string, Promise<void>>(); // one computer's jobs run one after another
  let removed = false;

  /** Tell the Space how a job ended. A reply that is lost leaves the record unreported; it is sent again next cycle, and the Space keeps the first answer only. */
  async function report(jobId: string): Promise<void> {
    const r = records.get(jobId);
    if (!r || r.state === "started") return;
    const sent = await post(
      "/compute/result",
      {
        jobId,
        ok: r.state === "done",
        ...(r.state === "done"
          ? { result: r.result ?? null }
          : { error: r.error ?? "The computer could not do that." }),
      },
      { authorization: `Bearer ${credential}` },
    ).catch(() => null);
    if (sent && sent.status === 401) {
      removed = true;
      return;
    }
    if (sent && (sent.status === 200 || sent.status === 404)) {
      r.reported = true;
      saveRecords();
    }
  }
  async function run(job: NodeJob): Promise<void> {
    try {
      if (!host) throw new Error("This computer does not take jobs yet.");
      const result = await als.run({ token: job.token, computerId: job.computerId }, () =>
        host.run(job.kind, withServerOrigin(job.input, server)),
      );
      // The copy of an agent's home on this machine is a working mirror: Files holds the truth. It is wiped when the computer sleeps, but only after the sync that closed the session finished (a pass
      // that left anything undone keeps it, and the next wake syncs it), and always when the computer is removed.
      if (
        (job.kind === "stop" && (result as { homeSynced?: unknown } | null)?.homeSynced === true) ||
        job.kind === "remove"
      )
        wipeMirror(job.agentId);
      records.set(job.jobId, { state: "done", result, reported: false, at: d.now() });
    } catch (e) {
      records.set(job.jobId, {
        state: "failed",
        error: (e instanceof Error ? e.message : "The computer could not do that.").slice(0, 400),
        reported: false,
        at: d.now(),
      });
    }
    saveRecords();
    inflight.delete(job.jobId);
    await report(job.jobId);
  }
  function take(job: NodeJob): void {
    if (inflight.has(job.jobId)) return; // still running: this poll keeps its lease
    const known = records.get(job.jobId);
    if (known && known.state !== "started") {
      void report(job.jobId);
      return;
    } // answered already (the reply was lost): say it again, never run it again
    if (known && known.state === "started") {
      // started and never answered: this process died in the middle; whatever it did is not done twice
      records.set(job.jobId, {
        state: "failed",
        error: "This computer stopped in the middle of that, so it was not run again.",
        reported: false,
        at: d.now(),
      });
      saveRecords();
      void report(job.jobId);
      return;
    }
    records.set(job.jobId, { state: "started", reported: false, at: d.now() });
    saveRecords();
    inflight.add(job.jobId);
    const lane = (lanes.get(job.computerId) ?? Promise.resolve()).then(() => run(job));
    lanes.set(job.computerId, lane);
    void lane.finally(() => {
      if (lanes.get(job.computerId) === lane) lanes.delete(job.computerId);
    });
  }

  // ---- the live view: one outbound socket to the Space, over which the Space asks for a computer's view and sends the person's input. The frames come from agentd's own stream server on this machine
  // (its address stays here); they go up the one socket, tagged with the view the Space named. This machine hosts only the computers it made, so a view of any other is refused by its own host.
  let ended = false; // the node's loop has returned: the view socket goes with it
  const openSocket = d.socket ?? platformSocket;
  // ---- engine processes: a turn pinned to this computer runs its CLI here, through the launcher this machine was given
  const engines = cliRelay({
    ...(d.cliLauncher ? { launcher: d.cliLauncher } : {}),
    dataDir: d.dataDir,
    server,
    log: d.log,
  });
  const cli = (m: Record<string, unknown>, say: (m: Record<string, unknown>) => void): void => engines.frame(m, say);
  /** One request to a port on a computer here: the address comes from this machine's own Docker, never from the Space. */
  function portReq(m: Record<string, unknown>, say: (m: Record<string, unknown>) => void): void {
    const id = String(m["id"]);
    const computerId = String(m["computerId"]);
    const port = Number(m["port"]);
    const fail = (reason: string): void => say({ t: "port_fail", id, reason });
    if (!host || !COMPUTER_ID.test(computerId) || !Number.isInteger(port) || port < 1 || port > 65535) {
      fail("This computer cannot do that.");
      return;
    }
    void (async () => {
      const address = (await host!.run("address", { computerId })) as string | null;
      if (!address) {
        fail("The computer it runs on is asleep.");
        return;
      }
      const request: PortRequest = {
        method: String(m["method"]),
        path: String(m["path"]),
        headers: (m["headers"] ?? {}) as Record<string, string>,
        ...(typeof m["body"] === "string" ? { body: new Uint8Array(Buffer.from(m["body"], "base64")) } : {}),
      };
      dialPort(address, port, request, {
        head: (status, headers) => say({ t: "port_res", id, status, headers }),
        data: (c) => {
          for (let at = 0; at < c.length; at += PORT_CHUNK)
            say({ t: "port_data", id, b: c.subarray(at, at + PORT_CHUNK).toString("base64") });
        },
        end: () => say({ t: "port_end", id }),
        fail,
      });
    })().catch((e: unknown) => fail(e instanceof Error ? e.message : "The computer did not answer."));
  }

  function ask(m: Record<string, unknown>, say: (m: Record<string, unknown>) => void): void {
    const id = String(m["id"]);
    const kind = String(m["kind"]);
    if (kind === "fix" && d.fix) {
      const x = (m["input"] ?? {}) as { fix?: unknown; service?: unknown };
      d.fix(String(x.fix), typeof x.service === "string" ? x.service : undefined).then(
        (result) => say({ t: "ask_res", id, ok: true, result }),
        (e: unknown) =>
          say({ t: "ask_res", id, ok: false, reason: e instanceof Error ? e.message : "It could not do that." }),
      );
      return;
    }
    if (!host || !ASKS.has(kind)) {
      say({ t: "ask_res", id, ok: false, reason: "This computer cannot do that." });
      return;
    }
    host.run(kind, m["input"]).then(
      (result) => say({ t: "ask_res", id, ok: true, result }),
      (e: unknown) =>
        say({ t: "ask_res", id, ok: false, reason: e instanceof Error ? e.message : "It could not say." }),
    );
  }

  async function liveView(): Promise<void> {
    const url = `${server.replace(/^http/, "ws")}/compute/stream`;
    const up = openSocket(url, { authorization: `Bearer ${credential}` });
    const local = new Map<string, NodeSocket>();
    const send = (data: string | Uint8Array): void => {
      try {
        up.send(data);
      } catch {
        /* the socket is going away */
      }
    };
    const say = (m: Record<string, unknown>): void => send(JSON.stringify(m));
    await new Promise<void>((resolve) => {
      let hb: ReturnType<typeof setInterval> | undefined;
      let watch: ReturnType<typeof setInterval> | undefined;
      let rp: ReturnType<typeof setInterval> | undefined;
      const end = (): void => {
        engines.killAll();
        if (hb) clearInterval(hb);
        if (rp) clearInterval(rp);
        if (watch) clearInterval(watch);
        d.signal.removeEventListener("abort", end);
        for (const s of local.values()) s.close();
        local.clear();
        up.close();
        resolve();
      };
      d.signal.addEventListener("abort", end, { once: true });
      watch = setInterval(() => {
        if (removed || ended) end();
      }, 500);
      watch.unref?.();
      up.onOpen(() => {
        hb = setInterval(() => say({ t: "hb" }), 15_000);
        hb.unref?.();
        if (d.report) {
          const send = (): void => {
            try {
              say({ t: "report", report: d.report!({ turns: engines.running() }) });
            } catch {
              /* skipped; the next is in 30 s */
            }
          };
          send();
          rp = setInterval(send, d.reportMs ?? 30_000);
          rp.unref?.();
        }
      });
      up.onClose(end);
      up.onMessage((data) => {
        if (typeof data !== "string") return;
        let m: { t?: unknown; view?: unknown; computerId?: unknown; data?: unknown };
        try {
          m = JSON.parse(data) as typeof m;
        } catch {
          return;
        }
        const view = typeof m.view === "string" && VIEW_ID.test(m.view) ? m.view : "";
        if (typeof m.t === "string" && m.t.startsWith("cli_")) {
          cli(m as Record<string, unknown>, say);
          return;
        }
        if (m.t === "port_req") {
          portReq(m as Record<string, unknown>, say);
          return;
        }
        if (m.t === "ask") {
          ask(m as Record<string, unknown>, say);
          return;
        }
        if (m.t === "ping") {
          say({ t: "pong", at: (m as { at?: unknown }).at });
          return;
        }
        if (m.t === "close" && view) {
          local.get(view)?.close();
          local.delete(view);
          return;
        }
        if (m.t === "input" && view && typeof m.data === "string" && m.data.length <= 4096) {
          local.get(view)?.send(m.data);
          return;
        }
        if (
          m.t !== "open" ||
          !view ||
          typeof m.computerId !== "string" ||
          !COMPUTER_ID.test(m.computerId) ||
          local.has(view)
        )
          return;
        if (local.size >= MAX_LIVE_VIEWS || !host) {
          say({ t: "failed", view, reason: "This computer cannot show another view right now." });
          return;
        }
        const computerId = m.computerId;
        void (async () => {
          try {
            const target = (await host.run("stream", { computerId, ticket: view })) as { ws?: unknown } | null;
            const wsUrl = typeof target?.ws === "string" ? target.ws : "";
            if (!/^wss?:\/\//.test(wsUrl)) throw new Error("This computer has no live view to relay.");
            const idBytes = Buffer.from(view, "latin1");
            const prefix = Buffer.concat([Buffer.from([idBytes.length]), idBytes]);
            const s = openSocket(wsUrl);
            local.set(view, s);
            s.onOpen(() => say({ t: "opened", view }));
            s.onMessage((frame) => {
              if (typeof frame === "string") {
                say({ t: "msg", view, data: frame });
                return;
              }
              if (up.bufferedAmount > VIEW_BACKLOG) return; // the Space is behind: a viewer sees fewer frames, never old ones
              send(Buffer.concat([prefix, frame]));
            });
            s.onClose(() => {
              if (local.get(view) === s) {
                local.delete(view);
                say({ t: "ended", view });
              }
            });
          } catch (e) {
            say({
              t: "failed",
              view,
              reason: (e instanceof Error ? e.message : "The computer could not open its view.").slice(0, 200),
            });
          }
        })();
      });
    });
  }
  void (async () => {
    // Held open for as long as this computer is admitted; a dropped socket is dialled again after a pause.
    while ((host || d.cliLauncher) && !d.signal.aborted && !removed && !ended) {
      await liveView().catch(() => undefined);
      await d.sleep(Math.min(Math.max(pollMs, 500), 5_000), d.signal).catch(() => undefined);
    }
  })();

  try {
    for (;;) {
      if (d.signal.aborted || removed) {
        if (removed) {
          d.log("This computer was removed from the Space. Its credential no longer works.");
          forgetAll();
          return "removed";
        }
        return "stopped";
      }
      for (const [id, rec] of records)
        if (rec.state !== "started" && !rec.reported && !inflight.has(id)) await report(id);
      const f = d.facts();
      const r = await post(
        "/compute/poll",
        { docker: f.docker, version: f.version, running: [...inflight] },
        { authorization: `Bearer ${credential}` },
      ).catch(() => null);
      if (r && r.status === 401) {
        d.log("This computer was removed from the Space. Its credential no longer works.");
        forgetAll();
        return "removed";
      }
      const jobs = r && r.status === 200 && Array.isArray(r.data.jobs) ? (r.data.jobs as NodeJob[]) : [];
      for (const job of jobs)
        if (
          job &&
          typeof job.jobId === "string" &&
          typeof job.computerId === "string" &&
          typeof job.kind === "string" &&
          typeof job.token === "string"
        )
          take(job);
      const busy = jobs.length > 0 || inflight.size > 0;
      await d.sleep(busy ? Math.min(pollMs, 400) : pollMs, d.signal).catch(() => undefined);
    }
  } finally {
    ended = true;
  }
}
