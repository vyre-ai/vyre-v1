// An agent asks for a folder in the new chat, a person presses the card, and the folder is connected, shared with that agent, and the agent goes on. Real server, real web export, real Chromium; only the AI
// and the computer app's folder window are stand-ins. Needs VYRE_APP_DIST and a Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { claimOnEdge, edge } from "../apps/app/tests/real-app-harness.test.ts";
import { ownAgent } from "../fixtures/own-agent.ts";
import { boot, connect, scriptedModel } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import { makeUse } from "./support/bench.ts";
import { browserOrSkip } from "./support/mail-browser.ts";

type Answer = { id: string; agentId: string; session: { token: string }; thread: { threadId: string } };

process.env["VYRE_DEV_LICENSE"] = "1";
const PASSWORD = "correct horse battery 9";

for (const wide of [true, false])
  test(`an agent asks for a folder, ${wide ? "on the computer" : "on the phone"}`, { timeout: 110_000 }, async (t) => {
    const env = await browserOrSkip();
    if (typeof env === "string") return t.skip(env);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-folder-ask-"));
    const local = path.join(dir, "Clients");
    fs.mkdirSync(local);
    const heard: string[] = [];
    let turns = 0;
    const d = await boot(
      path.join(dir, "space"),
      scriptedModel(async function* (input: unknown, run: RunTool) {
        const use = makeUse(run, { calls: 0, log: [] });
        heard.push(JSON.stringify(input));
        if (++turns === 1) {
          yield* use("ask_question", { threadId: (input as { threadId: string }).threadId, prompt: "Which folder has the clients?", mode: "single", options: [{ key: "mount:google_drive", label: "Google Drive" }] });
          return;
        }
        yield { type: "text", text: "Got it, going on." };
      }),
      { args: ["--space", "spc_folder", "--space-name", "Harbor Co", "--space-kind", "team"] },
    );
    const web = await edge(env.dist, d.url);
    const browser = await env.chromium.launch({ executablePath: env.exe, args: ["--no-sandbox"] });
    try {
      const page = await (await browser.newContext({ viewport: wide ? { width: 1440, height: 900 } : { width: 390, height: 844 }, reducedMotion: "reduce" })).newPage();
      page.setDefaultTimeout(20_000);
      // the computer app's own folder window, answering with the folder the person picks
      if (wide) await page.addInitScript(`window.__TAURI__ = { core: { invoke: async (c) => (c === "pick_paths" ? [${JSON.stringify(local)}] : null) } };`);
      const broke: string[] = [];
      page.on("pageerror", (e) => broke.push(e.message));
      await page.goto(claimOnEdge(d.claim!.url, web.origin).replace("/claim/", "/v2/claim/").replace("#", "?welcome=0#"));
      for (const [k, value] of [["cname", "Olivia Owner"], ["cuser", "olivia"], ["cpw", PASSWORD], ["cpw2", PASSWORD]] as const) await page.locator(`[data-k=${k}]`).fill(value);
      await page.locator("[data-a=cgo]").click();
      await page.locator("[data-a=csaved]").click();
      await page.locator("[data-a=csaved]").waitFor({ state: "detached" });
      let token = "";
      const call = async (cap: string, input: Record<string, unknown>): Promise<Answer> => {
        const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(input) });
        const body = (await r.json()) as { data?: unknown };
        assert.equal(r.status, 200, `${cap}: ${JSON.stringify(body)}`);
        return body.data;
      };
      token = (await call("identity.sign_in", { username: "olivia", password: PASSWORD, deviceName: "Mac", deviceClass: "desktop" })).session.token;
      const agentId = await ownAgent(call);
      await connect(d);
      await call("agents.update", { agentId, patch: { captureMode: "off" }, idempotencyKey: "fa-nonotes" });
      const threadId = (await call("chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "fa-start" })).thread.threadId as string;
      await call("threads.set_mode", { threadId, mode: "auto", idempotencyKey: "fa-auto" });
      await call("chat.post", { threadId, body: "Sort out the client files", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "fa-post" });
      await page.goto(`${web.origin}/v2/c/${threadId}`);
      await page.getByText("Which folder has the clients?").first().waitFor({ timeout: 25_000 }).catch(async () => {
        if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/fail-${wide}.png` });
        assert.fail(`turns ${turns}; heard: ${heard.map((h) => h.slice(0, 200) + " ... " + h.slice(-900)).join(" ||| ")}; page: ${(await page.locator("body").innerText()).slice(0, 900)}; thread: ${JSON.stringify(await call("chat.messages.list", { threadId })).slice(0, 900)}; broke ${broke}`);
      });
      const card = page.locator(".askc").first();
      await card.waitFor();
      const shots = process.env["SHOTS"];
      if (shots) await page.screenshot({ path: `${shots}/folder-ask-${wide ? "computer" : "phone"}.png` });
      const words = await card.innerText();
      assert.match(words, /Google Drive/);
      if (!wide) {
        assert.match(words, /from the Vyre app on that computer/);
        await card.getByRole("button", { name: "Google Drive" }).click();
        await page.getByText("Connect a folder").first().waitFor();
        if (shots) {
          await page.waitForTimeout(1200); // the picture only: the sheet fades in
          await page.screenshot({ path: `${shots}/folder-sheet-phone.png` });
        }
        return;
      }
      await card.getByRole("button", { name: "This computer" }).click();
      await page.getByText("Got it, going on.").first().waitFor({ timeout: 40_000 }).catch(async () => assert.fail(await page.locator("body").innerText()));
      await page.getByText("Connected Clients").first().waitFor();
      if (shots) await page.screenshot({ path: `${shots}/folder-done-computer.png` });
      assert.match(heard[1]!, /Mounted .*Clients/);
      assert.deepEqual(broke, []);
    } finally {
      await browser.close();
      web.close();
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
