// An agent's own shell drives its own Chrome over its temporary DevTools doorway: it connects with playwright-core, sets a
// phone viewport, takes a PNG and reads the title. A second agent's shell cannot open the first agent's door.
// Needs Docker, the Space browser image and the workspace image: VYRE_HEAVY_DOCKER=1, VYRE_SPACE_BROWSER_IMAGE,
// VYRE_WORKSPACE_TEST_IMAGE.
import test from "node:test";
import assert from "node:assert/strict";
import { docker, world } from "./support/agentpc-world.ts";
import type { Got, World } from "./support/agentpc-world.ts";
import { hostLog, waitFor } from "./support/eco-live.ts";
import { workspaceName } from "../modules/terminal/workspace.ts";

// the doorway is off unless a Space asks for it (lib/browser-door-port.ts)
process.env["VYRE_BROWSER_DIRECT"] = "1";
const ON =
  process.env["VYRE_HEAVY_DOCKER"] === "1" &&
  !!process.env["VYRE_SPACE_BROWSER_IMAGE"] &&
  !!process.env["VYRE_WORKSPACE_TEST_IMAGE"];

const DOOR_SCRIPT = `
const fs = require("node:fs");
const { chromium } = require("playwright-core");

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
    const address = process.env.VYRE_BROWSER_CDP || "";
    if (!address) return finish(2, { ok: false, error: "no VYRE_BROWSER_CDP in the agent shell" });
    const browser = await chromium.connectOverCDP(address);
    const context = browser.contexts()[0];
    if (!context) throw new Error("no browser context");
    const page = context.pages()[0] || await context.newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.setContent("<!doctype html><title>Direct Door</title><body><h1>Direct Door</h1></body>");
    const title = await page.title();
    const shot = "/home/agent/direct.png";
    await page.screenshot({ path: shot });
    const png = fs.readFileSync(shot);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    fs.writeFileSync("/home/agent/doorway.txt", address);
    fs.writeFileSync("/home/agent/ready", JSON.stringify({ title, width, height, bytes: png.length }));
    await waitForFile("/home/agent/finish");
    finish(0, {
      ok: true,
      title,
      width,
      height,
      bytes: png.length,
      address: address.replace(/t=.*/, "t=<ticket>"),
    });
  } catch (e) {
    finish(1, { ok: false, error: String(e && e.message ? e.message : e) });
  }
})();
`;

const REFUSE_SCRIPT = `
const first = __FIRST_DOOR__;
function finish(code, value) {
  process.stdout.write(JSON.stringify(value) + "\\n", () => process.exit(code));
}
(async () => {
  try {
    const own = process.env.VYRE_BROWSER_CDP || "";
    if (!own) return finish(2, { ok: false, error: "no VYRE_BROWSER_CDP in the second agent shell" });
    const ownUrl = new URL(own);
    const firstUrl = new URL(first);
    const probes = [];
    for (const target of [
      { name: "origin-only", href: "http://" + firstUrl.host + "/json/version/" },
      { name: "with-ticket", href: first },
    ]) {
      let opened = false;
      let detail = "";
      try {
        const r = await fetch(target.href);
        opened = true;
        detail = "status " + r.status + " " + (await r.text()).slice(0, 80);
      } catch (e) {
        detail = String(
          e && e.cause && e.cause.code
            ? e.cause.code
            : e && e.code
              ? e.code
              : e && e.message
                ? e.message
                : e
        );
      }
      probes.push({ name: target.name, opened, detail });
    }
    finish(0, {
      ok: true,
      ownPort: ownUrl.port,
      ownTicketLen: (ownUrl.searchParams.get("t") || "").length,
      firstPort: firstUrl.port,
      probes,
    });
  } catch (e) {
    finish(1, { ok: false, error: String(e && e.message ? e.message : e) });
  }
})();
`;

interface DoorResult {
  ok?: boolean;
  title?: string;
  width?: number;
  height?: number;
  bytes?: number;
  error?: string;
  address?: string;
}

interface RefuseResult {
  ok?: boolean;
  ownPort?: string;
  ownTicketLen?: number;
  firstPort?: string;
  error?: string;
  probes?: Array<{ name: string; opened: boolean; detail: string }>;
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

test(
  "an agent shell connects to its own Chrome, sets 390 x 844, takes a picture and reads the title, while a second agent shell is refused",
  { skip: ON ? false : "needs VYRE_HEAVY_DOCKER=1, VYRE_SPACE_BROWSER_IMAGE and VYRE_WORKSPACE_TEST_IMAGE", timeout: 600_000 },
  async () => {
    const browserName = `vyre-sbrowser-test-${process.pid}-a`;
    const previousBrowser = process.env["VYRE_SPACE_BROWSER_NAME"];
    process.env["VYRE_SPACE_BROWSER_NAME"] = browserName;
    let w: World | null = null;
    let wsA = "";
    let wsB = "";
    let aTurn: Promise<Got[]> | null = null;
    const early: { done: boolean; got: Got[] | null; err: unknown } = { done: false, got: null, err: null };
    try {
      w = await world();
      const agentA = w.agent;
      wsA = workspaceName(agentA);
      const madeB = await w.owner.call("agents.create", {
        name: "Quill",
        role: "You help the team.",
        idempotencyKey: "door-second-agent",
      });
      assert.equal(madeB.status, 200, `second agent: ${JSON.stringify(madeB.data)}`);
      const agentB = String(madeB.data.agent.agentId);
      wsB = workspaceName(agentB);

      const doorB64 = Buffer.from(DOOR_SCRIPT, "utf8").toString("base64");
      const doorCmd = `printf '%s' '${doorB64}' | base64 -d > /home/agent/door.cjs && node /home/agent/door.cjs`;
      aTurn = w.turn(w.owner, "door-first", [{ cmd: doorCmd }], agentA).then(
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

      const readyOut = await docker(["exec", wsA, "cat", "/home/agent/ready"]);
      assert.equal(readyOut.code, 0, `ready file: ${readyOut.out}`);
      const ready = parseLastJson<DoorResult>(readyOut.out, "ready file");
      assert.equal(ready.title, "Direct Door", "the title was read through the DevTools connection");
      assert.equal(ready.width, 390, "the PNG is 390 wide");
      assert.equal(ready.height, 844, "the PNG is 844 tall");
      assert.ok((ready.bytes ?? 0) > 1000, "a real PNG was written");

      const doorwayOut = await docker(["exec", wsA, "cat", "/home/agent/doorway.txt"]);
      assert.equal(doorwayOut.code, 0, `doorway file: ${doorwayOut.out}`);
      const doorway = doorwayOut.out.trim().split("\n")[0]!.trim();
      const firstUrl = new URL(doorway);
      assert.equal(firstUrl.protocol, "http:", "the address in the shell is the DevTools HTTP doorway");
      assert.ok((firstUrl.searchParams.get("t") ?? "").length >= 16, "the doorway carries its ticket");

      const refuseScript = REFUSE_SCRIPT.replace("__FIRST_DOOR__", JSON.stringify(doorway));
      const refuseB64 = Buffer.from(refuseScript, "utf8").toString("base64");
      const refuseCmd = `printf '%s' '${refuseB64}' | base64 -d > /home/agent/refuse.cjs && node /home/agent/refuse.cjs`;
      const bGot = await w.turn(w.owner, "door-second", [{ cmd: refuseCmd }], agentB);
      assert.ok(bGot[0]?.ok, `second agent shell: ${JSON.stringify(bGot)}`);
      const refused = parseLastJson<RefuseResult>(bGot[0]!.text, "second agent shell");
      assert.equal(refused.ok, true, `second agent script: ${refused.error ?? ""}`);
      assert.notEqual(refused.ownPort, refused.firstPort, "the second shell's doorway is not the first shell's doorway");
      assert.ok((refused.ownTicketLen ?? 0) >= 16, "the second shell has a ticket of its own");
      assert.equal((refused.probes ?? []).length, 2, "the second shell tried the first door two ways");
      for (const p of refused.probes ?? []) {
        assert.equal(p.opened, false, `the second agent shell must be refused at the first door: ${JSON.stringify(p)}`);
      }

      await docker(["exec", wsA, "touch", "/home/agent/finish"]);
      const aGot = await aTurn;
      aTurn = null;
      assert.ok(aGot[0]?.ok, `first agent shell: ${JSON.stringify(aGot)}`);
      const out = parseLastJson<DoorResult>(aGot[0]!.text, "first agent shell");
      assert.equal(out.ok, true, `first agent script: ${out.error ?? ""}`);
      assert.equal(out.title, "Direct Door");
      assert.equal(out.width, 390);
      assert.equal(out.height, 844);
      assert.ok((out.bytes ?? 0) > 1000, "the screenshot command wrote a PNG");
    } finally {
      if (aTurn && wsA) {
        await docker(["exec", wsA, "touch", "/home/agent/finish"]);
        await aTurn.then(
          () => undefined,
          () => undefined,
        );
      }
      try {
        if (w) await w.close();
      } finally {
        if (wsB) {
          await docker(["rm", "-f", wsB]);
          await docker(["volume", "rm", "-f", `${wsB}-home`, `${wsB}-files`, `${wsB}-people`]);
        }
        await docker(["rm", "-f", "-v", browserName]);
        await docker(["volume", "rm", "-f", `${browserName}-data`]);
        await docker(["network", "rm", `${browserName}net`]);
        if (previousBrowser === undefined) delete process.env["VYRE_SPACE_BROWSER_NAME"];
        else process.env["VYRE_SPACE_BROWSER_NAME"] = previousBrowser;
      }
    }
  },
);
