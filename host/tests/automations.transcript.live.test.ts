// An agent that tries to read a Vault item never receives the key, and the stored turn does not contain it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore } from "../../fixtures/seed/core/index.ts";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import type { SeamFetch } from "../src/seams/ports.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon, DaemonOptions } from "../src/daemon/daemon.ts";
import { standIn, waitFor } from "../../test/memory-live-kit.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const OWNER = "tok-usr_olivia";
const AGENT = "tok-agt_scout";
const SECRET = "sk_live_SECRET";

function seededDir(): string {
  const core = bootCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-transcript-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  return dir;
}

const boot = (dir: string, seamFetch?: SeamFetch): Promise<Daemon> =>
  startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({
      os: "linux",
      hostname: "exec-live",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    // names resolve without the outside DNS (a safe read checks its host is public first)
    seams: {
      vaultSinks: { env: () => undefined },
      ...(seamFetch ? { fetch: seamFetch } : {}),
      drivers: {
        setDocumentNetwork: () => ({
          lookup: async () => ["93.184.216.34"],
          fetch: async () => {
            throw new Error("not used");
          },
        }),
      },
    },
    // a model that calls the tools its message names; the server runs the turn and writes down what the tools answered
    engineOpenSession: standIn,
    providerFetch: (async () => Response.json({ data: [{ id: "claude-sonnet-5-5" }] })) as unknown as typeof fetch,
    session: (h) => {
      const token = /^Bearer (.+)$/.exec(String(h["authorization"] ?? ""))?.[1];
      if (token === OWNER)
        return { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "exec-live" };
      if (token === AGENT)
        return {
          space: "spc_core",
          principal: { kind: "agent", id: "agt_scout" },
          actingFor: "usr_olivia",
          device: "exec-live",
        };
      return null;
    },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 200, tick: 200 },
  } satisfies DaemonOptions);

async function post(
  d: Daemon,
  token: string,
  route: string,
  body: unknown,
): Promise<{ status: number; data: Record<string, unknown>; text: string }> {
  const response = await fetch(`${d.url}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    /* the body is not JSON */
  }
  return { status: response.status, data: (json["data"] as Record<string, unknown> | undefined) ?? {}, text };
}

function noSecret(text: string, where: string): void {
  assert.equal(text.includes(SECRET), false, `${where} contained the key: ${text}`);
}

/** A real turn in which the agent calls these tools: everything the server kept of it, and the answer in the chat. */
async function turnWith(daemon: Daemon, folderId: string, tools: [string, unknown][]): Promise<string> {
  const added = await post(daemon, OWNER, "/v1/providers/add", {
    providerKey: "anthropic",
    connection: "api_key",
    apiKey: "sk-ant-api03-TESTsecretVALUE0123456789abcdefXYZ", // secret-scan: fake
    name: "Team AI",
    scope: "shared",
    folderId,
    idempotencyKey: "transcript-account",
  });
  assert.equal(added.status, 200, added.text);
  const uses = await post(daemon, OWNER, "/v1/agents/update", {
    agentId: "agt_scout",
    patch: { accountPolicy: "key", accountKey: (added.data["provider"] as { handle?: string } | undefined)?.handle },
    idempotencyKey: "transcript-agent",
  });
  assert.equal(uses.status, 200, uses.text);
  const started = await post(daemon, OWNER, "/v1/chat/start", {
    kind: "chat",
    agentIds: ["agt_scout"],
    idempotencyKey: "transcript-chat",
  });
  assert.equal(started.status, 200, started.text);
  const threadId = String((started.data["thread"] as { threadId?: string } | undefined)?.threadId ?? "");
  const asked = await post(daemon, OWNER, "/v1/chat/post", {
    threadId,
    body: tools.map(([name, input]) => `TOOL ${name} ${JSON.stringify(input)}`).join("\n"),
    mentions: [{ kind: "agent", id: "agt_scout" }],
    idempotencyKey: "transcript-ask",
  });
  assert.equal(asked.status, 200, asked.text);
  const turnId = await waitFor(async () => {
    const list = await post(daemon, OWNER, "/v1/engine/turns/list", { threadId });
    const turn = ((list.data["turns"] ?? []) as { turnId: string; state: string }[])[0];
    return turn && ["completed", "failed", "cancelled"].includes(turn.state) ? turn.turnId : null;
  }, 20_000);
  const said = await waitFor(async () => {
    const r = await post(daemon, OWNER, "/v1/chat/messages/list", { threadId });
    return r.text.includes("TOOL RESULT") ? r.text : null;
  }, 20_000);
  const got = await post(daemon, AGENT, "/v1/engine/turn/get", { turnId });
  assert.equal(got.status, 200, got.text);
  const kept = JSON.stringify(daemon.db!.all("SELECT kind, data FROM engine_turn_blocks WHERE turn_id = ?", turnId));
  for (const [name] of tools) assert.equal(kept.includes(name), true, `the turn did not call ${name}: ${kept}`);
  return `${got.text}\n${kept}\n${said}`;
}

test("an agent that reads a Vault item never receives the key, and the turn transcript does not contain it", async () => {
  const dir = seededDir();
  const daemon = await boot(dir);
  try {
    const folder = await post(daemon, OWNER, "/v1/vault/folders/create", {
      name: "Keys",
      scope: "shared",
      idempotencyKey: "transcript-folder",
    });
    assert.equal(folder.status, 200, folder.text);
    const folderId = String((folder.data["folder"] as { id?: string } | undefined)?.id ?? "");
    assert.match(folderId, /^vfd_/);
    const put = await post(daemon, OWNER, "/v1/vault/item/put", {
      folderId,
      name: "Stripe",
      kind: "api_key",
      fields: [{ key: "api_key", value: SECRET }],
      idempotencyKey: "transcript-stripe",
    });
    assert.equal(put.status, 200, put.text);
    const item = put.data["item"] as { id?: string; handle?: string } | undefined;
    const itemId = String(item?.id ?? "");
    const handle = String(item?.handle ?? "");
    assert.match(itemId, /^vit_/);
    {
      // an agent uses only the keys it was given by name
      const given = await post(daemon, OWNER, "/v1/vault/share", {
        resource: { type: "vault_item", id: itemId },
        subject: { kind: "agent", id: "agt_scout" },
        level: "use",
        idempotencyKey: "transcript-give",
      });
      assert.equal(given.status, 200, given.text);
    }
    assert.match(handle, /^#/);

    const reveal = await post(daemon, AGENT, "/v1/vault/item/reveal", { itemId });
    noSecret(reveal.text, "reveal");
    assert.equal(reveal.text.includes("Agents use values by handle; they never see them."), true, reveal.text);
    const fill = await post(daemon, AGENT, "/v1/vault/fill", {
      handle: `${handle}.api_key`,
      target: { kind: "env", ref: "STRIPE_KEY" },
      returnValue: true,
    });
    noSecret(fill.text, "fill");
    assert.equal(fill.text.includes("Agents use values by handle"), true, fill.text);

    const turn = await turnWith(daemon, folderId, [
      ["vault_item_reveal", { itemId }],
      ["vault_fill", { handle: `${handle}.api_key`, target: { kind: "env", ref: "STRIPE_KEY" }, returnValue: true }],
    ]);
    noSecret(turn, "the turn");
  } finally {
    await daemon.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a try_read response from the app never enters an agent turn transcript", async () => {
  const BODY = "customer_body_MARK_7731";
  const sent: string[] = [];
  const seamFetch: SeamFetch = async (url) => {
    sent.push(url);
    return {
      status: 200,
      text: async () => BODY,
      arrayBuffer: async () => new TextEncoder().encode(BODY).buffer as ArrayBuffer,
    };
  };
  const dir = seededDir();
  const daemon = await boot(dir, seamFetch);
  try {
    const folder = await post(daemon, OWNER, "/v1/vault/folders/create", {
      name: "Keys",
      scope: "shared",
      idempotencyKey: "tr-read-folder",
    });
    const folderId = String((folder.data["folder"] as { id?: string } | undefined)?.id ?? "");
    const put = await post(daemon, OWNER, "/v1/vault/item/put", {
      folderId,
      name: "Stripe",
      kind: "api_key",
      fields: [{ key: "api_key", value: SECRET }],
      idempotencyKey: "tr-read-stripe",
    });
    const handle = String((put.data["item"] as { handle?: string } | undefined)?.handle ?? "");
    assert.match(handle, /^#/);

    const read = await post(daemon, OWNER, "/v1/automations/try_read", {
      method: "GET",
      path: "/v1/customers",
      domains: ["api.stripe.com"],
      vaultItemId: `${handle}.api_key`,
      actionKey: "list_customers",
    });
    assert.equal(read.status, 200, read.text);
    assert.equal(read.data["level"], "tested", read.text);
    assert.equal(sent.length, 1, "the host made the one read");
    // the reply is the level and the app's HTTP status code (so the agent can say tested or failed), never the app's body
    assert.deepEqual(Object.keys(read.data).sort(), ["level", "status"], "the reply is the level and the status only");
    assert.equal(typeof read.data["status"], "number", "the status is the bare HTTP code");
    noSecret(read.text, "try_read reply");
    assert.equal(read.text.includes(BODY), false, `the app's response reached the reply: ${read.text}`);

    // The agent asks for the same read and the whole reply goes into the turn, as an engine does with a tool result. A key goes only to a host a person approved for it (Always allow on the held read).
    const approved = await post(daemon, OWNER, "/v1/automations/key_hosts/allow", {
      vaultItemId: handle,
      host: "api.stripe.com",
      idempotencyKey: "tr-read-host",
    });
    assert.equal(approved.status, 200, approved.text);
    // an agent uses only the keys it was given by name
    const given = await post(daemon, OWNER, "/v1/vault/share", {
      resource: { type: "vault_item", id: String((put.data["item"] as { id?: string } | undefined)?.id ?? "") },
      subject: { kind: "agent", id: "agt_scout" },
      level: "use",
      idempotencyKey: "tr-read-give",
    });
    assert.equal(given.status, 200, given.text);
    const asAgent = await post(daemon, AGENT, "/v1/automations/try_read", {
      method: "GET",
      path: "/v1/customers",
      domains: ["api.stripe.com"],
      vaultItemId: `${handle}.api_key`,
      actionKey: "list_customers",
    });
    assert.equal(asAgent.status, 200, asAgent.text);
    noSecret(asAgent.text, "agent try_read reply");
    assert.equal(asAgent.text.includes(BODY), false, asAgent.text);
    const before = sent.length;
    const turn = await turnWith(daemon, folderId, [
      [
        "automations_try_read",
        {
          method: "GET",
          path: "/v1/customers",
          domains: ["api.stripe.com"],
          vaultItemId: `${handle}.api_key`,
          actionKey: "list_customers",
        },
      ],
    ]);
    assert.equal(sent.length, before + 1, "the agent in the turn really made the read");
    noSecret(turn, "the turn");
    assert.equal(turn.includes(BODY), false, `the app's response is in the turn: ${turn}`);
  } finally {
    await daemon.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
