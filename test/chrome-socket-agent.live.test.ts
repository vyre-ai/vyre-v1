// A person with only the extension (no desktop app): their agent presses Send in their Chrome through the Space's own socket, the Gate holds it, Allow over the socket sends once, Don't send sends nothing,
// and a held mail send is refused over the same socket. The extension here is a stand-in on the real socket that answers what the Space asks it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boot, call, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { issueSessionToken } from "../host/src/daemon/session.ts";
import { CHROME_SOCKET_PATH } from "../host/src/routes/chrome-direct.ts";
import { cardDigest } from "../lib/chrome-card-digest.ts";

/** This repo with the devices module live (device sessions are its rows), as test/chrome-direct.live.test.ts builds it. */
function codeRootWithDevicesLive(): string {
  const repo = fileURLToPath(new URL("..", import.meta.url));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-own-hold-"));
  for (const name of fs.readdirSync(repo))
    if (name !== ".git" && name !== "host") fs.symlinkSync(path.join(repo, name), path.join(root, name));
  fs.mkdirSync(path.join(root, "host"));
  for (const name of fs.readdirSync(path.join(repo, "host")))
    if (name !== "modules.json") fs.symlinkSync(path.join(repo, "host", name), path.join(root, "host", name));
  const list = JSON.parse(fs.readFileSync(path.join(repo, "host/modules.json"), "utf8")) as {
    modules: { id: string; status: string }[];
  };
  const dev = list.modules.find((m) => m.id === "devices");
  assert.ok(dev);
  dev.status = "live";
  fs.writeFileSync(path.join(root, "host/modules.json"), JSON.stringify(list));
  return root;
}

type Daemon = Awaited<ReturnType<typeof boot>>;
type Msg = Record<string, unknown>;
let n = 0;
const ok = async <T>(d: Daemon, cap: string, input: Record<string, unknown>): Promise<T> => {
  const r = await call(d, cap, { idempotencyKey: `oh-${cap}-${++n}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data as T;
};

/** The extension, signed in with its own device session, on the Space's socket. It holds the cards it is given and answers the Space's questions about them. */
type Card = { id: string; kind: string; summary: string; requests: Array<{ method: string; host: string; path: string; other: boolean }> };
async function extension(d: Daemon, token: string, cards: Card[]) {
  const ws = new WebSocket(`${d.url.replace(/^http/, "ws")}${CHROME_SOCKET_PATH}`);
  const got: Msg[] = [];
  const sends: string[] = [];
  const waiters: Array<{ fits: (m: Msg) => boolean; done: (m: Msg) => void }> = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as Msg;
    got.push(m);
    if (m["type"] === "ping") ws.send('{"type":"pong"}');
    if (m["type"] === "agent.call") {
      const tool = String(m["tool"]);
      const input = (m["input"] ?? {}) as Msg;
      let output: Msg = { ok: true };
      if (tool === "chrome_held") output = { connected: true, cards };
      if (tool === "chrome_send") {
        sends.push(String(input["heldId"]));
        output = { sent: true };
      }
      ws.send(JSON.stringify({ id: `a${got.length}`, type: "bridge", op: "agent.result", input: { callId: m["id"], ok: true, output } }));
    }
    for (const w of [...waiters])
      if (w.fits(m)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.done(m);
      }
  });
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error("the socket did not open")));
  });
  ws.send(JSON.stringify({ type: "hello", token }));
  const next = (what: string, fits: (m: Msg) => boolean): Promise<Msg> => {
    const have = got.find(fits);
    if (have) return Promise.resolve(have);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`never came: ${what}`)), 20_000);
      waiters.push({ fits, done: (m) => { clearTimeout(timer); resolve(m); } });
    });
  };
  await next("ready", (m) => m["type"] === "ready");
  let seq = 0;
  return {
    got,
    sends,
    rpc(body: Msg) {
      const id = `r${++seq}`;
      ws.send(JSON.stringify({ id, ...body }));
      return next(`the answer to ${String(body["capability"] ?? body["op"])}`, (m) => m["id"] === id);
    },
    end: () => ws.close(),
  };
}

test("a person with only the extension: their agent's Chrome send is held, Allow over the socket sends once, Don't send sends nothing", async () => {
  const d = await boot(seededDir(), undefined, undefined, { codeRoot: codeRootWithDevicesLive() });
  let ext: Awaited<ReturnType<typeof extension>> | undefined;
  try {
    await connect(d);
    const agent = await newAgent(d, "Drafter");
    const person = "usr_olivia"; // the Space owner of the seeded Space, whom the admin token acts as
    assert.match(person, /^usr_/);
    const threadId = (await ok<{ thread: { threadId: string } }>(d, "chat.start", { kind: "chat", agentIds: [agent.id] })).thread.threadId;
    await ok(d, "threads.set_mode", { threadId, mode: "auto" });

    // the person signs in to the extension on a device, and opens their Chrome to their agents from it (the grant)
    const now = Date.now();
    d.db!.run(`INSERT INTO devices_device (id, person, name, class, epoch, lastSeenAt, location, revokedAt, version, updated_at, deleted_at) VALUES ('dev_ext', ?, 'Chrome', 'desktop', 0, ?, NULL, NULL, 0, ?, NULL)`, person, now, now);
    d.db!.run(`INSERT INTO devices_session (id, person, kind, principal_kind, device_id, started_at, last_seen_at, location, revoked_at) VALUES ('ses_ext', ?, 'device', 'person', 'dev_ext', ?, ?, NULL, NULL)`, person, now, now);
    const shown = (id: string): Card => ({ id, kind: "send", summary: "Mira's press on a.test is about to send 1 request", requests: [{ method: "POST", host: "a.test", path: `/${id}`, other: false }] });
    ext = await extension(d, issueSessionToken(d.db!, "ses_ext"), [shown("hld_aa11"), shown("hld_bb22")]);
    const opened = await ext.rpc({ type: "bridge", op: "agents.open", input: {} });
    assert.equal(opened["ok"], true, JSON.stringify(opened));

    const ask = (tool: string, input: Record<string, unknown>) =>
      ok(d, "chat.post", { threadId, body: `TOOL ${tool} ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: agent.id }] });
    const holds = async (count: number) =>
      waitFor(
        async () => {
          await d.hooks?.pump?.();
          const list = ((await call(d, "gate.holds.list", { states: ["held"] })).data.holds as Array<{ id: string; capName: string; taskId: string; heldId?: string }> | undefined) ?? [];
          const mine = list.filter((h) => h.capName === "computers.chrome.send");
          return mine.length >= count ? mine : null;
        },
        40_000,
        () => hostLog(d),
      );
    await ask("chrome_send", { heldId: "hld_aa11", inMyChrome: true });
    const [one] = await holds(1);
    await ask("chrome_send", { heldId: "hld_bb22", inMyChrome: true });
    const both = await holds(2);
    const two = both.find((h) => h.heldId === "hld_bb22")!;
    assert.ok(one && two);
    // the Space told this extension which task and hold each card is decided with, the moment the agent asked
    await waitFor(async () => (ext.got.some((m) => m["type"] === "agent.hold" && m["heldId"] === "hld_bb22") ? true : null), 20_000, () => hostLog(d));
    const told = ext.got.filter((m) => m["type"] === "agent.hold");
    assert.ok(told.some((m) => m["heldId"] === "hld_aa11" && m["taskId"] === one.taskId && m["holdId"] === one.id), JSON.stringify(told));
    assert.ok(told.some((m) => m["heldId"] === "hld_bb22" && m["taskId"] === two.taskId && m["holdId"] === two.id), JSON.stringify(told));
    assert.deepEqual(ext.sends, [], "nothing was sent while the holds wait");

    // Don't send: nothing goes to the page
    assert.equal((await ext.rpc({ type: "invoke", capability: "gate.deny", input: { holdId: two.id, taskId: two.taskId, mode: "drop" } }))["ok"], true);
    assert.deepEqual(ext.sends, [], "a refused send sends nothing");
    // Allow: the held call runs, the agent's send reaches the extension once
    // an Allow with no digest, or the digest of another card, is not an Allow of this one
    assert.equal((await ext.rpc({ type: "invoke", capability: "tasks.act", input: { taskId: one.taskId, action: "approve" } }))["ok"], false);
    assert.equal((await ext.rpc({ type: "invoke", capability: "tasks.act", input: { taskId: one.taskId, action: "approve", digest: await cardDigest(shown("hld_bb22")) } }))["ok"], false);
    assert.deepEqual(ext.sends, [], "nothing was sent by a refused Allow");
    const allowed = await ext.rpc({ type: "invoke", capability: "tasks.act", input: { taskId: one.taskId, action: "approve", digest: await cardDigest(shown("hld_aa11")) } });
    assert.equal(allowed["ok"], true, JSON.stringify(allowed));
    await waitFor(async () => (ext.sends.length > 0 ? true : null), 20_000, () => hostLog(d));
    assert.deepEqual(ext.sends, ["hld_aa11"], "sent once, and only the allowed one");
    ext.end();
  } finally {
    ext?.end();
    await d.stop();
  }
});
