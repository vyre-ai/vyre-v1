// After a Space's owner pressed Start fresh, a member who is still signed in opens Vyre again and gets the first start by themselves: nothing is asked twice, and it ends with an agent of their own.
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";

process.env["VYRE_DEV_LICENSE"] = "1"; // a second person needs a licensed Space; a development build takes this
import { DatabaseSync } from "node:sqlite";
import { PASSWORD, open, picture, step, toKey } from "./support/welcome-walk.ts";
import type { Page } from "./support/welcome-walk.ts";
import { api, joinMember, MEMBER_PASSWORD } from "./support/crm-journey-kit.ts";

/** What the calls below answer, only the parts read here. */
interface Said { session: { token: string }; principal: { id: string }; space: string; started: boolean; agentId: string; agent: { name: string } }

/** One call to the server, failing with what it said. */
async function ok(s: never, cap: string, input: Record<string, unknown>, token?: string): Promise<Said> {
  const r = await api(s, cap, input, token);
  assert.equal(r.status, 200, cap + ": " + JSON.stringify(r.data));
  return r.data as Said;
}

/** Signs in at the app's own address, the way a person who has an account does. */
async function signIn(page: Page, app: string, user: string): Promise<void> {
  await page.goto(app);
  const inputs = page.locator("input:visible");
  await inputs.nth(1).waitFor();
  await inputs.nth(0).fill(user);
  await inputs.nth(1).fill(MEMBER_PASSWORD);
  await page.keyboard.press("Enter");
}

async function makeAgent(page: Page, name: string): Promise<void> {
  await page.fill(".lay.on .nm", name);
  await page.click(".lay.on .go");
  await step(page, "ai");
}

test("after Start fresh a signed-in member gets the first start again, finished or half way", async (t) => {
  const w = await open(t);
  if (!w) return;
  await w.page.goto(w.on);
  await toKey(w.page);
  await w.page.click(`.lay.on [data-a="kept"]`);
  await step(w.page, "face");
  const d = { ...w.space } as { url: string; token?: string };
  const s = { d, kind: "team" } as never;
  const app = new URL("/v2", w.page.url()).href;
  const token = (await ok(s, "identity.sign_in", { username: "ilian", password: PASSWORD, deviceName: "Ilian's computer", deviceClass: "desktop" })).session.token as string;
  d.token = token;
  await joinMember(s, "mina", "Mina Ode");
  await joinMember(s, "noor", "Noor Aziz");

  // mina finishes, noor leaves half way
  const mina = await w.other();
  await signIn(mina, app, "mina");
  await step(mina, "face");
  await makeAgent(mina, "Pip");
  await mina.click(`.lay.on [data-a="later"]`);
  await mina.waitForSelector(".v2-welcome", { state: "detached" });
  const noor = await w.other();
  await signIn(noor, app, "noor");
  await step(noor, "face");
  await makeAgent(noor, "Juno");

  // an installed server has its own backups folder; this one is told where
  await ok(s, "backup.config_set", { target: { kind: "local", path: path.join(w.space.dir, "backups") }, schedule: "0 3 * * *", enabled: true }, token);
  const space = (await ok(s, "agents.fresh_start.preview", {}, token)).space as string;
  const started = await ok(s, "agents.fresh_start.run", { space, confirm: true }, token);
  assert.equal(started.started, true);
  // the deleting goes on after the press; the owner does not see a member's private agent, so ask the job itself
  const done = (): number => {
    const db = new DatabaseSync(path.join(w.space.dir, "modules.db"), { readOnly: true });
    try { return Number((db.prepare("SELECT COUNT(*) AS n FROM agents_fresh_start WHERE doneAt IS NOT NULL").get() as { n: number }).n); }
    finally { db.close(); }
  };
  const until = Date.now() + 90_000;
  while (!done() && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
  assert.equal(done(), 1, "the deleting finished");

  for (const [page, who, user, name] of [[mina, "finished", "mina", "Pip"], [noor, "half-way", "noor", "Wren"]] as const) {
    await page.reload();
    // still signed in: no password is asked, the first thing is the face
    await step(page, "face").catch(async (e) => {
      await picture(page, "stuck-" + who);
      console.log("STUCK", who, await page.evaluate(() => location.pathname + " | step=" + document.querySelector(".v2-welcome")?.getAttribute("data-step") + " | " + document.body.innerText.slice(0, 700)));
      console.log("AGENTS", JSON.stringify(await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith("vyre.")).map(([k, v]) => k + "=" + String(v).slice(0, 80)))));
      throw e;
    });
    assert.equal(await page.locator('input[type="password"]:visible').count(), 0, who);
    await picture(page, `after-fresh-${who}-face`);
    assert.equal(await page.inputValue(".lay.on .nm"), "", `${who}: the old agent's name is not filled in`);
    await makeAgent(page, name);
    await page.click(`.lay.on [data-a="later"]`);
    await page.waitForSelector(".v2-welcome", { state: "detached" });
    await picture(page, `after-fresh-${who}-home`);
    const theirs = (await ok(s, "identity.sign_in", { username: user, password: MEMBER_PASSWORD, deviceName: "check", deviceClass: "desktop" })).session.token as string;
    const me = (await ok(s, "identity.whoami", {}, theirs)).principal.id as string;
    const agentId = (await ok(s, "agents.assistant_of", { personId: me }, theirs)).agentId as string;
    assert.ok(agentId, who + ": the new agent is their own");
    assert.equal((await ok(s, "agents.get", { agentId }, theirs)).agent.name, name);
    // the Home page asks for it inside its one combined read (modules/home/handlers/page.ts), so either answer means the app has been told
    const asked = page.waitForResponse((r) => /assistant_of|home\/page/.test(r.url()), { timeout: 30_000 });
    await page.reload();
    await asked;
    await page.waitForTimeout(1500);
    assert.equal(await page.locator(".v2-welcome").count(), 0, who + ": it is not asked a second time");
  }
  assert.deepEqual(w.broke, []);
});
