// A new owner's Mac has old chats, and instructions with a password in them. Before anything is sent they see those words, take a line out, and only the rest becomes a page.
// The real web app and a real, empty Space server in a real Chromium; the Mac app's own commands are answered on the page.
// Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST); VYRE_REQUIRE_CHROME=1 makes a missing one a failure.
import test from "node:test";
import assert from "node:assert/strict";
import { open, picture, step, toKey } from "./support/welcome-walk.ts";

const MINE = ["# How I work", "", "Keep answers short, and say what you checked.", `GITHUB_TOKEN=${"ghp_"}${"1234567890abcdefghijklmnopqrstuvwxyz"}`, "The alarm code of the office is 4411.", "Ask before you publish anything."].join("\n");
const SITE = ["# Lakeside site", "", "The site is built with Astro. Run npm run dev to see it.", "Texts are in content/, one file for each page."].join("\n");

test("the words from the person's folders are shown first, and a line pressed never reaches the server", { timeout: 240_000 }, async (t) => {
  const w = await open(t, "personal"); // old chats come only into a person's own Space
  if (!w) return;
  const { page } = w;
  const sent: string[] = [];
  page.on("request", (r) => { if (/import/.test(r.url())) sent.push(r.postData() ?? ""); });
  // the agent wakes with a Claude sign-in found on this computer; no test signs in to a real account
  const claude: Record<string, unknown> = { local_signins: { claudeCode: true, codex: false }, subscription_start: { flowId: "f1", needsCode: false }, subscription_complete: { provider: { id: "p1" } } };
  for (const [name, out] of Object.entries(claude)) await page.route(`**/v1/providers/${name}*`, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: out }) }));
  await page.addInitScript(({ mine, site, work }) => {
    const chat = { provider: "claude", sessionId: "c1", sessionKey: "claude:c1", title: "Fix the header", account: "~/.claude", projectPath: "/Users/me/lakeside", updatedAt: "2026-12-20T10:00:00Z" };
    const other = { ...chat, sessionId: "c2", sessionKey: "claude:c2", title: "Write the invoice", account: "~/.claude-work" };
    const text = [["user", "Can you fix the header?"], ["assistant", "Done."]]
      .map(([role, words], i) => JSON.stringify({ type: role, uuid: `m${i}`, sessionId: "c1", cwd: "/Users/me/lakeside", timestamp: `2026-12-20T10:0${i}:00Z`, message: { role, content: words } })).join("\n");
    const item = (key: string, account?: string) => ({ key, kind: "instructions", name: "CLAUDE.md", bytes: 200, account });
    const folder = { place: null, gone: false, gitOriginUrl: null, updatedAt: null };
    (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke: async (cmd: string, a?: { key?: string }) => {
      if (cmd === "session_apps") return ["claude"];
      if (cmd === "session_unreadable") return [];
      if (cmd === "discover_session_sources") return [chat, other];
      if (cmd === "read_session_source") return { source: chat, text };
      if (cmd === "discover_folders") return [
        { ...folder, key: "you", kind: "you", name: "you", chats: [], items: [item("mine", "~/.claude"), item("work", "~/.claude-work")] },
        { ...folder, key: "site", kind: "project", name: "lakeside", chats: ["claude:c1", "claude:c2"], items: [item("site")] },
      ];
      if (cmd === "read_folder_item") return [{ path: "CLAUDE.md", text: a?.key === "mine" ? mine : a?.key === "work" ? work : site }];
      throw new Error(`not in this stand-in: ${cmd}`);
    } } };
  }, { mine: MINE, site: SITE, work: "Invoices go out on Friday." });

  await page.goto(w.on);
  await toKey(page);
  await page.click('.lay.on [data-a="kept"]');
  await step(page, "face");
  await page.fill(".v2-welcome .lay.on .nm", "Juno");
  await page.locator(".v2-welcome .lay.on .go").click();
  await step(page, "ai");
  // the providers stand side by side on the line, so each one can be pressed
  for (const width of [420, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(700); // the face moves out of their way
    const lefts = await page.locator('.v2-welcome .floor [data-si="provider"]').evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().left)));
    assert.equal(lefts.length, 5);
    assert.ok(lefts.every((x, i) => i === 0 || x - lefts[i - 1]! >= 70), `the providers overlap at ${width}: ${lefts.join(",")}`);
  }
  await page.locator('.v2-welcome [data-si="provider"][data-k="claude"]').click();
  await page.locator('.v2-welcome [data-si="go"]').click();
  await step(page, "chats");
  await page.locator('.lay.on [data-a="bring"]:not([disabled])').waitFor();
  await picture(page, "look-0-pick");
  assert.match(await page.locator(".v2-welcome .under .lay.on").innerText(), /You see them first/);
  assert.match(await page.locator(".v2-welcome .under .lay.on").innerText(), /Bring 2 chats/);
  await page.click(".v2-welcome .sun");
  for (const width of [1000, 420]) {
    await page.setViewportSize({ width, height: 800 });
    await picture(page, `look-0-pick-dark-${width}`);
  }
  await page.click(".v2-welcome .sun");
  await picture(page, "look-0-pick-420");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: /claude-work/ }).click();
  await page.getByRole("button", { name: "Bring 1 chat" }).waitFor();
  await picture(page, "look-0-pick-one-off");
  await page.locator('.lay.on [data-a="bring"]').click();
  await page.locator(".wl-ll mark").waitFor();
  await picture(page, "look-1-light");
  assert.equal(sent.length, 0, "nothing went before the person had seen it");
  assert.doesNotMatch(await page.locator(".wl-ll").innerText(), /ghp_/);

  await page.getByRole("button", { name: "The alarm code of the office is 4411." }).click();
  await page.locator('.wl-ll [aria-pressed="true"]').waitFor();
  assert.match(await page.locator(".wl-ll").innerText(), /built with Astro/, "a file with no password in it stands open too");
  await page.locator(".wl-ll-f").nth(1).click();
  assert.doesNotMatch(await page.locator(".wl-ll").innerText(), /built with Astro/);
  await picture(page, "look-2-struck");
  await page.click(".v2-welcome .sun");
  for (const width of [1280, 1000, 420]) {
    await page.setViewportSize({ width, height: 800 });
    await picture(page, `look-3-dark-${width}`);
  }
  await page.click(".v2-welcome .sun");
  await picture(page, "look-4-light-420");

  await page.locator('.lay.on [data-a="send-all"]').click();
  await step(page, "knows");
  const until = Date.now() + 30_000;
  while (!sent.some((b) => b.includes("Astro")) && Date.now() < until) await page.waitForTimeout(200);
  const all = sent.join("\n");
  assert.match(all, /Ask before you publish anything/);
  assert.match(all, /Astro/, "the project's own instructions came with its first chat");
  assert.doesNotMatch(all, /4411|ghp_|Invoices|claude:c2/);
  assert.deepEqual(w.broke, []);
});
