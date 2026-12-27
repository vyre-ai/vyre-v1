// @tsx
// What a person sees and can press after a change, in the real shell (r50, 9 Dec 2026): the Records board, Notes and Files no longer float a pill over the page. The line goes to the shell's title bar
// (shell/noticeslot) with its Undo; the phone has no title bar, so it is the bell. On the desktop: do the change, the title bar says it, press Undo, the change is undone. On the phone: the bell
// carries a dot, the bell opens the list, Undo is in the list. Pictures go to VYRE_SHELL_SHOTS when it is set (shell-<screen>-<paper|graphite>-<desk|phone>.png).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createCapCaller } from "../../../client/src/gateway/index.ts";
import { routes } from "../../../generated/routes.ts";
import { bootFreshSpace, claimOnEdge, edge, dismissOnboarding, ownAgent } from "./real-app-harness.test.ts";

const STAGES = [
  { key: "lead", title: "Lead" },
  { key: "qualified", title: "Qualified" },
  { key: "signing", title: "Signing" },
];

test("the title bar says what changed and Undo undoes it: Records board, Notes, Files; the phone reaches it from the bell", async (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) {
    if (process.env["VYRE_REQUIRE_CHROME"] === "1") assert.fail("VYRE_APP_DIST required");
    t.skip("VYRE_APP_DIST required for production browser evidence");
    return;
  }
  const { chromium } = await import("playwright-core");
  const shots = process.env["VYRE_SHELL_SHOTS"];
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const space = await bootFreshSpace();
  const web = await edge(dist, space.url);
  const browser = await chromium.launch({
    executablePath: process.env["CHROME_BIN"] || chromium.executablePath(),
    args: ["--no-sandbox"],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const page = await context.newPage();
  try {
    await page.goto(claimOnEdge(space.claim!, web.origin), { waitUntil: "load" });
    await page.getByTestId("claim-name").fill("Pat Owner");
    await page.getByTestId("claim-username").fill("patowner");
    await page.getByTestId("claim-password").fill("fixture password 123");
    await page.getByTestId("claim-confirm").fill("fixture password 123");
    await page.getByTestId("claim-next").click();
    await page.getByTestId("claim-create").click();
    await dismissOnboarding(page, { wait: 60_000 });
    await page.getByTestId("shell").waitFor({ timeout: 30_000 });
    const stored = await page.evaluate(
      () => JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions[location.origin],
    );
    // deno-lint-ignore no-explicit-any
    const api = createCapCaller({ baseUrl: web.origin, token: () => stored.token, routes: async () => routes }) as any;
    await ownAgent(api); // with nobody in the company the Chats list is one invitation and no rows
    await api("schema.apply", {
      idempotencyKey: "notices-type",
      ops: [
        {
          op: "type.create",
          type: "pipeline_deal",
          def: {
            title: "Deal",
            plural: "Deals",
            icon: "user",
            titleField: "name",
            statusField: "stage",
            fields: [
              { key: "name", type: "text", title: "Name", required: true },
              { key: "stage", type: "status", title: "Stage", options: { stages: STAGES } },
            ],
          },
        },
      ],
    });
    for (const n of ["Harbor Co", "Summit Row", "Ironbridge"])
      await api("records.create", {
        type: "pipeline_deal",
        fields: { name: n, stage: "lead" },
        idempotencyKey: `notices-rec-${n}`,
      });
    const view = (await api("views.save", {
      type: "pipeline_deal",
      kind: "board",
      title: "Pipeline",
      config: { group: "stage" },
      idempotencyKey: "notices-view",
    })) as { view: { viewId: string } };
    const stageOf = async (): Promise<Record<string, string>> => {
      const out = (await api("records.query", { type: "pipeline_deal", limit: 50 })) as {
        records?: { fields: Record<string, string> }[];
        rows?: { fields: Record<string, string> }[];
      };
      const rows = out.records ?? out.rows ?? [];
      return Object.fromEntries(rows.map((r) => [r.fields["name"]!, r.fields["stage"]!]));
    };
    /** The move has reached the server: an Undo pressed while it is still being saved is told to try again (the board's one-move-at-a-time rule). */
    const movedOnServer = async (p: typeof page): Promise<void> => {
      for (let i = 0; i < 40; i++) {
        if (Object.values(await stageOf()).includes("qualified")) {
          // and the board has drawn it there: the move machine is idle again
          await p.locator('[data-testid="lane-qualified"]').getByText("Harbor Co").waitFor({ timeout: 8000 });
          await p.waitForTimeout(800);
          return;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      assert.fail("the move never reached the server");
    };
    /** The three cards are all in Lead again; the Undo has a moment to reach the server. */
    const backInLead = async (): Promise<void> => {
      let now: string[] = [];
      for (let i = 0; i < 40; i++) {
        now = Object.values(await stageOf());
        if (now.length === 3 && now.every((x) => x === "lead")) return;
        await new Promise((r) => setTimeout(r, 250));
      }
      assert.deepEqual(now, ["lead", "lead", "lead"], "Undo moved the card back");
    };
    const shoot = async (p: typeof page, screen: string, size: string): Promise<void> => {
      if (!shots) return;
      for (const [skin, scheme] of [
        ["paper", "light"],
        ["graphite", "dark"],
      ] as const) {
        await p.emulateMedia({ colorScheme: scheme });
        await p.waitForTimeout(150);
        await p.screenshot({ path: path.join(shots, `shell-${screen}-${skin}-${size}.png`) });
      }
      await p.emulateMedia({ colorScheme: "light" });
    };
    /** The line in the title bar (desktop): its words, and the Undo beside it. */
    const bar = async (p: typeof page, words: RegExp, undo = true): Promise<void> => {
      await p.getByTestId("notice-text").filter({ hasText: words }).waitFor({ timeout: 8000 });
      if (undo) assert.ok(await p.getByTestId("notice-action").isVisible(), "Undo sits beside the line");
    };

    const openBoard = async (p: typeof page): Promise<void> => {
      await p.goto(web.origin + "/records", { waitUntil: "load" });
      await p.locator("[data-testid=shell], [data-testid=mobile-shell]").first().waitFor({ timeout: 30_000 });
      if (await p.getByTestId("mobile-shell").count()) await p.getByTestId("tab-records").click();
      if (await p.getByTestId("mobile-shell").count()) {
        // the phone opens the type's list; the view picker beside the title switches it to the board
        await p.getByText("All deals", { exact: true }).click({ timeout: 30_000 });
        await p.getByText("Pipeline", { exact: true }).first().click({ timeout: 10_000 });
      } else {
        await p.getByTestId("row-nav:type:pipeline_deal").click({ timeout: 30_000 });
        await p.getByTestId(`row-nav:view:${view.view.viewId}`).click({ timeout: 30_000 });
      }
      await p.getByTestId("records-board").waitFor({ timeout: 30_000 });
      await p.getByTestId("lane-lead").waitFor({ timeout: 30_000 });
    };
    const moveOne = async (p: typeof page): Promise<void> => {
      // the columns are drawn before their cards arrive: keys pressed then move nothing, so wait for the card a person would be looking at
      await p.getByTestId("lane-lead").getByText("Harbor Co").waitFor({ timeout: 30_000 });
      await p.evaluate(() => {
        const e = document.querySelector<HTMLElement>("[data-testid=board-sheet]")!;
        e.tabIndex = 0;
        e.focus();
      });
      await p.keyboard.press("ArrowDown");
      await p.keyboard.press("Alt+ArrowRight");
    };

    await t.test("Records board, desktop: a move is said in the title bar and Undo puts the card back", async () => {
      await openBoard(page);
      assert.deepEqual(Object.values(await stageOf()), ["lead", "lead", "lead"]);
      await moveOne(page);
      await bar(page, /Moved .* to Qualified/);
      assert.equal(await page.getByTestId("board-toast").count(), 0, "no pill over the board");
      assert.equal(
        (await page
          .getByTestId("shell")
          .getByText(/^Moved /)
          .count()) > 0,
        true,
      );
      await shoot(page, "board", "desk");
      await movedOnServer(page);
      await page.getByTestId("notice-action").click();
      await backInLead();
    });

    await t.test("Notes, desktop: a delete is said in the title bar and Undo brings the note back", async () => {
      await api("notes.create", {
        title: "Halloway intake call",
        body: "Route leads by county",
        idempotencyKey: "notices-note",
      });
      await page.goto(web.origin + "/chats", { waitUntil: "load" });
      await page.getByTestId("shell").waitFor({ timeout: 30_000 });
      await page.getByText("Notes & artifacts").first().click({ timeout: 30_000 });
      await page.locator("[data-testid^='note-more-']").first().click({ timeout: 30_000 });
      await page.getByTestId("menu-item-Delete").click({ timeout: 10_000 });
      await bar(page, /Note deleted/);
      assert.equal(await page.getByTestId("notes-bar").count(), 0, "no pill over the notes");
      await shoot(page, "notes", "desk");
      await page.getByTestId("notice-action").click();
      await page.locator("[data-testid^='note-more-']").first().waitFor({ timeout: 8000 });
      const left = (await api("notes.list", {})) as { notes: { title?: string }[] };
      assert.equal(left.notes.length, 1, "the note is back");
    });

    await t.test("Files, desktop: a new folder is said in the title bar", async () => {
      await page.goto(web.origin + "/files", { waitUntil: "load" });
      await page.getByTestId("shell").waitFor({ timeout: 30_000 });
      await page.getByTestId("files-new").first().click({ timeout: 30_000 });
      await page.getByText("New Folder", { exact: true }).first().click({ timeout: 10_000 });
      await page.getByTestId("files-name-input").fill("Contracts");
      await page.getByTestId("files-name-go").click();
      await bar(page, /Folder made/, false); // a new folder is said, with no Undo (Delete is how it goes)
      assert.equal(await page.getByTestId("files-said").count(), 0, "no pill over the list");
      await shoot(page, "files", "desk");
    });

    // the phone: no title bar. A notice that carries Undo opens its own row under the top bar, with the line and Undo, without a tap on the bell.
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme: "light",
      storageState: await context.storageState(),
    });
    const pp = await phone.newPage();
    /** The row that opens by itself: the line, and Undo beside it, visible with no tap. */
    const autoRow = async (words: RegExp): Promise<void> => {
      const row = pp.getByTestId("notice-popover");
      await row.waitFor({ timeout: 8000 });
      await row.getByText(words).waitFor({ timeout: 2000 });
      assert.ok(
        await pp.locator("[data-testid^='notice-row-action-']").first().isVisible(),
        "Undo is there with no tap",
      );
      assert.equal(await row.getAttribute("aria-live"), "polite", "a screen reader hears the line");
    };
    await t.test("Records board, phone: the line and Undo show by themselves and Undo puts the card back", async () => {
      await openBoard(pp);
      await moveOne(pp);
      await autoRow(/Moved .* to Qualified/);
      await shoot(pp, "board", "phone-auto");
      await movedOnServer(pp);
      await pp.locator("[data-testid^='notice-row-action-']").first().click();
      await backInLead();
      await pp.getByTestId("notice-popover").waitFor({ state: "detached", timeout: 3000 });
    });
    await t.test(
      "Notes, phone: a delete shows the line and Undo by themselves and Undo brings the note back",
      async () => {
        await pp.goto(web.origin + "/chats", { waitUntil: "load" });
        await pp.getByTestId("mobile-shell").waitFor({ timeout: 30_000 });
        await pp.getByText("Notes & artifacts").first().click({ timeout: 30_000 });
        await pp.locator("[data-testid^='note-n']").first().click({ timeout: 30_000 });
        await pp.getByTestId("note-phone-more").click({ timeout: 10_000 });
        await pp.getByText("Delete", { exact: true }).first().click({ timeout: 10_000 });
        await autoRow(/Note deleted/);
        await shoot(pp, "notes", "phone-auto");
        await pp.locator("[data-testid^='notice-row-action-']").first().click();
        for (let i = 0; i < 40; i++) {
          const left = (await api("notes.list", {})) as { notes: unknown[] };
          if (left.notes.length === 1) return;
          await new Promise((r) => setTimeout(r, 250));
        }
        assert.fail("the note is not back");
      },
    );
    await phone.close();
  } finally {
    await browser.close();
    await web.close();
    await space.stop();
  }
});
