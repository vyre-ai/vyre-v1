// What a push would do that a person can not take back, found before GitHub hears of it (guard's ruling, 28 Dec): history overwritten, or the repository's automatic jobs changed.
// The pack is unpacked by git itself into an empty scratch repository, and only its commits and folders are read. What the pack does not hold (it builds on what GitHub already has) is asked of GitHub's
// own API: "is this commit behind that one", "what is in this folder". No history is downloaded.
// DECISION: anything that can not be told for certain is "unknown", and unknown asks the person. Nothing here ever lets a push through because a check failed.
import { realClock } from "../../../kernel/src/clock/index.ts";
import type { Timer } from "../../../kernel/src/clock/index.ts";
import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fsp from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import type { RefCommand } from "../../../lib/git-proxy.ts";

export type Risk = "forced" | "jobs" | "unknown";
type Order = "ahead" | "behind" | "identical" | "diverged";
export interface GithubFacts {
  /** Where `head` stands seen from `base`, or null when GitHub does not say. */
  compare(base: string, head: string): Promise<Order | null>;
  /** The .github entry in the top folder of a commit or folder: its mode and object, "" when there is none, null when GitHub does not say. */
  jobs(object: string): Promise<string | null>;
}

const ZERO = /^0+$/;
const MAX_COMMITS = 20_000;
const MAX_TREES = 50_000;
const MAX_OBJECT = 8 * 1024 * 1024;
const MAX_BOUNDARIES = 10;
const CHECK_MS = 60_000;
/** Unpacking is work for the machine: this many pushes at once, the rest wait in line. */
const AT_ONCE = 4;
let running = 0;
const line: Array<() => void> = [];

/** GitHub's API with one read token, or without a sign-in. Answers are small; anything else is null. */
export function githubFacts(api: string, repo: string, token: string | null): GithubFacts {
  const get = (tail: string): Promise<Record<string, unknown> | null> =>
    new Promise((done) => {
      const url = new URL(`${api}/repos/${repo}/${tail}`);
      const req = (url.protocol === "http:" ? http : https).request(
        url,
        {
          timeout: 10_000,
          headers: {
            accept: "application/vnd.github+json",
            "user-agent": "vyre",
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
        },
        (r) => {
          const chunks: Buffer[] = [];
          let size = 0;
          r.on("data", (c: Buffer) => {
            size += c.length;
            if (size > MAX_OBJECT) r.destroy(new Error("too long"));
            else chunks.push(c);
          });
          r.once("error", () => done(null));
          r.once("end", () => {
            try {
              done(r.statusCode === 200 ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null);
            } catch {
              done(null);
            }
          });
        },
      );
      req.once("timeout", () => req.destroy(new Error("timeout")));
      req.once("error", () => done(null));
      req.end();
    });
  return {
    async compare(base, head) {
      // page 2 of one: the answer without the list of files
      const s = (await get(`compare/${base}...${head}?per_page=1&page=2`))?.["status"];
      return s === "ahead" || s === "behind" || s === "identical" || s === "diverged" ? s : null;
    },
    async jobs(object) {
      const got = await get(`git/trees/${object}`);
      if (!got || got["truncated"] !== false || !Array.isArray(got["tree"])) return null;
      const e = (got["tree"] as Array<Record<string, unknown>>).find((x) => x["path"] === ".github");
      return e ? `${String(e["mode"]).padStart(6, "0")} ${String(e["sha"])}` : "";
    },
  };
}

interface Found {
  type: string;
  body: Buffer;
}
interface Entry {
  mode: string;
  name: string;
  oid: string;
}

/** The objects of one pack, read through one long git process. */
class Pack {
  private readonly p: ChildProcessWithoutNullStreams;
  private buf = Buffer.alloc(0);
  private wake: (() => void) | null = null;
  private over = false;
  constructor(dir: string, env: Record<string, string>) {
    this.p = spawn("git", ["cat-file", "--batch-command"], { cwd: dir, env });
    const end = (): void => {
      this.over = true;
      this.wake?.();
    };
    this.p.stdout.on("data", (c: Buffer) => {
      this.buf = Buffer.concat([this.buf, c]);
      this.wake?.();
    });
    this.p.stderr.resume();
    this.p.stdin.once("error", end);
    this.p.once("error", end);
    this.p.once("close", end);
  }
  private async until(ready: () => boolean): Promise<void> {
    while (!ready()) {
      if (this.over) throw new Error("git stopped");
      await new Promise<void>((ok) => (this.wake = ok));
      this.wake = null;
    }
  }
  private async header(cmd: string): Promise<{ type: string; size: number } | null> {
    this.p.stdin.write(`${cmd}\n`);
    let nl = -1;
    await this.until(() => (nl = this.buf.indexOf(10)) >= 0);
    const words = this.buf.subarray(0, nl).toString("latin1").split(" ");
    this.buf = this.buf.subarray(nl + 1);
    return words.length === 3 ? { type: words[1]!, size: Number(words[2]) } : null;
  }
  async has(oid: string): Promise<boolean> {
    return (await this.header(`info ${oid}`)) !== null;
  }
  /** A commit or a folder, or null when the pack does not hold it. */
  async read(oid: string, type: "commit" | "tree"): Promise<Found | null> {
    const i = await this.header(`info ${oid}`);
    if (!i) return null;
    if (i.type !== type || i.size > MAX_OBJECT) throw new Error("not what it should be");
    await this.header(`contents ${oid}`);
    await this.until(() => this.buf.length > i.size);
    const body = Buffer.from(this.buf.subarray(0, i.size));
    this.buf = this.buf.subarray(i.size + 1);
    return { type: i.type, body };
  }
  close(): void {
    this.over = true;
    this.p.kill("SIGKILL");
    this.wake?.();
  }
}

function commitOf(body: Buffer): { tree: string; parents: string[] } {
  const end = body.indexOf("\n\n");
  const lines = body.subarray(0, end < 0 ? body.length : end).toString("latin1").split("\n");
  if (!lines[0]?.startsWith("tree ")) throw new Error("not a commit");
  const parents: string[] = [];
  for (let i = 1; lines[i]?.startsWith("parent "); i++) parents.push(lines[i]!.slice(7));
  return { tree: lines[0].slice(5), parents };
}

function entriesOf(body: Buffer, oidBytes: number): Entry[] {
  const out: Entry[] = [];
  for (let at = 0; at < body.length; ) {
    const sp = body.indexOf(32, at),
      nul = body.indexOf(0, sp);
    if (sp < 0 || nul < 0 || nul + 1 + oidBytes > body.length) throw new Error("not a folder");
    out.push({
      mode: body.subarray(at, sp).toString("latin1").padStart(6, "0"),
      name: body.subarray(sp + 1, nul).toString("utf8"),
      oid: body.subarray(nul + 1, nul + 1 + oidBytes).toString("hex"),
    });
    at = nul + 1 + oidBytes;
  }
  return out;
}

/** Does the new commit keep the old one in its history? The pack is walked first; only where it ends is GitHub asked. */
async function overwrites(c: RefCommand, edge: readonly string[], reached: boolean, gh: GithubFacts): Promise<Risk | null> {
  if (reached || edge.includes(c.old)) return null;
  if (edge.length > MAX_BOUNDARIES) return "unknown";
  let unsure = false;
  for (const b of edge) {
    const s = await gh.compare(c.old, b);
    if (s === "ahead" || s === "identical") return null;
    if (s === null) unsure = true;
  }
  return unsure ? "unknown" : "forced";
}

/** Walk the new commits of one branch: where the pack ends, and whether the old commit was met. */
async function walk(pack: Pack | null, c: RefCommand): Promise<{ edge: string[]; reached: boolean; tree: string | null }> {
  const seen = new Set([c.new]),
    todo = [c.new],
    edge: string[] = [];
  let tree: string | null = null,
    reached = c.new === c.old;
  while (todo.length > 0) {
    if (seen.size > MAX_COMMITS) throw new Error("too many commits");
    const oid = todo.pop()!;
    const got = pack ? await pack.read(oid, "commit") : null;
    if (!got) {
      edge.push(oid);
      continue;
    }
    const commit = commitOf(got.body);
    if (oid === c.new) tree = commit.tree;
    for (const p of commit.parents) {
      if (p === c.old) reached = true;
      if (!seen.has(p)) {
        seen.add(p);
        todo.push(p);
      }
    }
  }
  return { edge, reached, tree };
}

/** Would this push change what GitHub runs by itself? Compared with what the default branch, the branch's own last state, or the point it was cut from already had. */
async function changesJobs(
  pack: Pack | null,
  c: RefCommand,
  w: { edge: string[]; tree: string | null },
  defaultTip: string | null,
  gh: GithubFacts,
): Promise<Risk | null> {
  const bytes = c.new.length / 2;
  const root = pack && w.tree ? await pack.read(w.tree, "tree") : null;
  let mine: string | null;
  if (root) {
    const e = entriesOf(root.body, bytes).find((x) => x.name === ".github");
    mine = e ? `${e.mode} ${e.oid}` : "";
    // an action kept elsewhere in the repository is run by the jobs too
    const todo = [w.tree!],
      seen = new Set(todo);
    while (todo.length > 0) {
      if (seen.size > MAX_TREES) return "unknown";
      const t = await pack!.read(todo.pop()!, "tree");
      if (!t) continue; // GitHub has this folder already
      for (const x of entriesOf(t.body, bytes)) {
        if (x.mode === "040000") {
          if (!seen.has(x.oid)) {
            seen.add(x.oid);
            todo.push(x.oid);
          }
        } else if (/^action\.ya?ml$/.test(x.name) && (await pack!.has(x.oid))) return "jobs";
      }
    }
  } else mine = await gh.jobs(w.tree ?? c.new);
  if (mine === null) return "unknown";
  if (mine === "") return null;
  let unsure = false;
  for (const known of [defaultTip, ZERO.test(c.old) ? null : c.old]) {
    if (!known) continue;
    const theirs = await gh.jobs(known);
    if (theirs === mine) return null;
    if (theirs === null) unsure = true;
  }
  if (defaultTip)
    for (const b of w.edge.slice(0, MAX_BOUNDARIES)) {
      const s = await gh.compare(defaultTip, b);
      if (s === null) unsure = true;
      if (s !== "behind" && s !== "identical") continue;
      const theirs = await gh.jobs(b);
      if (theirs === mine) return null;
      if (theirs === null) unsure = true;
    }
  return unsure ? "unknown" : "jobs";
}

function indexed(dir: string, env: Record<string, string>, fd: number, signal: AbortSignal): Promise<void> {
  return new Promise((ok, no) => {
    const p = spawn(
      "git",
      ["-c", "pack.threads=2", "-c", "core.bigFileThreshold=8m", "index-pack", "--stdin"],
      { cwd: dir, env, stdio: [fd, "ignore", "ignore"], signal, killSignal: "SIGKILL" },
    );
    p.once("error", no);
    p.once("close", (code) => (code === 0 ? ok() : no(new Error("the pack could not be read"))));
  });
}

/**
 * The risks of each branch a push creates or moves. `pack` is the open file with everything after the command list, or null when the push carries none. Tags, deletes and other refs are not looked at here:
 * they always ask.
 */
export async function risksOf(o: {
  dir: string;
  pack: { fd: number; size: number } | null;
  commands: readonly RefCommand[];
  defaultTip: string | null;
  github: GithubFacts;
  ms?: number;
}): Promise<Map<string, Risk[]>> {
  const out = new Map<string, Risk[]>();
  const branches = o.commands.filter((c) => c.ref.startsWith("refs/heads/") && !ZERO.test(c.new));
  if (branches.length === 0) return out;
  if (running >= AT_ONCE) await new Promise<void>((ok) => line.push(ok));
  else running++;
  const stop = new AbortController();
  let pack: Pack | null = null,
    dir: string | null = null;
  let timer: Timer | undefined;
  try {
    const work = (async (): Promise<void> => {
      if (o.pack && o.pack.size > 0) {
        dir = await fsp.mkdtemp(path.join(o.dir, "check-"));
        // an empty repository of our own, by hand: no hooks, no settings, nothing the pusher chose
        const env = {
          PATH: process.env["PATH"] ?? "",
          HOME: dir,
          GIT_DIR: dir,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_NO_LAZY_FETCH: "1",
        };
        await fsp.mkdir(path.join(dir, "objects", "pack"), { recursive: true });
        await fsp.mkdir(path.join(dir, "refs"));
        await fsp.writeFile(path.join(dir, "HEAD"), "ref: refs/heads/main\n");
        const long = branches[0]!.new.length === 64;
        await fsp.writeFile(
          path.join(dir, "config"),
          `[core]\n\trepositoryformatversion = ${long ? 1 : 0}\n\tbare = true\n${long ? "[extensions]\n\tobjectformat = sha256\n" : ""}`,
        );
        await indexed(dir, env, o.pack.fd, stop.signal);
        if (stop.signal.aborted) return;
        pack = new Pack(dir, env);
      }
      for (const c of branches) {
        const w = await walk(pack, c);
        const risks = new Set<Risk>();
        if (!ZERO.test(c.old)) {
          const r = await overwrites(c, w.edge, w.reached, o.github);
          if (r) risks.add(r);
        }
        const j = await changesJobs(pack, c, w, o.defaultTip, o.github);
        if (j) risks.add(j);
        out.set(c.ref, [...risks]);
      }
    })();
    work.catch(() => undefined); // standard-ok: the race below reports the failure; this only stops a late one from ending the process
    await Promise.race([
      work,
      new Promise<never>((_, no) => {
        timer = realClock.setTimer(o.ms ?? CHECK_MS, () => no(new Error("too long")));
      }),
    ]);
  } catch {
    for (const c of branches) if (!out.has(c.ref)) out.set(c.ref, ["unknown"]);
  } finally {
    timer?.cancel();
    stop.abort();
    (pack as Pack | null)?.close();
    if (dir) await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined); // standard-ok: a temporary folder that can not be removed changes no answer
    const next = line.shift();
    if (next) next();
    else running--;
  }
  return new Map(out);
}
