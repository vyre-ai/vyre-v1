// A server that refuses: the phone says so for every press, and never says a thing is done that was not.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";
import { maps } from "./live.ts";
import { NOT_DONE, watched } from "./watched.ts";
import type { SurfaceCtx } from "../surface.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
let own: Browser | null = null;
after(async () => void (await own?.close()));

const OWN = ["phone.askAside", "phone.reply", "phone.approve", "phone.decide", "phone.reject", "phone.rejectWork", "phone.retry", "phone.goalStart", "phone.goalExtend", "phone.goalClose", "phone.say", "phone.homeSay", "phone.mailSend", "phone.textSend", "phone.chatMain", "phone.chatStart"];

test("every action the phone has is said when refused, unless its own screen already says it", async () => {
  // every name a screen presses, mapped or not
  const pressed = fs.readdirSync(here).filter((x) => x.endsWith(".ts") && !x.includes(".test.")).flatMap((x) => [...fs.readFileSync(path.join(here, x), "utf8").matchAll(/\x27(phone\.[a-zA-Z]+)\x27/g)].map((m) => m[1]!));
  const names = [...new Set([...pressed, ...Object.keys(maps.act ?? {})])];
  const said: string[] = [];
  const ctx = { data: { act: async () => Promise.reject(new Error("no")) } } as unknown as SurfaceCtx;
  for (const name of names) {
    let now = "";
    await assert.rejects(watched(ctx, (why) => (now = why)).data.act(name, {}));
    await new Promise((r) => setImmediate(r));
    assert.equal(now, OWN.includes(name) ? "" : NOT_DONE, name);
    if (now) said.push(name);
  }
  for (const name of ["phone.signOut", "phone.setSetting", "phone.switchSpace", "phone.boardAdd", "phone.doorAct", "phone.mailLeave"]) assert.ok(said.includes(name), name);
});

type Mode = "refuse" | "held" | "ok";

async function mail(mode: Mode): Promise<Page> {
  const r = await build({
    stdin: { contents: `import { mount } from "./index.ts"; import { createSampleProvider } from "../provider/sample.ts"; import { sample } from "./sample.ts"; (globalThis as any).__X = { mount, createSampleProvider, sample };`, resolveDir: here, loader: "ts" },
    bundle: true, format: "iife", write: false, platform: "browser", target: "es2022",
  });
  const css = fs.readFileSync(path.join(here, "../tokens.css"), "utf8") + fs.readFileSync(path.join(here, "phone.css"), "utf8");
  own ??= await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  const p = await own.newPage({ viewport: { width: 390, height: 844 } });
  await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}${css}</style></head><body><div id="host" style="width:390px;height:844px"></div></body></html>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.evaluate(`(() => {
    const x = window.__X;
    const data = x.createSampleProvider(x.sample);
    const act = data.act.bind(data);
    data.act = (name, input) => {
      if (${JSON.stringify(mode)} === "refuse") return Promise.reject(Object.assign(new Error("no"), name === "phone.mailSend" ? { sentence: "The mail server said no." } : {}));
      if (${JSON.stringify(mode)} === "held" && name === "phone.mailSend") return Promise.resolve({ status: "held" });
      return act(name, input);
    };
    x.mount(document.getElementById("host"), { view: "mail", theme: "light", data, now: () => Date.now(), later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen() {} });
  })()`);
  await p.waitForSelector(".mh1");
  await p.locator(".mr2 .row2").first().click();
  return p;
}
const flat = async (p: Page, sel: string): Promise<string> => (await p.locator(sel).first().innerText()).replace(/\s+/g, " ").trim();

test("a send the server refuses says so, offers Try again, and is not counted as handled", async () => {
  const p = await mail("refuse");
  await p.locator(".mdraft .go").click();
  await p.waitForSelector(".mdraft [role=alert]");
  assert.match(await flat(p, ".mdraft"), /This did not send\. The mail server said no\. Try again Leave it$/);
  assert.equal(await p.locator(".mr2.done").count(), 0);
  assert.match(await flat(p, ".mh1"), /4 need you\./);
  await p.close();
});

test("a send held for approval says nothing was sent, with no Undo", async () => {
  const p = await mail("held");
  await p.locator(".mdraft .go").click();
  await p.waitForSelector(".mr2.done");
  assert.match(await flat(p, ".mr2.done"), /^Held for approval\. Nothing was sent to Dana Kim yet\.$/);
  await p.close();
});

test("any other refused press puts one line on the screen, and the next press takes it away", async () => {
  const p = await mail("refuse");
  await p.locator(".mdraft button", { hasText: "Leave it" }).click();
  await p.waitForSelector(".oops");
  assert.equal(await flat(p, ".oops"), NOT_DONE);
  await p.locator(".mr2 .row2").nth(1).click();
  assert.equal(await p.locator(".oops").count(), 0);
  await p.close();
});
