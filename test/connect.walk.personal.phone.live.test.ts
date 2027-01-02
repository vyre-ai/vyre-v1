// The connect card on a phone, in a Personal Space: a link to the message opens the chat on the 2.0 phone screen, the card asks for the key, an empty or wrong key keeps the card, the right key connects and the agent goes on.
// Real server, real browser, real Vault; the model is scripted and the outside app is a stand-in. The computer's half is connect.walk.personal.live.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { edgeOld, ownAgent } from "../apps/app/tests/real-app-harness.test.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { boot, scriptedModel, stop } from "./support/eco-live.ts";
import { GOOD, agentFor, apiOf, claim, needChrome, network, withFetchStub } from "./connect-walk-kit.ts";

test("PERSONAL Space, phone 390 wide: an agent asks for a service, the person connects it from the chat, the agent goes on", { timeout: 170_000 }, async (t) => {
  const c = await needChrome(t);
  if (!c) return;
  const shots = process.env["VYRE_CONNECT_SHOTS"] ?? "/tmp/vyre-connect-shots";
  fs.mkdirSync(shots, { recursive: true });
  const undo = withFetchStub();
  const model = scriptedModel(async function* (input, run) {
    const ask = input.trigger?.body ?? "";
    if (/is fathom connected/.test(ask)) {
      const r = yield* run("vault_connect", { service: "Fathom", idempotencyKey: `rc-${Math.random()}` });
      yield { type: "text", text: r.ok ? "Not yet. Add its key and I'll connect it." : "FAILED" };
    } else if (/Carry on|is connected\./.test(ask)) yield { type: "text", text: "Yes, Fathom is connected." };
  });
  const reached: string[] = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-connect-phone-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const d = await boot(dir, model, {
    vault: undefined,
    connectorNetwork: network(reached),
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_7d1e0c2b9a4f5e6d8c3b2a19", "--space-kind", "personal"], {}, "1.2.3"),
  });
  const web = await edgeOld(c.dist, d.url);
  const browser = await c.chromium.launch({ executablePath: c.exe, args: ["--no-sandbox"] });
  try {
    assert.ok(d.claim, "a fresh Space prints its claim link");
    const { session, token } = await claim(browser, d, web.origin);
    const api = apiOf(d, token);
    const agentId = await agentFor(d, api, token);
    await ownAgent(api);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addInitScript((v: string) => localStorage.setItem("vyre.session.v1", v), session);
    const page = await ctx.newPage();
    const threadId = (await api("chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "rc-chat" })).thread.threadId as string;
    const posted = await api("chat.post", { threadId, body: "is fathom connected?", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "rc-post" });
    await page.goto(`${web.origin}/open/message/${threadId}/${posted.message.messageId}`, { waitUntil: "load" });
    const shot = (name: string) => page.screenshot({ path: `${shots}/phone-${name}.png` });
    const card = page.locator(".askc").filter({ hasText: "Connect Fathom" }).filter({ visible: true });
    await card.waitFor({ timeout: 60_000 }).catch(async (e) => {
      await shot("no-card");
      throw new Error(`${page.url()}\n${(await page.locator("body").innerText()).slice(0, 800)}\n${e.message}`);
    });
    assert.match(await card.innerText(), /sent only to api\.fathom\.ai/i, "the card says where the key goes before anything is typed");
    await shot("ask");
    const yes = card.locator("[data-act=answer][data-answer=yes]");
    const box = card.locator("input[data-secret]").first();
    await yes.click();
    await page.getByText("Type the value first.").first().waitFor({ timeout: 10_000 });
    await box.fill("bad-0001");
    await yes.click();
    await page.getByText("didn't accept this key").first().waitFor({ timeout: 20_000 });
    await shot("wrong");
    await box.fill(GOOD);
    await yes.click();
    await page.getByText("Yes, Fathom is connected.").first().waitFor({ timeout: 40_000 }).catch(async (e) => {
      await shot("stuck");
      console.log("STUCK", reached, (await page.locator("body").innerText()).slice(-600), JSON.stringify(await api("chat.messages.list", { threadId })).slice(-1500), JSON.stringify(await api("vault.requests.list", {})).slice(0, 800));
      throw e;
    });
    await shot("done");
    assert.ok(reached.includes(GOOD), "the key was tried against the app");
    assert.equal((await page.content()).includes(GOOD), false, "the key is nowhere on the page after the card closes");
  } finally {
    await browser.close();
    await web.close();
    await stop(d);
    undo();
  }
});
