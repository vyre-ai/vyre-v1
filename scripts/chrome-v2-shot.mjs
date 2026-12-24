// Loads apps/chrome/src/panel/v2.html with a stand-in for chrome.runtime that answers panel.call like the worker would, and shoots it at 400 and 480. node scripts/chrome-v2-shot.mjs [outdir]
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const out = process.argv[2] ?? "/tmp/chrome-v2-shots";
mkdirSync(out, { recursive: true });
const page0 = fileURLToPath(new URL("../apps/chrome/src/panel/v2.html", import.meta.url));
const NOW = Date.UTC(2026, 11, 17, 10, 0);
const goal = { goal: { id: "gol_1", title: "Book 10 demo calls", finish: { kind: "number", line: "Book 10 demo calls with clinic owners by 31 January", target: 10, unit: "calls booked" }, deadline: NOW + 40 * 864e5, owner: "usr_me", leadAgentId: "agt_mira", helpers: [{ kind: "agent", id: "agt_sage" }], budget: { spendMicros: 600e6 }, rhythm: { every: "day", at: "17:00" }, zone: "UTC", permissions: [], status: "active", progress: { value: 3, target: 10, readAt: NOW }, spentMicros: 212e6, createdAt: NOW - 12 * 864e5, threadId: "thr_1" }, tasks: [{ taskId: "tsk_1", title: "Write version 3", state: "doing", assigned: { kind: "agent", id: "agt_mira" }, blocked: false }], waiting: [{ taskId: "tsk_9", kind: "ask", title: "Send version 3 to 120 dental clinics?", assigned: { kind: "person", id: "usr_me" }, since: NOW - 3600e3 }], activity: [] };
const answers = { "goals.get": goal, "agents.list": { agents: [{ id: "agt_mira", name: "Mira" }, { id: "agt_sage", name: "Sage" }] }, "chat.messages.list": { messages: [{ messageId: "m1", author: { kind: "person", id: "usr_me" }, kind: "text", body: "Where are we with this campaign?", createdAt: NOW - 36e5 }, { messageId: "m2", author: { kind: "agent", id: "agt_mira" }, kind: "agent", body: "3 of 10 calls are booked. Version 3 is ready and needs your OK to send.", createdAt: NOW - 35e5 }] } };
const browser = await chromium.launch({ args: ["--allow-file-access-from-files"] });
for (const w of [400, 480])
  for (const dark of [false, true]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 760 }, colorScheme: dark ? "dark" : "light" });
    const p = await ctx.newPage();
    await p.addInitScript((a) => {
      globalThis.chrome = { runtime: { sendMessage: (m, cb) => Promise.resolve().then(() => cb(m.type === "panel.call" && a[m.cap] ? { data: a[m.cap] } : { error: { code: "no", message: "no" } })) } };
    }, answers);
    await p.goto(`file://${page0}?project=gol_1`);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${out}/extension-${w}-${dark ? "dark" : "light"}.png` });
    await ctx.close();
  }
await browser.close();
console.log("shots in", out);
