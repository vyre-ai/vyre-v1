// Shared pieces of the booted-daemon tests for skills, plugins and Kits (test/chat-ecosystem.live.test.ts): a seeded data directory, a daemon whose model vendor is a scripted session, capability
// calls over HTTP and a chat that waits for a reply. Nothing inside the daemon is faked: chat, agents, engine, the tool pipeline, the Gate, the Vault and the sandbox are live.
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { OpenSession } from "../../agent/src/turn-engine/types.ts";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../../host/src/platform/index.ts";
import type { FetchFn } from "../../host/src/platform/probes.ts";
import { loadConfig } from "../../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../../host/src/daemon/daemon.ts";
import type { Daemon } from "../../host/src/daemon/daemon.ts";
import { ownAgent } from "../../fixtures/own-agent.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
export const KEY = "sk-ant-oat01-TESTsecretVALUE0123456789abcdefXYZ"; // secret-scan: fake
// KEY is a personal setup token; a key added under Anthropic as an API key is shaped like one
export const API_KEY = "sk-ant-api03-TESTsecretVALUE0123456789abcdefXYZ"; // secret-scan: fake

export function seededDir(): string {
  const core = bootCore();
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-eco-live-")));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

export async function boot(dir: string, standIn: OpenSession, extra: Record<string, unknown> = {}): Promise<Daemon> {
  return startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({
      os: "linux",
      hostname: "eco-live",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    vault: { secret: async () => KEY, signRs256: async () => "" },
    engineOpenSession: standIn,
    // providers.add asks the provider whether it accepts a key before saving it (161cebfa0); a stand-in answers, so no test reaches an outside service
    providerFetch: (async () =>
      new Response(JSON.stringify({ data: [{ id: "claude-sonnet-5-5" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch,
    ...extra,
  } as Parameters<typeof startDaemon>[0]);
}

export async function call(d: Daemon, cap: string, input: unknown): Promise<{ status: number; data: any }> {
  // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: body.data ?? body };
}
export async function ok(d: Daemon, cap: string, input: unknown): Promise<any> {
  // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = await call(d, cap, input);
  assert.equal(r.status, 200, `${cap}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}

export function hostLog(d: Daemon): string {
  d.sink.flush();
  const rows = new DatabaseSync(d.paths.logs, { readOnly: true })
    .prepare(
      "SELECT level, place, cap, msg, attrs FROM logs WHERE level >= 30 OR msg LIKE '%engine%' ORDER BY id DESC LIMIT 30",
    )
    .all() as Array<{ level: number; place: string | null; cap: string | null; msg: string; attrs: string | null }>;
  return JSON.stringify(
    rows.map((r) => `${r.level} ${r.place ?? ""} ${r.cap ?? ""} ${r.msg} ${String(r.attrs ?? "").slice(0, 300)}`),
  );
}

export async function waitFor<T>(f: () => Promise<T | null>, ms = 40_000, why?: () => string): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v !== null) return v;
    if (Date.now() > end) throw new Error(`waitFor: it never happened${why ? `; host log ${why()}` : ""}`);
    await new Promise<void>((r) => setTimeout(r, 200));
  }
}

/** Every scheduler.loop_blocked lagMs the daemon logged, oldest first. */
export function loopLags(d: Daemon): number[] {
  d.sink.flush();
  const rows = new DatabaseSync(d.paths.logs, { readOnly: true })
    .prepare("SELECT attrs FROM logs WHERE msg = 'scheduler.loop_blocked' ORDER BY id")
    .all() as Array<{ attrs: string | null }>;
  const out: number[] = [];
  for (const r of rows) {
    try {
      const lag = Number((JSON.parse(String(r.attrs ?? "{}")) as { lagMs?: unknown }).lagMs);
      if (Number.isFinite(lag) && lag > 0) out.push(lag);
    } catch {
      /* a line without attributes counts for nothing */
    }
  }
  return out;
}

/** The milliseconds the daemon itself reported its event loop blocked (the sum of every scheduler.loop_blocked line in its log). */
export function loopLagMs(d: Daemon): number {
  return loopLags(d).reduce((a, b) => a + b, 0);
}

/** A single reported block longer than this is never credited: it fails the wait, naming the stall. */
export const MAX_REPORTED_BLOCK_MS = 5_000;

/**
 * waitFor for a thing the daemon's own scheduler does by itself (a retry, a pull), on a runner that may be loaded. A loaded runner slips the scheduler's
 * ticks by seconds, and the daemon says so in its log (scheduler.loop_blocked); the lag it reports DURING this wait (not before it) is added to the
 * deadline, at most half of `ms`, so a wait gets at most 1.5 times its base. If the daemon reports more than `ms` of blocked loop during the wait, or
 * any single block longer than MAX_REPORTED_BLOCK_MS, it fails at once and names the stall: a stall that large is the fault, not the runner.
 *
 * Never use this where a stall is the thing under test (a walk about the event loop, boot hooks or loop blocking): the credit would forgive the very
 * thing it is meant to catch. Use waitFor there, with its fixed bound.
 */
export async function waitForScheduled<T>(d: Daemon, f: () => Promise<T | null>, ms = 40_000): Promise<T> {
  const start = Date.now();
  const seen = loopLags(d).length; // what the daemon reported before this wait (boot, earlier steps) is not credited
  for (;;) {
    const v = await f();
    if (v !== null) return v;
    const blocks = loopLags(d).slice(seen);
    const worst = Math.max(0, ...blocks);
    if (worst > MAX_REPORTED_BLOCK_MS)
      throw new Error(
        `waitFor: the daemon reported its loop blocked for ${worst} ms in one block (the ceiling is ${MAX_REPORTED_BLOCK_MS} ms); host log ${hostLog(d)}`,
      );
    const lag = blocks.reduce((a, b) => a + b, 0);
    if (lag > ms)
      throw new Error(
        `waitFor: the daemon reported its loop blocked for ${lag} ms during a ${ms} ms wait; host log ${hostLog(d)}`,
      );
    const credit = Math.min(lag, ms / 2);
    if (Date.now() - start > ms + credit)
      throw new Error(
        `waitFor: it never happened within ${ms} ms plus ${credit} ms the daemon reported its loop blocked; host log ${hostLog(d)}`,
      );
    await new Promise<void>((r) => setTimeout(r, 200));
  }
}

/** The owner's Claude account, the way a person connects it. */
export async function connect(d: Daemon): Promise<string> {
  const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
    body: JSON.stringify({
      key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
    }),
  });
  assert.equal(unlock.status, 204, `unlock: ${unlock.status}`);
  const folder = await ok(d, "vault.folders.create", { idempotencyKey: "eco-folder", name: "Accounts", scope: "mine" });
  const flow = await ok(d, "providers.subscription_start", { idempotencyKey: "eco-flow", providerKey: "claude-code" });
  await ok(d, "vault.item.put", {
    idempotencyKey: "eco-item",
    folderId: folder.folder.id,
    name: "Olivia_Claude",
    kind: "ai_subscription",
    fields: [{ key: "setup_token", value: KEY, secret: true }],
  });
  const provider = await ok(d, "providers.subscription_complete", { flowId: flow.flowId });
  await ok(d, "providers.set_space_use", {
    idempotencyKey: "eco-spaceuse",
    providerId: provider.provider.id,
    allow: true,
  });
  // the first engine call builds the runtime
  await ok(d, "engine.pool.status", {});
  return folder.folder.id as string;
}

export async function makeAgent(d: Daemon, name: string, role = "You answer intake questions."): Promise<string> {
  return (await ok(d, "agents.create", { name, role, idempotencyKey: `eco-agent-${name}` })).agent.agentId as string;
}

export async function lastAgentReply(d: Daemon, threadId: string, after = 0): Promise<string | null> {
  await d.hooks?.pump?.();
  const r = await call(d, "chat.messages.list", { threadId });
  const ms =
    (r.data.messages as Array<{ author?: { kind?: string }; body?: string; threadSeq?: number }> | undefined) ?? [];
  const m = ms.filter((x) => x.author?.kind === "agent" && (x.body ?? "") !== "" && (x.threadSeq ?? 0) > after).at(-1);
  return m?.body ?? null;
}

export async function startChat(d: Daemon, agentId: string, key: string): Promise<string> {
  return (await ok(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `${key}-start` })).thread
    .threadId as string;
}

/** Post in a thread and wait for the next agent reply. */
export async function post(d: Daemon, threadId: string, agentId: string, body: string, key: string): Promise<string> {
  const before =
    ((await call(d, "chat.messages.list", { threadId })).data.messages as Array<{ threadSeq?: number }> | undefined)
      ?.length ?? 0;
  await ok(d, "chat.post", {
    threadId,
    body,
    mentions: [{ kind: "agent", id: agentId }],
    idempotencyKey: `${key}-post`,
  });
  return waitFor(
    () => lastAgentReply(d, threadId, before),
    60_000,
    () => hostLog(d),
  );
}

// the scripted model and its tool runner are test/support/live.ts's, one copy, so its handling of memory's learning one-shots covers these tests too
export { isOneShot, scriptedModel } from "./live.ts";
export type { RunTool, ScriptedModelOptions } from "./live.ts";

/** Stops the daemon, but never waits for it forever: a test that failed must still report why. */
export async function stop(d: Daemon): Promise<void> {
  await Promise.race([d.stop(), new Promise<void>((r) => setTimeout(r, 15_000).unref())]);
  const { closeDefaultSandbox } = await import("../../modules/engine/runtime.ts");
  await closeDefaultSandbox().catch(() => undefined);
}

/** A code root that is the real one, plus one more Kit in kits/ (the daemon reads shipped Kits from kits/<key>/kit.json). Every other file is a link to the real one. */
export function codeRootWithKit(kit: { key: string }): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-eco-root-"));
  for (const name of fs.readdirSync(CODE_ROOT)) {
    if (name.startsWith(".") || name === "kits") continue;
    fs.symlinkSync(path.join(CODE_ROOT, name), path.join(root, name));
  }
  fs.mkdirSync(path.join(root, "kits"));
  for (const name of fs.readdirSync(path.join(CODE_ROOT, "kits")))
    fs.symlinkSync(path.join(CODE_ROOT, "kits", name), path.join(root, "kits", name));
  fs.mkdirSync(path.join(root, "kits", kit.key));
  fs.writeFileSync(path.join(root, "kits", kit.key, "kit.json"), JSON.stringify(kit));
  return root;
}

export type Api = (cap: string, input: unknown) => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * A Space the way a person starts one: the owner claims it (so their Assistant exists, as for every real person), signs in, and connects their own Claude account. `api` calls as that person.
 * The model vendor is the scripted one. Nothing else is faked.
 */
export async function claimedSpace(
  standIn: OpenSession,
  name = "Crew Co",
  extra: Record<string, unknown> = {},
): Promise<{ d: Daemon; api: Api; owner: string; assistant: string; token: string; personKey: Uint8Array }> {
  const { makeBundle } = await import("../../client/src/crypto/keys.ts");
  const { holdKeyOnOwnNode } = await import("../../client/src/gateway/local-key.ts");
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-claimed-")));
  const PASSWORD = "claimed space password 7731";
  const d = await boot(dir, standIn, {
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_claimed", "--space-name", name], {}, "1.2.3"),
    ...extra,
  });
  assert.ok(d.claim, "a fresh Space offers a claim link");
  const code = /claim\/([^#]+)/.exec(d.claim!.url)![1]!;
  const spaceId = /s=([^&]+)/.exec(d.claim!.url)![1]!;
  const made = await makeBundle(PASSWORD, "claimed-space-recovery-code-1", { spaceId });
  const claimed = await fetch(`${d.url}/v1/identity/claim_owner`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      code,
      spaceId,
      displayName: "Maya Chen",
      username: "maya",
      password: PASSWORD,
      deviceName: "test",
      deviceClass: "desktop",
      keys: {
        personKeyByPassword: made.personKeyByPassword,
        personKeyByRecovery: made.personKeyByRecovery,
        publicKey: made.publicKey,
        privateKeyWrapped: made.privateKeyWrapped,
        spaceKeys: made.spaceKeys ?? [],
      },
    }),
  });
  assert.equal(claimed.status, 200, await claimed.clone().text());
  const token = ((await claimed.json()) as { data: { session: { token: string } } }).data.session.token;
  assert.equal(await holdKeyOnOwnNode(d.url, token, made.personKey), true);
  const api: Api = async (cap, input) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
    }).catch((e: unknown) => {
      throw new Error(`${cap}: ${String(e)} (the daemon closed the connection) ${hostLog(d)}`);
    });
    const body = (await r.json()) as { data?: unknown };
    assert.equal(r.status, 200, `${cap}: ${r.status} ${JSON.stringify(body)}`);
    return body.data;
  };
  const folder = (await api("vault.folders.create", { idempotencyKey: "c-folder", name: "Accounts", scope: "mine" }))
    .folder.id as string;
  const flow = await api("providers.subscription_start", { idempotencyKey: "c-flow", providerKey: "claude-code" });
  await api("vault.item.put", {
    idempotencyKey: "c-item",
    folderId: folder,
    name: "Maya_Claude",
    kind: "ai_subscription",
    fields: [{ key: "setup_token", value: KEY, secret: true }],
  });
  const provider = (await api("providers.subscription_complete", { flowId: flow.flowId })).provider.id as string;
  await api("providers.set_space_use", { idempotencyKey: "c-spaceuse", providerId: provider, allow: true });
  await api("engine.pool.status", {});
  const owner = (await api("identity.whoami", {})).principal.id as string;
  const assistant = await ownAgent(api);
  return { d, api, owner, assistant, token, personKey: made.personKey };
}

/**
 * A channel's messages with the threads under them: agents reply in the thread under the asking message in a channel, so a test that asks in a channel reads the chat and those threads together, oldest first.
 * `api` is the test's own caller: (who, cap, input) giving { status, data }.
 */
export async function listAll<M extends { threadSeq?: number; createdAt?: number }>(
  api: (who: string, cap: string, input: unknown) => Promise<{ data: any }>,
  who: string,
  threadId: string,
): Promise<M[]> {
  // eslint-disable-line @typescript-eslint/no-explicit-any
  const main = ((await api(who, "chat.messages.list", { threadId })).data.messages ?? []) as M[];
  const under = ((await api(who, "threads.list", { parentThreadId: threadId })).data.threads ?? []) as Array<{
    threadId: string;
  }>;
  const more: M[] = [];
  for (const t of under)
    more.push(...(((await api(who, "chat.messages.list", { threadId: t.threadId })).data.messages ?? []) as M[]));
  return [...main, ...more];
}
