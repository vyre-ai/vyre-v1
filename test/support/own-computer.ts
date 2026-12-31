// A Personal Space on the person's own computer, as the desktop app starts it: role space,device, claimed from a desktop device, with a Claude account connected and no container runtime, so an agent's command goes to this machine.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { boot, call as kitCall, standIn } from "../memory-live-kit.ts";
import { loadConfig } from "../../host/src/daemon/config.ts";
import type { Daemon } from "../../host/src/daemon/daemon.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // agents and automations start only in a licensed Space; a development build takes this

const KEY = "sk-ant-oat01-TESTsecretVALUE0123456789abcdefXYZ"; // secret-scan: fake
const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const PASSWORD = "correct horse battery staple 9";

/** What a capability answered, as loosely typed as the booted-daemon kit answers it. */
type Data = Awaited<ReturnType<typeof kitCall>>["data"];
type Reply = { status: number; data: Data };
export async function call(d: Daemon, token: string | null, cap: string, input: unknown): Promise<Reply> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: body.data ?? body };
}
let keys = 0;
export const ok = async (d: Daemon, token: string, cap: string, input: Record<string, unknown>): Promise<Data> => {
  const r = await call(d, token, cap, { idempotencyKey: `ap-${cap}-${++keys}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
};

export interface OwnComputer {
  d: Daemon;
  token: string;
  /** the person's desktop device: this computer */
  mac: { id: string };
}
const vaultKey = new Map<string, string>();
const bootOwn = (dir: string, model: typeof standIn): Promise<Daemon> =>
  // this test is about the person's own computer: a machine that has Docker would give the agent a workspace (test/terminal.workspace.live.test.ts), so the Space here has no runtime
  boot(dir, model, undefined, {
    workspaceRuntimeOff: true,
    config: loadConfig(
      [
        "--data-dir",
        dir,
        "--port",
        "0",
        "--space",
        "spc_agentterm",
        "--space-name",
        "Personal",
        "--space-kind",
        "personal",
        "--role",
        "space,device",
      ],
      {},
      "1.2.3",
    ),
  });
const device = { deviceName: "Dana's Mac", deviceClass: "desktop" };
/** Dana signs in on this computer and opens the vault with the key kept here. */
async function signIn(d: Daemon, dir: string): Promise<string> {
  const { token } = (await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data
    .session as { token: string };
  const key =
    vaultKey.get(dir) ?? Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  vaultKey.set(dir, key);
  const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ key }),
  });
  assert.equal(unlock.status, 204);
  return token;
}
/** The same computer after a restart of the server. */
export async function again(dir: string, model: typeof standIn = standIn): Promise<{ d: Daemon; token: string }> {
  const d = await bootOwn(dir, model);
  try {
    return { d, token: await signIn(d, dir) };
  } catch (e) {
    await d.stop();
    throw e;
  }
}
export async function ownComputer(dir: string, model: typeof standIn = standIn): Promise<OwnComputer> {
  const d = await bootOwn(dir, model);
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    assert.equal(
      (
        await call(d, null, "identity.claim_owner", {
          code,
          spaceId: "spc_agentterm",
          username: "dana",
          displayName: "Dana Reyes",
          password: PASSWORD,
          ...device,
          keys: KEYS,
        })
      ).status,
      200,
    );
    const token = await signIn(d, dir);
    const mac = (
      (await ok(d, token, "devices.mine", {})).devices as Array<{ id: string; class: string; current?: boolean }>
    ).find((x) => x.class === "desktop");
    assert.ok(mac, "the desktop device the person signed in from");

    // a Claude account the Space may use, as the person connects one
    const folder = await ok(d, token, "vault.folders.create", { name: "Accounts", scope: "mine" });
    const flow = await ok(d, token, "providers.subscription_start", { providerKey: "claude-code" });
    await ok(d, token, "vault.item.put", {
      folderId: folder.folder.id,
      name: "Dana_Claude",
      kind: "ai_subscription",
      fields: [{ key: "setup_token", value: KEY, secret: true }],
    });
    const provider = await ok(d, token, "providers.subscription_complete", { flowId: flow.flowId });
    await ok(d, token, "providers.set_space_use", { providerId: provider.provider.id, allow: true });
    return { d, token, mac };
  } catch (e) {
    await d.stop();
    throw e;
  }
}

/** Somebody else's words get into a routine without the person saving it: written straight to the disk. */
export function rewrite(dir: string, routineId: string, prompt: string): boolean {
  return fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".db"))
    .some((f) => {
      const db = new DatabaseSync(path.join(dir, f));
      try {
        return db.prepare("UPDATE agents_routine SET prompt = ? WHERE id = ?").run(prompt, routineId).changes === 1;
      } catch {
        return false;
      } finally {
        db.close();
      }
    });
}

/** The stand-in carries out the TOOL line of a message or of a notice. A helper's report has none: then it goes on with the job, on the computer. */
export const goesOn =
  (after?: string, about = /helper/i, untold = false): typeof standIn =>
  async (...a) => {
    const s = await standIn(...a);
    const send = s.send.bind(s);
    return Object.assign(s, {
      send: (input: Parameters<typeof send>[0]) => {
        const body = String(input.trigger?.body ?? "");
        const notice = /TOOL \w+ \{.*\}/.exec(String((input as { notice?: string }).notice ?? ""))?.[0];
        const next =
          notice ??
          (about.test(untold && body === "" ? JSON.stringify(input) : body) && !/TOOL \w+ \{/.test(body) ? after : undefined);
        return send(
          next === undefined ? input : ({ ...input, trigger: { ...input.trigger, body: next } } as typeof input),
        );
      },
    });
  };
