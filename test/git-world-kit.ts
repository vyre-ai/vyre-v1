// The Vyre git proxy against real git: a real `git clone`, `git fetch` and `git push` go through the proxy to a stand-in GitHub that serves real bare repositories (fake-github-git.ts).
// Real: git on both ends, the proxy, the engine's session environment (githubEnv). Scripted: the Space's answers (policy, the Gate's hold, the filler) and the Gate's events.
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createGitProxy } from "../host/src/seams/git-proxy.ts";
import { GIT_LOCAL_HOST, githubEnv } from "../modules/engine/github-session.ts";
import { createEgressProxy } from "../sandbox/src/egress.ts";
import { fakeGithubGit } from "../host/tests/helpers/fake-github-git.ts";
import type { FakeGit } from "../host/tests/helpers/fake-github-git.ts";

export type Mode = "always" | "ask" | "never";
export const REPO = "vyre-ai/website";
export const PERSON = "usr_maya";
/** Another repository on the same GitHub, not linked to the chat's project. */
export const OTHER = "other-org/tools";

export interface World {
  gh: FakeGit;
  base: string;
  env: Record<string, string>;
  modes: Record<string, Mode>;
  posts: Array<Record<string, unknown>>;
  calls: Array<{ cap: string; input: Record<string, unknown>; seed: Record<string, unknown> }>;
  holds: Map<string, { repo: string; action: string; consumer: string; reasons?: string[] }>;
  /** What the person wrote in the chat, who is in it, and whether their GitHub is connected. */
  chat: { said: Array<Record<string, unknown>>; members: string[]; connected: boolean; gone: boolean };
  proxy: ReturnType<typeof createGitProxy>;
  token: string;
  end: () => void;
  tmp: string;
  approve(taskId: string): void;
  deny(taskId: string): void;
  held(): string[];
  waitHeld(n?: number): Promise<string>;
  clone(name?: string): Promise<string>;
  run(cwd: string, ...args: string[]): Promise<{ code: number; out: string }>;
  commit(cwd: string, file: string, text?: string): Promise<string>;
  close(): Promise<void>;
}

export async function world(
  o: { modes?: Partial<Record<string, Mode>>; branch?: string; parkMs?: number; scope?: string[]; wall?: boolean; open?: string[] } = {},
): Promise<World> {
  const gh = await fakeGithubGit([REPO, OTHER], o.branch ?? "main");
  for (const x of o.open ?? []) gh.open.add(x);
  // the person has named the repository in their chat, so it is open there; o.scope says which they named
  const chat: World["chat"] = { said: (o.scope ?? [REPO]).map((r) => SAID(`work on https://github.com/${r}`)), members: [PERSON], connected: true, gone: false };
  const modes: Record<string, Mode> = {
    read: "always",
    push_branch: "always",
    push_default: "ask",
    open_pr: "ask",
    comment: "ask",
    merge: "ask",
    ...o.modes,
  };
  const grants = new Set<string>(),
    holds: World["holds"] = new Map(),
    fills = new Map<string, string>();
  const events: Array<{ seq: number; name: string; payload: Record<string, unknown> }> = [];
  const posts: Array<Record<string, unknown>> = [],
    calls: World["calls"] = [];
  let n = 0;
  const ok = (output: unknown) => ({ status: "ok" as const, output, traceId: "t" });
  const invoke = async (cap: string, input: unknown, seed: unknown) => {
    const i = input as Record<string, string>;
    calls.push({ cap, input: i, seed: seed as Record<string, unknown> });
    if (cap === "identity.whoami") return ok({ name: "Maya Chen" });
    if (cap === "github.me.policy.get") return ok({ policy: modes });
    if (cap === "chat.post") {
      posts.push(i);
      return ok({});
    }
    if (["threads.get", "projects.get", "git.status", "chat.messages.list", "github.me.status"].includes(cap))
      return ok(await call(cap));
    if (cap === "tasks.withdraw") return ok({ withdrawn: 1 });
    if (cap === "github.me.approve") {
      const taskId = `tsk_${++n}`;
      const reasons = (input as { reasons?: string[] }).reasons;
      holds.set(taskId, {
        repo: i["repo"]!,
        action: i["action"]!,
        consumer: i["consumer"]!,
        ...(reasons ? { reasons } : {}),
      });
      return { status: "held" as const, taskId, traceId: "t" };
    }
    if (cap === "github.token") {
      const mode = modes[i["action"]!];
      if (mode === "never")
        throw {
          error: {
            code: "validation.precondition_failed",
            message: `You set GitHub to never let anything ${i["action"] === "push_default" ? "push to the default branch" : "push a branch"}. Change it in Settings, GitHub.`,
          },
        };
      const once = /^git\.(push|del):[0-9a-f]{48}$/.test(i["consumer"]!),
        forced = String(i["consumer"]).startsWith("git.del:"),
        gkey = once ? `${i["repo"]}#${i["consumer"]}|${i["action"]}` : `${i["repo"]}|${i["action"]}`;
      const had = grants.has(gkey);
      if (once) grants.delete(gkey);
      if ((mode === "ask" || forced) && !had) {
        const taskId = `tsk_${++n}`;
        holds.set(taskId, { repo: i["repo"]!, action: i["action"]!, consumer: i["consumer"]! });
        return { status: "held" as const, taskId, traceId: "t" };
      }
      const handle = `#h${++n}`,
        token = `ghs_${i["action"] === "read" ? "read" : "write"}_${n}`;
      gh.tokens.set(token, i["action"] === "read" ? "read" : "write");
      fills.set(handle, token);
      return ok({ handle, expiresAt: Date.now() + 3_600_000, repo: i["repo"], permissions: {} });
    }
    throw new Error(`no ${cap}`);
  };
  let base = "";
  const proxy = createGitProxy({
    space: "spc_t",
    invoke: invoke as never,
    fill: (h) => {
      const t = fills.get(h) ?? null;
      fills.delete(h);
      return t;
    },
    upstream: gh.url,
    base: () => base,
    parkMs: o.parkMs ?? 30_000,
    keepAliveMs: 150,
    pollMs: 15,
    gate: { head: async () => events.length, since: async (seq) => events.filter((e) => e.seq > seq) },
  });
  // a short request timeout, checked often: a parked push must survive it (its body is spooled while it waits)
  const server = http.createServer({ requestTimeout: 2_000, connectionsCheckingInterval: 200 }, (q, r) => {
    if (!proxy.handle(q, r)) {
      r.writeHead(404);
      r.end("no");
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  /** Resolves once the server has cut a request that never finished: its request timeout has really passed since this was called. */
  const pastRequestTimeout = (): Promise<void> =>
    new Promise((done) => {
      const slow = net.connect((server.address() as { port: number }).port, "127.0.0.1", () => slow.write("POST / HTTP/1.1\r\nHost: x\r\n"));
      slow.resume();
      slow.once("close", () => done());
    });
  async function call(cap: string): Promise<unknown> {
    if (cap === "threads.get") {
      if (chat.gone) throw new Error("not a member");
      return {
        thread: {
          scopeType: "project",
          scopeId: "prj_site",
          members: [...chat.members.map((id) => ({ kind: "person", id })), { kind: "agent", id: "agt_coder" }],
        },
      };
    }
    if (cap === "chat.messages.list") return { messages: chat.said, hasMore: false };
    if (cap === "projects.get") return { project: { folderId: "fld_site" } };
    if (cap === "git.status")
      return { remotes: [REPO, OTHER].map((r) => ({ url: `https://github.com/${r}.git` })) };
    if (cap === "github.me.status") return { connected: chat.connected, needsReconnect: false };
    throw new Error(`no ${cap}`);
  }
  // wall: the engine reaches the Space only through an egress proxy that answers the git name itself (sandbox/src/egress.ts), as a walled engine does through its unix socket; the Space has no public address
  const wallProxy = o.wall
    ? createEgressProxy({
        allow: [],
        rule: { egress: "list", allow: [] },
        local: () => ({ host: GIT_LOCAL_HOST, handle: (q, r) => proxy.port.serve(q, r) }),
      })
    : null;
  const wallPort = wallProxy ? (await wallProxy.listen()).port : 0;
  const made = await githubEnv({ call, git: proxy.port }, PERSON, "thr_1", "agt_coder", o.wall ? "socket" : "address");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-gitproxy-"));
  const env = {
    PATH: process.env["PATH"] ?? "",
    HOME: tmp,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@t",
    ...(wallProxy ? { http_proxy: `http://127.0.0.1:${wallPort}`, HTTP_PROXY: `http://127.0.0.1:${wallPort}` } : {}),
    ...made.env,
  };
  const run = (cwd: string, ...args: string[]) =>
    new Promise<{ code: number; out: string }>((done) => {
      const p = spawn("git", args, { cwd, env });
      let out = "";
      p.stdout.on("data", (c) => {
        out += String(c);
      });
      p.stderr.on("data", (c) => {
        out += String(c);
      });
      p.on("close", (code) => done({ code: code ?? -1, out }));
    });
  let seq = 0;
  const w: World = {
    gh,
    base,
    env,
    modes,
    posts,
    calls,
    holds,
    chat,
    proxy,
    tmp,
    end: made.end,
    token: made.env["VYRE_GIT_TOKEN"]!,
    run,
    approve(taskId) {
      const h = holds.get(taskId)!;
      grants.add(
        /^git\.(push|del):/.test(h.consumer) ? `${h.repo}#${h.consumer}|${h.action}` : `${h.repo}|${h.action}`,
      );
      events.push({ seq: ++seq, name: "gate.approved", payload: { taskId } });
    },
    deny(taskId) {
      events.push({ seq: ++seq, name: "gate.denied", payload: { taskId, mode: "drop" } });
    },
    held: () => [...holds.keys()],
    pastRequestTimeout,
    async waitHeld(count = 1) {
      for (let k = 0; k < 600; k++) {
        if (holds.size >= count && posts.length >= count) return [...holds.keys()][count - 1]!;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error("no push was held");
    },
    async clone(name = "work") {
      const dir = path.join(tmp, name);
      const r = await run(tmp, "clone", `https://github.com/${REPO}.git`, dir);
      assert.equal(r.code, 0, r.out);
      return dir;
    },
    async commit(cwd, file, text = "x\n") {
      fs.writeFileSync(path.join(cwd, file), text + Math.random());
      await run(cwd, "add", ".");
      const r = await run(cwd, "commit", "-m", `add ${file}`);
      assert.equal(r.code, 0, r.out);
      return (await run(cwd, "rev-parse", "HEAD")).out.trim();
    },
    async close() {
      made.end();
      await wallProxy?.close();
      server.closeAllConnections?.();
      await new Promise<void>((done) => server.close(() => done()));
      await gh.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
  return w;
}

/** Pushes that reached GitHub with a write token. The advertisement a push starts with also takes one, and changes nothing. */
export const landed = (w: World): number => w.gh.writes().filter((s) => s.method === "POST").length;
export const withWorld = async (o: Parameters<typeof world>[0], f: (w: World) => Promise<void>): Promise<void> => {
  const w = await world(o);
  try {
    await f(w);
  } finally {
    await w.close();
  }
};
export const T = { timeout: 90_000 };

export const other = (w: World, name = "other"): Promise<{ code: number; out: string }> =>
  w.run(w.tmp, "clone", `https://github.com/${OTHER}.git`, path.join(w.tmp, name));

/** One line of the chat, written by the person unless told otherwise. */
export const SAID = (body: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  author: { kind: "person", id: PERSON },
  kind: "text",
  body,
  threadSeq: 1,
  ...more,
});
