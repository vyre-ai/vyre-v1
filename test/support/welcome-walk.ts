// What the welcome walks share: a new, empty Space server, the real web app in front of it, and the steps up to the recovery key.
import fs from "node:fs";
import path from "node:path";
import { bootFreshSpace, claimOnEdge, edge } from "../../apps/app/tests/real-app-harness.test.ts";
import { browserOrSkip } from "./mail-browser.ts";

export const PASSWORD = "fixture welcome password123";
const SHOTS = process.env["VYRE_WELCOME_SHOTS"] ?? "shots-evidence/welcome";
export type Page = import("playwright-core").Page;

export async function open(t: import("node:test").TestContext, kind?: "personal") {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return null;
  }
  const space = await bootFreshSpace(kind, true);
  const web = await edge(env.dist, space.url);
  const browser = await env.chromium.launch({ executablePath: env.exe, args: ["--no-sandbox"] });
  t.after(async () => {
    await browser.close();
    await web.close();
    await space.stop();
    fs.rmSync(space.dir, { recursive: true, force: true });
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const broke: string[] = [];
  page.on("pageerror", (e) => broke.push(e.message));
  const link = claimOnEdge(space.claim!, web.origin).replace("/claim/", "/v2/claim/");
  /** A second device: nothing kept from the first. */
  const other = async (): Promise<Page> => {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" })).newPage();
    p.on("pageerror", (e) => broke.push(e.message));
    return p;
  };
  return { page, other, broke, space, link, on: link.replace("#", "?welcome=1#") };
}

export const step = (page: Page, name: string) => page.waitForSelector(`.v2-welcome[data-step="${name}"]`, { timeout: 60_000 });

export async function picture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(900); // the pages come in with a movement: the picture is of where they end
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

export async function toKey(page: Page): Promise<void> {
  await step(page, "door");
  await page.click('.lay.on [data-v="new"]');
  await step(page, "you");
  await page.fill('.lay.on [data-k="name"]', "Ilian Ibarra");
  await page.fill('.lay.on [data-k="pw"]', PASSWORD);
  await page.click('.lay.on [data-a="next"]');
  await step(page, "key");
  await page.waitForSelector('.lay.on [data-r="recovery"]');
}
