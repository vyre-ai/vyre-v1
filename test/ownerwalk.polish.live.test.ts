// The owner walk's fixes, proven in the real app (lane f-ownerwalk, 12 Nov 2026): each step is something the owner met on his walk and winced at. Real daemon, production export, Chromium.
//   1 Your Profile (the avatar) opens in the Settings tab already open, not a second Settings tab.
//   2 Add a Space opens Add a Space only, never the Add a server dialog behind it.
//   3 A chat whose reply has finished says "Message Assistant…" in its empty composer, not "Steer Assistant…".
//   4 Cmd-K finds Settings and its pages by name, and the Console for the owner.
//   5 New project (Cmd-K) opens Projects with its new row started.
//   6 The agent's Computer pane draws Browser right under its label: no tall gap, no card over the next label.
import { ownAgent } from "../apps/app/tests/real-app-harness.test.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { bootWalk, composer, connectAi } from "./ownerwalk-kit.test.ts";

test("owner walk fixes: one Settings tab, Add a Space alone, the composer's words, Cmd-K finds Settings, New project, the Computer pane's layout", async (t) => {
  const w = await bootWalk(t, "polish");
  if (!w) return;
  const { page } = w;
  const tabs = async (): Promise<string[]> =>
    (await page.getByTestId("tab-strip").innerText())
      .split("\n")
      .map((x) => x.trim())
      .filter((x) => x !== "" && x !== "×");
  try {
    await connectAi(w);
    await ownAgent(async (cap, input) => (await w.api(cap, input)).data);
    const dex = (
      await w.api("agents.create", {
        name: "Dex",
        role: "You help the team plan and ship launches.",
        idempotencyKey: "pw-dex",
      })
    ).data.agent.agentId as string;

    await w.step("1 Your Profile opens in the Settings tab already open", async () => {
      await w.go("settings", "settings-place");
      await page.getByTestId("row-page-ai").click();
      await page.getByTestId("page-ai").waitFor({ timeout: 15_000 });
      await page.getByTestId("space-tile").click();
      await page.getByRole("menuitem", { name: "Your Profile", exact: true }).click();
      await page.getByTestId("page-profile").waitFor({ timeout: 15_000 });
      const strip = await tabs();
      assert.equal(strip.filter((x) => x === "Settings").length, 1, `one Settings tab: ${JSON.stringify(strip)}`);
      await w.shot("profile-one-settings-tab", { widths: [1280] });
    });

    await w.step("2 Add a Space opens Add a Space only", async () => {
      await w.go("chat", "chats-place");
      await page.getByTestId("space-tile").click();
      await page.getByRole("menuitem", { name: "Add a Space", exact: true }).click();
      await page.getByText("Join a Space", { exact: true }).waitFor({ timeout: 15_000 });
      await page.keyboard.press("Escape");
      const back = page.getByRole("button", { name: /back/i }).first();
      if ((await page.getByText("Join a Space", { exact: true }).count()) && (await back.count())) await back.click();
      await page.getByTestId("shell").waitFor({ timeout: 15_000 });
      await page.waitForTimeout(800);
      assert.equal(
        await page.getByText("Add a server", { exact: true }).count(),
        0,
        "no Add a server dialog was opened behind it",
      );
      assert.equal(await page.getByTestId("settings-place").count(), 0, "Settings was not opened behind it");
      await w.shot("add-a-space-closed", { widths: [1280] });
    });

    await w.step("3 the composer of a finished chat says Message, not Steer", async () => {
      await w.go("chat", "chats-place");
      const c = composer(page);
      await c.waitFor({ timeout: 15_000 });
      await c.fill("LONG plan for the launch week");
      await c.press("Enter");
      // the conversation's field is made while the reply is still being written: it says Steer then
      await page.locator("[data-testid=composer-send][aria-label=Stop]").waitFor({ timeout: 20_000 });
      await page.waitForFunction(
        () =>
          /^Steer /.test(
            document
              .querySelector(
                '[data-testid="conversation"] ~ * [data-testid="composer-field"], [data-testid="composer-field"]',
              )
              ?.getAttribute("data-placeholder") ?? "",
          ),
        null,
        { timeout: 15_000 },
      );
      await page.locator("[data-testid=composer-send][aria-label=Stop]").click();
      await page
        .locator("[data-testid=composer-send][aria-label=Stop]")
        .waitFor({ state: "detached", timeout: 30_000 });
      const field = page.locator('[data-testid="composer-field"]').first();
      await page
        .waitForFunction(
          () =>
            document.querySelector('[data-testid="composer-field"]')?.getAttribute("data-placeholder") ===
            "Message Assistant…",
          null,
          { timeout: 15_000 },
        )
        .catch(async () => {
          throw new Error(
            `the empty composer of a finished chat says "${await field.getAttribute("data-placeholder")}"`,
          );
        });
      // said once, under the reply: the composer does not say it again
      await page.waitForTimeout(800);
      const said = ((await page.locator("body").innerText()).match(/The steps so far are kept/g) ?? []).length;
      assert.equal(said, 1, `"The steps so far are kept" is said ${said} times`);
      assert.equal(await page.getByText("Stopped because Stop was pressed.").count(), 0);
      await w.shot("composer-after-reply", { widths: [1280] });
    });

    await w.step("4 Cmd-K finds Settings, a page of it, and the Console", async () => {
      await page.keyboard.press("Control+K");
      await page.getByTestId("cmdk-input").fill("sett");
      await page.getByText("Settings", { exact: true }).first().waitFor({ timeout: 10_000 });
      await w.shot("cmdk-sett", { widths: [1280] });
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+K");
      await page.getByTestId("cmdk-input").fill("notifications");
      await page.getByText("Notifications", { exact: true }).first().waitFor({ timeout: 10_000 });
      await page.keyboard.press("Enter");
      await page.getByTestId("page-notifications").waitFor({ timeout: 15_000 });
      await page.keyboard.press("Control+K");
      await page.getByTestId("cmdk-input").fill("console");
      await page.getByText("Console", { exact: true }).first().waitFor({ timeout: 10_000 });
      await page.keyboard.press("Enter");
      await page.getByTestId("console").waitFor({ timeout: 20_000 });
    });

    await w.step("5 New project starts a new project row", async () => {
      await w.go("chat", "chats-place");
      const seen = w.notes.length;
      await page.keyboard.press("Control+K");
      await page.getByTestId("cmdk-input").fill(">new project");
      await page.getByText("New project", { exact: true }).first().click({ timeout: 10_000 });
      const row = page.getByTestId("records-adding-input");
      await row.waitFor({ timeout: 15_000 });
      assert.match(await row.inputValue(), /^New project$/i, "the new row is a project's");
      await w.shot("new-project-row", { widths: [1280] });
      await row.fill("Spring launch");
      await row.press("Enter");
      await page
        .getByTestId("project-page")
        .or(page.getByText("Spring launch", { exact: true }))
        .first()
        .waitFor({ timeout: 20_000 });
      const made = (await w.api("projects.list", {})).data;
      assert.ok(JSON.stringify(made).includes("Spring launch"), "a real project was made");
      await page.waitForTimeout(1500);
      assert.deepEqual(
        w.notes.slice(seen).filter((n) => /\/v1\/records\/get/.test(n)),
        [],
        "the new project opens as a project, never read as another type's record",
      );
      // the request is spent: the sidebar can switch to Contacts, and a reload starts no second row (review O2)
      await w.go("records", "records-place");
      await page.getByText("Contacts", { exact: true }).first().click({ timeout: 15_000 });
      await page.getByText("No contacts yet").first().waitFor({ timeout: 15_000 });
      assert.equal(await page.getByTestId("records-adding-input").count(), 0, "no new row on Contacts");
      await page.reload({ waitUntil: "load" });
      await page.getByTestId("records-place").waitFor({ timeout: 25_000 });
      await page.waitForTimeout(1500);
      assert.equal(
        await page.getByTestId("records-adding-input").count(),
        0,
        "a reload starts no second New project row",
      );
      // the phone: the same request opens Projects with a name row (review O3)
      await page.setViewportSize({ width: 390, height: 844 });
      const phoneRow = page.getByTestId("project-page").or(page.getByTestId("record-page")).first(); // New on the phone's Projects list makes the project and opens it as a project page named New project, to be named there (no inline name row)
      try {
        await page.goto(`${w.web.origin}/chat`, { waitUntil: "load" });
        await page.getByTestId("mobile-shell").waitFor({ timeout: 25_000 });
        // the Projects head and its + went when Projects merged into Channels (c5da6ccd8): a phone person starts a project from Records, picks the Projects type and presses New
        await page.getByTestId("tab-records").click({ timeout: 15_000 });
        await page.getByTestId("records-type-pick").click({ timeout: 15_000 });
        await page.getByText("Projects", { exact: true }).first().click({ timeout: 15_000 });
        await page.getByTestId("records-new").click({ timeout: 15_000 });
        await phoneRow.waitFor({ timeout: 25_000 });
        await page.getByText("New project", { exact: true }).first().waitFor({ timeout: 15_000 });
      } catch (e) {
        await page.setViewportSize({ width: 1280, height: 860 });
        throw e;
      }
      await w.shot("new-project-phone", { widths: [390] });
      await page.setViewportSize({ width: 1280, height: 860 });
      let names = "";
      for (let i = 0; i < 20 && !names.includes("New project"); i++) {
        names = JSON.stringify((await w.api("projects.list", {})).data);
        if (!names.includes("New project")) await page.waitForTimeout(500);
      }
      assert.ok(names.includes("New project"), "a project made at the phone width");
    });

    await w.step("7 Space Settings opens Console > Space for the owner", async () => {
      await w.go("chat", "chats-place");
      await page.getByTestId("space-tile").click();
      await page.getByRole("menuitem", { name: "Space Settings", exact: true }).click();
      await page.getByTestId("console").waitFor({ timeout: 20_000 });
      await page.getByTestId("page-space").waitFor({ timeout: 20_000 });
      assert.equal(await page.getByTestId("page-profile").count(), 0, "not Your Profile");
      await w.shot("space-settings-console", { widths: [1280] });
    });

    await w.step(
      "8 Console Home says who joined in plain words, and the audit log has one view per visit",
      async () => {
        await w.join("Maya", "Lin", "maya");
        await page.goto(`${w.web.origin}/console`, { waitUntil: "load" });
        await page.getByTestId("console").waitFor({ timeout: 30_000 });
        await page.getByTestId("row-nav-overview").click();
        await page
          .getByText(/Maya Lin joined the Space from an invite/)
          .first()
          .waitFor({ timeout: 20_000 });
        const home = await page.locator("body").innerText();
        for (const bad of [
          "create account of an invite",
          "An outside agent accepted",
          "created an invite of",
          "group member in access settings",
        ])
          assert.ok(!home.includes(bad), `Home says "${bad}"`);
        await w.shot("console-home-activity", { widths: [1280] });
        for (let i = 0; i < 3; i++) {
          await page.reload({ waitUntil: "load" });
          await page.getByTestId("console").waitFor({ timeout: 30_000 });
          await page.waitForTimeout(800);
        }
        const rows = (await w.api("audit.list", { action: "audit.viewed", limit: 50 })).data.rows as unknown[];
        assert.ok(rows.length <= 1, `a visit wrote ${rows.length} "opened the audit log" rows`);
      },
    );

    await w.step("6 the Computer pane: Browser sits under its label", async () => {
      const thread = (
        await w.api("chat.start", { kind: "chat", agentIds: [dex], title: "Desk work", idempotencyKey: "pw-thread" })
      ).data.thread.threadId as string;
      await page.goto(`${w.web.origin}/chat#subject=thread:${thread}`, { waitUntil: "load" });
      await page.getByTestId("composer-field").waitFor({ timeout: 20_000 });
      if ((await page.getByTestId("side-pane").count()) === 0) await page.getByTestId("pane-button").click();
      await page.getByTestId("side-pane").waitFor({ timeout: 20_000 });
      await page.getByTestId("tab-computer").or(page.getByTestId("tab-computer-selected")).first().click(); // the agent pane opens on its Computer tab by itself (chat frame, 14 Nov: c77534521): it has no pane-agent header and the tab may already be selected
      const label = page.getByTestId("browser-head");
      await label.waitFor({ timeout: 20_000 });
      const next = page
        .getByTestId("browser-note")
        .or(page.getByTestId("browser-picture"))
        .or(page.getByTestId("browser-none"))
        .or(page.getByTestId("browser-open"))
        .first();
      await next.waitFor({ timeout: 20_000 });
      await page.waitForTimeout(1500);
      const a = (await label.boundingBox())!,
        b = (await next.boundingBox())!;
      const gap = b.y - (a.y + a.height);
      assert.ok(gap >= 0 && gap < 80, `the Browser card starts ${Math.round(gap)} px under its label`);
      await w.shot("computer-pane", { widths: [1280] });
    });
  } finally {
    if (w.failures.length) console.log(`NOTES:\n${w.notes.join("\n")}`);
    await w.stop();
  }
  assert.deepEqual(w.failures, [], `${w.failures.length} step(s) fail`);
});
