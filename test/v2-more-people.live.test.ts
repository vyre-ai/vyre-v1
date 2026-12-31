// "More" for a member and a guest, and on a phone, on a real company in a real browser. Needs VYRE_APP_DIST; without it the test says so and skips.
import test from "node:test";
import assert from "node:assert/strict";
import { session } from "../apps/app/tests/viewers-harness.test.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const KEYS = { personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk", publicKey: "cHVibGljLWtleQ==", privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk", spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }] };
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test("a member sees only what they may do, a phone has More and Back, a guest is shown only what was shared", { timeout: 110_000 }, async (t) => {
  const s = await session(t);
  if (!s) return;
  try {
    const origin = s.web.origin;
    const roles = (await s.call("access.roles.list", {})).roles as { id: string; name: string }[];
    const stored = await s.page.evaluate(() => JSON.parse(localStorage.getItem("vyre.session.v1")!));
    const join = async (role: string, username: string, viewport: { width: number; height: number }) => {
      const inv = await s.call("members.invites.create", { role: roles.find((r) => r.name === role)!.id, email: `${username}@firm.test`, idempotencyKey: `inv-${username}` });
      const code = decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!);
      const r = await s.ctx.request.post(`${origin}/v1/members/accept`, { data: { code, username, displayName: `${username} ${role}`, password: "fixture password 123", deviceName: "device", deviceClass: "desktop", keys: KEYS } });
      assert.equal(r.status(), 200, await r.text());
      const got = (await r.json()).data as { personId: string; token: string };
      const mine = structuredClone(stored);
      Object.assign(mine.sessions[origin], { token: got.token, personId: got.personId, username, displayName: `${username} ${role}` });
      const ctx = await s.ctx.browser()!.newContext({ viewport });
      await ctx.addInitScript(([v]) => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("vyre.session.v1", v!); sessionStorage.setItem("seeded", "1"); } }, [JSON.stringify(mine)]);
      return ctx.newPage();
    };
    const lines = async (page: typeof s.page, button: string): Promise<string[]> => {
      await page.locator(button).first().click({ timeout: 15_000 });
      return page.locator("[role=menu] [role=menuitem]").allInnerTexts();
    };
    // somebody who just joined is met by the first start: they name their agent and leave the AI for later
    const firstStart = async (page: typeof s.page) => {
      await page.goto(`${origin}/v2`);
      await page.locator(".lay.on .nm").fill("Pip", { timeout: 30_000 });
      await page.locator(".lay.on .go").click();
      await page.locator(".lay.on [data-a=later]").click({ timeout: 30_000 });
      await page.locator(".lay.on").waitFor({ state: "detached", timeout: 30_000 });
    };

    const member = await join("Member", "maya", DESKTOP);
    await firstStart(member);
    await member.goto(`${origin}/v2/w/data`);
    assert.deepEqual(await lines(member, "[data-act=more]"), ["Start a project"], "no delete, export or column lines for a member");

    // the same member on a phone: the phone's own Mail screen, reached by a press, and a computer screen shown full window
    await member.setViewportSize(PHONE);
    // by address
    await member.goto(`${origin}/v2/w/mail`); // nothing on the phone's Home leads to Mail yet
    const mail = await lines(member, ".x7-pmb");
    assert.deepEqual(mail, ["Write a new mail", "Call a number", "Open the calendar"]);
    await s.shot("phone-mail-more");
    await member.screenshot({ path: "/tmp/vyre-viewer-shots/phone-mail-more.png" });
    // the mail is written right here on the phone, no old page; without an address or a mailbox nothing goes out and the words stay
    await member.getByRole("menuitem", { name: "Write a new mail", exact: true }).click();
    const card = member.locator(".mnew");
    await card.waitFor({ timeout: 15_000 });
    assert.equal(new URL(member.url()).pathname, "/v2/w/mail");
    await card.getByRole("button", { name: "Send", exact: true }).click();
    await card.getByText("Write the address it goes to.", { exact: true }).waitFor({ timeout: 15_000 });
    await card.getByLabel("To", { exact: true }).fill("lee@north.example");
    await card.getByLabel("The message", { exact: true }).fill("See you then.");
    await card.getByRole("button", { name: "Send", exact: true }).click();
    await card.getByText("No mailbox of yours is connected, so this can not be sent.", { exact: true }).waitFor({ timeout: 15_000 });
    assert.equal(await card.getByLabel("The message", { exact: true }).inputValue(), "See you then.");
    await member.screenshot({ path: "/tmp/vyre-viewer-shots/phone-new-mail.png" });
    await card.getByRole("button", { name: "Discard", exact: true }).click();
    await card.waitFor({ state: "detached", timeout: 15_000 });
    assert.match(await member.locator(".at-top .cap").first().innerText(), /Mail/, "still on Mail");

    await member.goto(`${origin}/v2/w/data`);
    // the phone starts a project from the menu under your picture, so a member has nothing behind More here
    await member.getByTestId("phone-over-back").waitFor({ timeout: 15_000 });
    assert.equal(await member.locator("[data-testid=phone-more] button").count(), 0);

    const guest = await join("Guest", "gus", PHONE);
    await guest.goto(`${origin}/v2/w/data`);
    await guest.getByText("This is not here, or you may not see it.", { exact: true }).waitFor({ timeout: 20_000 });
    assert.equal(await guest.locator("[data-testid=phone-more]").count(), 0, "a guest does not get the data screen");
    await guest.getByRole("button", { name: "Back", exact: true }).click();
    await guest.getByRole("navigation", { name: "Shared with you" }).getByText("Nothing is shared with you.", { exact: true }).waitFor({ timeout: 20_000 });
    await guest.screenshot({ path: "/tmp/vyre-viewer-shots/guest-nothing-shared.png" });
  } finally {
    await s.close();
  }
});
