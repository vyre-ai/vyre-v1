// The Vyre git proxy: a Claude Code or Codex session pushes and fetches through the Space, never straight to GitHub, and never holds a GitHub token.
//   GET  /git/github/<owner>/<repo>.git/info/refs?service=git-upload-pack|git-receive-pack
//   POST /git/github/<owner>/<repo>.git/git-upload-pack      (a fetch or clone: forwarded with a read token)
//   POST /git/github/<owner>/<repo>.git/git-receive-pack     (a push: the command list is read first, then the person's settings decide)
// The session's git is pointed here by url.<space>/git/github/.insteadOf=https://github.com/ and a credential helper that hands over the proxy token (modules/engine/github-session.ts).
//
// DECISION: the proxy token is the only thing a session holds. It is made for one session of one chat, ends after a few hours, and is revoked when the process ends.
//   A GitHub token is made only for the length of one request, through the one broker (github.token), and never leaves this file.
// DECISION: which repositories a chat may open is asked again at every use (git-reach.ts): the project's own and the ones the person named are open, another private one is asked for once per chat, and a
//   public one is read without any sign-in.
// DECISION: every ref in a push is judged before anything is forwarded, and the push is all or nothing: one ref held, refused or denied means no ref lands.
// DECISION: the default branch is push_default and any other ref push_branch. What can not be taken back (history overwritten, a delete), what does more than move a branch (a tag, a change of the automatic
//   jobs), a push to a public repository that is not the project's, and a push that could not be checked are held for the person's OK whatever their settings say (git-check.ts).
// DECISION: Ask me first parks the request. The git client stays connected (side-band progress lines when it can read them) until the person answers, the answer is no, or ten minutes pass.
//   A no and a timeout end in git's own "remote rejected" line and GitHub is never called with a write token.
// DECISION: a push is taken onto disk first, checked, and handed on after every ref is cleared. Only the command list (capped) and one chunk at a time are in memory.
import http from "node:http";
import https from "node:https";
import { sha256b64 } from "../../../kernel/src/seal/wire.ts";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  defaultBranchOf,
  defaultTipOf,
  MAX_COMMAND_BYTES,
  needsOf,
  oneLine,
  PktError,
  readUpdate,
  receiveAdvert,
  refusedReport,
  remoteLine,
  repoOfPath,
  sayPush,
} from "../../../lib/git-proxy.ts";
import type { Reason, Update } from "../../../lib/git-proxy.ts";
import { githubFacts, risksOf } from "./git-check.ts";
import { createReach } from "./git-reach.ts";
import type { CtxSeed, InvokeResult } from "../invoke.ts";
import { safeUrl } from "../safe-url.ts";

export const GIT_PATH = "/git/github/";
export const PARK_MS = 10 * 60_000;
const SESSION_MS = 6 * 3_600_000;
const MAX_SESSIONS = 2_000;
const MAX_SESSIONS_PERSON = 100;
/** Pushes waiting for an answer: per person, and for the whole process. */
const MAX_PARKED = 4;
const MAX_PARKED_ALL = 32;
/** Advertisement fetches held in memory at once (each up to 16 MiB): per person, and for the whole process. */
const MAX_ADVERT = 4;
const MAX_ADVERT_ALL = 16;
/** What one push may put on disk while it is checked and waits (its pack, so the connection finishes its upload and the server's normal request timeout is never in the way). */
const MAX_SPOOL = 1024 ** 3;
/** Bytes spooled at once: per person, and for the whole process. */
const MAX_SPOOL_PERSON = 2 * 1024 ** 3;
const MAX_SPOOL_ALL = 4 * 1024 ** 3;

export type GitInvoke = (cap: string, input: unknown, seed: CtxSeed) => Promise<InvokeResult>;
export interface GitSessionIn {
  person: string;
  agentId?: string;
  threadId: string;
  /** "socket": the engine is behind a wall and reaches this only through the wall's own answer; its token is honoured nowhere else. */ via?:
    | "address"
    | "socket";
}
export interface GitSession {
  person: string;
  agentId: string;
  threadId: string;
  expiresAt: number;
  local: boolean;
}

/** What the engine is handed to point a session's git here (modules/engine/github-session.ts): a token, and the address of this proxy. */
export interface GitProxyPort {
  mint(s: GitSessionIn): { token: string; expiresAt: number };
  revoke(token: string): void;
  /** The address the session reaches this Space at, no trailing slash. */
  base(): string;
  serve(req: http.IncomingMessage, res: http.ServerResponse): boolean;
}

export interface GitProxyDeps {
  space: string;
  now?: () => number;
  invoke: GitInvoke;
  /** The token behind a filler handle, once (the host's filler). */
  fill: (handle: string) => string | null;
  /** Where GitHub's git server is. Tests point it at their own. */
  upstream?: string;
  base: () => string;
  /** The Gate's answers, read from the event log: where it ends now, and the gate events after a point. */
  gate: {
    head(): Promise<number>;
    since(seq: number): Promise<Array<{ seq: number; name: string; payload: Record<string, unknown> }>>;
  };
  /** A private folder for what a parked push spools while it waits; emptied when the proxy starts. */
  spoolDir?: string;
  /** How long a parked push waits for the person. */
  parkMs?: number;
  keepAliveMs?: number;
  pollMs?: number;
  log?: (msg: string, attrs?: Record<string, unknown>) => void;
}

type Hold = "held" | "approved" | "denied" | "expired";
type Asked = { ok: string } | { held: string } | { refused: string };

const sha = (s: string): string => sha256b64(s);
const bytes = (n: number): Buffer => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)));
const rand = (n: number): string => bytes(n).toString("base64url");
const sleep = (ms: number): Promise<void> =>
  new Promise((r) => {
    const t = setTimeout(r, ms);
    (t as { unref?: () => void }).unref?.();
  });
const HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "set-cookie",
  "content-length",
  "host",
]);

function messageOf(e: unknown): string {
  const m =
    (e as { error?: { message?: unknown } } | undefined)?.error?.message ??
    (e as { message?: unknown } | undefined)?.message;
  return typeof m === "string" && m !== "" ? oneLine(m) : "GitHub could not be reached through Vyre. Try again.";
}

export function createGitProxy(d: GitProxyDeps): {
  port: GitProxyPort;
  /** The public listener: honours only tokens made for an address. */ handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): boolean;
  live(): number;
} {
  const now = d.now ?? Date.now;
  const upstream = new URL(d.upstream ?? "https://github.com");
  const parkMs = d.parkMs ?? PARK_MS,
    keepAliveMs = d.keepAliveMs ?? 8_000,
    pollMs = d.pollMs ?? 1_000;
  const sessions = new Map<string, GitSession>();
  const parked = new Map<string, number>();
  let parkedAll = 0;
  const adverts = new Map<string, number>();
  let advertsAll = 0;
  const spooled = new Map<string, number>();
  let spooledAll = 0;
  // what a parked push spools is kept in a private folder of this process, emptied now: a file left by a crash is never read again
  const spoolDir =
    d.spoolDir ?? path.join(os.tmpdir(), `vyre-gitp-${typeof process.getuid === "function" ? process.getuid() : "u"}`);
  try {
    fs.rmSync(spoolDir, { recursive: true, force: true });
    fs.mkdirSync(spoolDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(spoolDir, 0o700);
  } catch {
    /* a push that cannot spool is refused when it tries */
  }

  const port: GitProxyPort = {
    mint(s) {
      for (const [k, v] of sessions) if (v.expiresAt <= now()) sessions.delete(k);
      // one person's sessions push out only their own oldest; a full table pushes out the oldest of whoever holds the most
      const oldestOf = (who: (x: GitSession) => boolean): string | undefined =>
        [...sessions.entries()].filter(([, v]) => who(v)).sort((a, b) => a[1].expiresAt - b[1].expiresAt)[0]?.[0];
      const mine = [...sessions.values()].filter((v) => v.person === s.person).length;
      if (mine >= MAX_SESSIONS_PERSON) {
        const k = oldestOf((v) => v.person === s.person);
        if (k) sessions.delete(k);
      }
      if (sessions.size >= MAX_SESSIONS) {
        const counts = new Map<string, number>();
        for (const v of sessions.values()) counts.set(v.person, (counts.get(v.person) ?? 0) + 1);
        const heavy = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        const k = oldestOf((v) => v.person === heavy);
        if (k) sessions.delete(k);
      }
      const token = `vgp_${rand(32)}`,
        expiresAt = now() + SESSION_MS;
      sessions.set(sha(token), {
        person: s.person,
        agentId: s.agentId ?? "",
        threadId: s.threadId,
        expiresAt,
        local: s.via === "socket",
      });
      return { token, expiresAt };
    },
    revoke(token) {
      sessions.delete(sha(token));
    },
    base: () => d.base().replace(/\/+$/, ""),
    serve: (req, res) => handleFrom(req, res, true),
  };

  /** The person, for the reads that are theirs to make (their name, their settings). */
  const seed = (s: GitSession): CtxSeed =>
    ({ space: d.space, principal: { kind: "person", id: s.person }, origin: "engine" }) as CtxSeed;
  /**
   * The session's agent, acting for the person. A GitHub token is asked for this way and no other: the Gate never holds a person's own act, so a call made as the person would pass "Ask me first" without asking.
   * An agent acting for a person is held, and the person decides.
   */
  const agentSeed = (s: GitSession): CtxSeed =>
    ({ space: d.space, principal: { kind: "agent", id: s.agentId }, actingFor: s.person, origin: "engine" }) as CtxSeed;
  const log = (msg: string, attrs?: Record<string, unknown>): void => {
    try {
      d.log?.(msg, attrs);
    } catch {
      /* a log that fails never stops a push */
    }
  };

  const reach = createReach({
    upstream,
    call: async (cap, input, person) => {
      const r = await d.invoke(cap, input, {
        space: d.space,
        principal: { kind: "person", id: person },
        origin: "engine",
      } as CtxSeed);
      if (r.status !== "ok") throw new Error(`${cap} was held`);
      return r.output;
    },
  });
  const api = upstream.hostname === "github.com" ? "https://api.github.com" : `${upstream.origin}/api`;

  /** The person's own Always, Ask me first and Never, or nothing when they can not be read. */
  async function modesOf(s: GitSession): Promise<Record<string, string>> {
    try {
      const r = await d.invoke("github.me.policy.get", {}, seed(s));
      return (r.status === "ok" ? (r.output as { policy?: Record<string, string> } | null)?.policy : undefined) ?? {};
    } catch {
      return {};
    }
  }

  async function first(s: GitSession): Promise<string> {
    try {
      const r = await d.invoke("identity.whoami", {}, seed(s));
      const name = r.status === "ok" ? (r.output as { name?: unknown } | null)?.name : undefined;
      return typeof name === "string" && name.trim() ? oneLine(name.trim().split(/\s+/)[0]!) : "you";
    } catch {
      return "you";
    }
  }

  /** One use of GitHub under the person's settings: a token (Always, or an approval still good), a hold (Ask me first), or the person's own words for why not (Never). `force` asks for a fresh yes first. */
  async function ask(
    s: GitSession,
    repo: string,
    action: "read" | "push_branch" | "push_default",
    force: boolean,
    consumer = "git.proxy",
    reasons: readonly Reason[] = [],
  ): Promise<Asked> {
    if (!s.agentId) return { refused: "This session has no agent to ask for, so GitHub is not available to it." };
    try {
      // what the person set to Never is refused by the broker in its own words; nobody is asked for it first
      if (force && (await modesOf(s))[action] !== "never") {
        const a = await d.invoke(
          "github.me.approve",
          { repo, action, consumer, ...(reasons.length ? { reasons } : {}), idempotencyKey: `gitp-${globalThis.crypto.randomUUID()}` },
          agentSeed(s),
        );
        if (a.status === "held") return { held: a.taskId };
      }
      const r = await d.invoke("github.token", { repo, action, consumer }, agentSeed(s));
      if (r.status === "held") return { held: r.taskId };
      const handle = (r.output as { handle?: unknown } | null)?.handle;
      const token = typeof handle === "string" ? d.fill(handle) : null;
      return token ? { ok: token } : { refused: "GitHub did not hand over a token. Try again." };
    } catch (e) {
      const held = (e as { error?: { code?: string; details?: { taskId?: unknown } } })?.error;
      if (held?.code === "permission.needs_approval" && typeof held.details?.taskId === "string")
        return { held: held.details.taskId };
      log("git proxy: a call for a token was refused", {
        cap: force ? "github.me.approve" : "github.token",
        action,
        code: held?.code ?? "error",
      });
      return { refused: messageOf(e) };
    }
  }

  /** The card in the chat that names the push waiting for a yes and opens its task. */
  async function card(s: GitSession, taskId: string, title: string): Promise<void> {
    if (!s.threadId.startsWith("thr_")) return;
    try {
      const principal = s.agentId
        ? { kind: "agent" as const, id: s.agentId }
        : { kind: "person" as const, id: s.person };
      await d.invoke(
        "chat.post",
        {
          threadId: s.threadId,
          body: "",
          blocks: [
            {
              type: "link_card",
              v: 1,
              data: { icon: "approval", lead: "Approval", title, target: { type: "task", id: taskId } },
            },
          ],
          idempotencyKey: `gitp-${taskId}`,
        },
        {
          space: d.space,
          principal,
          ...(s.agentId ? { actingFor: s.person } : {}),
          thread: s.threadId,
          origin: "engine",
        } as CtxSeed,
      );
    } catch (e) {
      log("git proxy: the approval card was not posted", { error: messageOf(e) });
    }
  }

  /** `asked`: the person was asked, so a no is their answer and no other way in is tried. */
  type Wait = { until: "ok"; token: string } | { until: "no"; message: string; asked?: boolean };
  interface Say {
    title: string;
    phrase: string;
    why?: string;
    /** The whole line of the card, where "<title> on <repository>" does not say it. */
    card?: string;
  }

  /**
   * Get one token, waiting for the person when their settings say to ask. `onWait` is told once a push is parked (to start the progress lines), `onTick` now and then while it waits, and `gone()` says the
   * client left. `say` names the use: "Push to main" for the card, "the push to main" inside a sentence.
   */
  async function obtain(
    s: GitSession,
    repo: string,
    action: "read" | "push_branch" | "push_default",
    say: Say,
    o: {
      force?: boolean;
      consumer?: string;
      reasons?: readonly Reason[];
      onWait?: (who: string) => void;
      onTick?: (who: string) => void;
      gone: () => boolean;
    },
  ): Promise<Wait> {
    const a = await ask(s, repo, action, o.force === true, o.consumer, o.reasons);
    if ("ok" in a) return { until: "ok", token: a.ok };
    if ("refused" in a) return { until: "no", message: a.refused };
    const w = await waitFor(s, repo, action, say, a.held, o);
    return w.until === "ok" ? w : { ...w, asked: true };
  }

  async function waitFor(
    s: GitSession,
    repo: string,
    action: "read" | "push_branch" | "push_default",
    say: Say,
    held: string,
    o: Parameters<typeof obtain>[4],
  ): Promise<Wait> {
    const who = await first(s);
    const key = s.person;
    if ((parked.get(key) ?? 0) >= MAX_PARKED || parkedAll >= MAX_PARKED_ALL)
      return {
        until: "no",
        message: "Too many pushes are already waiting for an answer. Answer them in Vyre, then try again.",
      };
    parked.set(key, (parked.get(key) ?? 0) + 1);
    parkedAll++;
    let settled = false;
    try {
      void card(s, held, say.card ?? `${say.title} on ${repo}${say.why ? `, ${say.why}` : ""}`);
      o.onWait?.(who);
      const deadline = now() + parkMs;
      let tick = now(),
        cursor = await d.gate.head();
      const Cap = say.phrase.charAt(0).toUpperCase() + say.phrase.slice(1);
      for (;;) {
        if (o.gone()) return { until: "no", message: "The push was cancelled." };
        for (const e of await d.gate.since(cursor).catch(() => [])) {
          cursor = Math.max(cursor, e.seq);
          if (e.payload["taskId"] !== held) continue;
          if (e.name === "gate.approved") {
            settled = true;
            const a = await ask(s, repo, action, false, o.consumer);
            return "ok" in a
              ? { until: "ok", token: a.ok }
              : {
                  until: "no",
                  message:
                    "refused" in a ? a.refused : `${Cap} was approved, but GitHub still wants an answer. Try again.`,
                };
          }
          if (e.name === "gate.denied") return { until: "no", message: `${Cap} was not approved.` };
          if (e.name === "gate.expired" && e.payload["outcome"] !== "escalated")
            return { until: "no", message: `Nobody answered, so ${say.phrase} did not happen.` };
        }
        if (now() >= deadline)
          return {
            until: "no",
            message: `Nobody answered in ${Math.round(parkMs / 60_000)} minutes, so ${say.phrase} did not happen.`,
          };
        if (now() - tick >= keepAliveMs) {
          tick = now();
          o.onTick?.(who);
        }
        await sleep(Math.min(pollMs, Math.max(1, deadline - now())));
      }
    } finally {
      // the proxy gave up (time, the client left): the question is withdrawn, so it is not left in the person's Needs you for a yes that nothing waits for
      if (!settled)
        void d
          .invoke("tasks.withdraw", { taskId: held, note: "The push that asked is not waiting any more." }, {
            space: d.space,
            principal: { kind: "service", id: "svc_host" },
            origin: "engine",
            preAuth: true,
          } as CtxSeed)
          .catch(() => undefined);
      parkedAll--;
      const n = (parked.get(key) ?? 1) - 1;
      if (n <= 0) parked.delete(key);
      else parked.set(key, n);
    }
  }

  // ---- talking to GitHub

  const basic = (token: string): string => `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  const agent = (): typeof http | typeof https => (upstream.protocol === "http:" ? http : https);
  const upstreamUrl = (repo: string, tail: string, query: string): URL =>
    new URL(`${upstream.origin}/${repo}.git/${tail}${query}`);

  function passHeaders(req: http.IncomingMessage, token: string | null): http.OutgoingHttpHeaders {
    const out: http.OutgoingHttpHeaders = {};
    for (const k of [
      "content-type",
      "accept",
      "accept-encoding",
      "git-protocol",
      "user-agent",
      "content-encoding",
      "content-length",
      "pragma",
      "cache-control",
    ]) {
      const v = req.headers[k];
      if (v !== undefined) out[k] = v;
    }
    if (token) out["authorization"] = basic(token);
    return out;
  }

  function open(
    method: string,
    url: URL,
    headers: http.OutgoingHttpHeaders,
  ): { req: http.ClientRequest; response: Promise<http.IncomingMessage> } {
    const req = agent().request(url, { method, headers });
    const response = new Promise<http.IncomingMessage>((resolve, reject) => {
      req.once("response", resolve);
      req.once("error", reject);
    });
    return { req, response };
  }

  async function getAll(
    url: URL,
    headers: http.OutgoingHttpHeaders,
    max: number,
    ms = 10_000,
  ): Promise<{ status: number; body: Buffer }> {
    const { req, response } = open("GET", url, headers);
    const timer = setTimeout(() => req.destroy(new Error("timeout")), ms);
    try {
      req.end();
      const r = await response;
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of r) {
        size += (c as Buffer).length;
        if (size > max) {
          r.destroy();
          break;
        }
        chunks.push(c as Buffer);
      }
      return { status: r.statusCode ?? 502, body: Buffer.concat(chunks) };
    } finally {
      clearTimeout(timer);
    }
  }

  /** A whole answer up to `max` bytes; `cut` says it was longer. */
  async function getWhole(
    url: URL,
    headers: http.OutgoingHttpHeaders,
    max: number,
    ms = 20_000,
  ): Promise<{ status: number; body: Buffer; cut: boolean }> {
    const { req, response } = open("GET", url, headers);
    const timer = setTimeout(() => req.destroy(new Error("timeout")), ms);
    try {
      req.end();
      const r = await response;
      const chunks: Buffer[] = [];
      let size = 0,
        cut = false;
      for await (const c of r) {
        size += (c as Buffer).length;
        if (size > max) {
          cut = true;
          r.destroy();
          break;
        }
        chunks.push(c as Buffer);
      }
      return { status: r.statusCode ?? 502, body: Buffer.concat(chunks), cut };
    } finally {
      clearTimeout(timer);
    }
  }

  const signed = (token: string | null): http.OutgoingHttpHeaders => ({
    ...(token ? { authorization: basic(token) } : {}),
    "user-agent": "git/2.43 vyre-proxy",
  });

  /** The branch GitHub calls the default and the commit it stands at, read from the advertisement of upload-pack. A repository with no refs yet has none to protect; any other answer that cannot be read is null, and the push is refused. */
  async function defaultsOf(
    repo: string,
    token: string | null,
  ): Promise<{ names: string[]; tip: string | null } | null> {
    try {
      const got = await getAll(upstreamUrl(repo, "info/refs", "?service=git-upload-pack"), signed(token), 256 * 1024);
      if (got.status !== 200) return null;
      const b = defaultBranchOf(got.body);
      if (b === "unknown") return null;
      return b === "empty"
        ? { names: ["main", "master"], tip: null }
        : { names: [b.branch], tip: defaultTipOf(got.body) };
    } catch {
      return null;
    }
  }

  type Access =
    | { ok: true; token: string | null; public: boolean | null; people?: readonly string[] }
    | { ok: false; message: string };

  /** May this chat open this repository now, and with what: a read token, or none for a public one. Asks the person where the rules say so. */
  async function access(s: GitSession, repo: string, gone: () => boolean): Promise<Access> {
    const r = await reach.of(s.person, s.threadId, repo);
    const read: Say = { title: "Read", phrase: "the read" };
    const open = await reach.isPublic(repo);
    if (open === true) return { ok: true, token: null, public: true };
    if (r.may === "no") return { ok: false, message: r.message };
    if (!(await reach.connected(s.person)))
      return {
        ok: false,
        message: `${repo} is not a public repository, and your GitHub is not connected. Connect it in Settings, GitHub, then try again.`,
      };
    if (r.may === "yes") {
      const got = await obtain(s, repo, "read", read, { gone });
      return got.until === "ok"
        ? { ok: true, token: got.token, public: open }
        : { ok: false, message: got.message };
    }
    const got = await obtain(
      s,
      repo,
      "read",
      { title: "Open", phrase: `opening ${repo}`, card: `Let this chat use ${repo}` },
      { gone, force: true, consumer: `git.del:${bytes(24).toString("hex")}` },
    );
    if (got.until === "no") return { ok: false, message: got.message };
    reach.allow(s.person, s.threadId, repo, r.people);
    return { ok: true, token: got.token, public: open };
  }

  function relay(r: http.IncomingMessage, res: http.ServerResponse): void {
    const headers: http.OutgoingHttpHeaders = { "cache-control": "no-store" };
    for (const [k, v] of Object.entries(r.headers))
      if (v !== undefined && !HOP.has(k) && k !== "cache-control") headers[k] = v;
    res.writeHead(r.statusCode ?? 502, headers);
    r.pipe(res);
    r.once("error", () => res.destroy());
  }

  const plain = (
    res: http.ServerResponse,
    status: number,
    text: string,
    extra: http.OutgoingHttpHeaders = {},
  ): void => {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...extra });
    res.end(`${text}\n`);
  };

  function sessionOf(req: http.IncomingMessage, local: boolean): GitSession | null {
    const h = String(req.headers.authorization ?? "");
    let token = "";
    if (/^basic /i.test(h)) {
      const raw = Buffer.from(h.slice(6).trim(), "base64").toString("utf8");
      token = raw.slice(raw.indexOf(":") + 1);
    } else if (/^bearer /i.test(h)) token = h.slice(7).trim();
    if (!token.startsWith("vgp_")) return null;
    const s = sessions.get(sha(token));
    if (!s) return null;
    if (s.expiresAt <= now()) {
      sessions.delete(sha(token));
      return null;
    }
    if (s.local !== local) return null; // a token made for the wall's own answer is honoured only there, and an address token only at the address
    return s;
  }

  // ---- a fetch

  async function upload(
    s: GitSession,
    repo: string,
    tail: "info/refs" | "git-upload-pack",
    req: http.IncomingMessage,
    res: http.ServerResponse,
    query: string,
  ): Promise<void> {
    const got = await access(s, repo, () => res.destroyed);
    if (!got.ok) return plain(res, 403, got.message);
    const token = got.token;
    const { req: up, response } = open(req.method ?? "GET", upstreamUrl(repo, tail, query), passHeaders(req, token));
    up.once("error", () => {
      /* surfaced through response */
    });
    if (req.method === "POST") req.pipe(up);
    else up.end();
    let r: http.IncomingMessage;
    try {
      r = await response;
    } catch {
      return plain(res, 502, "GitHub could not be reached.");
    }
    relay(r, res);
  }

  // ---- a push

  /** Read the request until the command list is complete. Returns what was read, so none of it is lost. */
  async function readCommands(
    it: AsyncIterator<Buffer>,
    got: { bytes: number },
  ): Promise<{ update: Update; head: Buffer }> {
    let buf = Buffer.alloc(0);
    for (;;) {
      got.bytes = buf.length;
      const u = readUpdate(buf);
      if (u) return { update: u, head: buf };
      if (buf.length > MAX_COMMAND_BYTES + 8)
        throw new PktError("The list of changes in this push is too long.", "too_big");
      const n = await it.next();
      if (n.done) throw new PktError("The push ended before its list of changes did.");
      buf = Buffer.concat([buf, n.value as Buffer]);
    }
  }

  async function receive(
    s: GitSession,
    repo: string,
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const enc = String(req.headers["content-encoding"] ?? "").toLowerCase();
    if (enc !== "" && enc !== "identity")
      return plain(res, 415, "Vyre reads a push as it arrives, so it cannot take one that is compressed.");
    if (!/^application\/x-git-receive-pack-request\b/i.test(String(req.headers["content-type"] ?? "")))
      return plain(res, 415, "That is not a git push.");
    const it = req[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
    let gone = false;
    res.once("close", () => {
      if (!res.writableEnded) gone = true;
    });
    // While the push is checked and waits for the person, the rest of its body is taken off the connection onto disk, so the upload finishes at once and the server's ordinary request timeout never reaches a
    // parked push. It is replayed to GitHub after the yes and deleted either way. Nothing is read into memory beyond one chunk.
    // The file is opened and its name removed at once: what is read back is the open file, never a path someone could swap, and a crash leaves nothing behind.
    interface Spool {
      done: Promise<boolean>;
      fh: fsp.FileHandle | null;
      bytes: number;
      /** It did not fit, rather than broke off. */
      full: boolean;
    }
    let spool: Spool | null = null;
    let stopSpool = false;
    /** `rest`: what was read past the command list already. */
    const startSpool = (rest: Buffer): Spool => {
      const sp: Spool = { done: Promise.resolve(false), fh: null, bytes: 0, full: false };
      spool = sp;
      sp.done = (async (): Promise<boolean> => {
        let ok = true,
          at = 0;
        try {
          const file = path.join(spoolDir, globalThis.crypto.randomUUID());
          sp.fh = await fsp.open(file, "wx+", 0o600);
          await fsp.unlink(file);
        } catch {
          ok = false;
        }
        try {
          for (let c: Buffer | null = rest; c; c = await next()) {
            if (c.length === 0) continue;
            if (!ok || stopSpool) continue; // dropped: the push is over, too big or has nowhere to go; what is left is read and discarded
            if (
              at + c.length > MAX_SPOOL ||
              (spooled.get(s.person) ?? 0) + c.length > MAX_SPOOL_PERSON ||
              spooledAll + c.length > MAX_SPOOL_ALL
            ) {
              ok = false;
              sp.full = true;
              continue;
            }
            spooled.set(s.person, (spooled.get(s.person) ?? 0) + c.length);
            spooledAll += c.length;
            sp.bytes += c.length;
            for (let w = 0; w < c.length; ) w += (await sp.fh!.write(c, w, c.length - w, at + w)).bytesWritten;
            at += c.length;
          }
        } catch {
          ok = false;
        }
        return ok && !stopSpool;
      })();
      return sp;
    };
    const next = async (): Promise<Buffer | null> => {
      const n = await it.next();
      return n.done ? null : (n.value as Buffer);
    };
    /** Give the bytes back to the caps and close the file (which has no name, so closing it deletes it). */
    const releaseSpool = (): void => {
      const sp = spool;
      if (!sp) return;
      void sp.done.finally(() => {
        spooled.set(s.person, Math.max(0, (spooled.get(s.person) ?? 0) - sp.bytes));
        if ((spooled.get(s.person) ?? 0) === 0) spooled.delete(s.person);
        spooledAll = Math.max(0, spooledAll - sp.bytes);
        sp.bytes = 0;
        void sp.fh?.close().catch(() => undefined);
      });
    };
    const dropSpool = (): void => {
      stopSpool = true;
      releaseSpool();
    };

    let read: { update: Update; head: Buffer };
    const got = { bytes: 0 };
    try {
      read = await readCommands(it, got);
    } catch (e) {
      // git sends a lone flush ahead of a large push, only to learn that the address answers: it is answered here, and nothing goes to GitHub
      if (e instanceof PktError && e.code === "empty") {
        const more = got.bytes === 4 ? await it.next() : { done: false };
        if (more.done) {
          res.writeHead(200, { "content-type": "application/x-git-receive-pack-result", "cache-control": "no-store" });
          res.end();
          return;
        }
      }
      req.resume();
      return plain(
        res,
        e instanceof PktError && e.code === "too_big" ? 413 : 400,
        e instanceof Error ? e.message : "That is not a git push.",
      );
    }
    const { update, head } = read;
    const nonce = rand(12);
    const refuse = (message: string): void => {
      log("git proxy: a push was turned down", { repo, refs: update.commands.length });
      if (spool) dropSpool();
      else req.resume(); // what the client is still sending is read and dropped, never kept
      if (res.headersSent) {
        res.write(remoteLine(message));
        res.end(refusedReport(update.commands, message, update.sideBand));
        return;
      }
      if (update.reportStatus) {
        res.writeHead(200, { "content-type": "application/x-git-receive-pack-result", "cache-control": "no-store" });
        res.end(
          Buffer.concat([
            update.sideBand ? remoteLine(message) : Buffer.alloc(0),
            refusedReport(update.commands, message, update.sideBand),
          ]),
        );
      } else plain(res, 403, message);
    };

    // the whole push is taken in now, so nothing below, a check or a wait for the person, keeps its upload open
    const sp = startSpool(Buffer.from(head.subarray(update.used)));
    const may = await access(s, repo, () => gone);
    if (!may.ok) return refuse(may.message);
    // the default branch, from a read of the repository, so a ref is judged by what GitHub calls the default and never by what the client says
    const defaults = await defaultsOf(repo, may.token);
    if (!defaults)
      return refuse(
        "Vyre could not tell which branch is the default branch of this repository, so it did not push. Try again.",
      );
    if (!may.token && !(await reach.connected(s.person)))
      return refuse(
        "Your GitHub is not connected, so nothing can be pushed. Connect it in Settings, GitHub, then try again.",
      );
    if (!(await sp.done) || !sp.fh)
      return refuse(
        sp.full
          ? "This push is too large for Vyre to check right now (1 GB at most). Push it in smaller parts."
          : "The push did not arrive whole, so nothing was sent to GitHub. Try again.",
      );
    if (gone) return refuse("The push was cancelled.");
    const found = new Map<string, Reason[]>(
      await risksOf({
        dir: spoolDir,
        pack: { fd: sp.fh.fd, size: sp.bytes },
        commands: update.commands,
        defaultTip: defaults.tip,
        github: githubFacts(api, repo, may.token),
      }),
    );
    // what is pushed to a public repository is out for everybody, so it is always the person's to say
    if (may.public !== false)
      for (const c of update.commands)
        found.set(c.ref, [...(found.get(c.ref) ?? []), may.public === true ? "public" : "unknown"]);
    const needs = needsOf(update.commands, defaults.names, found);

    // judged before anything is forwarded: the default branch first (it is the one most likely to wait), then the rest. One no is a no for the whole push.
    let writeToken: string | null = null;
    const begun: { v: boolean } = { v: false };
    const start = (): void => {
      if (begun.v || !update.sideBand) return;
      begun.v = true;
      res.writeHead(200, { "content-type": "application/x-git-receive-pack-result", "cache-control": "no-store" });
    };
    const kinds: Array<"push_default" | "push_branch"> = (["push_default", "push_branch"] as const).filter((k) =>
      needs.some((n) => n.need === k),
    );
    for (const kind of kinds) {
      const mine = needs.filter((n) => n.need === kind),
        say = sayPush(mine);
      const got = await obtain(
        s,
        repo,
        kind,
        kind === "push_default"
          ? {
              ...say,
              title: `${say.title} (${mine.map((n) => (n.kind === "delete" ? `was ${n.command.old.slice(0, 7)}` : `${n.command.old.slice(0, 7)} to ${n.command.new.slice(0, 7)}`)).join(", ")})`,
            }
          : say,
        {
          force: mine.some((n) => n.always),
          reasons: [...new Set(mine.flatMap((n) => n.reasons))],
          // every push, to any ref, is asked for as exactly that attempt, once: repo, refs, old and new objects, and a nonce of this attempt (modules/github/handlers/me.ts). A late yes to an attempt the
          // proxy gave up on is for that nonce alone, so the same push tried again asks again. A push that always asks carries git.del and needs the approval even under Always.
          consumer: `${mine.some((n) => n.always) ? "git.del" : "git.push"}:${Buffer.from(
            sha256b64(
              `${nonce}\n${repo}\n${mine
                .map((n) => `${n.command.ref} ${n.command.old} ${n.command.new}`)
                .sort()
                .join("\n")}`,
            ),
            "base64url",
          )
            .toString("hex")
            .slice(0, 48)}`,
          gone: () => gone,
          onWait: (who) => {
            start();
            if (begun.v)
              res.write(
                remoteLine(
                  `Waiting for ${who} to approve ${say.phrase}${say.why ? `, ${say.why}` : ""}. Approve it in Vyre.`,
                ),
              );
          },
          onTick: (who) => {
            if (begun.v) res.write(remoteLine(`Still waiting for ${who} to approve ${say.phrase}...`));
          },
        },
      );
      if (got.until === "no") return refuse(got.message);
      writeToken ??= got.token;
    }
    if (!writeToken || gone) return refuse(gone ? "The push was cancelled." : "No token was made for this push.");

    // the person may have waited minutes with the answer: a chat they can not open any more pushes nothing
    const still = await reach.of(s.person, s.threadId, repo);
    if (still.may === "no") return refuse(still.message);

    // all ref changes are cleared: forward the command list as it came, then the rest of the body from the open file
    const headers = passHeaders(req, writeToken);
    const { req: up, response } = open("POST", upstreamUrl(repo, "git-receive-pack", ""), headers);
    up.once("error", () => {
      /* surfaced through response */
    });
    let r: http.IncomingMessage;
    const pump = (async (): Promise<void> => {
      const send = async (c: Buffer): Promise<void> => {
        if (!up.write(c)) await new Promise<void>((ok) => up.once("drain", ok));
      };
      try {
        await send(head.subarray(0, update.used));
        if (sp.bytes > 0)
          for await (const c of sp.fh!.createReadStream({ start: 0, end: sp.bytes - 1, autoClose: false }))
            await send(c as Buffer);
      } catch {
        /* the client or GitHub went away */
      } finally {
        releaseSpool();
      }
      up.end();
    })();
    try {
      r = await response;
    } catch {
      await pump;
      return refuse("GitHub could not be reached, so nothing was pushed.");
    }
    if (begun.v) {
      // the head of the answer is already sent (progress lines went first): GitHub's report follows them as it is
      if (r.statusCode !== 200) {
        r.resume();
        await pump;
        return refuse(`GitHub turned the push down (HTTP ${r.statusCode ?? 0}).`);
      }
      r.pipe(res);
      r.once("error", () => res.destroy());
    } else relay(r, res);
    await pump;
  }

  const handle = (req: http.IncomingMessage, res: http.ServerResponse): boolean => handleFrom(req, res, false);
  function handleFrom(req: http.IncomingMessage, res: http.ServerResponse, local: boolean): boolean {
    const url = safeUrl(req.url, "http://localhost");
    if (!url.pathname.startsWith(GIT_PATH)) return false;
    void (async () => {
      const found = repoOfPath(decodeURIComponent(url.pathname.slice(GIT_PATH.length)));
      if (!found) return plain(res, 404, "Not a repository address.");
      const s = sessionOf(req, local);
      if (!s)
        return plain(res, 401, "Vyre does not know this session. Start the work again from a Vyre chat.", {
          "www-authenticate": 'Basic realm="Vyre"',
        });
      const { repo, tail } = found;
      if (tail === "info/refs") {
        const service = url.searchParams.get("service");
        if (req.method !== "GET" || (service !== "git-upload-pack" && service !== "git-receive-pack"))
          return plain(res, 400, "Use the git smart protocol.");
        if (service === "git-upload-pack") return await upload(s, repo, "info/refs", req, res, `?service=${service}`);
        return await advertisePush(s, repo, req, res);
      }
      if (req.method !== "POST") return plain(res, 405, "Use POST.");
      if (tail === "git-upload-pack") return await upload(s, repo, "git-upload-pack", req, res, "");
      return await receive(s, repo, req, res);
    })().catch((e) => {
      log("git proxy: a request failed", { error: messageOf(e) });
      plain(res, 500, "Vyre could not pass that on.");
    });
    return true;
  }

  /**
   * The advertisement a push starts with, made from a fetch's: which refs the push changes is not known yet, so nobody is asked for it and no write token is made. The command list that follows is judged one
   * ref at a time.
   */
  async function advertisePush(
    s: GitSession,
    repo: string,
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const modes = await modesOf(s);
    if ((["push_branch", "push_default"] as const).every((k) => modes[k] === "never"))
      return plain(res, 403, "You set GitHub to never let anything push. Change it in Settings, GitHub.");
    const rd = await access(s, repo, () => res.destroyed);
    if (!rd.ok) return plain(res, 403, rd.message);
    if ((adverts.get(s.person) ?? 0) >= MAX_ADVERT || advertsAll >= MAX_ADVERT_ALL)
      return plain(res, 503, "Too many pushes are starting at once. Try again in a moment.", { "retry-after": "5" });
    adverts.set(s.person, (adverts.get(s.person) ?? 0) + 1);
    advertsAll++;
    let got: { status: number; body: Buffer; cut: boolean };
    try {
      got = await getWhole(
        upstreamUrl(repo, "info/refs", "?service=git-upload-pack"),
        signed(rd.token),
        16 * 1024 * 1024,
      );
    } catch {
      return plain(res, 502, "GitHub could not be reached.");
    } finally {
      advertsAll--;
      const n = (adverts.get(s.person) ?? 1) - 1;
      if (n <= 0) adverts.delete(s.person);
      else adverts.set(s.person, n);
    }
    const made = got.status === 200 && !got.cut ? receiveAdvert(got.body) : null;
    if (!made) return plain(res, 502, "GitHub's answer could not be turned into a push. Try again.");
    res.writeHead(200, {
      "content-type": "application/x-git-receive-pack-advertisement",
      "cache-control": "no-store",
    });
    res.end(made);
  }

  return { port, handle, live: () => sessions.size };
}
