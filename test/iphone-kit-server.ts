// A real Vyre for the VyreKit tests: the daemon with its own data folder, a claimed owner, an assistant and a stand-in for the AI company. The Swift tests start it, talk to it over the network
// as a phone does, and kill it. Lines of JSON: it says {"ready":...} once, then answers each line it is given on stdin.
//   node test/iphone-kit-server.ts <data dir> <port, 0 for any>          a second start with the same folder is the same Vyre after a crash
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { vendor } from "../fixtures/model-vendor.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../host/src/daemon/daemon.ts";
import { fakePlatform } from "../host/src/platform/index.ts";
import { totpAt } from "../modules/identity/projections.ts";
import { LICENSE_DAYS, encodeLicense, signLicense } from "../kernel/src/license/file.ts";
import { ed25519Pair } from "../kernel/src/seal/index.ts";
import type { FetchFn } from "../host/src/platform/probes.ts";

const [dir = "", port = "0"] = process.argv.slice(2);
const KEY = "sk-test-fixture-0123456789abcdef"; // secret-scan: fake
const PASSWORD = "correct horse battery staple 9"; // secret-scan: fake
const caddy: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });

const ai = await vendor();
const realFetch = globalThis.fetch;
globalThis.fetch = ((u: unknown, i?: RequestInit) => {
  const url = String((u as { url?: string })?.url ?? u);
  return realFetch(
    url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", ai.base) : (u as string),
    i,
  );
}) as typeof fetch;

// a key made for this test signs the license, in the place the daemon has for tests; the second start needs the same one
const signer = path.join(dir, "phone-test-signer.json");
if (!fs.existsSync(signer)) fs.writeFileSync(signer, JSON.stringify(ed25519Pair()));
const { pub, seed } = JSON.parse(fs.readFileSync(signer, "utf8")) as { pub: string; seed: string };

const HOUR = 3_600_000;
const d = await startDaemon({
  config: loadConfig(
    ["--data-dir", dir, "--port", port, "--space", "spc_phone", "--space-name", "Acme", "--space-kind", "personal"],
    {},
    "1.2.3",
  ),
  codeRoot: CODE_ROOT,
  platform: fakePlatform({
    os: "linux",
    hostname: "phone-test",
    free: 80e9,
    commands: {
      [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
      "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
      "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
    },
  }),
  fetch: caddy,
  intervals: { fast: HOUR, slow: HOUR, encryption: HOUR, commands: HOUR, hooks: 250 },
  vault: { secret: async () => KEY, signRs256: async () => "" },
  license: {
    build: { kind: "development", vyreKey: pub },
    send: async () => Promise.reject(new Error("offline")),
    env: {},
  },
});

interface Facts {
  token: string;
  me: string;
  agentId: string;
  threadId: string;
}
interface Order {
  do: string;
  answer: (typeof ai.script)[number];
  secret: string;
  later: number;
  cap: string;
  input: unknown;
}
async function call<T>(token: string | null, cap: string, input: unknown): Promise<T> {
  const r = await realFetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data: T };
  if (r.status !== 200) throw new Error(`${cap}: ${JSON.stringify(body)}`);
  return body.data;
}

const known = path.join(dir, "phone-test.json");
const device = { deviceName: "Mac", deviceClass: "desktop" };

async function firstStart(): Promise<Facts> {
  const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
  const keys = {
    personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
    publicKey: "cHVibGljLWtleQ==",
    privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
    spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
  };
  await call(null, "identity.claim_owner", {
    code,
    spaceId: "spc_phone",
    username: "dana",
    displayName: "Dana Reyes",
    password: PASSWORD,
    ...device,
    keys,
  });
  const token = (
    await call<{ session: { token: string } }>(null, "identity.sign_in", {
      username: "dana",
      password: PASSWORD,
      ...device,
    })
  ).session.token;
  const me = (await call<{ principal: { id: string } }>(token, "identity.whoami", {})).principal.id;
  const unlocked = await realFetch(`${d.url}/local/vault/key/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
    }),
  });
  if (unlocked.status !== 204) throw new Error("the Vault did not open");
  let agentId = "";
  for (let i = 0; i < 200 && agentId === ""; i++) {
    await d.hooks?.pump?.();
    const { agents } = await call<{ agents: { agentId: string; ownerId: string; role: string }[] }>(
      token,
      "agents.list",
      { section: "personal", limit: 100 },
    );
    agentId = agents.find((a) => a.ownerId === me && a.role === "assistant")?.agentId ?? "";
    if (agentId === "") await new Promise((r) => setTimeout(r, 100));
  }
  if (agentId === "") throw new Error("no assistant was made");
  const p = await call<{ provider: { id: string } }>(token, "providers.add", {
    idempotencyKey: "p",
    providerKey: "openai",
    connection: "api_key",
    apiKey: KEY,
    scope: "mine",
  });
  await call(token, "providers.set_space_use", { idempotencyKey: "u", providerId: p.provider.id, allow: true });
  const { spaceKey } = await call<{ spaceKey: string }>(token, "license.status", {});
  const now = Date.now();
  const license = {
    id: "lic_1",
    space: "spc_phone",
    customer: "Acme",
    seats: 5,
    features: [],
    issuedAt: now,
    expiresAt: now + LICENSE_DAYS * 86_400_000,
    spaceKey,
  };
  await call(token, "license.install", { file: encodeLicense(signLicense(license, seed)) });
  const chat = await call<{ thread: { threadId: string } }>(token, "chat.start", {
    kind: "chat",
    agentIds: [agentId],
    title: "Hello",
    idempotencyKey: "c",
  });
  return { token, me, agentId, threadId: chat.thread.threadId };
}

const facts: Facts = fs.existsSync(known) ? (JSON.parse(fs.readFileSync(known, "utf8")) as Facts) : await firstStart();
fs.writeFileSync(known, JSON.stringify(facts));
const say = (o: unknown): void => void process.stdout.write(`${JSON.stringify(o)}\n`);
say({
  ready: {
    url: d.url,
    username: "dana",
    password: PASSWORD,
    me: facts.me,
    agentId: facts.agentId,
    threadId: facts.threadId,
  },
});

for await (const line of readline.createInterface({ input: process.stdin })) {
  const c = JSON.parse(line) as Order;
  try {
    if (c.do === "script") say({ ok: ai.script.push(c.answer) });
    else if (c.do === "asked") say({ ok: ai.requests.length });
    else if (c.do === "code") say({ ok: await totpAt(c.secret, Math.floor(Date.now() / 30_000) + c.later) });
    // as the person does on their computer, with their other sign-in
    else if (c.do === "call") say({ ok: await call(facts.token, c.cap, c.input) });
    else if (c.do === "vault") {
      const r = await realFetch(`${d.url}/vault/key/status`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${facts.token}` },
        body: "{}",
      });
      say({ ok: await r.json() });
    } else say({ error: "unknown" });
  } catch (e) {
    say({ error: String(e) });
  }
}
await d.stop();
process.exit(0);
