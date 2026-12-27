// "Open it for me here" on the phone: the line and a file's name open the file, the chat says it is on screen, and what an agent opens now opens by itself.
import assert from "node:assert/strict";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] }).catch(() => null);
after(() => browser?.close());

test("the phone's chat opens what was opened for you, by itself, by its line and by its name", { skip: browser ? false : "no Chromium on this machine" }, async () => {
  const out = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      import { createSampleProvider } from "../provider/sample.ts";
      import { sample } from "./sample.ts";
      const line = (id, file) => ({ k: "note", id, t: "Opened " + file, open: { kind: "file", id: "fil_" + file.slice(0, 5) + "0001", title: file }, for: "usr_me", ts: Date.now() });
      const msgs = [{ k: "m", id: "m1", by: "agt_mira", at: "", t: "Here is [[Plan.md|fil_abcdef123456]]." }, line("l1", "Older.md")];
      const data = createSampleProvider({ ...sample, "session.me": () => ({ id: "usr_me" }), "phone.thread": () => ({ project: { id: "c", n: "Chat" }, thread: { id: "th1", n: "Mira", who: ["agt_mira"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: [...msgs] }) });
      window.__opened = [];
      window.__viewing = [];
      window.__seen = [];
      const act = data.act.bind(data);
      data.act = (a, i) => { if (a === "room.viewing") window.__viewing.push(i.thread); if (a === "room.seen") window.__seen.push(i.thread); return act(a, i); };
      window.__agentOpens = () => { msgs.push(line("l2", "Leads.xlsx")); return act("zz.changed", {}); };
      mount(document.getElementById("host"), { view: "thread", id: "c:th1", theme: "light", data, now: () => Date.now(), later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen: (o) => window.__opened.push(o) });`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    write: false,
    platform: "browser",
    target: "es2022",
  });
  const p = await browser!.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(5000);
  await p.setContent('<!doctype html><meta charset="utf-8"><div id="host"></div>');
  await p.addScriptTag({ content: out.outputFiles[0]!.text });
  const seen = (): Promise<unknown> => p.evaluate("window.__opened");

  await p.getByRole("button", { name: "Opened Older.md" }).waitFor();
  assert.deepEqual(await seen(), [], "a line that was already there opens nothing by itself");
  assert.deepEqual(await p.evaluate("window.__viewing"), ["th1"]);
  assert.deepEqual(await p.evaluate("window.__seen"), ["th1"], "an open chat is read, so it stops counting as new");

  await p.getByRole("button", { name: "Opened Older.md" }).click();
  await p.getByRole("button", { name: "Plan.md" }).click();
  assert.deepEqual(await seen(), [
    { kind: "file", id: "fil_Older0001", title: "Older.md" },
    { kind: "file", id: "fil_abcdef123456", title: "Plan.md" },
  ]);

  await p.evaluate("window.__opened.length = 0; window.__agentOpens()");
  await p.getByRole("button", { name: "Opened Leads.xlsx" }).waitFor();
  assert.deepEqual(await seen(), [{ kind: "file", id: "fil_Leads0001", title: "Leads.xlsx" }]);
  assert.deepEqual(await p.evaluate("window.__seen"), ["th1", "th1"], "what arrives while it is open is read too");
  await p.close();
});
