// The production artifact is served as packaged static files at its canonical origin.
// Both daemons, owner claims, auth sessions and HTTP remain real; no CORS/API mocking.
// Chrome receives its explicit local-network permission for the packaged-origin fixture.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { bootFreshSpace, claimOnEdge, edgeOld, REPO, dismissOnboarding } from "./real-app-harness.test.ts";
import type { Space } from "./real-app-harness.test.ts";
async function secondSpace(): Promise<Space> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-switch-team-"));
  const child = spawn(
    process.execPath,
    [
      "host/src/daemon/main.ts",
      "--role",
      "space",
      "--data-dir",
      dir,
      "--port",
      "0",
      "--space",
      "spc_switchteam",
      "--space-name",
      "Switch Team",
    ],
    { cwd: REPO, stdio: ["ignore", "pipe", "inherit"] },
  );
  const ready = await new Promise<{ url: string; claim: string }>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Second real Space startup timed out"));
    }, 90_000);
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
      const url = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1],
        claim = /Claim this Space as its owner[^\n]*: (http[^\n]+)/.exec(output)?.[1];
      if (url && claim) {
        clearTimeout(timer);
        resolve({ url, claim });
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("Second Space stopped " + code));
    });
  });
  return {
    ...ready,
    space: "spc_switchteam",
    token: "",
    dir,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) {
          resolve();
          return;
        }
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 10000).unref();
      }),
  };
}
test("Production Space switcher uses two real saved sessions with isolated runtimes and restored tabs", async (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) {
    if (process.env["VYRE_REQUIRE_CHROME"] === "1") assert.fail("VYRE_APP_DIST required");
    t.skip("VYRE_APP_DIST required");
    return;
  }
  const { chromium } = await import("playwright-core");
  const personal = await bootFreshSpace("personal"),
    team = await secondSpace(),
    a = await edgeOld(dist, personal.url),
    b = await edgeOld(dist, team.url);
  const browser = await chromium.launch({ executablePath: process.env["CHROME_BIN"] || chromium.executablePath() });
  let debugPage: import("playwright-core").Page | null = null;
  try {
    const context = await browser.newContext();
    await context.grantPermissions(["local-network-access"], { origin: "https://tauri.localhost" });
    const claim = async (space: Space, origin: string, username: string) => {
      const page = await context.newPage();
      await page.goto(claimOnEdge(space.claim!, origin));
      await page.getByTestId("claim-name").fill(username);
      await page.getByTestId("claim-username").fill(username);
      await page.getByTestId("claim-password").fill("fixture switch password123");
      await page.getByTestId("claim-confirm").fill("fixture switch password123");
      await page.getByTestId("claim-next").click();
      await page.getByTestId("claim-create").click();
      await dismissOnboarding(page);
      await page.getByTestId("shell").waitFor({ timeout: 30000 });
      let stored = await page.evaluate(
        () => JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions[location.origin],
      );
      if (space.space === "spc_switchteam") {
        const changed = await page.request.post(origin + "/v1/spaces/update", {
          headers: { authorization: "Bearer " + stored.token },
          data: { logoFileId: null, defaults: { skin: "graphite" } },
        });
        assert.equal(changed.status(), 200);
        await page.reload();
        await page.getByTestId("shell").waitFor();
        await page.waitForFunction(
          () =>
            JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions[location.origin].def.skinDefault ===
            "graphite",
        );
        stored = await page.evaluate(
          () => JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions[location.origin],
        );
      }
      await page.close();
      return { ...stored, baseUrl: space.url };
    };
    const left = await claim(personal, a.origin, "personalowner"),
      right = await claim(team, b.origin, "teamowner");
    const page = await context.newPage();
    debugPage = page;
    const types: Record<string, string> = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".css": "text/css",
      ".json": "application/json",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".woff2": "font/woff2",
      ".ttf": "font/ttf",
    };
    await page.route("https://tauri.localhost/**", async (route) => {
      const pathname = decodeURIComponent(new URL(route.request().url()).pathname);
      const base = path.resolve(dist);
      const candidates = [pathname, pathname + ".html", path.join(pathname, "index.html")].map((value) =>
        path.join(base, value),
      );
      const file =
        candidates.find((value) => value.startsWith(base) && fs.existsSync(value) && fs.statSync(value).isFile()) ??
        path.join(base, "index.html");
      await route.fulfill({
        status: 200,
        contentType: types[path.extname(file)] ?? "application/octet-stream",
        body: fs.readFileSync(file),
      });
    });
    await page.addInitScript(
      ({ left, right }) => {
        if (location.origin === "https://tauri.localhost" && !sessionStorage.getItem("spaces-fixture-seeded")) {
          localStorage.setItem(
            "vyre.session.v1",
            JSON.stringify({ sessions: { [left.baseUrl]: left, [right.baseUrl]: right } }),
          );
          sessionStorage.setItem("spaces-fixture-seeded", "yes");
        }
      },
      { left, right },
    );
    const errors: string[] = [],
      authority: boolean[] = [],
      closed: string[] = [];
    const sockets: { origin: string; closed: boolean; live: boolean }[] = [];
    page.on("websocket", (ws) => {
      const url = new URL(ws.url());
      assert.equal(url.pathname, "/sync/v1/ws");
      const record = { origin: url.host, closed: false, live: false };
      sockets.push(record);
      ws.on("close", () => {
        record.closed = true;
      });
      ws.on("framereceived", (event) => {
        try {
          const frame = JSON.parse(String(event.payload));
          if (frame.t === "hello_ok" && (frame.mode === "live" || frame.ok?.mode === "live")) record.live = true;
        } catch {}
      });
    });
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("requestfailed", (request) =>
      console.error("SPACE REQUEST FAILED", new URL(request.url()).pathname, request.failure()?.errorText),
    );
    page.on("console", (message) => {
      if (message.type() === "error")
        console.error("SPACE CONSOLE", message.text().replace(/([?&]token=)[^'\s]*/g, "$1[fixture-token]"));
    });
    page.on("response", (response) => {
      if (response.status() >= 400 && new URL(response.url()).pathname.startsWith("/v1/"))
        void response
          .json()
          .then((value) =>
            console.error(
              "SPACE API REFUSAL",
              new URL(response.url()).pathname,
              response.status(),
              JSON.stringify(value),
            ),
          )
          // The page can close before a refused body is read; the log line is lost, not the walk.
          .catch(() => {});
    });
    page.on("console", (message) => {
      if (message.text().includes("vyre session closed:")) closed.push(message.text());
    });
    page.on("request", (request) => {
      const url = new URL(request.url());
      const expected = url.origin === personal.url ? left.token : url.origin === team.url ? right.token : null;
      if (expected && url.pathname.startsWith("/v1/")) {
        const auth = request.headers()["authorization"];
        if (auth) authority.push(auth === "Bearer " + expected);
      }
    });
    const seedFile = async (space: Space, stored: typeof left, label: string) => {
      const project = await page.request.post(space.url + "/v1/projects/create", {
        headers: { authorization: "Bearer " + stored.token },
        data: { type: "project", title: label + " private project", idempotencyKey: "switch-project-" + label },
      });
      assert.equal(project.status(), 200);
      const folder = (await project.json()).data.folderId;
      const made = await page.request.post(space.url + "/v1/files/create", {
        headers: { authorization: "Bearer " + stored.token },
        data: {
          folderId: folder,
          name: label + ".md",
          content: { text: "# " + label + " exclusive content" },
          idempotencyKey: "switch-file-" + label,
        },
      });
      assert.equal(made.status(), 200);
      return (await made.json()).data.file.fileId as string;
    };
    const personalFile = await seedFile(personal, left, "Personal"),
      teamFile = await seedFile(team, right, "Team");
    await page.goto(
      // the Space button of the old screens is what this walk presses; without ?old the address opens the 2.0 file page
      "https://tauri.localhost/files?old&space=" + encodeURIComponent(left.baseUrl) + "#subject=file:" + personalFile,
    );
    await page.getByTestId("file-viewer").waitFor({ timeout: 30000 });
    await page.getByText("Personal exclusive content", { exact: true }).waitFor();
    const select = async (name: string) => {
      await page.getByTestId("space-tile").click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    };
    await page.getByTestId("space-tile").click();
    await page.getByRole("menuitem", { name: "Switch Team", exact: true }).waitFor({ timeout: 3000 });
    assert.equal(await page.getByRole("menuitem", { name: "Personal", exact: true }).count(), 1);
    await page.getByRole("menuitem", { name: "Switch Team", exact: true }).click();
    await page.getByRole("button", { name: "Space: Switch Team", exact: true }).waitFor({ timeout: 20000 });
    assert.equal(new URL(page.url()).origin, "https://tauri.localhost");
    assert.equal(await page.getByText("Personal exclusive content", { exact: true }).count(), 0);
    assert.equal(await page.locator("html").getAttribute("data-skin"), "graphite");
    await page.goto(
      "https://tauri.localhost/files?old&space=" +
        encodeURIComponent(right.baseUrl) +
        "&skin=graphite#subject=file:" +
        teamFile,
    );
    await page.getByTestId("file-viewer").waitFor();
    await page.getByText("Team exclusive content", { exact: true }).waitFor();
    const documentSocketsStart = sockets.length;
    await select("Personal");
    await page.getByText("Personal exclusive content", { exact: true }).waitFor();
    assert.ok(page.url().includes(personalFile));
    assert.equal(await page.getByText("Team exclusive content", { exact: true }).count(), 0);
    await select("Switch Team");
    await page.getByText("Team exclusive content", { exact: true }).waitFor();
    assert.ok(page.url().includes(teamFile));
    await page.waitForFunction(() => document.querySelector('[data-testid="file-viewer"]') !== null);
    assert.ok(closed.length >= 2, "old runtime and its live link closed on each activation");
    for (
      let retry = 0;
      retry < 100 &&
      (!sockets.some((socket) => socket.origin === new URL(team.url).host && socket.live) ||
        sockets
          .slice(documentSocketsStart)
          .some((socket) => socket.origin === new URL(personal.url).host && !socket.closed));
      retry++
    )
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(
      sockets.some((socket) => socket.origin === new URL(personal.url).host && socket.live),
      "Personal socket completed a real live hello",
    );
    assert.ok(
      sockets.some((socket) => socket.origin === new URL(team.url).host && socket.live),
      "Team socket completed a real live hello",
    );
    assert.ok(
      sockets
        .slice(documentSocketsStart)
        .filter((socket) => socket.origin === new URL(personal.url).host)
        .every((socket) => socket.closed),
      "all old Personal sockets closed after switching to Team",
    );
    assert.ok(
      sockets
        .slice(documentSocketsStart)
        .filter((socket) => !socket.closed)
        .every((socket) => socket.origin === new URL(team.url).host),
      "only selected Space has open sockets",
    );
    assert.ok(authority.length > 0 && authority.every(Boolean), "each server receives only its own saved session");
    const shots = process.env["VYRE_TEST_CAPTURE_DIR"];
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, "team-restored-tabs.png") });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("tab-you").click();
    await page.getByTestId("row-you-switch-" + personal.space).click();
    await page.getByText("Personal exclusive content", { exact: true }).waitFor();
    await page.getByTestId("tab-you").click();
    await page.getByTestId("row-you-switch-" + team.space).click();
    await page.getByText("Team exclusive content", { exact: true }).waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, "phone-team-restored.png") });
    await page.setViewportSize({ width: 1280, height: 900 });
    await select("Personal");
    await page.getByText("Personal exclusive content", { exact: true }).waitFor();
    const revoked = await page.request.post(team.url + "/v1/identity/sign_out", {
      headers: { authorization: "Bearer " + right.token },
      data: {},
    });
    assert.equal(revoked.status(), 200);
    await select("Switch Team");
    await page.getByTestId("si-user").waitFor({ timeout: 20000 });
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions);
    assert.equal(kept[personal.url].token, left.token);
    assert.equal(kept[team.url], undefined);
    await page.getByTestId("back").click();
    await page.getByText("Personal exclusive content", { exact: true }).waitFor();
    await page.getByTestId("space-tile").click();
    await page.getByRole("menuitem", { name: "Add a Space", exact: true }).click();
    await page.getByTestId("space-entry-join").click();
    await page.getByTestId("space-entry-address").fill(team.url);
    await page.getByTestId("space-entry-continue").click();
    await page.getByTestId("si-user").fill("teamowner");
    await page.getByTestId("si-password").fill("fixture switch password123");
    await page.getByTestId("next").click();
    await page.getByRole("button", { name: "Space: Switch Team", exact: true }).waitFor({ timeout: 20000 });
    assert.equal(
      (await page.evaluate(() => JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions))[personal.url].token,
      left.token,
    );
    await page.getByTestId("space-tile").click();
    assert.equal(
      await page.getByRole("menuitem", { name: "Lock Vyre", exact: true }).count(),
      0,
      "there is no Lock Vyre",
    );
    await page.getByRole("menuitem", { name: "Sign Out", exact: true }).click();
    await page.getByTestId("si-user").waitFor();
    const left_ = Object.keys(await page.evaluate(() => JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions));
    assert.ok(!left_.includes(team.url) && left_.includes(personal.url), "Sign Out ends this Space only");
    // without ?old the address opens the sign-in page of 2.0
    await page.goto("https://tauri.localhost/home?space=" + encodeURIComponent(team.url));
    await page.getByText("Sign in to Switch Team.", { exact: true }).waitFor();
    assert.equal(await page.getByPlaceholder("Password").count(), 1);
    assert.equal(await page.locator('[data-testid="shell"], .sg-me').count(), 0, "a URL cannot bypass Sign Out");
    assert.deepEqual(errors, []);
  } catch (error) {
    if (debugPage) {
      console.error("SPACE SWITCH FAILURE", debugPage.url(), await debugPage.locator("body").innerText());
      const shots = process.env["VYRE_TEST_CAPTURE_DIR"];
      if (shots) {
        fs.mkdirSync(shots, { recursive: true });
        await debugPage.screenshot({ path: path.join(shots, "failure-space-switch.png") });
      }
    }
    throw error;
  } finally {
    await browser.close();
    a.close();
    b.close();
    await personal.stop();
    await team.stop();
    fs.rmSync(personal.dir, { recursive: true, force: true });
    fs.rmSync(team.dir, { recursive: true, force: true });
  }
});
