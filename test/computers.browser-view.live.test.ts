// The live view of an agent's shared browser, on a booted daemon over HTTP: whoever loses the agent loses the open view, the controls and the passes they had not used; whoever may still see it keeps theirs.
// The browser service is a stand-in with the same two transports (a plain picture stream and a WebSocket); the relay, the tickets, the sharing and the sessions are the real ones.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fakePlatform } from "../host/src/platform/index.ts";
import type { FetchFn } from "../host/src/platform/probes.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { startDaemon } from "../host/src/daemon/daemon.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { acceptPeer } from "../host/src/ws.ts";
import { bindSpaceBrowser } from "../modules/computers/sbrowser/port.ts";
import type { SpaceBrowser } from "../modules/computers/sbrowser/port.ts";
process.env["VYRE_DEV_LICENSE"] = "1"; // taking the controls needs a licensed Space; a development build takes this

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const PASSWORD = "correct horse battery staple 9";
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until<T>(
  what: string,
  f: () => Promise<T | undefined | false> | T | undefined | false,
  ms = 10_000,
): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await wait(40);
  }
}

interface Reply {
  status: number;
  data: Record<string, unknown>;
  text: string;
}
const post = async (d: Daemon, p: string, body: unknown, token?: string): Promise<Reply> => {
  const r = await fetch(`${d.url}${p}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, text, data: ((JSON.parse(text) as { data?: Record<string, unknown> }).data ?? {}) };
};
const good = async (r: Promise<Reply>): Promise<Record<string, unknown>> => {
  const got = await r;
  assert.equal(got.status, 200, got.text);
  return got.data;
};

async function boot(): Promise<{ d: Daemon; owner: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-browser-space-"));
  const d = await startDaemon({
    config: loadConfig(
      [
        "--data-dir",
        dir,
        "--port",
        "0",
        "--space",
        "spc_stream",
        "--space-name",
        "Stream Co",
        "--address",
        "team.example.com",
      ],
      {},
      "1.2.3",
    ),
    platform: fakePlatform({
      os: "linux",
      hostname: "stream-space",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
  const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
  const device = { deviceName: "Mac", deviceClass: "desktop" };
  assert.equal(
    (
      await post(d, "/v1/identity/claim_owner", {
        code,
        spaceId: "spc_stream",
        username: "olivia",
        displayName: "Olivia",
        password: PASSWORD,
        ...device,
        keys: KEYS,
      })
    ).status,
    200,
  );
  const signedIn = await post(d, "/v1/identity/sign_in", { username: "olivia", password: PASSWORD, ...device });
  assert.equal(signedIn.status, 200);
  return { d, owner: (signedIn.data["session"] as { token: string }).token };
}

/** The browser service: a picture every 20 ms on both transports, and what was typed into it. */
async function browser() {
  const typed: string[] = [];
  const own = new Set<string>();
  const holders = new Map<string, string>();
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=vyreframe" });
    const t = setInterval(() => res.write("--vyreframe\r\ncontent-type: image/jpeg\r\ncontent-length: 4\r\n\r\nJPEG\r\n"), 20);
    res.once("close", () => clearInterval(t));
  });
  server.on("upgrade", (req, socket, head) => {
    const peer = acceptPeer(req, socket, head, 4096);
    if (!peer) return;
    const t = setInterval(() => peer.send(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), 20);
    peer.onClose(() => clearInterval(t));
    peer.onMessage((m) => typed.push(m.toString("utf8")));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const at = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const service: Partial<SpaceBrowser> = {
    available: async () => true,
    profileUsed: async (id) => own.has(id),
    stream: async () => ({ transport: "mjpeg", url: `http://${at}/stream`, ws: `ws://${at}/ws` }),
    takeover: async (a) => void holders.set(a.profileId, a.personId),
    giveBack: async (id) => void holders.delete(id),
    profiles: async () => ({ profiles: [], maxRunning: 6 }),
    health: async () => ({ ok: true }),
    stop: async () => undefined,
  };
  const close = (): void => {
    server.closeAllConnections();
    server.close();
  };
  return { typed, own, service: service as SpaceBrowser, close };
}

async function view(d: Daemon, address: string) {
  const ws = new WebSocket(`${d.url.replace("http", "ws")}${address}`);
  const seen = { pictures: 0 };
  const closed = new Promise<string>((r) => ws.addEventListener("close", () => r("ended")));
  ws.addEventListener("message", (e) => {
    if (typeof e.data !== "string") seen.pictures += 1;
  });
  const opened = await new Promise<boolean>((r) => {
    ws.addEventListener("open", () => r(true));
    ws.addEventListener("error", () => r(false));
  });
  return { ws, seen, closed, opened };
}

/** Take the controls and move the mouse once. */
async function steer(d: Daemon, token: string, agentId: string, pass: (who: string) => Promise<{ ws: string }>) {
  await good(post(d, "/v1/computers/browser/take_over", { agentId }, token));
  const v = await view(d, (await pass(token)).ws);
  v.ws.send(JSON.stringify({ t: "move", x: 5, y: 5, seq: 1 }));
  return v;
}

for (const how of ["the agent's own browser", "their own browser with the agent"] as const)
  test(`whoever loses the agent loses ${how}: the picture ends, the controls stop, and a pass they had not used opens nothing`, async () => {
    const { d, owner } = await boot();
    const b = await browser();
    bindSpaceBrowser(b.service);
    try {
      await good(post(d, "/v1/agents/create", { name: "Scout", role: "Look things up.", sharing: "me", idempotencyKey: "a" }, owner));
      const agentId = String((d.db!.all("SELECT id FROM agents_agent WHERE name = ?", "Scout")[0] as { id: string }).id);
      const invite = await good(post(d, "/v1/members/invites/create", { role: "rol_admin", idempotencyKey: "i" }, owner));
      const code = decodeURIComponent(new URL(String(invite["link"])).pathname.split("/").pop() ?? "");
      const device = { deviceName: "Mac", deviceClass: "desktop" };
      const ada = await good(post(d, "/v1/members/accept", { code, username: "ada", password: PASSWORD, ...device, keys: KEYS }));
      const token = String(ada["token"]);
      const about = { resource: { type: "agent", id: agentId }, subject: { kind: "person", id: ada["personId"] } };
      await good(post(d, "/v1/access/share", { ...about, level: "use", idempotencyKey: "s" }, owner));
      if (how === "their own browser with the agent") b.own.add(`${agentId}-${String(ada["personId"])}`);

      const pass = async (who: string): Promise<{ url: string; ws: string }> =>
        (await good(post(d, "/v1/computers/browser/stream", { agentId }, who))) as { url: string; ws: string };
      const steady = await view(d, (await pass(owner)).ws);
      const watching = await view(d, (await pass(token)).ws);
      const picture = await fetch(d.url + (await pass(token)).url);
      assert.deepEqual([watching.opened, steady.opened, picture.status], [true, true, 200]);
      const theirs = how === "their own browser with the agent";
      // the agent's own browser is only watched by whoever it was shared with; their own browser with it they also steer
      const steering = theirs ? await steer(d, token, agentId, pass) : null;
      if (steering) await until("the first move", () => b.typed.length > 0);
      const unused = await pass(token);
      const unusedToo = await pass(token);

      await good(post(d, "/v1/access/unshare", { ...about, idempotencyKey: "u" }, owner));

      assert.equal((await fetch(d.url + unused.url)).status, 403, "an unused pass opens no picture");
      assert.equal((await view(d, unusedToo.ws)).opened, false, "nor a socket");
      const gone = (p: Promise<string>): Promise<string> => Promise.race([p, wait(6_000).then(() => "still open")]);
      assert.equal(await gone(watching.closed), "ended", "the picture");
      if (steering) assert.equal(await gone(steering.closed), "ended", "the controls");
      assert.equal(await gone(picture.arrayBuffer().then(() => "ended", () => "ended")), "ended", "the plain picture");
      assert.notEqual((await post(d, "/v1/computers/browser/stream", { agentId }, token)).status, 200, "and no new pass");
      if (theirs) {
        const had = steady.seen.pictures;
        await until("the owner's next picture", () => steady.seen.pictures > had);
      }
      // the owner is still watching when the Space stops: it stops anyway, and their picture ends
      assert.equal(await Promise.race([d.stop().then(() => "stopped"), wait(15_000).then(() => "still stopping")]), "stopped");
      assert.equal(await gone(steady.closed), "ended", "the owner's picture");
    } finally {
      bindSpaceBrowser(null);
      await d.stop();
      b.close();
    }
  });

test("whoever takes the controls types at once, and nobody who was already watching gets one more picture; once the controls are back they can watch again", async () => {
  const { d, owner } = await boot();
  const b = await browser();
  bindSpaceBrowser(b.service);
  try {
    await good(post(d, "/v1/agents/create", { name: "Scout", role: "Look things up.", sharing: "me", idempotencyKey: "a" }, owner));
    const agentId = String((d.db!.all("SELECT id FROM agents_agent WHERE name = ?", "Scout")[0] as { id: string }).id);
    const invite = await good(post(d, "/v1/members/invites/create", { role: "rol_admin", idempotencyKey: "i" }, owner));
    const code = decodeURIComponent(new URL(String(invite["link"])).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    const ada = await good(post(d, "/v1/members/accept", { code, username: "ada", password: PASSWORD, ...device, keys: KEYS }));
    const token = String(ada["token"]);
    const about = { resource: { type: "agent", id: agentId }, subject: { kind: "person", id: ada["personId"] } };
    await good(post(d, "/v1/access/share", { ...about, level: "use", idempotencyKey: "s" }, owner));
    const pass = async (who: string): Promise<{ url: string; ws: string }> =>
      (await good(post(d, "/v1/computers/browser/stream", { agentId }, who))) as { url: string; ws: string };

    const watching = await view(d, (await pass(token)).ws);
    const picture = await fetch(d.url + (await pass(token)).url);
    const plain = picture.arrayBuffer().then(() => "ended", () => "ended");
    const unused = await pass(token);
    await until("pictures", () => watching.seen.pictures > 3);
    // a still picture asked for before the take-over, and ready only after it
    let asked = false;
    let ready!: () => void;
    const made = new Promise<void>((r) => (ready = r));
    b.service.preview = async () => {
      asked = true;
      await made;
      return { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), width: 1, height: 1 };
    };
    const still = post(d, "/v1/computers/browser/preview", { agentId }, token);
    await until("the still picture to begin", () => asked);

    const holder = await steer(d, owner, agentId, pass);
    await until("the first move", () => b.typed.length > 0);
    // the first input has arrived: from here on a password may be on the page
    const had = watching.seen.pictures;
    assert.equal(await Promise.race([watching.closed, wait(1_000).then(() => "still open")]), "ended");
    assert.equal(await Promise.race([plain, wait(1_000).then(() => "still open")]), "ended", "the plain picture");
    assert.equal(watching.seen.pictures, had, "not one picture after the first input");
    ready();
    assert.equal((await still).data["png"], undefined, "the still picture is not handed out");
    assert.equal((await fetch(d.url + unused.url)).status, 403, "a pass from before opens nothing");
    assert.notEqual((await post(d, "/v1/computers/browser/stream", { agentId }, token)).status, 200, "nor is there a new one");
    const seen = holder.seen.pictures;
    await until("the holder's next picture", () => holder.seen.pictures > seen);

    await good(post(d, "/v1/computers/browser/give_back", { agentId }, owner));
    const again = await view(d, (await pass(token)).ws);
    await until("pictures again", () => again.seen.pictures > 0);
  } finally {
    bindSpaceBrowser(null);
    await d.stop();
    b.close();
  }
});
