// Direct sign-in for the AI subscriptions (Claude, ChatGPT through Codex, Grok): the server starts the provider's own sign-in, hands the person a link (and a code to type, where the provider shows one),
// finishes it when the person approves (a code pasted back for Claude, polling for Codex), and gives the credential to the Vault module, which saves it in the person's own Mine folder.
// The credential passes through this file and nowhere else: not to a client, not to an agent, not into a log. A flow belongs to the person who started it and ends after 15 minutes.
//
//   claude  OAuth authorization code with PKCE. The person opens the link, approves, and the page shows `code#state`; that is pasted back and exchanged for a one-year token (the one `claude setup-token` makes).
//   codex   OAuth device authorization, as `codex login --device-auth` does it: a user code to type at the provider's device page, then the token exchange once the person has approved.
//   grok    The Grok command line's own sign-in, run in a private home that is deleted afterwards; the address and code it prints are read, the files it writes are the credential.
// UNVERIFIED against live accounts until a real one runs them; every address is a constant below and every answer is checked, so a changed provider shows as a failed sign-in with words, never as a wrong credential.
import { spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SeamFetch } from "./ports.ts";
import { SERVER_SIGNIN_FIELD, SERVER_SIGNIN_MARK } from "../../../lib/claude-signin.ts";
import type { ClaudeCliFlow, ClaudeCliSignin } from "./claude-cli-signin.ts";
import { claudeIdentity, codexIdentity, grokIdentity } from "./signin-identity.ts";
import type { SigninIdentity } from "./signin-identity.ts";

export type SigninProvider = "claude-code" | "codex" | "grok";
export interface CredentialField {
  key: string;
  value: string;
  secret: boolean;
}

export interface SigninStarted {
  url: string;
  userCode?: string;
  needsCode: boolean;
  expiresInSec: number;
}
export type SigninStep =
  | { state: "waiting" }
  /** `identity`: the account the provider says this is (never a secret), so signing in again to it refreshes the saved one instead of adding another. Absent when the answer names nobody. */
  | { state: "done"; fields: CredentialField[]; identity?: SigninIdentity; ends?: number }
  /** `again`: the provider could not be asked just now, so the sign-in is kept and the same press can be tried once more. */
  | { state: "failed"; message: string; again?: true };

export interface ProviderSigninPort {
  has(provider: string): boolean;
  /** True while this server holds the flow (a restart loses it). */
  active(id: string): boolean;
  /** `local`: use the sign-in already on this computer (Personal Space only, owner decision D2): the flow is finished at once, with no link. */
  start(p: { id: string; provider: SigninProvider; person: string; local?: boolean }): Promise<SigninStarted>;
  /** One look at a flow. A pasted code is passed with it. Never answers a value to anyone but the module that saves it.
   * A finished flow keeps its answer until cancel (the module saved it) or the 15 minutes run out, so a save that failed can be tried again without spending the code twice. */
  step(p: { id: string; person: string; code?: string }): Promise<SigninStep>;
  cancel(id: string): void;
  /** Signs the person out of the sign-in the server holds for them (Claude Code`s own) and removes its folder. */
  signOut(person: string): Promise<void>;
  /** Which sign-ins are on this computer: yes or no each. Both no where the server is not the person's own computer. */
  localPresent(): { claudeCode: boolean; codex: boolean };
  /** True where Grok cannot sign in because its command line is not installed, so only a Grok key can be offered. */
  grokMissing(): boolean;
}

/** Grok Build's own sign-in at xAI: the issuer and client it uses by default, and where a sign-in is renewed. */
export const GROK = {
  issuer: "https://auth.x.ai",
  clientId: "b1a00492-073a-47ea-816f-4c329264a828",
  tokenUrl: "https://auth.x.ai/oauth2/token",
};

// ---- the providers' addresses
export const CLAUDE = {
  authorize: "https://claude.ai/oauth/authorize",
  token: "https://platform.claude.com/v1/oauth/token",
  models: "https://api.anthropic.com/v1/models",
  clientId: "9d1c250a-e61b-44d9-88ed-5944d1962f5e",
  redirect: "https://platform.claude.com/oauth/code/callback",
  scope: "user:inference",
  /** One year, the length `claude setup-token` asks for. */
  lifetimeSec: 31_536_000,
} as const;
export const CODEX = {
  issuer: "https://auth.openai.com",
  clientId: "app_EMoamEEZ73f0CkXaXp7hrann",
  verifyPage: "https://auth.openai.com/codex/device",
} as const;
/** Hosts a sign-in address may be on. Anything else a provider (or a command) names is never shown to the person. */
export const SIGNIN_HOSTS: Readonly<Record<SigninProvider, readonly string[]>> = {
  "claude-code": ["claude.ai", "claude.com", "anthropic.com"],
  codex: ["auth.openai.com", "openai.com", "chatgpt.com"],
  grok: ["x.ai", "grok.com", "accounts.x.ai", "auth.x.ai"],
};

const TTL_MS = 15 * 60_000;
/** A provider that is busy or down for a moment has not said no. */
const busy = (status: number): boolean => status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
/** The call broke off, whatever the error says: nobody answered, so nothing was refused. */
const UNREACHED = { state: "failed", message: "The provider could not be reached. Try again.", again: true } as const;
const b64url = (b: Uint8Array): string => Buffer.from(b).toString("base64url");
const onHost = (provider: SigninProvider, raw: string): boolean => {
  try {
    if (/[\\\s\u0000-\u001f]/.test(raw)) return false;
    const u = new URL(raw);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      SIGNIN_HOSTS[provider].some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))
    );
  } catch {
    return false;
  }
};

interface Flow {
  id: string;
  provider: SigninProvider;
  person: string;
  at: number;
  done: boolean;
  /** The finished answer, held until the module has saved it. */
  result?: Extract<SigninStep, { state: "done" }>;
  // claude
  cli?: ClaudeCliFlow;
  verifier?: string;
  state?: string;
  // codex
  deviceAuthId?: string;
  userCode?: string;
  intervalMs?: number;
  nextPollAt?: number;
  // grok
  proc?: GrokProc;
}

interface GrokProc {
  text: string;
  url: string | null;
  code: string | null;
  ended: boolean;
  exitCode: number | null;
  home: string;
  kill(): void;
}

export interface SigninDeps {
  fetch: SeamFetch;
  /** Claude Code signs in by itself and keeps what it gets (claude-cli-signin.ts): only on a server that has a folder for it. Without it, Claude signs in by link and code here. */
  claudeCli?: ClaudeCliSignin;
  now?: () => number;
  random?: (n: number) => Uint8Array;
  /** Run the Grok command line. Tests pass a script; the default runs `grok login --device-code` in a private home. */
  spawnGrok?: () => GrokProc;
  /** Read the sign-in already on this computer (local-signin.ts). Only a Personal Space daemon, whose server is the person's own computer, passes it. */
  localSignin?: (provider: SigninProvider) => SigninStep | Promise<SigninStep>;
  /** Which sign-ins are on this computer, yes or no each (local-signin.ts); passed with localSignin. */
  localPresent?: () => { claudeCode: boolean; codex: boolean };
  /** Whether the Grok command line is on this computer. Tests answer; the default looks along the PATH the sign-in runs with. */
  hasGrok?: () => boolean;
}

async function postJson(
  fetch: SeamFetch,
  url: string,
  body: unknown,
): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  let json: Record<string, unknown> | null = null;
  try {
    const v = JSON.parse(await r.text()) as unknown;
    json = v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    /* not JSON */
  }
  return { status: r.status, json };
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function grokOnPath(): boolean {
  return (process.env["PATH"] ?? "/usr/bin:/bin").split(path.delimiter).some((d) => d !== "" && fs.existsSync(path.join(d, "grok")));
}

/** `grok login --device-code` in a private home. The files it leaves there are the credential, read once and deleted. */
export function runGrokLogin(): GrokProc {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-grok-"));
  // nothing of this server's environment goes in: the command gets a home and a path
  const child = nodeSpawn("grok", ["login", "--device-code"], {
    env: { HOME: home, PATH: process.env["PATH"] ?? "/usr/bin:/bin", NO_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const p: GrokProc = {
    text: "",
    url: null,
    code: null,
    ended: false,
    exitCode: null,
    home,
    kill: () => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* gone */
      }
    },
  };
  const read = (d: Buffer): void => {
    p.text = (p.text + d.toString("utf8")).slice(-8000);
    const clean = p.text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
    const urls = [...clean.matchAll(/https:\/\/[^\s"'<>)]+/g)]
      .map((m) => m[0].replace(/[.,;]+$/, ""))
      .filter((u) => onHost("grok", u));
    p.url = urls.find((u) => /device|login|auth/i.test(new URL(u).pathname)) ?? urls[urls.length - 1] ?? p.url;
    const c = /\b([A-Z0-9]{4,5}-[A-Z0-9]{4,5})\b/.exec(clean);
    if (c) p.code = c[1]!;
  };
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  child.on("exit", (code) => {
    p.ended = true;
    p.exitCode = code;
  });
  child.on("error", (e) => {
    p.text += `\n${e.message}`;
    p.ended = true;
    p.exitCode = 127;
  });
  return p;
}

/** Every regular file the command left under its home, as a map of relative path to text. Each file is at most 64 KB; the home is deleted. */
export function collectGrokFiles(home: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string, rel: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name),
        r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p, r);
      else if (e.isFile() && fs.statSync(p).size <= 65_536 && !/(^|\/)\.?(cache|logs?|tmp)(\/|$)/i.test(r))
        out[r] = fs.readFileSync(p, "utf8");
    }
  };
  try {
    walk(home, "");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
  return out;
}

export function createProviderSignin(deps: SigninDeps): ProviderSigninPort {
  const now = deps.now ?? Date.now;
  const random = deps.random ?? ((n) => globalThis.crypto.getRandomValues(new Uint8Array(n)));
  const flows = new Map<string, Flow>();
  const sweep = (): void => {
    for (const [id, f] of flows)
      if (now() - f.at > TTL_MS) {
        f.proc?.kill();
        f.cli?.abandon();
        if (f.proc && !f.done) fs.rmSync(f.proc.home, { recursive: true, force: true });
        flows.delete(id);
      }
  };

  async function startClaude(f: Flow): Promise<SigninStarted> {
    if (deps.claudeCli) {
      f.cli = await deps.claudeCli.start(f.person);
      return { url: f.cli.url, needsCode: true, expiresInSec: TTL_MS / 1000 };
    }
    f.verifier = b64url(random(32));
    f.state = b64url(random(24));
    const challenge = Buffer.from(
      await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(f.verifier)),
    ).toString("base64url");
    const u = new URL(CLAUDE.authorize);
    for (const [k, v] of Object.entries({
      code: "true",
      client_id: CLAUDE.clientId,
      response_type: "code",
      redirect_uri: CLAUDE.redirect,
      scope: CLAUDE.scope,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: f.state,
    }))
      u.searchParams.set(k, v);
    return { url: u.href, needsCode: true, expiresInSec: TTL_MS / 1000 };
  }

  /**
   * The person made the token themselves (`claude setup-token`) and pasted it: that is the finished sign-in. It is refused only when Claude says it is no good. A token that may only answer
   * can be turned away from the list asked here, so any other refusal keeps it, and the first reply shows whether it works.
   */
  async function ownToken(token: string): Promise<SigninStep> {
    if (!/^sk-ant-oat01-[A-Za-z0-9_-]{20,400}$/.test(token))
      return { state: "failed", message: "That is not a Claude setup token. Run claude setup-token on your computer and paste all of what it shows." };
    const r = await deps
      .fetch(CLAUDE.models, {
        method: "GET",
        headers: { authorization: `Bearer ${token}`, "anthropic-version": "2023-06-01", "anthropic-beta": "oauth-2025-04-20", accept: "application/json" },
      })
      .then(async (a) => ({ status: a.status, said: a.status === 401 ? await a.text() : "" }))
      .catch(() => null);
    if (!r) return UNREACHED;
    if (busy(r.status)) return { state: "failed", message: `Claude could not check the token (${r.status}). Try again in a minute.`, again: true };
    if (r.status === 401 && /invalid|expired|revoked/i.test(r.said))
      return { state: "failed", message: "Claude did not accept this token. Make a new one with claude setup-token, then start again." };
    return { state: "done", fields: [{ key: "setup_token", value: token, secret: true }] };
  }

  async function finishClaude(f: Flow, pasted: string | undefined): Promise<SigninStep> {
    if (pasted === undefined || pasted.trim() === "") return { state: "waiting" };
    if (/^sk-ant-/.test(pasted.trim())) {
      const own = await ownToken(pasted.trim());
      if (own.state === "done") f.cli?.abandon();
      return own;
    }
    if (f.cli) {
      const d = await f.cli.finish(pasted);
      return d.state === "done" ? { state: "done", fields: [{ key: SERVER_SIGNIN_FIELD, value: SERVER_SIGNIN_MARK, secret: false }], ...(d.identity ? { identity: d.identity } : {}), ...(d.ends !== undefined ? { ends: d.ends } : {}) } : d;
    }
    // the page shows the authorization code, a #, and the state
    const m = /^([A-Za-z0-9_.~%+=\/-]{6,512})(?:#([A-Za-z0-9_.~%+=\/-]{6,256}))?$/.exec(pasted.trim());
    if (!m)
      return {
        state: "failed",
        message: "That does not look like the code the page showed. Copy all of it, including the part after the #.",
      };
    if (m[2] !== undefined && m[2] !== f.state)
      return {
        state: "failed",
        message: "That code is from a different sign-in. Start again and use the newest page.",
      };
    const r = await postJson(deps.fetch, CLAUDE.token, {
      grant_type: "authorization_code",
      code: m[1],
      state: f.state,
      client_id: CLAUDE.clientId,
      redirect_uri: CLAUDE.redirect,
      code_verifier: f.verifier,
      expires_in: CLAUDE.lifetimeSec,
    }).catch(() => null);
    if (!r) return UNREACHED;
    const token = str(r.json?.["access_token"]);
    // busy, a general error, or an answer cut off on the way: the sign-in is kept and tried again
    if (busy(r.status) || (r.status >= 200 && r.status <= 299 && r.json === null))
      return { state: "failed", message: `Claude did not finish the sign-in (${r.status}). Try again in a minute.`, again: true };
    if (r.status < 200 || r.status > 299 || token === "")
      return {
        state: "failed",
        message:
          r.status === 400 || r.status === 401 || r.status === 403
            ? "Claude did not accept that code. It may have expired. Start again."
            : `Claude did not finish the sign-in (${r.status}). Try again in a minute.`,
      };
    if (!/^sk-ant-/.test(token))
      return {
        state: "failed",
        message: "Claude answered with something that is not a sign-in token. Nothing was saved.",
      };
    const who = claudeIdentity(r.json);
    return {
      state: "done",
      fields: [{ key: "setup_token", value: token, secret: true }],
      ...(who ? { identity: who } : {}),
    };
  }

  async function startCodex(f: Flow): Promise<SigninStarted> {
    const r = await postJson(deps.fetch, `${CODEX.issuer}/api/accounts/deviceauth/usercode`, {
      client_id: CODEX.clientId,
    });
    const id = str(r.json?.["device_auth_id"]);
    const code = str(r.json?.["user_code"] ?? r.json?.["usercode"]);
    if (r.status < 200 || r.status > 299 || id === "" || code === "")
      throw new Error(
        r.status === 404
          ? "ChatGPT has not turned on device sign-in for this account type."
          : `ChatGPT did not start the sign-in (${r.status}). Try again in a minute.`,
      );
    f.deviceAuthId = id;
    f.userCode = code;
    const every = Number(r.json?.["interval"]);
    f.intervalMs = Math.max(2, Number.isFinite(every) ? every : 5) * 1000;
    f.nextPollAt = now() + f.intervalMs;
    return { url: CODEX.verifyPage, userCode: code, needsCode: false, expiresInSec: TTL_MS / 1000 };
  }

  async function finishCodex(f: Flow): Promise<SigninStep> {
    if (now() < (f.nextPollAt ?? 0)) return { state: "waiting" };
    f.nextPollAt = now() + (f.intervalMs ?? 5000);
    const polled = await postJson(deps.fetch, `${CODEX.issuer}/api/accounts/deviceauth/token`, {
      device_auth_id: f.deviceAuthId,
      user_code: f.userCode,
    });
    const cut = (x: { status: number; json: unknown }): boolean => x.status >= 200 && x.status <= 299 && x.json === null;
    if (polled.status === 403 || polled.status === 404 || busy(polled.status) || cut(polled)) return { state: "waiting" };
    const authCode = str(polled.json?.["authorization_code"]);
    if (polled.status < 200 || polled.status > 299 || authCode === "")
      return { state: "failed", message: `ChatGPT did not finish the sign-in (${polled.status}). Start again.` };
    const ex = await postForm(deps.fetch, `${CODEX.issuer}/oauth/token`, {
      grant_type: "authorization_code",
      code: authCode,
      redirect_uri: `${CODEX.issuer}/deviceauth/callback`,
      client_id: CODEX.clientId,
      code_verifier: str(polled.json?.["code_verifier"]),
    });
    const access = str(ex.json?.["access_token"]),
      refresh = str(ex.json?.["refresh_token"]),
      idToken = str(ex.json?.["id_token"]);
    if (busy(ex.status) || cut(ex)) return { state: "waiting" };
    if (ex.status < 200 || ex.status > 299 || access === "" || refresh === "")
      return { state: "failed", message: "ChatGPT approved the sign-in but did not hand over a token. Start again." };
    // the file `codex login` writes, in the place the CLI reads it from
    const auth = {
      OPENAI_API_KEY: null,
      tokens: { id_token: idToken, access_token: access, refresh_token: refresh, account_id: accountIdOf(idToken) },
      last_refresh: new Date(now()).toISOString(),
    };
    const who = codexIdentity(idToken);
    return {
      state: "done",
      fields: [
        { key: "credentials", value: JSON.stringify({ ".codex/auth.json": JSON.stringify(auth) }), secret: true },
      ],
      ...(who ? { identity: who } : {}),
    };
  }

  async function startGrok(f: Flow): Promise<SigninStarted> {
    const proc = (deps.spawnGrok ?? runGrokLogin)();
    f.proc = proc;
    const end = now() + 20_000;
    while (!(proc.url && proc.code) && !proc.ended && now() < end) await new Promise((r) => setTimeout(r, 100));
    if (proc.ended && !(proc.url && proc.code)) {
      const said = proc.text
        .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
        .replace(/https:\/\/\S+/g, "(the link)")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-2)
        .join(" ")
        .slice(0, 200);
      fs.rmSync(proc.home, { recursive: true, force: true });
      throw new Error(
        proc.exitCode === 127
          ? "Grok sign-in needs the Grok command line on this computer. Install it, or use an API key."
          : `Grok did not start the sign-in${said ? `: ${said}` : "."}`,
      );
    }
    if (!proc.url || !proc.code) {
      proc.kill();
      fs.rmSync(proc.home, { recursive: true, force: true });
      throw new Error("Grok did not show a sign-in link. Try again, or use an API key.");
    }
    return { url: proc.url, userCode: proc.code, needsCode: false, expiresInSec: TTL_MS / 1000 };
  }

  async function finishGrok(f: Flow): Promise<SigninStep> {
    const proc = f.proc!;
    if (!proc.ended) return { state: "waiting" };
    if (proc.exitCode !== 0) {
      fs.rmSync(proc.home, { recursive: true, force: true });
      return { state: "failed", message: "Grok did not finish the sign-in. Start again." };
    }
    const files = collectGrokFiles(proc.home);
    if (Object.keys(files).length === 0)
      return { state: "failed", message: "Grok finished but left no sign-in. Start again." };
    const who = grokIdentity(files);
    return {
      state: "done",
      fields: [{ key: "credentials", value: JSON.stringify(files), secret: true }],
      ...(who ? { identity: who } : {}),
    };
  }

  return {
    has: (provider) => provider === "claude-code" || provider === "codex" || provider === "grok",
    localPresent: () => deps.localPresent?.() ?? { claudeCode: false, codex: false },
    grokMissing: () => !(deps.hasGrok ?? grokOnPath)(),
    active: (id) => flows.has(id),
    signOut: async (person) => deps.claudeCli?.signOut(person),
    async start({ id, provider, person, local }) {
      sweep();
      if (local === true) {
        if (!deps.localSignin)
          throw new Error("The sign-in on this computer can be used in your Personal Space only. Sign in instead.");
        const got = await deps.localSignin(provider);
        if (got.state !== "done")
          throw new Error(
            got.state === "failed" ? got.message : "The sign-in on this computer could not be read. Sign in instead.",
          );
        flows.set(id, { id, provider, person, at: now(), done: true, result: got });
        return { url: "", needsCode: false, expiresInSec: TTL_MS / 1000 };
      }
      const f: Flow = { id, provider, person, at: now(), done: false };
      flows.set(id, f);
      try {
        return provider === "claude-code"
          ? await startClaude(f)
          : provider === "codex"
            ? await startCodex(f)
            : await startGrok(f);
      } catch (e) {
        flows.delete(id);
        if (e instanceof Error && !/ENOTFOUND|ECONN|fetch failed/i.test(e.message)) throw e;
        throw new Error("The provider could not be reached. Check the connection and try again.");
      }
    },
    async step({ id, person, code }) {
      sweep();
      const f = flows.get(id);
      if (!f || f.person !== person) return { state: "failed", message: "That sign-in is over. Start again." };
      if (f.result) return f.result;
      let out: SigninStep;
      try {
        out =
          f.provider === "claude-code"
            ? await finishClaude(f, code)
            : f.provider === "codex"
              ? await finishCodex(f)
              : await finishGrok(f);
      } catch (e) {
        // a dropped network is not an answer: a sign-in that is being waited for goes on waiting, a pasted code can be tried again
        const dropped = e instanceof Error && /ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|fetch failed|socket hang up|aborted/i.test(e.message);
        out = !dropped
          ? { state: "failed", message: "The sign-in did not finish. Start again." }
          : f.provider === "claude-code"
            ? UNREACHED
            : { state: "waiting" };
      }
      if (out.state === "done") {
        f.done = true;
        f.result = out;
      } else if (out.state === "failed" && !out.again) {
        f.done = true;
        flows.delete(id);
      }
      return out;
    },
    cancel(id) {
      const f = flows.get(id);
      if (f) {
        f.proc?.kill();
        f.cli?.abandon();
        if (f.proc) fs.rmSync(f.proc.home, { recursive: true, force: true });
        flows.delete(id);
      }
    },
  };
}

async function postForm(
  fetch: SeamFetch,
  url: string,
  body: Record<string, string>,
): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(body).toString(),
  });
  let json: Record<string, unknown> | null = null;
  try {
    const v = JSON.parse(await r.text()) as unknown;
    json = v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    /* not JSON */
  }
  return { status: r.status, json };
}

/** The account id inside the id token, which Codex keeps beside the tokens. Empty when the token has none. */
function accountIdOf(idToken: string): string {
  try {
    const body = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    const auth = body["https://api.openai.com/auth"] as Record<string, unknown> | undefined;
    return str(auth?.["chatgpt_account_id"]);
  } catch {
    return "";
  }
}
