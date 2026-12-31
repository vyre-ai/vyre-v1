// The colleagues the button check walks as (dead-buttons.mjs --as): each is invited by the owner, joins in their own browser the way a person does, and the session that makes is carried into the walk.
import { createCapCaller } from "../../client/src/gateway/index.ts";
import { routes } from "../../generated/routes.ts";

const ROLE_NAMES = { member: "Member", guest: "Guest" };
const PASSWORD = "fixture member password123";

export async function joinAs(role, ownerSession, web, browser) {
  const token = JSON.parse(ownerSession).sessions[web.origin].token;
  const api = createCapCaller({ baseUrl: web.origin, token: () => token, routes: async () => routes });
  // the front took over the port just before: the first call may still go down the old, closed connection
  const { roles } = await api("access.roles.list", {}).catch(() => api("access.roles.list", {}));
  const found = roles.find((r) => r.name === ROLE_NAMES[role]);
  if (!found) throw new Error(`no role for "${role}"; this Space has ${roles.map((r) => r.name).join(", ")}`);
  const { link } = await api("members.invites.create", { role: found.id, idempotencyKey: `dead-${role}` });
  const at = new URL(link);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const page = await ctx.newPage();
    await page.goto(`${web.origin}/v2${at.pathname}${at.hash}`);
    await page.getByTestId("step-accept").waitFor({ timeout: 60000 });
    await page.getByTestId("web").click();
    await page.getByTestId("first").fill("Corey");
    await page.getByTestId("last").fill(role);
    await page.getByTestId("next").click();
    await page.getByTestId("username").fill(`corey-${role}`);
    await page.getByTestId("password").fill(PASSWORD);
    await page.getByTestId("confirm").fill(PASSWORD);
    await page.getByTestId("next").click();
    await page.getByTestId("next").click();
    await page.waitForFunction(() => !!localStorage.getItem("vyre.session.v1"), null, { timeout: 60000 });
    await page.waitForTimeout(3000); // the first screen after joining writes what it keeps
    const landed = new URL(page.url()).pathname;
    const snapshot = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));
    return { session: snapshot["vyre.session.v1"], snapshot, landed };
  } finally {
    await ctx.close();
  }
}
