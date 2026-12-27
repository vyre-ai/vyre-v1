// The same on a real screen, computer and phone: taken out while looking, the words leave, one sentence stands there, and there is no box and no Stop.
// @reads /ui/src/v2/room/room.css
// @reads /ui/src/v2/phone/phone.css
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";
import { SHUT } from "../provider/shut.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
let own: Browser | null = null;
after(async () => void (await own?.close()));

const page = (surface: "room" | "phone"): string => `
import { mount } from "../${surface}/index.ts";
import { maps } from "../${surface}/live.ts";
import { createLiveProvider } from "../provider/index.ts";
import { createTestClock } from "../clock.ts";
const NOW = 1797498000000;
const MESSAGE = { messageId: "m1", threadSeq: 1, author: { kind: "person", id: "usr_me" }, kind: "text", body: "What is the code?", blocks: [], createdAt: NOW, depth: 0, attachments: [], reactions: [], pinned: false };
const THREAD = { threadId: "th_c", kind: "chat", title: "Office", agents: [], members: [], createdAt: NOW };
let refusal = "";
const heard = new Set();
const client = {
  changes: { every: true, subscribe: (f) => (heard.add(f), () => heard.delete(f)) },
  session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Ben" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
  call: (cap) => {
    if (refusal) return Promise.reject(Object.assign(new Error("no"), { code: refusal }));
    if (cap === "chat.messages.list") return Promise.resolve({ messages: [MESSAGE], hasMore: false });
    if (cap === "threads.get") return Promise.resolve({ thread: THREAD });
    if (cap === "threads.list") return Promise.resolve({ threads: [THREAD] });
    if (cap === "engine.live_turns") return Promise.resolve({ turns: [{ agentId: "agt_a" }] });
    if (cap === "sites.chat_viewing") return Promise.resolve({});
    return Promise.reject(new Error("no"));
  },
};
const clock = createTestClock(NOW);
mount(document.getElementById("host"), { view: "${surface === "room" ? "room" : "thread"}", id: "${surface === "room" ? "c:th_c" : "calls:th_c"}", theme: document.documentElement.dataset.theme, data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction() {}, onOpen() {} });
window.__shut = () => { refusal = "permission.not_found"; for (const f of [...heard]) f(); };
`;

for (const [surface, width, height, css] of [
  ["room", 1440, 900, ["../tokens.css", "room.css", "../fresh.css"]],
  ["phone", 390, 844, ["../tokens.css", "../phone/phone.css"]],
] as const)
  for (const theme of ["light", "dark"] as const)
    test(`${surface}, ${theme}: taken out while looking, the chat closes`, async () => {
      const r = await build({ stdin: { contents: page(surface), resolveDir: here, loader: "js" }, bundle: true, format: "iife", write: false, platform: "browser", target: "es2022" });
      own ??= await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
      const p = await own.newPage({ viewport: { width, height } });
      p.setDefaultTimeout(5000);
      const styles = css.map((f) => fs.readFileSync(path.join(here, f), "utf8")).join("\n");
      await p.setContent(`<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><style>html,body{margin:0;background:var(--bg)}${styles}</style></head><body><div id="host" class="v2 v2-${surface}" data-theme="${theme}" style="width:${width}px;height:${height}px;display:flex;flex-direction:column"></div></body></html>`);
      await p.addScriptTag({ content: r.outputFiles[0]!.text });
      await p.getByText("What is the code?").waitFor();
      await p.evaluate("window.__shut()");
      await p.getByText(SHUT).waitFor();
      assert.equal(await p.getByText("What is the code?").count(), 0);
      assert.equal(await p.locator("textarea").count(), 0, "no box to write in");
      assert.equal(await p.locator("[data-act=stop], [data-a=stop]").count(), 0, "no Stop");
      await p.close();
    });
