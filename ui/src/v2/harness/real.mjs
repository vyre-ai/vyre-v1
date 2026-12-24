// The /v2 route in the real app: the production web export, a booted daemon on a fresh Space, the owner signed in, then /v2 or /v2/<mod> opened in a browser.
// Prints the first paint (navigation start to the surface's first element) and a picture. Needs the export: node scripts/app-export.mjs (about 2 minutes).
//   --preview <owner file>  use the running preview Space (http://127.0.0.1:8431) and sign in with the username and password in that file (never printed) instead of booting a fresh Space
//   --click <css> (repeat)  press these in order before the picture
//   node ui/src/v2/harness/real.mjs [--path /v2/shell] [--theme dark] [--size 1280x800] [--out file.png] [--dist apps/app/dist] [--runs 3]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureChromium } from "../../../../scripts/shots/ensure-deps.mjs";
import { bootFreshSpace, claimOnEdge, edge, ownerSession } from "../../../../apps/app/tests/real-app-harness.test.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const argv = process.argv.slice(2);
const val = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const dist = path.resolve(REPO, val("dist", "apps/app/dist"));
const route = val("path", "/v2/shell");
const theme = val("theme", "light");
const [w, h] = val("size", "1280x800").split("x").map(Number);
const runs = Number(val("runs", "1"));
const out = path.resolve(val("out", `real-${route.replace(/\W+/g, "-").replace(/^-|-$/g, "")}-${theme}.png`));
if (!fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`no web export at ${dist}; run node scripts/app-export.mjs first`);
  process.exit(2);
}

ensureChromium(REPO);
const previewFile = val("preview");
const PREVIEW = "http://127.0.0.1:8431";
const space = previewFile
  ? { url: PREVIEW, dir: "", stop: async () => undefined, claim: null }
  : await bootFreshSpace();
const web = await edge(dist, space.url);
const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ args: ["--no-sandbox"] });
let failed = false;
try {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: 1,
    colorScheme: theme === "dark" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  // the owner claims the fresh Space the way a person does; that gives the session the Space knows
  let session = null;
  if (space.claim) {
    const cp = await ctx.newPage();
    await cp.goto(claimOnEdge(space.claim, web.origin), { waitUntil: "load", timeout: 60000 });
    await cp.getByTestId("claim-name").fill("Olivia Owner");
    await cp.getByTestId("claim-username").fill("olivia");
    await cp.getByTestId("claim-password").fill("correct horse battery 9");
    await cp.getByTestId("claim-confirm").fill("correct horse battery 9");
    await cp.getByTestId("claim-next").click();
    await cp.getByTestId("claim-create").click();
    await cp.getByTestId("shell").or(cp.getByTestId("mobile-shell")).first().waitFor({ timeout: 30000 });
    session = await cp.evaluate(() => localStorage.getItem("vyre.session.v1"));
    await cp.close();
  }
  if (previewFile) {
    const txt = fs.readFileSync(previewFile, "utf8");
    const field = (k) => new RegExp(`^${k}: (.*)$`, "m").exec(txt)?.[1] ?? "";
    const login = await ctx.newPage();
    await login.goto(`${web.origin}/home?skin=paper`, { waitUntil: "load", timeout: 60000 });
    await login.getByRole("textbox").nth(0).fill(field("Username"));
    await login.locator("input[type=password]").first().fill(field("Password"));
    await login.getByText("Sign in", { exact: true }).last().click();
    await login.getByTestId("shell").waitFor({ timeout: 60000 });
    session = await login.evaluate(() => localStorage.getItem("vyre.session.v1"));
    await login.close();
  }
  const seed = await ctx.newPage();
  await seed.goto(`${web.origin}/home?skin=${theme === "dark" ? "graphite" : "paper"}`, {
    waitUntil: "load",
    timeout: 60000,
  });
  await seed.evaluate(
    (v) => localStorage.setItem("vyre.session.v1", v),
    session ?? JSON.stringify(ownerSession(space, web.origin)),
  );
  await seed.close();
  const firsts = [];
  for (let i = 0; i < runs; i++) {
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const t0 = process.hrtime.bigint();
    await page.goto(`${web.origin}${route}`, { waitUntil: "commit", timeout: 60000 });
    await page
      .waitForSelector("[data-testid='v2-surface'] > div > *, .v2 h1", { timeout: 30000 })
      .catch(() => (failed = true));
    const ms = Number((process.hrtime.bigint() - t0) / 1000000n);
    // the app's opening screen: the time until it has gone is what a person waits before seeing the surface
    const lifted = await page
      .waitForSelector("[data-testid='first-frame']", { state: "detached", timeout: 20000 })
      .then(
        () => Number((process.hrtime.bigint() - t0) / 1000000n),
        () => -1,
      );
    const paint = await page.evaluate(() =>
      performance
        .getEntriesByType("paint")
        .map((p) => `${p.name} ${Math.round(p.startTime)} ms`)
        .join(", "),
    );
    firsts.push(ms);
    console.log(
      `run ${i + 1}: first element ${ms} ms, opening screen gone ${lifted < 0 ? "NEVER" : lifted + " ms"} (${paint})${errors.length ? `; errors: ${errors.slice(0, 3).join(" | ")}` : ""}`,
    );
    if (errors.length) failed = true;
    if (i === runs - 1) {
      await page.waitForTimeout(Number(val("settle", "300")));
      for (const [j, css] of argv.entries())
        if (argv[j - 1] === "--click") {
          await page.locator(css).first().click({ timeout: 10000 });
          await page.waitForTimeout(600);
        }
      console.log(`address ${new URL(page.url()).pathname}${errors.length ? `; errors: ${errors.slice(0, 3).join(" | ")}` : ""}`);
      await page.screenshot({ path: out });
      console.log(`${failed ? "FAILED" : "ok"} ${out}`);
    }
    await page.close();
  }
  firsts.sort((a, b) => a - b);
  console.log(`first element median ${firsts[Math.floor(firsts.length / 2)]} ms over ${runs} runs`);
} finally {
  await browser.close();
  web.close();
  await space.stop();
  if (space.dir) fs.rmSync(space.dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
