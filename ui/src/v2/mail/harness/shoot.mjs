// A small harness for lane s9-mail: draws each surface from its sample provider in headless Chromium and writes one picture per view, light and dark.
// Run on the box from the repository root: node ui/src/v2/mail/harness/shoot.mjs <out dir> [surface]
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const out = process.argv[2] ?? "/tmp/s9-shots", only = process.argv[3];
mkdirSync(out, { recursive: true });

const SHOTS = {
  mail: [["mail", []], ["mail", ["open=1"]], ["mail", ["answered"]], ["mail", ["rules"]], ["texts", []], ["texts", ["heldtext"]], ["day", []], ["wait", []]],
  huddle: [["huddle", ["still"]], ["huddle", ["after"]], ["huddle", ["zoom"]], ["huddle", ["bringin"]], ["voices", []], ["ring", []], ["plan", []], ["transcript", ["rich"]], ["calls", []], ["phone", []]],
  app: [["gallery", []], ["gallery", ["gcard=site"]], ["build", []], ["build", ["built"]], ["site", []], ["site", ["review"]], ["site", ["failed"]], ["app", ["pipeline"]], ["app", ["card=lantern"]], ["app", ["leads"]], ["app", ["replies"]], ["app", ["numbers"]], ["app", ["deals"]], ["app", ["gate=tidewater"]], ["app", ["flow"]], ["app", ["edge=noreply-e2"]], ["app", ["calendar"]]],
};

const entry = (mod) => `
import { mount } from "/root/wt/s9-mail/ui/src/v2/${mod}/index.ts";
import { sampleData } from "/root/wt/s9-mail/ui/src/v2/${mod}/sample.ts";
window.__mount = (view, start, theme, id) => {
  const el = document.getElementById("host");
  const data = sampleData();
  ${mod === "huddle" ? 'if (start.includes("still")) data.kind({ mode: "huddle" }, true); if (start.includes("zoom")) data.kind({ mode: "zoom" }, true); if (view === "phone" && start.includes("oncall")) data.kind({ mode: "phone" }, true);' : ""}
  ${mod === "app" ? 'if (start.includes("failed")) data.fail();' : ""}
  return mount(el, { view, id, theme, start, data: { get: data.get, act: data.act, watch: data.watch }, onAction() {}, onOpen() {}, now: () => 1796000000000, later: () => {} });
};`;

const exe = (() => { const base = join(homedir(), ".cache/ms-playwright"); const d = readdirSync(base).find((x) => x.startsWith("chromium_headless_shell")); const sub = readdirSync(join(base, d)).find((x) => x.startsWith("chrome-headless-shell")); return join(base, d, sub, "chrome-headless-shell"); })();
const browser = await chromium.launch({ executablePath: exe });
const tokens = readFileSync("/root/wt/s9-mail/ui/src/v2/tokens.css", "utf8") + readFileSync("/root/wt/s9-mail/ui/src/v2/faces/faces.css", "utf8") + readFileSync("/root/wt/s9-mail/ui/src/v2/table/table.css", "utf8");

for (const mod of Object.keys(SHOTS)) {
  if (only && only !== mod) continue;
  const bundle = join(out, `${mod}.bundle.js`);
  await build({ stdin: { contents: entry(mod), resolveDir: "/root/wt/s9-mail", loader: "ts" }, bundle: true, outfile: bundle, format: "iife", platform: "browser", logLevel: "error" });
  const dir = `/root/wt/s9-mail/ui/src/v2/${mod}`;
  const css = readdirSync(dir).filter((f) => f.endsWith(".css")).map((f) => readFileSync(join(dir, f), "utf8").replace(/@import[^;]*;/g, "")).join("\n");
  const page = `<!doctype html><html><head><meta charset="utf-8"><style>${tokens}${css}html,body{margin:0;height:100%}#host{position:absolute;inset:0}</style></head><body><div id="host"></div><script>${readFileSync(bundle, "utf8")}</script></body></html>`;
  writeFileSync(join(out, `${mod}.html`), page);
  for (const theme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 } });
    for (const [view, start] of SHOTS[mod]) {
      const p = await ctx.newPage();
      const errors = [];
      p.on("pageerror", (e) => errors.push(String(e)));
      await p.goto("file://" + join(out, `${mod}.html`));
      await p.evaluate(([v, s, t]) => { document.getElementById("host").innerHTML = ""; window.__mount(v, s, t, ""); document.querySelector(".v2").dataset.theme = t; }, [view, start, theme]);
      await p.waitForTimeout(250);
      const name = `${mod}-${view}${start.length ? "-" + start.join("_").replace(/[^a-z0-9_=-]/gi, "") : ""}-${theme}.png`;
      await p.screenshot({ path: join(out, name) });
      console.log(errors.length ? "ERRORS " + name + " " + errors.join(" | ") : "ok " + name);
      await p.close();
    }
    await ctx.close();
  }
}
await browser.close();
