// What Ivan did on beta 12: his chat had a name from older work, he said "hi" on Home, and the new talk still carried the old name, in the window and in what the agent was told.
// The same steps in a real browser on the real web export with a real server, at computer and phone width; only the AI is a stand-in, which also shows word for word what it was sent.
// Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST); VYRE_REQUIRE_CHROME=1 makes a missing one a failure.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { claimOnEdge, edge } from "../apps/app/tests/real-app-harness.test.ts";
import { ownAgent } from "../fixtures/own-agent.ts";
import { vendor } from "../fixtures/model-vendor.ts";
import { boot } from "./support/live.ts";
import { browserOrSkip } from "./support/mail-browser.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const PASSWORD = "correct horse battery 9";
const AGENT = "Olivia's Assistant";
const ASK = "The printer in the hall does not print, please help me repair it";
const OLD = "Repairing the hall printer";
const NEXT = "Plan the autumn dinner for the whole team";
const NEXT_NAME = "Autumn dinner plan";
const TYPED = "Things I typed myself";
type Sent = Record<string, unknown>;
/** The parts of the answers this walk reads. */
type Made = { session: { token: string }; provider: { id: string }; thread: { threadId: string; title: string }; turns: unknown[]; hits: Array<{ threadId: string; snippet: string }> };

for (const wide of [true, false])
  test(`hi on Home starts a talk without the old name, ${wide ? "computer" : "phone"}`, { timeout: 110_000 }, async (t) => {
    const env = await browserOrSkip();
    if (typeof env === "string") return t.skip(env);
    const v = await vendor();
    const real = globalThis.fetch;
    globalThis.fetch = ((u: unknown, i?: RequestInit) => {
      const url = String((u as { url?: string })?.url ?? u);
      return real(url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string), i);
    }) as typeof fetch;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-hi-"));
    const d = await boot(path.join(dir, "space"), null, { args: ["--space", "spc_hi", "--space-name", "Harbor Co", "--space-kind", "team"] });
    const web = await edge(env.dist, d.url);
    const browser = await env.chromium.launch({ executablePath: env.exe, args: ["--no-sandbox"] });
    try {
      const page = await (await browser.newContext({ viewport: wide ? { width: 1440, height: 900 } : { width: 390, height: 844 }, reducedMotion: "reduce" })).newPage();
      page.setDefaultTimeout(20_000);
      const broke: string[] = [];
      page.on("pageerror", (e) => broke.push(e.message));
      await page.goto(claimOnEdge(d.claim!.url, web.origin).replace("/claim/", "/v2/claim/").replace("#", "?welcome=0#"));
      for (const [k, value] of [["cname", "Olivia Owner"], ["cuser", "olivia"], ["cpw", PASSWORD], ["cpw2", PASSWORD]] as const) await page.locator(`[data-k=${k}]`).fill(value);
      await page.locator("[data-a=cgo]").click();
      await page.locator("[data-a=csaved]").click();
      await page.locator("[data-a=csaved]").waitFor({ state: "detached" });

      let token = "";
      let n = 0;
      const call = async (cap: string, input: Sent): Promise<Made> => {
        const r = await real(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(input) });
        const body = (await r.json()) as { data?: Made };
        assert.equal(r.status, 200, `${cap}: ${JSON.stringify(body)}`);
        return body.data!;
      };
      const make = (cap: string, input: Sent): Promise<Made> => call(cap, { ...input, idempotencyKey: `hi-${++n}` });
      token = (await call("identity.sign_in", { username: "olivia", password: PASSWORD, deviceName: "Mac", deviceClass: "desktop" }))["session"].token;
      const agentId = await ownAgent(call);
      // no notes are taken after an answer: that is a second reader, which asks the same stand-in
      await make("agents.update", { agentId, patch: { name: AGENT, captureMode: "off" } });
      const { provider } = await make("providers.add", { providerKey: "openai", connection: "api_key", apiKey: "sk-test-fixture-0123456789abcdef", scope: "mine" }); // secret-scan: fake
      await make("providers.set_space_use", { providerId: provider.id, allow: true });
      const { threadId } = (await make("threads.main", { agentId }))["thread"];

      const shots = process.env["SHOTS"];
      const name = async (): Promise<string> => (await call("threads.get", { threadId }))["thread"].title;
      const draft = page.locator(wide ? "textarea:visible" : "textarea[data-in=draft]:visible").last();
      /** Says it on Home as a person does, and answers with every word the AI was sent for it. */
      const home = async (words: string, reply: string, title?: string): Promise<string> => {
        await page.goto(`${web.origin}/v2/`);
        await draft.click();
        v.script.splice(0, Infinity, { text: reply }, ...(title ? [{ text: title }] : []));
        const before = v.requests.length;
        await draft.fill(words);
        await draft.press("Enter");
        await page.waitForURL((u) => u.pathname.includes(threadId));
        await page.getByText(reply, { exact: true }).last().waitFor();
        const end = Date.now() + 15_000;
        for (;;) {
          const { turns } = await call("engine.turns.list", { threadId, state: ["queued", "running"], limit: 1 });
          if (turns.length === 0 && (title === undefined || (await name()) === title)) break;
          assert.ok(Date.now() < end, `"${words}" is done; the chat is called ${await name()}`);
          await page.waitForTimeout(100);
        }
        if (shots) await page.screenshot({ path: `${shots}/${wide ? "c" : "p"}-${n++}.png` });
        return v.requests.slice(before).map((q) => JSON.stringify((JSON.parse(q) as Sent)["messages"])).join("\n");
      };
      const older = (sent: string): string[] => sent.match(/.{0,80}printer.{0,60}/gi) ?? [];
      const box = async (): Promise<string> => (await draft.getAttribute("placeholder")) ?? "";
      const head = page.getByText(OLD, { exact: true });

      // the very first thing said in a new chat already gives it its name
      await home(ASK, "Turn it off and on.", OLD);

      const hi = await home("hi", "Hello Olivia.");
      assert.deepEqual(older(hi), [], "the AI is told nothing of the older talk, nor its name");
      assert.equal(await name(), AGENT, "hi names nothing");
      // for a moment after an answer the box still says that the agent works
      for (const end = Date.now() + 10_000; !(await box()).endsWith(AGENT); await page.waitForTimeout(100)) assert.ok(Date.now() < end, `the box says the whole name of the agent: ${await box()}`);
      // the old name is not lost: it stands once, above the older talk, and nowhere else
      await page.locator(".fr-old .fr-name", { hasText: OLD }).waitFor();
      assert.equal(await head.filter({ visible: true }).count(), 1, "the old name stands only above the older talk");
      if (shots)
        for (const look of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme: look });
          await page.locator(".fr-old").evaluate((e) => { for (let x: Element | null = e; x; x = x.parentElement) x.scrollTop = 0; });
          await page.screenshot({ path: `${shots}/${wide ? "c" : "p"}-name-${look}.png`, animations: "disabled" });
        }
      const { hits } = await call("chat.search", { q: OLD });
      const found = hits.filter((h) => h["threadId"] === threadId).map((h) => h["snippet"]);
      assert.ok(found.some((s) => s.includes(OLD)), `search finds the chat by the old name: ${JSON.stringify(found)}`);
      assert.ok(!found.some((s) => /Fresh context|Above:/.test(s)), `search shows no words of the hidden line: ${JSON.stringify(found)}`);

      // back on Home, what it offers to go on with does not carry the old name either
      await page.goto(`${web.origin}/v2/`);
      await draft.click();
      await (wide ? page.locator(".x7-go b", { hasText: AGENT }) : page.getByText("Tell Vyre what you want done")).waitFor();
      if (shots) await page.screenshot({ path: `${shots}/${wide ? "c" : "p"}-home.png` });
      assert.equal(await head.filter({ visible: true }).count(), 0, "Home does not show the old name");

      assert.deepEqual(older(await home(NEXT, "Friday suits everybody.", NEXT_NAME)), [], "nor later");

      await make("threads.update", { threadId, title: TYPED });
      const hey = await home("hey", "Hello again.");
      assert.ok(!hey.includes(TYPED), "the AI is not told a typed name in a new talk");
      assert.equal(await name(), AGENT, "a typed name goes with its talk too");
      for (const end = Date.now() + 10_000; !(await box()).endsWith(AGENT); await page.waitForTimeout(100)) assert.ok(Date.now() < end, `the box says the whole name of the agent: ${await box()}`);
      await page.locator(".fr-old .fr-name", { hasText: TYPED }).waitFor();
      assert.equal(await page.getByText(TYPED, { exact: true }).filter({ visible: true }).count(), 1, "the typed name stands only above its own talk");
      assert.deepEqual(broke, [], "no page errors");
    } finally {
      globalThis.fetch = real;
      await browser.close();
      web.close();
      v.close();
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
