#!/usr/bin/env node
// Lane look: boot a fresh Space, claim it, shoot sign-in, onboarding and the places in light/dark/phone. node scripts/shots/r49-look.mjs --dist apps/app/dist --out /root/wt/r49-look-shots/x [--only a,b]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "./lib.mjs";
import { bootFreshSpace, claimOnEdge, edge } from "../../apps/app/tests/real-app-harness.test.ts";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = parseArgs(process.argv.slice(2));
const dist = path.resolve(REPO, args.dist || "apps/app/dist");
const out = path.resolve(args.out || "/root/wt/r49-look-shots/run");
const only = args.only ? args.only.split(",") : null;
const SK = [
  ["light", "light"],
  ["dark", "dark"],
];
const VP = { desk: { width: 1400, height: 900 }, phone: { width: 390, height: 844 } };
fs.mkdirSync(out, { recursive: true });
const space = await bootFreshSpace();
const web = await edge(dist, space.url);
const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const want = (n) => !only || only.includes(n);
const BAD = /rivera|clio\b|paralegal|law firm|attorney|lawyer|probate|\bmatters?\b|retainer/i;
const shoot = async (page, name, full) => {
  await page.waitForTimeout(Number(process.env.WAIT || 900));
  const txt = await page
    .locator("body")
    .innerText()
    .catch(() => "");
  const hit = txt.match(BAD);
  if (hit) console.log("INDUSTRY WORD", name, hit[0]);
  await page.waitForTimeout(Number(process.env.WAIT || 900));
  await page.screenshot({ path: path.join(out, name + ".png"), fullPage: !!full });
  console.log("shot", name);
};
const mk = async (mode, vp) => {
  const ctx = await browser.newContext({ viewport: VP[vp], colorScheme: mode, reducedMotion: "reduce" });
  return ctx;
};
try {
  if (want("signin"))
    for (const [m] of SK)
      for (const vp of Object.keys(VP)) {
        const ctx = await mk(m, vp);
        const page = await ctx.newPage();
        await page.goto(`${web.origin}/chat?skin=${m === "dark" ? "graphite" : "paper"}`, { waitUntil: "load" });
        await shoot(page, `signin-0-first-${m}-${vp}`);
        await page
          .getByTestId("si-user")
          .waitFor({ timeout: 8000 })
          .catch(() => {});
        await shoot(page, `signin-1-form-${m}-${vp}`);
        await ctx.close();
      }
  // claim once
  const c0 = await browser.newContext({ viewport: VP.desk });
  const p0 = await c0.newPage();
  await p0.goto(claimOnEdge(space.claim, web.origin), { waitUntil: "load" });
  await p0.getByTestId("claim-name").fill("Olivia Owner");
  await p0.getByTestId("claim-username").fill("olivia");
  await p0.getByTestId("claim-password").fill("correct horse battery 9");
  await p0.getByTestId("claim-confirm").fill("correct horse battery 9");
  await p0.getByTestId("claim-next").click();
  await p0.getByTestId("claim-create").click();
  await p0.getByTestId("shell").waitFor({ timeout: 30000 });
  const session = await p0.evaluate(() => localStorage.getItem("vyre.session.v1"));
  await c0.close();
  const routes = (
    args.routes || "home,chat,records,files,vault,settings,console,projects,automations,sites,mail"
  ).split(",");
  for (const [m] of SK)
    for (const vp of Object.keys(VP)) {
      const ctx = await mk(m, vp);
      const seed = await ctx.newPage();
      await seed.goto(`${web.origin}/home`, { waitUntil: "load" });
      await seed.evaluate((v) => localStorage.setItem("vyre.session.v1", v), session);
      await seed.close();
      const skin = m === "dark" ? "graphite" : "paper";
      if (want("onboarding")) {
        const page = await ctx.newPage();
        await page.goto(`${web.origin}/home?skin=${skin}`, { waitUntil: "load" });
        await page
          .getByTestId("onboarding")
          .waitFor({ timeout: 15000 })
          .catch(() => console.log("no onboarding"));
        await shoot(page, `onboarding-${m}-${vp}`, true);
        await page.close();
      }
      if (want("consolewalk")) {
        const page = await ctx.newPage();
        await page.goto(`${web.origin}/console?skin=${skin}`, { waitUntil: "load" });
        await page
          .getByTestId("console")
          .waitFor({ timeout: 30000 })
          .catch(() => {});
        const ob = page.getByTestId("onboarding-close").or(page.getByTestId("onboarding-x")).first();
        if (await ob.isVisible().catch(() => false)) await ob.click().catch(() => {});
        const steps = (args.cw || "People,Roles;Agents;AI;Data;Messaging;Apps;Computers;Security;Space").split(";");
        for (const st of steps) {
          for (const label of st.split(",")) {
            await page
              .getByTestId("console-nav")
              .getByText(label, { exact: true })
              .first()
              .click({ timeout: 4000 })
              .catch(async () => {
                await page
                  .getByText(label, { exact: true })
                  .first()
                  .click({ timeout: 4000 })
                  .catch(() => console.log("no click", label));
              });
            await page.waitForTimeout(600);
          }
          await shoot(page, `console-${st.replace(/[^A-Za-z]/g, "_")}-${m}-${vp}`);
        }
        await page.close();
      }
      if (want("agent")) {
        const page = await ctx.newPage();
        await page.goto(`${web.origin}/chat?skin=${skin}`, { waitUntil: "load" });
        await page
          .getByTestId("shell")
          .or(page.getByTestId("mobile-shell"))
          .first()
          .waitFor({ timeout: 30000 })
          .catch(() => {});
        await page
          .getByText(/Assistant$/)
          .first()
          .click({ timeout: 5000 })
          .catch(() => console.log("no assistant row"));
        await page.waitForTimeout(800);
        await shoot(page, `agent-${m}-${vp}`);
        await page.close();
      }
      if (want("signin-typed") && m === "light" && vp === "desk") {
        const c2 = await browser.newContext({ viewport: VP.desk });
        const pg = await c2.newPage();
        await pg.goto(`${web.origin}/chat`, { waitUntil: "load" });
        await pg
          .getByTestId("si-user")
          .waitFor({ timeout: 8000 })
          .catch(() => {});
        await pg
          .getByTestId("si-user")
          .fill("olivia")
          .catch(() => {});
        await pg
          .getByTestId("si-password")
          .fill("x")
          .catch(() => {});
        await shoot(pg, "signin-2-ready-light-desk");
        await c2.close();
      }
      for (const r of routes) {
        if (!want(r)) continue;
        const page = await ctx.newPage();
        const errs = [];
        page.on("pageerror", (e) => errs.push(e.message));
        await page.goto(`${web.origin}/${r}?skin=${skin}`, { waitUntil: "load" });
        await page
          .getByTestId("shell")
          .or(page.getByTestId("mobile-shell"))
          .first()
          .waitFor({ timeout: 30000 })
          .catch(() => {});
        const ob = page.getByTestId("onboarding-close").or(page.getByTestId("onboarding-x")).first();
        if (await ob.isVisible().catch(() => false)) await ob.click().catch(() => {});
        await shoot(page, `${r}-${m}-${vp}`, true);
        if (errs.length) console.log("pageerror", r, errs.join(" | "));
        await page.close();
      }
      await ctx.close();
    }
} finally {
  await browser.close();
  web.close();
  await space.stop();
  fs.rmSync(space.dir, { recursive: true, force: true });
}
