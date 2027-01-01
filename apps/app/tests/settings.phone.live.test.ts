// Every line of the 2.0 Settings that leads to another page, pressed at phone width on a real Vyre, as owner, admin and member. A person's own lines open their own page; an owner's
// Console lines are a sentence, since the Console does not open on a phone. A person's own settings are parts of 2.0 Settings now: each opens and says something.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bootFreshSpace, claimOnEdge, edge, ownAgent } from "./real-app-harness.test.ts";

/** The page each line promises. */
const OWN: Readonly<Record<string, string>> = {
  profile: "profile",
  appearance: "appearance",
  notifications: "notifications",
  signin: "signin",
  "ai-tools": "outside",
};
const PERSONAL = ["appearance", "notifications", "profile", "security"];
const PASSWORD = "correct horse battery 9";
const PHONE = { viewport: { width: 420, height: 900 }, reducedMotion: "reduce" } as const;

test("phone: no line in Settings leads nowhere", { timeout: 300_000 }, async (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) {
    t.skip("VYRE_APP_DIST required: the walk needs the web export");
    return;
  }
  const { chromium } = await import("playwright-core");
  const exe = process.env["CHROME_BIN"] || chromium.executablePath();
  assert.ok(fs.existsSync(exe));
  const space = await bootFreshSpace(),
    web = await edge(path.resolve(dist), space.url),
    browser = await chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
  const shots = process.env["VYRE_PHONE_SHOTS"];
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const faults: string[] = [];
  const open = async () => {
    const page = await (await browser.newContext(PHONE)).newPage();
    page.setDefaultTimeout(15_000);
    page.on("pageerror", (e) => faults.push(`page error: ${e.message}`));
    return page;
  };
  type Page = Awaited<ReturnType<typeof open>>;

  const walk = async (who: string, page: Page): Promise<{ said: string; personal: Record<string, string> }> => {
    const home = async () => {
      await page.goto(`${web.origin}/v2/w/settings`);
      await page.locator("[data-a=part]").first().waitFor({ timeout: 40_000 });
    };
    await home();
    await page.waitForTimeout(1000);
    if (await page.locator('a[href^="/console"]').count()) faults.push(`${who}: Settings links to the Console, which does not open on a phone`);
    if (who === "member") assert.doesNotMatch(await page.locator("body").innerText(), /Keys for everyone/, "a member is not offered the Console");
    const parts = [...new Set(await page.locator("[data-a=part]").evaluateAll((all) => all.map((x) => (x as { dataset: Record<string, string> }).dataset["part"]!)))];
    let said = "";
    const personal: Record<string, string> = {};
    for (const part of parts) {
      const show = async () => {
        await home();
        await page.locator(`[data-part="${part}"]`).first().click();
        const panel = page.locator(`[data-panel="${part}"]`);
        await panel.waitFor();
        return panel;
      };
      const panel = await show();
      // the lines arrive with the company's own data
      await page.waitForTimeout(600);
      const words = await panel.innerText();
      said += `${words}\n`;
      if (PERSONAL.includes(part)) personal[part] = words;
      if (shots) await page.screenshot({ path: `${shots}/${who}-${part}.png` });
      const ids = await panel.locator("[data-a=older]").evaluateAll((all) => all.map((x) => (x as { dataset: Record<string, string> }).dataset["id"]!));
      for (const id of ids) {
        await show();
        await page.locator(`[data-a=older][data-id="${id}"]`).click();
        await page.getByTestId("back-to-vyre").waitFor({ timeout: 40_000 });
        const want = OWN[id];
        const landed = want ? await page.getByTestId(`page-${want}`).first().waitFor().then(() => true, () => false) : false;
        const text = await page.locator("body").innerText();
        const button = await page.getByTestId("back-to-vyre").boundingBox(),
          tabs = (await page.getByTestId("mobile-tabs").count()) ? await page.getByTestId("mobile-tabs").first().boundingBox() : null;
        if (button && tabs && button.y < tabs.y + tabs.height && button.y + button.height > tabs.y) faults.push(`${who}: "${id}": the way back covers the bottom tabs`);
        if (button && button.y + button.height > page.viewportSize()!.height) faults.push(`${who}: "${id}": the way back is off the screen`);
        if (shots) await page.screenshot({ path: `${shots}/${who}-to-${id}.png` });
        if (/The Console opens on a computer/.test(text)) faults.push(`${who}: "${id}" opens a page that only says the Console opens on a computer`);
        else if (!landed) faults.push(`${who}: "${id}" does not open ${want ?? "a page this walk knows"}`);
        // the way back reopens the part it was pressed in, inside the normal window
        await page.getByTestId("back-to-vyre").click();
        const back = await page.locator(`[data-panel="${part}"]`).waitFor({ timeout: 40_000 }).then(() => true, () => false);
        if (!back) faults.push(`${who}: "${id}": the way back does not reopen "${part}"`);
      }
    }
    return { said, personal };
  };

  try {
    const owner = await open();
    // a new company's link opens the first start, which has its own walk; this one claims on the plain 2.0 form
    await owner.goto(claimOnEdge(space.claim!, web.origin).replace("/claim/", "/v2/claim/").replace("#", "?welcome=0#"), { timeout: 60_000 });
    for (const [k, value] of [["cname", "Olivia Owner"], ["cuser", "olivia"], ["cpw", PASSWORD], ["cpw2", PASSWORD]] as const) await owner.locator(`[data-k=${k}]`).fill(value);
    await owner.locator("[data-a=cgo]").click();
    await owner.locator("[data-a=csaved]").click();
    await owner.locator("[data-a=csaved]").waitFor({ state: "detached" });

    const callAs = (page: Page, cap: string, input: unknown) =>
      page.evaluate(
        async ([cap, input]) => {
          const s = JSON.parse((globalThis as unknown as { localStorage: { getItem(k: string): string } }).localStorage.getItem("vyre.session.v1"));
          const token = s.token ?? (Object.values(s.sessions ?? {})[0] as { token: string }).token;
          const r = await fetch(`/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(input) });
          const body = await r.json();
          if (!r.ok) throw new Error(`${cap}: ${r.status} ${JSON.stringify(body).slice(0, 300)}`);
          return body.data;
        },
        [cap, input] as [string, unknown],
      );
    const call = (cap: string, input: unknown) => callAs(owner, cap, input);
    const join = async (role: string, username: string, name: string) => {
      const { roles } = await call("access.roles.list", {});
      const invite = await call("members.invites.create", { role: roles.find((r: { name: string }) => r.name === role).id, idempotencyKey: `walk-${username}` });
      const link = new URL(invite.link);
      const page = await open();
      await page.goto(`${web.origin}/v2`);
      // the name and password fields, behind a button when there is more than one way in
      const password = page.locator("input[type=password]"), button = page.getByText("Sign in with a password");
      await password.or(button).first().waitFor();
      const status = await page.evaluate(
        async ([code, password, username, name]) => {
          const r = await fetch("/v1/members/accept", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ code, username, displayName: name, password, deviceName: `${name} phone`, deviceClass: "phone", keys: { personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk", publicKey: "cHVibGljLWtleQ==", privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk", spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }] } }),
          });
          return r.status;
        },
        [decodeURIComponent(link.pathname.split("/").pop()!), PASSWORD, username, name] as [string, string, string, string],
      );
      assert.equal(status, 200, `${role} could not join`);
      await page.goto(`${web.origin}/v2`);
      await password.or(button).first().waitFor();
      if (await button.count()) await button.first().click();
      await page.locator("input").first().fill(username);
      await page.locator("input[type=password]").first().fill(PASSWORD);
      await page.keyboard.press("Enter");
      await page.locator("input[type=password]").first().waitFor({ state: "detached", timeout: 60_000 });
      // signed in once the browser keeps the session, which can be a moment after the form is gone
      await page.waitForFunction(() => (globalThis as unknown as { localStorage: { getItem(k: string): string | null } }).localStorage.getItem("vyre.session.v1") !== null);
      return page;
    };
    const admin = await join("Admin", "adam", "Adam Admin");
    const member = await join("Member", "maya", "Maya Lin");

    // each in a browser of their own, so the three walk side by side
    const walks = ([["owner", owner], ["admin", admin], ["member", member]] as const).map(async ([who, page]) => {
      // without an agent of their own a person gets the first page instead of Settings
      await ownAgent((cap, input) => callAs(page, cap, input), `Agent of ${who}`);
      // the first page was open already and may have kept its place: this person is done with it, so it is left and its place forgotten
      await page.goto(`${web.origin}/healthz`);
      await page.evaluate(() => {
        const kept = (globalThis as unknown as { localStorage: Record<string, unknown> & { removeItem(k: string): void } }).localStorage;
        for (const k of Object.keys(kept)) if (k.startsWith("vyre.welcome.member.")) kept.removeItem(k);
      });
      const { said, personal } = await walk(who, page);
      assert.deepEqual(Object.keys(personal).sort(), PERSONAL, `${who}: the personal parts`);
      for (const [part, words] of Object.entries(personal)) assert.ok(words.trim().length > 40 && !/could not|couldn.t|not loaded/i.test(words), `${who}: "${part}" says ${JSON.stringify(words.slice(0, 200))}`);
      if (who === "member") assert.doesNotMatch(said, /on a computer\./, "a member is offered nothing to change elsewhere");
      else assert.match(said, /Change this on a computer\./, `${who} is told where to do it`);
    });
    await Promise.all(walks);
    assert.deepEqual(faults, []);
  } finally {
    await browser.close();
    web.close();
    await space.stop();
  }
});
