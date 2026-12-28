// The sign-in panel in a real browser over the real chat page; the agent browser is a stand-in that says where the page is and writes down what it was sent.
import test from "node:test";
import assert from "node:assert/strict";
import * as esbuild from "esbuild";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
const js = (await esbuild.build({ entryPoints: [new URL("./signin-panel.ts", import.meta.url).pathname], bundle: true, write: false, format: "iife", globalName: "Panel", loader: { ".css": "empty" }, logLevel: "error" })).outputFiles[0]!.text;

type Sent = { t: string; text?: string; name?: string; down?: boolean; seq: number };
type Stand = { sent: Sent[]; goto(to: string): void; Panel: { openSigninPanel(o: unknown): void } };
type On = { state(s: string): void; frame(f: unknown): void };
const start = async (url: string, site: string) => {
  const s = await openSurface("room", { id: "web" });
  await s.waitFor(".v-box");
  await s.page.evaluate(js.replace(/^(?:"use strict";\s*)?var Panel/, "window.Panel"));
  await s.page.evaluate(
    ({ url, site }) => {
      const w = window as unknown as Stand;
      w.sent = [];
      const data = {
        act: async () => {},
        stream: (_n: string, _i: unknown, on: On) => {
          w.goto = (to: string) => on.frame({ t: "page", url: to, back: false, forward: false });
          setTimeout(() => {
            on.state("open");
            w.goto(url);
          }, 20);
          return { send: (m: Sent) => (w.sent.push(m), on.frame({ t: "ack", seq: m.seq })), close: () => {} };
        },
      };
      w.Panel.openSigninPanel({ data, signin: { surface: "browser", agentId: "cy", site }, at: { thread: "t", block: "b" }, ended: () => {} });
    },
    { url, site },
  );
  await s.page.waitForSelector(".si-at b");
  await s.page.waitForFunction(() => document.activeElement?.className === "w-live");
  return s;
};
type S = Awaited<ReturnType<typeof start>>;
const sent = (s: S): Promise<string> => s.page.evaluate(() => (window as unknown as Stand).sent.map((m) => m.text ?? (m.down ? `<${m.name}>` : "")).join("")) as Promise<string>;

test("the panel names the page that is open, and warns when it is not the site the agent expects", async () => {
  const s = await start("https://accounts-google.stranger.example/login", "accounts.google.com");
  assert.equal(await s.page.innerText(".si-name"), "Browser");
  assert.match(await s.page.innerText(".si-at"), /accounts-google\.stranger\.example\s*\/login/);
  assert.match(await s.page.innerText(".si-warn"), /This is not accounts\.google\.com/);
  await s.page.evaluate(() => (window as unknown as Stand).goto("https://accounts.google.com/signin"));
  assert.match(await s.page.innerText(".si-at"), /accounts\.google\.com\s*\/signin/);
  assert.equal(await s.page.isVisible(".si-warn"), false);
  await s.close();
});

test("Tab goes to the page, so a name and a password can both be typed; Shift and Tab leads out", async () => {
  const s = await start("https://harbor.example/login", "Harbor");
  await s.page.keyboard.type("ann");
  await s.page.keyboard.press("Tab");
  await s.page.keyboard.type("pw");
  assert.equal(await sent(s), "ann<Tab>pw");
  await s.page.keyboard.press("Shift+Tab");
  assert.equal(await sent(s), "ann<Tab>pw");
  await s.close();
});

test("an @ made with Option or AltGr reaches the page", async () => {
  const s = await start("https://harbor.example/login", "Harbor");
  await s.page.evaluate(() => {
    for (const o of [{ altKey: true }, { altKey: true, ctrlKey: true }, { ctrlKey: true }]) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "@", bubbles: true, cancelable: true, ...o }));
  });
  assert.equal(await sent(s), "@@");
  await s.close();
});
