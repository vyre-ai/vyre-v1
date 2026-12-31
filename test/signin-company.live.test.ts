// Company sign-in on the 2.0 sign-in page, and the other ways off that page (lead, 23 Dec): a member signs in with Google from /v2, "Forgot your password?" opens, and the desktop app goes back to
// its list of Spaces. The provider is the stand-in from fixtures/suite/idp.ts; everything else is the real daemon and the built app. Needs a Chromium and a web export.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createIdp } from "../fixtures/suite/idp.ts";
import { edge } from "../apps/app/tests/real-app-harness.test.ts";
import { boot, seededDir } from "./memory-live-kit.ts";
import { join, ok, standIn } from "./member-key-kit.ts";
import { browserOrSkip } from "./support/mail-browser.ts";
import { bootFreshSpace, claimOnEdge, edgeOld, ownAgent } from "../apps/app/tests/real-app-harness.test.ts";
import { APP, DESKTOP_SHELL, PASSWORD as OWNER_PASSWORD, claimOwner, servePackaged, shoot } from "./getting-in-kit.test.ts";

const ISSUER = "https://accounts.google.com";
const CLIENT = "firm-app-client";
const SECRET = "client-secret-value-123";
const EMAIL = "rhoda@firm.test";

// notes it if an old screen is ever put on the page, even for one frame
const WATCH_OLD = `new MutationObserver(() => { if (document.querySelector('[data-testid="back-to-vyre"]')) window.__oldShown = true; }).observe(document, { childList: true, subtree: true });`;
const oldShown = (page: import("playwright-core").Page): Promise<boolean> => page.evaluate(() => (window as unknown as { __oldShown?: boolean }).__oldShown === true);

test("the 2.0 sign-in page: company sign-in gets a member in, and forgot password opens", async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const idp = createIdp({ issuer: ISSUER, clientId: CLIENT, secret: SECRET });
  const dir = seededDir();
  const d = await boot(dir, standIn, undefined, {
    vault: undefined,
    seams: {
      fetch: async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array }) => {
        const a = await idp.api({ method: init?.method ?? "GET", url, headers: init?.headers ?? {}, body: init?.body });
        const body = a?.text ?? (a?.json === undefined ? "" : JSON.stringify(a.json));
        return {
          status: a?.status ?? (a === undefined ? 404 : 200),
          text: async () => body,
          arrayBuffer: async () => new TextEncoder().encode(body).buffer as ArrayBuffer,
          headers: { get: () => null as string | null },
        };
      },
    },
  } as unknown as NonNullable<Parameters<typeof boot>[3]>);
  const web = await edge(env.dist, d.url);
  // no outside name resolves in this browser: a redirect is not seen by page.route, so a route alone cannot hold it in
  const browser = await env.chromium.launch({ executablePath: env.exe, args: ["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"] });
  try {
    const folder = await ok(d, d.token, "vault.folders.create", { name: "Company connections", scope: "shared" });
    await ok(d, d.token, "vault.item.put", { folderId: folder.folder.id, name: "Sso_Secret", kind: "other", fields: [{ key: "key", value: SECRET, secret: true }] });
    await ok(d, d.token, "members.sso.set", {
      provider: { key: "google", title: "Google", issuer: ISSUER, clientId: CLIENT, clientSecretHandle: "#Sso_Secret", enabled: true, domainHint: "firm.test" },
    });
    const rhoda = await join(d, "rhoda", EMAIL);
    await ownAgent((cap, input) => ok(d, rhoda.token, cap, input)); // without one the first page opens instead of the shell

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(WATCH_OLD);
    // answered at the Space's own start address: the Space's redirect to the provider is read, never followed
    await page.route("**/auth/sso/google/start*", async (route) => {
      const started = await route.fetch({ maxRedirects: 0 });
      const to = new URL(started.headers()["location"]!);
      assert.equal(to.origin, ISSUER);
      const code = idp.approve(to.toString(), { sub: "rhoda-google-id", email: EMAIL, email_verified: true, hd: "firm.test" });
      const back = `${to.searchParams.get("redirect_uri")}?state=${encodeURIComponent(to.searchParams.get("state")!)}&code=${encodeURIComponent(code)}`;
      await route.fulfill({ status: 302, headers: { ...started.headers(), location: back } });
    });
    await page.goto(`${web.origin}/v2`);
    await page.getByRole("button", { name: "Sign in with a password" }).click();
    await page.getByRole("button", { name: "Forgot password" }).click();
    await page.getByTestId("recover-code").or(page.getByText(/recovery code/i)).first().waitFor({ timeout: 15_000 });
    await page.goto(`${web.origin}/v2`);
    await page.getByRole("button", { name: "Sign in with Google" }).click();
    await page.waitForFunction(() => !!localStorage.getItem("vyre.session.v1"), null, { timeout: 30_000 });
    await page.locator("[data-testid=v2-surface], .v2").first().waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Sign in with Google" }).waitFor({ state: "detached", timeout: 30_000 });
    assert.equal(await oldShown(page), false, "no old screen on the way in");
    await page.reload();
    await page.locator("[data-testid=v2-surface], .v2").first().waitFor({ timeout: 30_000 });
    assert.equal(await oldShown(page), false, "nor on a reload");
    // the server answers with an error while the page loads: one calm 2.0 page that says so, never the old screens, on a computer and on a phone
    for (const width of [1440, 420]) {
      await page.setViewportSize({ width, height: 900 });
      await page.route("**/v1/**", (route) => route.fulfill({ status: 502, body: "" }));
      await page.reload();
      await page.getByTestId("v2-unreachable").getByTestId("state-retry").or(page.getByTestId("v2-unreachable").getByRole("button", { name: "Try again" })).first().waitFor({ timeout: 60_000 });
      assert.equal(await oldShown(page), false, `no old screen while the server is down, ${width}`);
      // the opening logo does not stay over it
      await page.getByTestId("first-frame").waitFor({ state: "detached", timeout: 3_000 });
      await page.unroute("**/v1/**");
      // held back on the computer, so that the press is what brings the page back and not the quiet asking
      if (width === 1440) await page.route("**/v1/identity/sign_in_options", (route) => route.fulfill({ status: 502, body: "" }));
      // on the computer the person presses; on the phone the page comes back by itself
      if (width === 1440) await page.getByTestId("v2-unreachable").getByRole("button", { name: "Try again" }).click();
      await page.getByTestId("v2-unreachable").waitFor({ state: "detached", timeout: 30_000 });
      await page.locator("[data-testid=v2-surface], .v2").first().waitFor({ timeout: 30_000 });
      await page.unroute("**/v1/identity/sign_in_options");
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    // a company that allows no password (the saved setting an older editor could write) is never told to use one
    d.db!.run("INSERT OR REPLACE INTO members_policy (key,value,updated_at,updated_by) VALUES (?,?,?,?)", "sign_in",
      JSON.stringify({ secondFactor: "off", requireSso: false, allowPassword: false, allowGithub: true }), Date.now(), "policy-fixture");
    const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    const out = await fresh.newPage();
    await out.goto(`${web.origin}/v2#sso_error=denied`);
    await out.getByText("Single sign-on did not finish. Try again.", { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await out.getByText(/your password/).count(), 0);
    await fresh.close();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    web.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the desktop app: sign in on the 2.0 page, sign out, and back to the list of Spaces", async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const space = await bootFreshSpace();
  // the owner still claims on the old page here; what is walked below is the desktop app on 2.0
  const web = await edgeOld(env.dist, space.url);
  const browser = await env.chromium.launch({ executablePath: env.exe, args: ["--no-sandbox"] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.grantPermissions(["local-network-access"], { origin: APP });
    const owner = await ctx.newPage();
    await claimOwner(owner, claimOnEdge(space.claim!, web.origin), "Ilian Ibarra", "ilian");
    await owner.waitForFunction(() => !!localStorage.getItem("vyre.session.v1"), null, { timeout: 30_000 });
    await ownAgent(async (cap, data) => {
      const token = await owner.evaluate(() => (Object.values(JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions)[0] as { token: string }).token);
      const r = await owner.request.post(`${web.origin}/v1/${cap.replaceAll(".", "/")}`, { headers: { authorization: `Bearer ${token}` }, data });
      assert.equal(r.status(), 200, `${cap}: ${await r.text()}`);
      return (await r.json()).data;
    }); // without one the first page opens instead of the shell
    const app = await ctx.newPage();
    const errors: string[] = [];
    app.on("pageerror", (e) => errors.push(e.message));
    await servePackaged(app, env.dist);
    await app.addInitScript(DESKTOP_SHELL);
    await app.addInitScript(WATCH_OLD);
    await app.goto(`${APP}/`);
    await app.getByTestId("door-existing").click();
    await app.getByTestId("peer-address").click();
    await app.getByTestId("space-address").fill(space.url);
    await app.getByTestId("resolve-space").click();
    // the only way in here is the password, so its fields are there at once
    await app.getByPlaceholder("Username").fill("ilian");
    await app.getByPlaceholder("Password").fill("not the password at all");
    await app.getByRole("button", { name: "Sign in", exact: true }).click();
    await app.getByText("That username or password is not right.").waitFor({ timeout: 15_000 });
    await shoot(app, "33-desktop-signin-2-0");
    await app.getByPlaceholder("Password").fill(OWNER_PASSWORD);
    await app.getByRole("button", { name: "Show" }).click();
    assert.equal(await app.getByPlaceholder("Password").getAttribute("type"), "text");
    assert.equal(await app.getByPlaceholder("Password").inputValue(), OWNER_PASSWORD, "showing it does not empty it");
    await app.getByRole("button", { name: "Sign in", exact: true }).click();
    await app.locator('[data-act="me"]').waitFor({ timeout: 30_000 });
    assert.equal(await oldShown(app), false, "no old screen on the way in");
    await app.locator('[data-act="me"]').click();
    await app.getByRole("menuitem", { name: "Sign out", exact: true }).click();
    await app.getByPlaceholder("Password").waitFor({ timeout: 30_000 });
    await app.locator('[data-a="dlist"]').click();
    await app.getByTestId("your-spaces").waitFor({ timeout: 15_000 });
    assert.match(await app.getByTestId("your-space-0").innerText(), /Fresh Co/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    web.close();
    await space.stop();
  }
});
