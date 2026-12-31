// The GitHub sign-in the git of this computer already has, for its one person (guard, 28 Dec). On a computer one person alone uses, an agent works with the GitHub account that is already there, so nobody
// signs in twice. The sign-in was given to git, so: the person says yes once and sees the account (github.me.own.set), and everything here is checked again at every use.
//   look   whose account it is. No token leaves this file.
//   take   a handle for one request, for one minute. Only the git door (git-proxy.ts) turns it into the token, once.
// git is asked in an empty folder of its own, with an environment of its own: the settings of a project can name a program to run, and an agent can write in a project.
// It never asks the person anything, never stores and never removes a sign-in. github.com alone.
import { realClock } from "../../../kernel/src/clock/index.ts";
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";

/** other: this Vyre is not on the person's own computer, or not alone there. none: git has no GitHub sign-in. unread: GitHub did not say whose it is. changed: it is another account than the one agreed. */
export type OwnGitWhy = "other" | "none" | "unread" | "changed";
export interface OwnGit {
  /** Is this the computer of this person, and of nobody else? */
  here(person: string): boolean;
  look(person: string): Promise<{ login: string } | { why: OwnGitWhy }>;
  take(person: string, login: string): Promise<{ handle: string; expiresAt: number } | { why: OwnGitWhy }>;
  /** The token behind a handle, once. */
  fill(handle: string): string | null;
}
export interface OwnGitDeps {
  /** This Vyre runs on a person's own computer, not on a server. */
  device: () => boolean;
  owner: () => string | null;
  /** Every active person. Throws while the list may be out of date. */
  everyone: () => string[];
  now: () => number;
  home?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** GitHub's API; a test gives its own. */
  api?: string;
  limitMs?: number;
}

const HOST = "github.com";
const HANDLE_MS = 60_000;
const LOGIN_MS = 10 * 60_000;
const LIMIT_MS = 15_000;
const MAX_ANSWER = 64 * 1024;
/** The system's own first: an agent may install programs in the others. */
const PLACES = ["/usr/bin", "/bin", "/usr/sbin", "/sbin", "/opt/homebrew/bin", "/usr/local/bin"];
/** What a sign-in store needs to find the person's own keyring. Everything else stays out, every GIT_ setting first. */
const KEPT = ["USER", "LOGNAME", "LANG", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"];

async function gitProgram(): Promise<string | null> {
  for (const dir of PLACES) {
    const p = path.join(dir, "git");
    if (await fsp.access(p, fsp.constants.X_OK).then(() => true, () => false)) return p;
  }
  return null;
}

/** What `git credential fill` prints, or "" when git has nothing, asks for something or takes too long. */
function answerOf(git: string, cwd: string, env: Record<string, string>, limitMs: number): Promise<string> {
  return new Promise((done) => {
    // its own group: a helper that waits for somebody is stopped together with git
    const p = spawn(git, ["-c", "core.askPass=", "-c", "credential.interactive=false", "credential", "fill"], { cwd, env, detached: true, stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    let ended = false;
    const end = (text: string): void => {
      if (ended) return;
      ended = true;
      limit.cancel();
      try {
        if (p.pid) process.kill(-p.pid, "SIGKILL");
      } catch { // standard-ok: the whole group is gone already, which is what was wanted
      }
      done(text);
    };
    const limit = realClock.setTimer(limitMs, () => end(""));
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (c: string) => {
      out += c;
      if (out.length > MAX_ANSWER) end("");
    });
    p.once("error", () => end(""));
    p.stdin.once("error", () => end(""));
    p.once("close", (code) => end(code === 0 ? out : ""));
    p.stdin.end(`protocol=https\nhost=${HOST}\n\n`);
  });
}

/** Whose token is it? GitHub's own answer. A redirect is no answer, so the token goes nowhere else. */
function loginOf(api: string, token: string): Promise<string | null> {
  return new Promise((done) => {
    const url = new URL(`${api}/user`);
    const req = (url.protocol === "http:" ? http : https).request(
      url,
      { timeout: 10_000, headers: { accept: "application/vnd.github+json", "user-agent": "vyre", authorization: `Bearer ${token}` } },
      (r) => {
        const chunks: Buffer[] = [];
        let size = 0;
        r.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_ANSWER) r.destroy(new Error("too long"));
          else chunks.push(c);
        });
        r.once("error", () => done(null));
        r.once("end", () => {
          try {
            const login = r.statusCode === 200 ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as { login?: unknown }).login : null;
            done(typeof login === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(login) ? login : null);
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
}

export function createOwnGit(d: OwnGitDeps): OwnGit {
  const held = new Map<string, { person: string; token: string; until: number }>();
  /** Which account a token is, so not every request asks GitHub. By its fingerprint: a token is never kept. */
  const logins = new Map<string, { login: string; until: number }>();

  function here(person: string): boolean {
    // on Windows an agent can write the settings of the person's git (sandbox/src/self-run.ts), so git is not asked there
    if ((d.platform ?? process.platform) === "win32" || !d.device() || !person || d.owner() !== person) return false;
    try {
      const all = d.everyone();
      return all.length === 1 && all[0] === person;
    } catch {
      return false; // nobody can say who is here now
    }
  }

  async function credential(): Promise<string | null> {
    const git = await gitProgram();
    if (!git) return null;
    const from = d.env ?? process.env;
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vyre-git-"));
    try {
      const env: Record<string, string> = {
        HOME: d.home ?? os.homedir(),
        PATH: PLACES.join(":"),
        GIT_DIR: path.join(dir, "none"),
        GIT_CEILING_DIRECTORIES: dir,
        GIT_ASKPASS: "",
        GIT_TERMINAL_PROMPT: "0",
        GCM_INTERACTIVE: "never",
      };
      for (const k of KEPT) if (from[k]) env[k] = from[k];
      const got = new Map<string, string>();
      for (const l of (await answerOf(git, dir, env, d.limitMs ?? LIMIT_MS)).split("\n")) {
        const eq = l.indexOf("=");
        if (eq > 0) got.set(l.slice(0, eq), l.slice(eq + 1));
      }
      if (got.get("protocol") !== "https" || got.get("host") !== HOST) return null;
      const ends = got.get("password_expiry_utc");
      if (ends !== undefined && !(Number(ends) * 1000 > d.now() + HANDLE_MS)) return null;
      const token = got.get("password") ?? "";
      return /^[\x21-\x7e]{1,4096}$/.test(token) ? token : null;
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  }

  async function read(person: string): Promise<{ token: string; login: string } | { why: OwnGitWhy }> {
    if (!here(person)) return { why: "other" };
    const token = await credential();
    if (!token) return { why: "none" };
    // kept in memory only, like the held tokens below
    const key = token;
    for (const [k, v] of logins) if (v.until <= d.now()) logins.delete(k);
    const login = logins.get(key)?.login ?? (await loginOf(d.api ?? "https://api.github.com", token));
    if (!login) return { why: "unread" };
    if (!logins.has(key)) logins.set(key, { login, until: d.now() + LOGIN_MS });
    // somebody can have joined while git was asked
    return here(person) ? { token, login } : { why: "other" };
  }

  return {
    here,
    async look(person) {
      const r = await read(person);
      return "why" in r ? r : { login: r.login };
    },
    async take(person, login) {
      const r = await read(person);
      if ("why" in r) return r;
      if (r.login.toLowerCase() !== login.toLowerCase()) return { why: "changed" };
      for (const [h, v] of held) if (v.until <= d.now()) held.delete(h);
      const handle = `#own_${globalThis.crypto.randomUUID().replaceAll("-", "")}`;
      const expiresAt = d.now() + HANDLE_MS;
      held.set(handle, { person, token: r.token, until: expiresAt });
      return { handle, expiresAt };
    },
    fill(handle) {
      const v = held.get(handle);
      held.delete(handle);
      return v && v.until > d.now() && here(v.person) ? v.token : null;
    },
  };
}
