// The folder page lists the Claude Code and Codex chats had in that folder on this computer, and brings one in when pressed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser } from "../harness/browser.ts";
import { localRoot, offered } from "./folder-chats.ts";
import { under } from "./folder-terminal.ts";
import { maps } from "./live.ts";

after(closeBrowser);

test("a chat belongs to a folder when it was had in it or inside it", () => {
  assert.equal(under("/Users/dana/Code/site", "/Users/dana/Code/site/"), true);
  assert.equal(under("/Users/dana/Code/site/app", "/Users/dana/Code/site"), true);
  assert.equal(under("/Users/dana/Code/site-old", "/Users/dana/Code/site"), false);
  assert.equal(under("C:\\Code\\site\\app", "C:\\Code\\site"), true);
  assert.equal(under(null, "/Users/dana"), false);
  const path = [{ id: "f_top", name: "Code" }, { id: "f_in", name: "site" }];
  assert.equal(localRoot([{ folderId: "f_top", kind: "local", localPath: "/Users/dana/Code/" }], path), "/Users/dana/Code/site");
  assert.equal(localRoot([{ folderId: "f_top", kind: "gdrive" }], path), "");
  assert.deepEqual(maps.act!["files.place.bringChat"]!.cap, "sessions.import");
});

/** The Website folder as one on the person's Mac, with a stand-in for the Mac app's finder. */
async function open(space: { personalOnly?: boolean } = {}) {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", theme: "light", size: { width: 1440, height: 900 } });
  await s.waitFor(".fd .pk");
  await s.page.evaluate((kept) => {
    type Call = (name: string, input: unknown) => Promise<unknown>;
    const w = window as unknown as { asked: string[]; sent: [string, unknown][]; __TAURI__: unknown; __v2: { provider: { get: Call; act: Call } } };
    w.asked = [];
    w.__TAURI__ = {
      core: {
        invoke: async (cmd: string) => {
          w.asked.push(cmd);
          if (cmd === "discover_session_sources")
            return [
              { provider: "claude", sessionId: "s1", sessionKey: "claude:s1", cwd: "/Users/dana/Website/app", title: "Fix the <b>menu</b>", updatedAt: String(Date.parse("2026-12-15T09:00:00Z")) },
              { provider: "codex", sessionId: "s2", sessionKey: "codex:s2", cwd: "/Users/dana/Elsewhere", title: "Another folder", updatedAt: "1" },
            ];
          return { source: { provider: "claude", sessionId: "s1", sessionKey: "claude:s1" }, text: JSON.stringify({ type: "user", timestamp: "2026-12-15T09:00:00Z", message: { role: "user", content: "Fix the menu" } }) };
        },
      },
    };
    const p = w.__v2.provider;
    const get = p.get.bind(p);
    const act = p.act.bind(p);
    w.sent = [];
    p.get = (q: string, i: unknown) => {
      if (q === "files.place.drives") return Promise.resolve({ mounts: [{ folderId: "f_web", kind: "local", localPath: "/Users/dana/Website" }] });
      if (q === "files.place.oldChats") return Promise.resolve(kept);
      if (q === "files.place.assistant") return Promise.resolve({ agentId: "agt_a" });
      if (q === "session.space") return Promise.resolve({ id: "spc_1" });
      return get(q, i);
    };
    p.act = (a: string, i: unknown) => {
      w.sent.push([a, i]);
      if (a === "files.place.bringChat") return Promise.resolve({ sessions: [{ conversationId: "conv_1" }] });
      if (a === "files.place.goOn") return Promise.resolve({ threadId: "th_new" });
      return act(a, i);
    };
  }, space);
  await s.click('.fo[data-name="Website"]');
  await s.waitFor(".fchats [data-where]");
  await s.page.waitForFunction(() => document.querySelector("[data-where]")?.textContent?.startsWith("On your Mac"));
  return s;
}

const asked = (s: Awaited<ReturnType<typeof open>>, what: string) => s.page.evaluate((k) => (window as unknown as Record<string, unknown[]>)[k]!, what);

test("only this folder's chats are listed, and nothing is read or sent until the person presses Bring it in", async () => {
  const s = await open();
  await s.waitFor("[data-term] .fcr");
  assert.deepEqual(await s.page.locator("[data-term] .fcr b").allTextContents(), ["Fix the <b>menu</b>"]);
  assert.match((await s.page.locator("[data-term] .fcr span").textContent()) ?? "", /^Claude Code/);
  await s.page.locator("[data-term] .fcr").click();
  assert.match((await s.page.locator(".fct").textContent()) ?? "", /saved on your server/);
  await s.page.locator('.fct [data-t="no"]').click();
  assert.equal(await s.count(".fct"), 0);
  assert.deepEqual(await asked(s, "asked"), ["discover_session_sources"]);
  assert.deepEqual(await asked(s, "sent"), []);

  await s.page.locator("[data-term] .fcr").click();
  await s.page.locator('.fct [data-t="bring"]').click();
  await s.page.waitForFunction(() => !document.querySelector(".fct"));
  const sent = (await asked(s, "sent")) as [string, Record<string, unknown>][];
  assert.deepEqual(sent.map((c) => c[0]), ["files.place.bringChat", "files.place.goOn"]);
  assert.equal(sent[0]![1]["provider"], "claude_code");
  assert.deepEqual(sent[1]![1], { conversationId: "conv_1", spaceId: "spc_1", agentId: "agt_a" });
  const events = (await s.events()) as { type?: string; id?: string; kind?: string }[];
  assert.ok(JSON.stringify(events).includes("th_new"), "the chat it went on in is opened");
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("in a Space that keeps no chats from other tools, none are looked for", async () => {
  const s = await open({ personalOnly: true });
  await s.waitFor(".fcr");
  assert.equal(await s.count("[data-term] .fcr"), 0);
  assert.deepEqual(await asked(s, "asked"), []);
  await s.page.close();
});

test("a folder on the person's own computer has the box, and a chat started there names that folder", async () => {
  const s = await open();
  await s.page.locator(".fcdock textarea").fill("Fix the menu");
  await s.page.locator(".fcdock textarea").press("Enter");
  await s.page.waitForFunction(() => (window as unknown as { sent: unknown[] }).sent.length > 0);
  const sent = (await asked(s, "sent")) as [string, Record<string, unknown>][];
  assert.deepEqual([sent[0]![0], sent[0]![1]["folderId"], sent[0]![1]["text"]], ["files.place.startChat", "f_web", "Fix the menu"]);
  await s.page.close();
});

test("a folder on a computer offers no ChatGPT, and a folder on the server does", () => {
  const who = [{ id: "plain|anthropic|c", name: "Claude" }, { id: "plain|openai|g", name: "ChatGPT" }, { id: "mira", name: "Mira" }];
  assert.deepEqual(offered(who, true).map((w) => w.id), ["plain|anthropic|c", "mira"]);
  assert.equal(offered(who, false).length, 3);
});
