// A held act, end to end in a real Chromium: an agent presses Send on a real page, the extension holds it, the Vyre 2.0 side panel (v2.html, the real worker panel code and allow-list) lists the card,
// the person presses Allow and the request reaches the server exactly once; the person presses Don't send and nothing ever does.
// The Space is a stand-in with the same shapes: computers.chrome.held lists the cards (with the hold's task id), tasks.act approves the task (the gate then lets the agent release it with chrome_send),
// gate.deny drops the hold (agent.held.drop to the extension). Depends on the agent rig of v2-request-hold (e2e/agent-rig.ts) and skips where it or Chromium is missing.
// The stand-in cards carry taskId and holdId like the real ones do once the agent asked to send (v2-held-list a420563d6); card.id is the extension's id, the gate's hold id is card.holdId.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import http from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createPanel } from "../src/worker/panel.js";
import { cardDigest } from "../../../ui/src/v2/chrome/card-digest.ts";

const rigMod: any = await import("./e2e/agent-rig.ts").catch(() => null); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: the rig of another branch
const found = rigMod ? await rigMod.findChrome() : null;
// The agent control keeps a 60 second idle timer per session; it would hold this process open after the last test. Long timers are unref'd for this file so the run ends when the tests do.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms?: number, ...a: unknown[]) => {
  const t = realSetTimeout(f, ms, ...a);
  if ((ms ?? 0) >= 10_000) t.unref();
  return t;
}) as typeof setTimeout;
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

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
const wait = async (ok: () => boolean | Promise<boolean>, ms = 4000): Promise<boolean> => {
  for (let t = 0; t < ms; t += 50) {
    if (await ok()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

/** The Space and the person's panel around one agent rig: returns the panel page and what the stand-in saw. */
async function world(browser: any, rig: any, srv: Awaited<ReturnType<typeof serve>>) { // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: the rig of another branch
  await rig.page.goto(`${srv.url}/`);
  const snap = await rig.call("chrome_snapshot");
  const held = await rig.call("chrome_act", { ref: refOf(snap.tree, 'button "Send message"'), action: "click" });
  assert.equal(held.ok, false);
  assert.match(held.heldId, /^hld_/);
  const seen: { cap: string; input: unknown }[] = [];
  const gone = new Set<string>();
  const taskOf = (id: string): string => `tsk_${id.slice(4)}`;
  const holdOf = (id: string): string => `hld_g${id.slice(4)}`; // the gate's hold id is not the extension's id
  const bridge = {
    async op(op: string, input: any = {}) { // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: stand-in Space
      if (op === "goal.brief") return { goal: { id: input.goalId, title: "Acme", finish: { kind: "owner", line: "Send the message" }, deadline: Date.now() + 864e5, owner: "usr_me", leadAgentId: "agt_intake", helpers: [], budget: {}, rhythm: { every: "day" }, zone: "UTC", permissions: [], status: "active", progress: {}, spentMicros: 0, createdAt: Date.now() - 864e5 }, tasks: [], waiting: [], activity: [], names: { agt_intake: "Intake" } };
      if (op === "chat.thread") return { messages: [] };
      return {};
    },
    onPush: () => () => undefined,
    async invoke(cap: string, input: any = {}) { // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: stand-in Space
      seen.push({ cap, input });
      if (cap === "tasks.act") {
        const id = [...rig.sentEvents].filter((e: any) => e.event === "held").map((e: any) => e.id).find((i: string) => taskOf(i) === input.taskId); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: stand-in Space
        assert.equal(input.action, "approve");
        const ev = rig.sentEvents.find((e: any) => e.event === "held" && e.id === id); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: stand-in Space
        assert.equal(input.digest, await cardDigest({ kind: ev.kind, summary: ev.summary, requests: [] }), "Allow carries the digest of the card it was shown");
        gone.add(id);
        await rig.call("chrome_send", { heldId: id }); // the gate approved it: the agent releases the held act
        return { task: { state: "done" } };
      }
      if (cap === "gate.deny") {
        const ext = [...rig.sentEvents].filter((e: any) => e.event === "held").map((e: any) => e.id).find((i: string) => holdOf(i) === input.holdId); // eslint-disable-line -eslint/no-explicit-any // standard-ok: stand-in Space
        assert.ok(ext, "the hold id is the gate's, not the extension's");
        gone.add(ext);
        await rig.control.onIncoming({ type: "agent.held.drop", id: ext });
        return { ok: true };
      }
      if (cap === "goals.get") return { goal: { id: "gol_1", title: "Acme", finish: { kind: "owner", line: "Send the message" }, deadline: Date.now() + 864e5, owner: "usr_me", leadAgentId: "agt_intake", helpers: [], budget: {}, rhythm: { every: "day" }, zone: "UTC", permissions: [], status: "active", progress: {}, spentMicros: 0, createdAt: Date.now() - 864e5 }, tasks: [], waiting: [], activity: [] };
      if (cap === "agents.list") return { agents: [{ id: "agt_intake", name: "Intake" }] };
      if (cap === "chat.messages.list") return { messages: [] };
      throw new Error(`unexpected ${cap}`);
    },
  };
  const panel = createPanel({ ext: { tabs: { query: async () => [] }, runtime: { getManifest: () => ({ version: "0" }) } }, bridge, store: { get: async () => ({}), set: async () => undefined }, privacy: { of: async () => ({ read: false }) } as any, context: {} as any }); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: only panel.call is used
  // the extension tells the panel what its agent holds (the held pushes), with the ids once the agent asked to send it
  // the extension tells the panel what its agent holds and what it lets go (the held and held_gone pushes); the page is told too, as the worker would tell its port
  let page: any; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: stand-in Space
  const told = new Set<unknown>();
  const feed = async (): Promise<void> => {
    for (const e of rig.sentEvents) {
      if (told.has(e) || (e.event !== "held" && e.event !== "held_gone")) continue;
      told.add(e);
      const p = e.event === "held" ? { type: "held", card: { id: e.id, kind: e.kind, why: e.why, summary: e.summary, name: e.name, taskId: taskOf(e.id), holdId: holdOf(e.id) } } : { type: "held_gone", id: e.id };
      panel.tell(p);
      await page?.evaluate((m: unknown) => (globalThis as any).__onPush?.(m), p).catch(() => undefined); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: stand-in Space
    }
  };
  await feed();
  const pctx = await browser.newContext({ viewport: { width: 420, height: 760 } });
  await pctx.addInitScript(() => {
    (globalThis as any).chrome = { runtime: { sendMessage: (m: unknown, cb: (r: unknown) => void) => void (globalThis as any).__panelSend(m).then(cb), connect: () => ({ onMessage: { addListener: (f: unknown) => void ((globalThis as any).__onPush = f) } }) } }; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: page stand-in
  });
  await pctx.exposeFunction("__panelSend", async (m: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: page stand-in
    try {
      await feed();
      return await panel.handle(m);
    } catch (e) {
      return { error: { code: (e as { code?: string }).code ?? "error", message: String(e) } };
    }
  });
  page = await pctx.newPage();
  await page.goto(`file://${ROOT}apps/chrome/src/panel/v2.html?project=gol_1`);
  const card = rig.sentEvents.find((e: any) => e.event === "held"); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: stand-in Space
  return { page, held, seen, pctx, card, feed };
}

const build = found ? spawnSync("node", ["scripts/chrome-v2-build.mjs"], { cwd: ROOT, encoding: "utf8" }) : null;

test("Allow on a held send: the request reaches the server exactly once", { skip: !found && "no Chromium or no agent rig on this branch" }, async () => {
  assert.equal(build!.status, 0, build!.stderr);
  const srv = await serve();
  const browser = await found.chromium.launch({ executablePath: found.exe, args: ["--no-sandbox", "--disable-gpu", "--allow-file-access-from-files"] });
  const rig = await rigMod.rig(browser, "light");
  try {
    const w = await world(browser, rig, srv);
    await w.page.waitForSelector("[data-held]");
    assert.equal(await w.page.locator("[data-held]").count(), 1, "one card for the one hold");
    assert.equal(srv.counts.contacts, 0, "held: nothing was sent");
    await w.page.click('button[data-a="approve"]');
    assert.ok(await wait(() => srv.counts.contacts >= 1), "the request reached the server");
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(srv.counts.contacts, 1, "exactly once");
    assert.ok(await wait(async () => (await w.feed(), (await w.page.locator("[data-held]").count()) === 0)), "the card is gone");
    assert.ok(w.seen.some((s) => s.cap === "tasks.act"), "Allow went through tasks.act");
    assert.deepEqual(w.seen.find((s) => s.cap === "tasks.act")!.input, { taskId: `tsk_${w.held.heldId.slice(4)}`, action: "approve", digest: await cardDigest({ kind: w.card.kind, summary: w.card.summary, requests: [] }) });
  } finally {
    await rig.close();
    await browser.close();
    await srv.close();
  }
});

test("Don't send on a held send: nothing ever reaches the server and the hold is gone", { skip: !found && "no Chromium or no agent rig on this branch" }, async () => {
  assert.equal(build!.status, 0, build!.stderr);
  const srv = await serve();
  const browser = await found.chromium.launch({ executablePath: found.exe, args: ["--no-sandbox", "--disable-gpu", "--allow-file-access-from-files"] });
  const rig = await rigMod.rig(browser, "light");
  try {
    const w = await world(browser, rig, srv);
    await w.page.waitForSelector("[data-held]");
    await w.page.click('button[data-a="hold"]');
    assert.ok(await wait(async () => (await w.feed(), (await w.page.locator("[data-held]").count()) === 0)), "the card is gone");
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(srv.counts.contacts, 0, "nothing was sent");
    assert.deepEqual((await rig.call("chrome_status")).held, [], "the extension forgot the hold");
    await assert.rejects(rig.call("chrome_send", { heldId: w.held.heldId }), (e: any) => e.code === "held_gone"); // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: error shape of the rig
    assert.equal(srv.counts.contacts, 0);
    assert.deepEqual(w.seen.find((s) => s.cap === "gate.deny")!.input, { holdId: `hld_g${w.held.heldId.slice(4)}`, taskId: `tsk_${w.held.heldId.slice(4)}`, mode: "drop" });
  } finally {
    await rig.close();
    await browser.close();
    await srv.close();
  }
});
