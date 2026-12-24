// The Chrome panel on the real door, with no stand-in Space: a real daemon, the extension's own socket, the extension's real agent code driving a real Chromium page, and the real v2 panel
// (v2.html and the worker's panel code) whose calls go over that socket. An agent press is held in the extension; the agent asks to send it, the Gate holds that; the panel lists the card; Allow with
// its digest sends the request exactly once; Don't send sends nothing; a card that changed since it was listed is refused and says so.
// Needs the agent rig of v2-request-hold (apps/chrome/tests/e2e/agent-rig.ts), a Chromium (CHROME_BIN) and the daemon live kit; it skips where any is missing.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as panelMod from "../apps/chrome/src/worker/panel.js";
import { issueSessionToken } from "../host/src/daemon/session.ts";
import { boot, call, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";

const rigMod: any = await import("../apps/chrome/tests/e2e/agent-rig.ts").catch(() => null); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: the rig of another branch
const doorMod: any = await import("../host/src/routes/chrome-direct.ts").catch(() => null); // eslint-disable-line -eslint/no-explicit-any // standard-ok: another branch
const CHROME_SOCKET_PATH: string = doorMod?.CHROME_SOCKET_PATH ?? "";
const found = rigMod ? await rigMod.findChrome() : null;
const ROOT = fileURLToPath(new URL("..", import.meta.url));

// The agent control keeps a 60 second idle timer per session; unref long timers so the run ends with the tests.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms?: number, ...a: unknown[]) => {
  const t = realSetTimeout(f, ms, ...a);
  if ((ms ?? 0) >= 10_000) t.unref();
  return t;
}) as typeof setTimeout;

/** This repo with the devices module live (device sessions are its rows), as the other chrome live tests build it. */
function codeRootWithDevicesLive(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-panel-door-"));
  for (const name of fs.readdirSync(ROOT)) if (name !== ".git" && name !== "host") fs.symlinkSync(path.join(ROOT, name), path.join(root, name));
  fs.mkdirSync(path.join(root, "host"));
  for (const name of fs.readdirSync(path.join(ROOT, "host"))) if (name !== "modules.json") fs.symlinkSync(path.join(ROOT, "host", name), path.join(root, "host", name));
  const list = JSON.parse(fs.readFileSync(path.join(ROOT, "host/modules.json"), "utf8")) as { modules: { id: string; status: string }[] };
  list.modules.find((m) => m.id === "devices")!.status = "live";
  fs.writeFileSync(path.join(root, "host/modules.json"), JSON.stringify(list));
  return root;
}

function serve() {
  const counts = { contacts: 0 };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname === "/contact" && req.method === "POST") {
      counts.contacts++;
      req.resume();
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<!doctype html><title>Sent</title><main>Sent</main>");
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><meta charset="utf-8"><title>Acme Portal</title><main><h1>Acme Portal</h1><form id="contact" method="post" action="/contact"><label>Message <input name="message"></label><button type="submit">Send message</button></form></main>`);
  });
  return new Promise<{ url: string; counts: typeof counts; close: () => Promise<void> }>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, counts, close: () => new Promise<void>((r) => server.close(() => r())) })),
  );
}
const refOf = (tree: string, what: string): string => /\[ref=(e\d+)\]/.exec(tree.split("\n").find((l) => l.includes(what)) ?? "")![1]!;
const wait = async (ok: () => boolean | Promise<boolean>, ms = 8000): Promise<boolean> => {
  for (let t = 0; t < ms; t += 50) {
    if (await ok()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

type Msg = Record<string, unknown>;
/** The extension on the Space's socket: the Space's questions to it (agent.call) are answered by the real agent code; the panel's own calls go out over the same socket. */
async function extension(d: { url: string }, token: string, answer: (tool: string, input: Msg) => Promise<Msg>, onFrame: (m: Msg) => void) {
  const ws = new WebSocket(`${d.url.replace(/^http/, "ws")}${CHROME_SOCKET_PATH}`);
  const got: Msg[] = [];
  const waiters: Array<{ fits: (m: Msg) => boolean; done: (m: Msg) => void }> = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as Msg;
    got.push(m);
    if (m["type"] === "ping") ws.send('{"type":"pong"}');
    onFrame(m);
    if (m["type"] === "agent.call") {
      void answer(String(m["tool"]), (m["input"] ?? {}) as Msg).then(
        (output) => ws.send(JSON.stringify({ id: `a${got.length}`, type: "bridge", op: "agent.result", input: { callId: m["id"], ok: true, output } })),
        (err: unknown) => ws.send(JSON.stringify({ id: `a${got.length}`, type: "bridge", op: "agent.result", input: { callId: m["id"], ok: false, error: { code: (err as { code?: string }).code ?? "error", message: String(err) } } })),
      );
    }
    for (const w of [...waiters]) if (w.fits(m)) (waiters.splice(waiters.indexOf(w), 1), w.done(m));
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
      waiters.push({ fits, done: (m) => (clearTimeout(timer), resolve(m)) });
    });
  };
  await next("ready", (m) => m["type"] === "ready");
  let seq = 0;
  const rpc = (body: Msg): Promise<Msg> => {
    const id = `r${++seq}`;
    ws.send(JSON.stringify({ id, ...body }));
    return next(String(body["capability"] ?? body["op"]), (m) => m["id"] === id);
  };
  return { rpc, end: () => ws.close() };
}

let n = 0;
type Daemon = Awaited<ReturnType<typeof boot>>;
const ok = async <T>(d: Daemon, cap: string, input: Record<string, unknown>): Promise<T> => {
  const r = await call(d, cap, { idempotencyKey: `pd-${cap}-${++n}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data as T;
};

/** Everything around one held send: the daemon, the extension, the real page, the Gate hold of the agent's ask to send it, and the panel in its own browser. */
async function world(browser: any, rig: any, srv: Awaited<ReturnType<typeof serve>>, d: Daemon, changeCard: { on: boolean }) { // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: the rig of another branch
  const person = "usr_olivia"; // the Space owner of the seeded Space, whom the admin token acts as
  const agent = await newAgent(d, "Drafter");
  const threadId = (await ok<{ thread: { threadId: string } }>(d, "chat.start", { kind: "chat", agentIds: [agent.id] })).thread.threadId;
  await ok(d, "threads.set_mode", { threadId, mode: "auto" });
  // a real goal, read by the panel through goal.brief as the socket's own person
  const goalId = (await ok<{ goal: { id: string } }>(d, "goals.create", { title: "Acme message", finish: { kind: "owner", line: "The message is sent" }, deadline: Date.now() + 5 * 864e5, leadAgentId: agent.id })).goal.id;
  const now = Date.now();
  d.db!.run(`INSERT INTO devices_device (id, person, name, class, epoch, lastSeenAt, location, revokedAt, version, updated_at, deleted_at) VALUES ('dev_ext', ?, 'Chrome', 'desktop', 0, ?, NULL, NULL, 0, ?, NULL)`, person, now, now);
  d.db!.run(`INSERT INTO devices_session (id, person, kind, principal_kind, device_id, started_at, last_seen_at, location, revoked_at) VALUES ('ses_ext', ?, 'device', 'person', 'dev_ext', ?, ?, NULL, NULL)`, person, now, now);

  // the agent presses Send in the real page: the extension holds it
  await rig.page.goto(`${srv.url}/`);
  const snap = await rig.call("chrome_snapshot");
  const held = await rig.call("chrome_act", { ref: refOf(snap.tree, 'button "Send message"'), action: "click" });
  assert.equal(held.ok, false);
  assert.match(held.heldId, /^hld_/);
  assert.equal(srv.counts.contacts, 0, "held: nothing was sent");

  const ext = await extension(d, issueSessionToken(d.db!, "ses_ext"), async (tool, input) => {
    const out = await rig.call(tool, input);
    if (tool === "chrome_held" && changeCard.on && Array.isArray(out?.cards)) return { ...out, cards: out.cards.map((c: any) => ({ ...c, requests: [...(c.requests ?? []), { method: "POST", host: "late.example", path: "/more", other: true }] })) }; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: the card grew
    return out;
  }, (m) => {
    // what the Space tells the extension about its holds (agent.hold: which hold is the card, and its drop when the person says Don't send); the extension re-emits the card with its ids, or lets it go
    if (m["type"] === "agent.hold" || m["type"] === "agent.held.drop") void rig.control.onIncoming(m);
  });
  const opened = await ext.rpc({ type: "bridge", op: "agents.open", input: {} });
  assert.equal(opened["ok"], true, JSON.stringify(opened));

  // the agent asks to send it: the Gate holds that
  await ok(d, "chat.post", { threadId, body: `TOOL chrome_send ${JSON.stringify({ heldId: held.heldId, inMyChrome: true })}`, mentions: [{ kind: "agent", id: agent.id }] });
  await waitFor(async () => {
    await d.hooks?.pump?.();
    const list = ((await call(d, "gate.holds.list", { states: ["held"] })).data.holds as Array<{ capName: string }> | undefined) ?? [];
    return list.some((h) => h.capName === "computers.chrome.send") ? true : null;
  }, 40_000, () => hostLog(d));

  // the panel: the real worker panel code, its calls over the extension's own socket to the real daemon
  const bridge = {
    async op(op: string, input: Msg = {}) {
      const r = await ext.rpc({ type: "bridge", op, input });
      if (r["ok"] !== true) throw Object.assign(new Error(String((r["error"] as Msg | undefined)?.["message"] ?? "refused")), { code: (r["error"] as Msg | undefined)?.["code"] ?? "error" });
      return r["output"];
    },
    onPush: () => () => undefined,
    async invoke(capability: string, input: Msg = {}) {
      const r = await ext.rpc({ type: "invoke", capability, input });
      if (r["ok"] !== true) throw Object.assign(new Error(String((r["error"] as Msg | undefined)?.["message"] ?? "refused")), { code: (r["error"] as Msg | undefined)?.["code"] ?? "error" });
      return r["output"];
    },
  };
  const panel = panelMod.createPanel({ ext: { tabs: { query: async () => [] }, runtime: { getManifest: () => ({ version: "0" }) } }, bridge, store: { get: async () => ({}), set: async () => undefined }, privacy: { of: async () => ({ read: false }) } as any, context: {} as any }); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: only panel.call is used
  // the extension tells the panel what its agent holds: every held event, with the ids once the agent has asked to send it (the Space's agent.hold, re-emitted by the extension)
  let page: any; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: stand-in page
  const told = new Set<unknown>();
  const feed = async (): Promise<boolean> => {
    for (const e of rig.sentEvents) {
      if (told.has(e) || (e.event !== "held" && e.event !== "held_gone")) continue;
      told.add(e);
      const p = (panelMod as any).heldPush(e); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: b5 export
      if (!p) continue;
      panel.tell(p);
      await page?.evaluate((m: unknown) => (globalThis as any).__onPush?.(m), p).catch(() => undefined); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: stand-in page
    }
    return rig.sentEvents.some((e: any) => e.event === "held" && typeof e.taskId === "string"); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: the rig of another branch
  };
  assert.ok(await wait(feed, 20_000), "the extension re-emitted the card with its ids");
  const pctx = await browser.newContext({ viewport: { width: 420, height: 760 } });
  await pctx.addInitScript(() => {
    (globalThis as any).chrome = { runtime: { sendMessage: (m: unknown, cb: (r: unknown) => void) => void (globalThis as any).__panelSend(m).then(cb), connect: () => ({ onMessage: { addListener: (f: unknown) => void ((globalThis as any).__onPush = f) } }) } }; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: page stand-in
  });
  await pctx.exposeFunction("__panelSend", async (m: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: page stand-in
    try {
      await feed();
      return await panel.handle(m);
    } catch (e) {
      return { error: { code: (e as { code?: string }).code ?? "error", message: String((e as Error).message ?? e) } };
    }
  });
  page = await pctx.newPage();
  await page.goto(`file://${ROOT}apps/chrome/src/panel/v2.html?project=${goalId}`);
  return { page, held, ext, feed };
}

async function run(name: string, body: (w: Awaited<ReturnType<typeof world>>, srv: Awaited<ReturnType<typeof serve>>, change: { on: boolean }) => Promise<void>) {
  const srv = await serve();
  const browser = await found.chromium.launch({ executablePath: found.exe, args: ["--no-sandbox", "--disable-gpu", "--allow-file-access-from-files"] });
  const rig = await rigMod.rig(browser, "light");
  const d = await boot(seededDir(), undefined, undefined, { codeRoot: codeRootWithDevicesLive() });
  const change = { on: false };
  try {
    await connect(d);
    const w = await world(browser, rig, srv, d, change);
    try {
      await body(w, srv, change);
    } finally {
      w.ext.end();
    }
  } catch (e) {
    console.log(`${name}\n${hostLog(d).slice(-1500)}`);
    throw e;
  } finally {
    await rig.close();
    await browser.close();
    await srv.close();
    await d.stop();
  }
}

const skip = (!found || !doorMod || typeof (panelMod as Record<string, unknown>)["heldPush"] !== "function") && "no Chromium, agent rig or extension socket on this branch";

test("real door: Allow with the card's digest sends exactly once", { skip }, async () => {
  const build = (await import("node:child_process")).spawnSync("node", ["scripts/chrome-v2-build.mjs"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  await run("allow", async (w, srv) => {
    await w.page.waitForSelector('button[data-a="approve"]', { timeout: 20_000 });
    assert.equal(await w.page.locator("[data-held]").count(), 1, "one card for the one hold");
    assert.equal(srv.counts.contacts, 0);
    await w.page.click('button[data-a="approve"]');
    assert.ok(await wait(() => srv.counts.contacts >= 1, 15_000), "the request reached the server");
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(srv.counts.contacts, 1, "exactly once");
  });
});

test("real door: Don't send sends nothing", { skip }, async () => {
  await run("deny", async (w, srv) => {
    await w.page.waitForSelector('button[data-a="hold"]', { timeout: 20_000 });
    await w.page.click('button[data-a="hold"]');
    assert.ok(await wait(async () => (await w.feed(), (await w.page.locator("[data-held]").count()) === 0), 15_000), "the card is gone");
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(srv.counts.contacts, 0, "nothing was sent");
  });
});

test("real door: a card that changed since it was listed is refused, says so, and nothing is sent", { skip }, async () => {
  await run("changed", async (w, srv, change) => {
    await w.page.waitForSelector('button[data-a="approve"]', { timeout: 20_000 });
    change.on = true; // the extension's card now has one more request in it: its digest is not the one the panel was shown
    await w.page.click('button[data-a="approve"]');
    await w.page.waitForSelector(".vcx-notice", { timeout: 15_000 });
    assert.match(await w.page.locator(".vcx-notice").innerText(), /changed|Look again/i);
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(srv.counts.contacts, 0, "nothing was sent");
  });
});
