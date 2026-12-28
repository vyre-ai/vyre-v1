// After a Vault-filled sign-in to a small test site, every byte the agent's own shell received over its DevTools doorway
// is searched for the password and the cookie. Neither is there. Cookie names stay; header and cookie values are hidden.
// Needs Docker, the Space browser image and the workspace image: VYRE_HEAVY_DOCKER=1, VYRE_SPACE_BROWSER_IMAGE,
// VYRE_WORKSPACE_TEST_IMAGE.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { docker, world } from "./support/agentpc-world.ts";
import type { Got, World } from "./support/agentpc-world.ts";
import { hostLog, waitFor } from "./support/eco-live.ts";
import { spaceBrowser } from "../modules/computers/sbrowser/port.ts";
import { createFillService, fillHttp } from "../modules/computers/handlers/fill.ts";
import type { FillLookup } from "../modules/computers/handlers/fill.ts";
import { workspaceName } from "../modules/terminal/workspace.ts";

// the doorway is off unless a Space asks for it (lib/browser-door-port.ts)
process.env["VYRE_BROWSER_DIRECT"] = "1";
const ON =
  process.env["VYRE_HEAVY_DOCKER"] === "1" &&
  !!process.env["VYRE_SPACE_BROWSER_IMAGE"] &&
  !!process.env["VYRE_WORKSPACE_TEST_IMAGE"];

const PASSWORD = "DoorProofPass-8421"; // secret-scan: fake
const COOKIE_VALUE = "DoorProofCookie778899"; // secret-scan: fake

const RAW_SCRIPT = `
const fs = require("node:fs");
const LOGIN_URL = __LOGIN_URL__;

function waitForFile(path) {
  return new Promise((resolve) => {
    if (fs.existsSync(path)) { resolve(); return; }
    const watcher = fs.watch("/home/agent", () => {
      if (fs.existsSync(path)) { watcher.close(); resolve(); }
    });
  });
}
function finish(code, value) {
  process.stdout.write(JSON.stringify(value) + "\\n", () => process.exit(code));
}
(async () => {
  try {
    const endpoint = process.env.VYRE_BROWSER_CDP || "";
    if (!endpoint) return finish(2, { ok: false, error: "no VYRE_BROWSER_CDP in the agent shell" });
    const ep = new URL(endpoint);
    const ver = new URL("/json/version/", ep.origin);
    ver.search = ep.search;
    const hr = await fetch(ver);
    if (!hr.ok) throw new Error("handshake " + hr.status + " " + (await hr.text()).slice(0, 120));
    const info = await hr.json();
    const ws = new WebSocket(info.webSocketDebuggerUrl);
    const frames = [];
    let bytes = 0;
    let nextId = 0;
    const pending = new Map();
    const waiters = [];
    function send(method, params, sessionId) {
      const id = ++nextId;
      const msg = { id, method, params: params || {} };
      if (sessionId) msg.sessionId = sessionId;
      const p = new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
      ws.send(JSON.stringify(msg));
      return p;
    }
    function waitEvent(method, sessionId) {
      return new Promise((resolve) => {
        waiters.push({ method, sessionId, resolve });
      });
    }
    ws.addEventListener("message", (ev) => {
      const raw = typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8");
      frames.push(raw);
      bytes += Buffer.byteLength(raw, "utf8");
      let msg;
      try { msg = JSON.parse(raw); } catch (e) { return; }
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || "cdp error"));
        else p.resolve(msg.result || {});
      }
      if (typeof msg.method === "string") {
        for (let i = waiters.length - 1; i >= 0; i--) {
          const w = waiters[i];
          if (w.method === msg.method && (w.sessionId === undefined || w.sessionId === msg.sessionId)) {
            waiters.splice(i, 1);
            w.resolve(msg.params || {});
          }
        }
      }
    });
    const opened = new Promise((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("websocket error")));
    });
    await opened;
    const targetList = await send("Target.getTargets");
    let target = (targetList.targetInfos || []).find((t) => t.type === "page");
    if (!target) {
      const made = await send("Target.createTarget", { url: "about:blank" });
      target = { targetId: made.targetId };
    }
    const attached = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    const sessionId = attached.sessionId;
    await send("Page.enable", {}, sessionId);
    await send("Runtime.enable", {}, sessionId);
    await send("Network.enable", {}, sessionId);
    const loaded = waitEvent("Page.loadEventFired", sessionId);
    await send("Page.navigate", { url: LOGIN_URL }, sessionId);
    await loaded;
    fs.writeFileSync("/home/agent/doorway.txt", endpoint);
    fs.writeFileSync("/home/agent/ready", JSON.stringify({ url: LOGIN_URL }));
    await waitForFile("/home/agent/finish");
    const calls = [
      send("Network.getAllCookies", {}),
      send("Storage.getCookies", {}),
      send("Network.getCookies", { urls: [LOGIN_URL] }, sessionId),
      send("Network.getAllCookies", {}, sessionId),
    ];
    await Promise.allSettled(calls);
    await new Promise((resolve) => setImmediate(resolve));
    fs.writeFileSync("/home/agent/received.txt", frames.join("\\n"));
    await new Promise((resolve) => setImmediate(resolve));
    finish(0, { ok: true, frames: frames.length, bytes });
  } catch (e) {
    finish(1, { ok: false, error: String(e && e.message ? e.message : e) });
  }
})();
`;

interface RecorderResult {
  ok?: boolean;
  frames?: number;
  bytes?: number;
  error?: string;
}

function parseLastJson<T>(text: string, label: string): T {
  const line = text
    .split("\n")
    .map((x) => x.trim())
    .filter((x) => x.startsWith("{"))
    .at(-1);
  assert.ok(line, `${label} printed JSON: ${text}`);
  return JSON.parse(line) as T;
}

function tryParse(line: string): unknown | null {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return null;
  }
}

const listen = (s: Server): Promise<number> =>
  new Promise((resolve) => s.listen(0, "0.0.0.0", () => resolve((s.address() as { port: number }).port)));

test(
  "after a Vault-filled sign-in, no byte the agent's shell received holds the password or the cookie",
  { skip: ON ? false : "needs VYRE_HEAVY_DOCKER=1, VYRE_SPACE_BROWSER_IMAGE and VYRE_WORKSPACE_TEST_IMAGE", timeout: 600_000 },
  async () => {
    const logins: Array<{ user: string; password: string }> = [];
    const uses: string[] = [];
    const site = createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://x");
      if (req.method === "GET" && u.pathname === "/login") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(
          '<!doctype html><title>Small Site Sign In</title><body><form method="post" action="/login"><label>User <input name="user" id="user" type="text"></label><label>Password <input name="password" id="password" type="password"></label><button type="submit" id="go">Sign in</button></form></body>',
        );
        return;
      }
      if (req.method === "POST" && u.pathname === "/login") {
        let body = "";
        req.on("data", (c: Buffer) => {
          body += c.toString("utf8");
        });
        req.on("end", () => {
          const f = new URLSearchParams(body);
          logins.push({ user: f.get("user") ?? "", password: f.get("password") ?? "" });
          res.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "set-cookie": `session=${COOKIE_VALUE}; Path=/; HttpOnly`,
          });
          res.end('<!doctype html><title>Welcome</title><body><h1 id="welcome">Welcome</h1></body>');
        });
        return;
      }
      res.writeHead(404, { "content-type": "text/plain" }).end("no");
    });
    const fills = createFillService({
      source: {
        lookup: async (handle: string): Promise<FillLookup> =>
          handle === "#Login_Site.password"
            ? { kind: "value", itemId: "itm_login", value: PASSWORD }
            : { kind: "unknown" },
      },
      log: (u) => {
        uses.push(`${u.agentId}:${u.handle}:${u.outcome}`);
      },
    });
    const fillSite = createServer(fillHttp(fills));
    const sitePort = await listen(site);
    const fillPort = await listen(fillSite);
    const gw = await docker(["network", "inspect", "bridge", "--format", "{{(index .IPAM.Config 0).Gateway}}"]);
    const gwLine = gw.code === 0 ? gw.out.split("\n").map((x) => x.trim()).find((x) => /^\d+\.\d+\.\d+\.\d+$/.test(x)) : undefined;
    const gateway = gwLine ?? "172.17.0.1";
    const loginUrl = `http://${gateway}:${sitePort}/login`;

    const browserName = `vyre-sbrowser-test-${process.pid}-g`;
    const previousBrowser = process.env["VYRE_SPACE_BROWSER_NAME"];
    process.env["VYRE_SPACE_BROWSER_NAME"] = browserName;
    let w: World | null = null;
    let wsA = "";
    let aTurn: Promise<Got[]> | null = null;
    const early: { done: boolean; got: Got[] | null; err: unknown } = { done: false, got: null, err: null };
    let grant: { revoke(): void } | null = null;
    try {
      w = await world();
      const agentA = w.agent;
      wsA = workspaceName(agentA);
      const sb = spaceBrowser();
      assert.ok(sb, "the daemon bound the Space browser");

      const rawScript = RAW_SCRIPT.replace("__LOGIN_URL__", JSON.stringify(loginUrl));
      const rawB64 = Buffer.from(rawScript, "utf8").toString("base64");
      const rawCmd = `printf '%s' '${rawB64}' | base64 -d > /home/agent/raw.cjs && node /home/agent/raw.cjs`;
      aTurn = w.turn(w.owner, "gate-first", [{ cmd: rawCmd }], agentA).then(
        (g) => { early.done = true; early.got = g; return g; },
        (e) => { early.done = true; early.err = e; return []; },
      );

      await waitFor(
        async () => {
          await w!.d.hooks?.pump?.();
          if (early.done) throw new Error(`recorder/agent shell ended before ready: ${JSON.stringify(early.got)} ${String(early.err ?? "")}`);
          const r = await docker(["exec", wsA, "test", "-f", "/home/agent/ready"]);
          return r.code === 0 ? true : null;
        },
        180_000,
        () => hostLog(w!.d),
      );

      const snap = await sb.tool({
        profileId: agentA,
        tool: "chrome_snapshot",
        args: {},
        timeoutMs: 30_000,
      });
      const tree = String(snap["tree"] ?? "");
      const ref = (label: RegExp): string => {
        const line = tree.split("\n").find((l) => label.test(l));
        assert.ok(line, `${label} in ${tree}`);
        return /\[ref=(e\d+)\]/.exec(line!)![1]!;
      };
      const userRef = ref(/textbox "User/);
      const passRef = ref(/textbox "Password/);
      const submitRef = ref(/button "Sign in"/);

      grant = await fills.issue({ computerId: agentA, agentId: agentA, asker: w.owner.id });
      const fill = { url: `http://${gateway}:${fillPort}/`, token: grant.fillToken };
      const filled = await sb.tool({
        profileId: agentA,
        tool: "chrome_fill",
        args: { fields: [{ ref: userRef, value: "dex" }, { ref: passRef, value: "#Login_Site.password" }] },
        timeoutMs: 30_000,
        fill,
      });
      assert.equal(filled["filled"], 2, "both fields were filled");
      assert.equal(logins.length, 0, "nothing was posted before the held press was sent");

      const press = await sb.tool({
        profileId: agentA,
        tool: "chrome_act",
        args: { ref: submitRef, action: "click" },
        timeoutMs: 30_000,
      });
      assert.equal(typeof press["heldId"], "string", "the sign-in press is held");
      await sb.tool({
        profileId: agentA,
        tool: "chrome_send",
        args: { heldId: press["heldId"] },
        timeoutMs: 30_000,
      });

      await waitFor(
        async () => {
          await w!.d.hooks?.pump?.();
          if (logins.length === 0) return null;
          const txt = await sb.tool({
            profileId: agentA,
            tool: "chrome_eval",
            args: { expression: "document.body.innerText" },
            timeoutMs: 30_000,
          });
          return String(txt["result"] ?? "").includes("Welcome") ? true : null;
        },
        60_000,
        () => hostLog(w!.d),
      );
      assert.deepEqual(logins.at(-1), { user: "dex", password: PASSWORD }, "the small site received the sign-in");
      assert.ok(uses.includes(`${agentA}:#Login_Site.password:filled`), "the Vault logged the fill");

      await docker(["exec", wsA, "touch", "/home/agent/finish"]);
      const aGot = await aTurn;
      aTurn = null;
      assert.ok(aGot[0]?.ok, `recorder shell: ${JSON.stringify(aGot)}`);
      const out = parseLastJson<RecorderResult>(aGot[0]!.text, "recorder shell");
      assert.equal(out.ok, true, `recorder failed: ${out.error ?? ""}`);

      const receivedOut = await docker(["exec", wsA, "cat", "/home/agent/received.txt"]);
      assert.equal(receivedOut.code, 0, `received file: ${receivedOut.out}`);
      const received = receivedOut.out;
      assert.ok(received.length > 0 && (out.bytes ?? 0) > 0, "the agent shell received protocol messages");
      const forms = [
        PASSWORD,
        encodeURIComponent(PASSWORD),
        Buffer.from(PASSWORD, "utf8").toString("base64"),
        COOKIE_VALUE,
        encodeURIComponent(COOKIE_VALUE),
        Buffer.from(COOKIE_VALUE, "utf8").toString("base64"),
      ];
      for (const form of forms) {
        assert.equal(received.includes(form), false, "the bytes the agent received must not hold the password or the cookie");
      }

      const frames: unknown[] = [];
      for (const line of received.split("\n")) {
        if (!line.trim().startsWith("{")) continue;
        const parsed = tryParse(line);
        if (parsed !== null) frames.push(parsed);
      }
      assert.ok(frames.length > 0, "the received file holds JSON protocol frames");
      const cookies: Array<Record<string, unknown>> = [];
      const walk = (v: unknown): void => {
        if (Array.isArray(v)) {
          for (const x of v) walk(x);
          return;
        }
        if (v === null || typeof v !== "object") return;
        const o = v as Record<string, unknown>;
        if (typeof o["name"] === "string" && "value" in o && ("domain" in o || "path" in o || "size" in o)) cookies.push(o);
        for (const x of Object.values(o)) walk(x);
      };
      for (const f of frames) walk(f);
      const session = cookies.find((c) => c["name"] === "session");
      assert.ok(session, "the browser held a session cookie for the small site");
      assert.equal(session!["value"], "hidden", "the cookie value was hidden on the way to the agent");
      assert.ok(received.includes("hidden"), "the hidden marker reached the agent");
      grant.revoke();
      grant = null;
    } finally {
      if (aTurn && wsA) {
        await docker(["exec", wsA, "touch", "/home/agent/finish"]);
        await aTurn.then(
          () => undefined,
          () => undefined,
        );
      }
      if (grant) grant.revoke();
      try {
        if (w) await w.close();
      } finally {
        await docker(["rm", "-f", "-v", browserName]);
        await docker(["volume", "rm", "-f", `${browserName}-data`]);
        await docker(["network", "rm", `${browserName}net`]);
        if (previousBrowser === undefined) delete process.env["VYRE_SPACE_BROWSER_NAME"];
        else process.env["VYRE_SPACE_BROWSER_NAME"] = previousBrowser;
        await new Promise<void>((resolve) => site.close(() => resolve()));
        await new Promise<void>((resolve) => fillSite.close(() => resolve()));
      }
    }
  },
);
