// The open folder has its chats and one box to start one there.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser } from "../harness/browser.ts";
import { maps } from "./live.ts";
import { boxNote, options, whereLine } from "./folder-chats.ts";

after(closeBrowser);

const open = async (folder: string) => {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", theme: "light", size: { width: 1440, height: 900 } });
  await s.waitFor(".fd .pk");
  await s.click(`.fo[data-name="${folder}"]`);
  await s.waitFor(".fchats textarea");
  return s;
};

test("an open folder shows its chats, and what is said in the box starts one there and opens it", async () => {
  const s = await open("Website");
  await s.waitFor(".fcr");
  // the one being worked on is a card above the others
  assert.equal(await s.page.locator(".fcsay").textContent(), "Mira is working on Tighten the home page copy.");
  assert.deepEqual(await s.page.locator(".fcc b").allTextContents(), ["Tighten the home page copy"]);
  assert.deepEqual(await s.page.locator(".fcr b").allTextContents(), ["Check the pricing table", "Why the contact form fails"]);
  await s.page.locator(".fchats textarea").fill("Fix the contact form");
  await s.page.locator(".fchats textarea").press("Enter");
  await s.page.waitForFunction(() => (document.querySelector(".fchats textarea") as HTMLTextAreaElement).value === "");
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("the start call names the folder, the agent, the words and one key", () => {
  const start = maps.act!["files.place.startChat"]!;
  assert.deepEqual(start.input!({ folderId: "f_web", to: "agt_a", text: "Hello", key: "k1" }), { kind: "chat", agentIds: ["agt_a"], folderId: "f_web", first: "Hello", idempotencyKey: "k1" });
});

test("plain Claude and ChatGPT are offered by model, no Assistant, and they name no agent", async () => {
  const answers: Record<string, unknown> = {
    "engine.accounts.list": { accounts: [{ ref: "a1", driver: "claude_code" }, { ref: "a2", driver: "codex", usable: false }] },
    "engine.models.list": { models: [{ model: "m-small", provider: "anthropic", title: "Small" }, { model: "m-main", provider: "anthropic", title: "Claude Main" }, { model: "m-no", provider: "anthropic", allowed: false }] },
  };
  const agents = { agents: [{ agentId: "agt_a", name: "Assistant", kind: "assistant" }, { agentId: "agt_m", name: "Mira", kind: "agent" }, { agentId: "agt_t", name: "Terminal", runtime: "outside" }] };
  const who = (await maps.get!["files.place.who"]!.out!(agents, {}, undefined, (async (cap: string) => answers[cap]) as never)) as { id: string; name: string; group: string }[];
  assert.deepEqual(who.map((w) => w.name), ["Claude · Small", "Claude Main", "Mira"]);
  assert.deepEqual(maps.act!["files.place.startChat"]!.input!({ folderId: "f", to: who[1]!.id, text: "Hi", key: "k" }), { kind: "chat", agentIds: [], provider: "anthropic", model: "m-main", folderId: "f", first: "Hi", idempotencyKey: "k" });
  // the one used last comes first, the rest stay in their groups
  assert.match(options(who, "agt_m"), /^<option value="agt_m">Mira<\/option><optgroup label="Claude">/);
  assert.match(options(who, ""), /^<optgroup label="Claude">.*<optgroup label="Agents"><option value="agt_m">/);
});

test("each chat says who is in it, when, and whether an agent is working there", async () => {
  const answers: Record<string, unknown> = {
    "agents.list": { agents: [{ agentId: "agt_m", name: "Mira" }] },
    "access.principals.list": { principals: [{ id: "usr_d", name: "Dana" }] },
    "engine.now": { working: [{ threadId: "t1" }] },
  };
  const out = (await maps.get!["files.place.chats"]!.out!({ threads: [{ threadId: "t1", title: "One", agents: [{ agentId: "agt_m" }], members: [{ kind: "agent", id: "agt_m" }, { kind: "person", id: "usr_d" }], createdAt: 5 }, { threadId: "t2", lastMessageAt: 9 }] }, {}, undefined, (async (cap: string) => answers[cap]) as never)) as { threads: Record<string, unknown>[] };
  assert.deepEqual(out.threads[0], { threadId: "t1", title: "One", preview: "", at: 5, with: [{ id: "agt_m", name: "Mira" }, { id: "usr_d", name: "Dana" }], working: true });
  assert.deepEqual([out.threads[1]!["at"], out.threads[1]!["working"]], [9, false]);
});

test("the page says where the folder is", async () => {
  const path = [{ id: "f_top", name: "Code" }, { id: "f_in", name: "site" }];
  assert.equal(whereLine([], path), "On the server");
  assert.equal(whereLine([{ folderId: "f_top", kind: "gdrive", provider: "Google Drive" }], path), "Google Drive");
  assert.equal(whereLine([{ folderId: "f_top", kind: "local", localPath: "/Users/dana/Code" }], path), "On your Mac · /Users/dana/Code/site");
  assert.equal(whereLine([{ folderId: "f_top", kind: "local" }], path), "On another computer");
  const s = await open("Website");
  await s.page.waitForFunction(() => document.querySelector("[data-where]")?.textContent === "On the server");
  await s.page.close();
});

test("a folder with chats opens on the work, and its files are one press away", async () => {
  const s = await open("Website");
  await s.waitFor(".fcall");
  const before = await s.page.locator(".fx [data-a=open]").count();
  await s.page.locator(".fcall").click();
  assert.equal(await s.page.locator(".fcall").textContent(), "Show less");
  assert.ok((await s.page.locator(".fx [data-a=open]").count()) >= before, "all the files are there");
  await s.page.close();
});

test("with nobody to talk to, the box says how to get somebody", () => {
  assert.equal(boxNote("", []), "Connect an AI account or make an agent to start a chat here.");
  assert.equal(boxNote("", null), "");
  assert.equal(boxNote("", [{ id: "agt_m", name: "Mira" }]), "");
  assert.equal(boxNote("That did not go. Try again.", []), "That did not go. Try again.");
});

test("asking for pictures from the work page shows all the files that way", async () => {
  const s = await open("Website");
  await s.waitFor(".fcall");
  await s.click("[data-a=grid]");
  await s.waitFor(".fc[data-name=\"Pricing page\"]");
  await s.page.close();
});
