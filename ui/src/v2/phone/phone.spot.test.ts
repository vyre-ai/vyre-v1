// A search result on the phone opens the chat at the message it found: it reads back to it, shows it, marks the words for a moment.
import assert from "node:assert/strict";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { oldChatText } from "../../../../lib/old-chat.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] }).catch(() => null);
after(() => browser?.close());

test("picking a found chat shows the found message and marks its words, also one far back", { skip: browser ? false : "no Chromium on this machine" }, async () => {
  const out = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      import { createSampleProvider } from "../provider/sample.ts";
      import { sample } from "./sample.ts";
      const said = (id, t) => ({ k: "m", id, by: "agt_mira", at: "", t });
      const many = (p, n) => Array.from({ length: n }, (_, i) => said(p + i, "Line " + p + i + " of the plan, long enough to take its own row."));
      const data = createSampleProvider({ ...sample, "session.me": () => ({ id: "usr_me" }),
        "phone.find": () => ({ groups: [{ n: "Chats", items: [{ t: "Plan", r: "Chat", open: { kind: "chat", id: "th1", at: "far", find: "clinic logo" } }] }] }),
        "phone.older": () => ({ messages: [...many("a", 20), said("far", "The clinic wants a new logo by Friday."), ...many("b", 20)], before: null }),
        "phone.thread": () => ({ project: { id: "c", n: "Chat" }, thread: { id: "th1", n: "Plan", who: ["agt_mira"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: many("c", 30), older: 200 }) });
      window.__later = [];
      const s = mount(document.getElementById("host"), { view: "find", theme: "light", data, now: () => Date.now(), later: (ms, fn) => { if (ms === 4000) { window.__later.push(fn); return () => {}; } const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen: (o) => { if (o.kind === "chat") s.update({ view: "thread", id: "c:" + o.id }); } });`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    write: false,
    platform: "browser",
    target: "es2022",
  });
  const p = await browser!.newPage({ viewport: { width: 390, height: 700 } });
  p.setDefaultTimeout(5000);
  p.on("pageerror", (e) => console.log("PAGE", e.message));
  await p.setContent('<!doctype html><meta charset="utf-8"><style>#host{position:fixed;inset:0}.at{position:absolute;inset:0;overflow:auto}</style><div id="host"></div>');
  await p.addScriptTag({ content: out.outputFiles[0]!.text });
  await p.locator("input[data-in=find]").fill("clinic");
  await p.getByRole("button", { name: "PlanChat", exact: true }).click();
  await p.getByText("The clinic wants a new logo").waitFor();
  await p.waitForFunction("CSS.highlights.has('rm-spot')");
  const box = (await p.getByText("The clinic wants a new logo").boundingBox())!;
  assert.ok(box.y > 0 && box.y < 650, "on the screen: " + box.y);
  assert.deepEqual(await p.evaluate("Array.from(CSS.highlights.get('rm-spot')).map(String)"), ["clinic", "logo"]);
  await p.evaluate("window.__later.forEach((f) => f())");
  await p.waitForFunction("!CSS.highlights.has('rm-spot')");
  await p.getByText("The clinic wants a new logo").waitFor();
  await p.close();
});

test("on a phone a found word in the oldest part of a long old chat opens the full chat at that message", { skip: browser ? false : "no Chromium on this machine" }, async () => {
  const archive = Array.from({ length: 30 }, (_, i) => ({
    messageId: `im_${i}`,
    sourceMessageId: `src_${i}`,
    role: i % 2 === 0 ? "user" : "assistant",
    text: (i === 0 ? "Ancient secretword appears here. " : i === 20 ? "Modern secretword appears here. " : `Line ${i}: `) + "filler ".repeat(430) + `End ${i}.`,
    at: 1000 + i,
  }));
  const partial = oldChatText("isc_old", archive);
  const out = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      import { createSampleProvider } from "../provider/sample.ts";
      import { sample } from "./sample.ts";
      import { oldWords } from "../room/old-words.ts";
      const partial = ${JSON.stringify(partial)};
      const archive = ${JSON.stringify(archive)};
      const old = { k: "old", id: "m_old", by: "usr_me", t: partial, old: oldWords(partial) };
      const data = createSampleProvider({ ...sample, "session.me": () => ({ id: "usr_me" }),
        "phone.find": () => ({ groups: [{ n: "Chats", items: [{ t: "Plan", r: "Chat", open: { kind: "chat", id: "th1", at: "old:im_0", find: "secretword" } }] }] }),
        "phone.thread": () => ({ project: { id: "c", n: "Chat" }, thread: { id: "th1", n: "Plan", who: ["usr_me"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null, oldChat: "isc_old" }, messages: [old] }),
        "phone.old_full": () => ({ messages: archive }) });
      window.__later = [];
      const s = mount(document.getElementById("host"), { view: "find", theme: "light", data, now: () => Date.now(), later: (ms, fn) => { if (ms === 4000) { window.__later.push(fn); return () => {}; } const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen: (o) => { if (o.kind === "chat") s.update({ view: "thread", id: "c:" + o.id }); } });`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    write: false,
    platform: "browser",
    target: "es2022",
  });
  const p = await browser!.newPage({ viewport: { width: 390, height: 700 } });
  p.setDefaultTimeout(5000);
  p.on("pageerror", (e) => console.log("PAGE", e.message));
  await p.setContent('<!doctype html><meta charset="utf-8"><style>#host{position:fixed;inset:0}.at{position:absolute;inset:0;overflow:auto}</style><div id="host"></div>');
  await p.addScriptTag({ content: out.outputFiles[0]!.text });
  await p.locator("input[data-in=find]").fill("secret");
  await p.getByRole("button", { name: "PlanChat", exact: true }).click();
  await p.getByText("Ancient secretword appears here.").waitFor();
  await p.waitForFunction("CSS.highlights.has('rm-spot')");
  const box = (await p.getByText("Ancient secretword appears here.").boundingBox())!;
  assert.ok(box.y > 0 && box.y < 650, "on the screen: " + box.y);
  const seen = await p.evaluate(`(() => {
    const marks = Array.from(CSS.highlights.get("rm-spot") || []).map((r) => {
      const el = r.startContainer.parentElement;
      const turn = el && el.closest("[data-old-mk]");
      return { text: r.toString(), turn: turn ? turn.getAttribute("data-old-mk") : "" };
    });
    return { marks, markers: document.querySelectorAll(".ms-old [data-old-mk]").length };
  })()`);
  assert.deepEqual(seen.marks, [{ text: "secretword", turn: "im_0" }]);
  assert.equal(seen.markers, 30, "the whole old chat is open, one marker per message");
  await p.evaluate("window.__later.forEach((f) => f())");
  await p.waitForFunction("!CSS.highlights.has('rm-spot')");
  await p.close();
});

test("on a phone a found word later in a long old chat stays on that message after the chat is read again", { skip: browser ? false : "no Chromium on this machine" }, async () => {
  const archive = Array.from({ length: 30 }, (_, i) => ({
    messageId: `im_${i}`,
    sourceMessageId: `src_${i}`,
    role: i % 2 === 0 ? "user" : "assistant",
    text: (i === 0 ? "Ancient secretword appears here. " : i === 20 ? "Modern secretword appears here. " : `Line ${i}: `) + "filler ".repeat(430) + `End ${i}.`,
    at: 1000 + i,
  }));
  const partial = oldChatText("isc_old", archive);
  const out = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      import { createSampleProvider } from "../provider/sample.ts";
      import { sample } from "./sample.ts";
      import { oldWords } from "../room/old-words.ts";
      const partial = ${JSON.stringify(partial)};
      const archive = ${JSON.stringify(archive)};
      const old = { k: "old", id: "m_old", by: "usr_me", t: partial, old: oldWords(partial) };
      const data = createSampleProvider({ ...sample, "session.me": () => ({ id: "usr_me" }),
        "phone.find": () => ({ groups: [{ n: "Chats", items: [{ t: "Plan", r: "Chat", open: { kind: "chat", id: "th1", at: "old:im_20", find: "secretword" } }] }] }),
        "phone.thread": (_i, h) => { window.__invalidate = h.invalidate; return { project: { id: "c", n: "Chat" }, thread: { id: "th1", n: "Plan", who: ["usr_me"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null, oldChat: "isc_old" }, messages: [old] }; },
        "phone.old_full": () => ({ messages: archive }) });
      window.__later = [];
      const s = mount(document.getElementById("host"), { view: "find", theme: "light", data, now: () => Date.now(), later: (ms, fn) => { if (ms === 4000) { window.__later.push(fn); return () => {}; } const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen: (o) => { if (o.kind === "chat") s.update({ view: "thread", id: "c:" + o.id }); } });`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    write: false,
    platform: "browser",
    target: "es2022",
  });
  const p = await browser!.newPage({ viewport: { width: 390, height: 700 } });
  p.setDefaultTimeout(5000);
  p.on("pageerror", (e) => console.log("PAGE", e.message));
  await p.setContent('<!doctype html><meta charset="utf-8"><style>#host{position:fixed;inset:0}.at{position:absolute;inset:0;overflow:auto}</style><div id="host"></div>');
  await p.addScriptTag({ content: out.outputFiles[0]!.text });
  await p.locator("input[data-in=find]").fill("secret");
  await p.getByRole("button", { name: "PlanChat", exact: true }).click();
  await p.getByText("Modern secretword appears here.").waitFor();
  await p.waitForFunction("CSS.highlights.has('rm-spot')");
  await p.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
  const box = (await p.getByText("Modern secretword appears here.").boundingBox())!;
  assert.ok(box.y > 0 && box.y < 650, "on the screen: " + box.y);
  const seen = await p.evaluate(`(() => {
    const marks = Array.from(CSS.highlights.get("rm-spot") || []).map((r) => {
      const el = r.startContainer.parentElement;
      const turn = el && el.closest("[data-old-mk]");
      return { text: r.toString(), turn: turn ? turn.getAttribute("data-old-mk") : "" };
    });
    return { marks, markers: document.querySelectorAll(".ms-old [data-old-mk]").length };
  })()`);
  assert.deepEqual(seen.marks, [{ text: "secretword", turn: "im_20" }]);
  assert.equal(seen.markers, 30, "the whole old chat is open, one marker per message");
  await p.evaluate("window.__invalidate()");
  await p.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
  const again = (await p.getByText("Modern secretword appears here.").boundingBox())!;
  assert.ok(again.y > 0 && again.y < 650, "on the screen after reading again: " + again.y);
  await p.evaluate("window.__later.forEach((f) => f())");
  await p.waitForFunction("!CSS.highlights.has('rm-spot')");
  await p.close();
});

test("on a phone \"Show earlier messages\" brings the older ones in above, without moving what is on screen", { skip: browser ? false : "no Chromium on this machine" }, async () => {
  const out = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      import { createSampleProvider } from "../provider/sample.ts";
      import { sample } from "./sample.ts";
      const many = (p, n) => Array.from({ length: n }, (_, i) => ({ k: "m", id: p + i, by: "agt_mira", at: "", t: "Line " + p + i + " of the plan, long enough to take its own row." }));
      const data = createSampleProvider({ ...sample, "session.me": () => ({ id: "usr_me" }),
        "phone.older": ({ before }) => (before === 200 ? { messages: many("b", 20), before: 100 } : { messages: many("a", 20), before: null }),
        "phone.thread": () => ({ project: { id: "c", n: "Chat" }, thread: { id: "th1", n: "Plan", who: ["agt_mira"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: many("c", 30), older: 200 }) });
      mount(document.getElementById("host"), { view: "thread", id: "c:th1", theme: "light", data, now: () => Date.now(), later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen() {} });`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    write: false,
    platform: "browser",
    target: "es2022",
  });
  const p = await browser!.newPage({ viewport: { width: 390, height: 700 } });
  p.setDefaultTimeout(5000);
  await p.setContent('<!doctype html><meta charset="utf-8"><style>#host{position:fixed;inset:0}.at{position:absolute;inset:0;overflow:auto}</style><div id="host"></div>');
  await p.addScriptTag({ content: out.outputFiles[0]!.text });
  const more = p.getByRole("button", { name: "Show earlier messages" });
  await more.waitFor();
  await p.evaluate("document.querySelector('.at.thr').scrollTop = 0");
  const top = async (): Promise<number> => (await p.getByText("Line c0 of").boundingBox())!.y;
  const was = await top();
  await more.click();
  await p.getByText("Line b0 of").waitFor();
  assert.ok(Math.abs((await top()) - was) < 4, "stayed: " + was + " " + (await top()));
  await more.click();
  await p.getByText("Line a0 of").waitFor();
  assert.equal(await more.count(), 0);
  await p.close();
});
