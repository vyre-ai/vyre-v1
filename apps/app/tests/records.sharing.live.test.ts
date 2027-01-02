// @tsx
// Records sharing in the real app (DESIGN-records-sharing): a Team Space with four people, each in their own browser on the production export, signed in through the sign-in screen. Ada makes
// Deals Only people added and adds Bea (Can edit) and Cal (Can view); Bea edits a deal; Cal sees it read only, with no Export and no Share; Dee, who was not added, has no Deals type; Ada turns Can export
// on for Cal and his Export button appears without a refresh and exports a CSV of the rows he can see; Ada sets one deal to Only me and it leaves Bea's and Cal's tables at once.
// Every step is photographed in light and dark, on a computer (VYRE_TEST_CAPTURE_DIR, default shots-evidence/records-sharing). Needs VYRE_APP_DIST (the production web export) and a Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { OUT, recordsSharingSpace } from "./records-sharing-kit.test.ts";

test("records sharing in the real app: Deals for Bea to edit and Cal to view, nothing for Dee, export on request, one deal Only me", async (t) => {
  await recordsSharingSpace(t, async ({ web, ada, bea, cal, dee, deals, deal, post, api, open }) => {
    const A = await open(ada),
      B = await open(bea),
      C = await open(cal),
      D = await open(dee);

    // ---- pictures: light and dark, the page put back where it was
    let shot = 0;
    const snap = async (page: any, name: string): Promise<void> => {
      // eslint-disable-line @typescript-eslint/no-explicit-any
      shot++;
      const label = `${String(shot).padStart(2, "0")}-${name}`;
      for (const [vp, w, h] of [
        ["desktop", 1280, 800],
      ] as const)
        for (const mode of ["light", "dark"] as const) {
          await page.setViewportSize({ width: w, height: h });
          await page.emulateMedia({ colorScheme: mode });
          await page.waitForTimeout(400);
          await page.screenshot({ path: path.join(OUT, `${label}-${vp}-${mode}.png`) });
        }
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.emulateMedia({ colorScheme: "light" });
      await page.waitForTimeout(250);
    };
    const toDeals = async (page: any): Promise<void> => {
      // eslint-disable-line @typescript-eslint/no-explicit-any
      await page.getByTestId("rail-records").or(page.getByTestId("rail-records-selected")).first().click();
      await page.getByTestId("records-place").waitFor({ timeout: 20_000 });
      await page.getByTestId("row-nav:type:rt_deal").click();
      const row = page.getByTestId(`rec-${deals["Acme renewal"]}`);
      // a record tab left in front stays there: go back out of it
      if (!(await row.waitFor({ timeout: 3000 }).then(() => true, () => false))) await page.goBack();
      await row.waitFor({ timeout: 20_000 });
    };
    // a picture rebuilds the page, which closes an open sheet: put it back as a person would (the Share button)
    const sheet = async (page: any, button = "records-share-btn"): Promise<void> => {
      // eslint-disable-line @typescript-eslint/no-explicit-any
      if ((await page.getByTestId("records-share").count()) === 0) await page.getByTestId(button).click();
      await page.getByTestId("records-share").waitFor({ timeout: 15_000 });
    };
    const count = (page: any, id: string): Promise<number> => page.getByTestId(id).count(); // eslint-disable-line @typescript-eslint/no-explicit-any

    await t.test("1 Ada opens Deals: everyone in the Space reaches it, and Share is on the header", async () => {
      await toDeals(A);
      await A.getByTestId("records-share-btn").waitFor({ timeout: 15_000 });
      assert.equal(await count(A, "records-export-btn"), 1, "an admin can export");
      await snap(A, "ada-deals");
    });

    await t.test("2 Ada's Share sheet: Who can see this, and nobody added yet", async () => {
      await A.getByTestId("records-share-btn").click();
      await A.getByTestId("records-share").waitFor();
      await A.getByTestId("as-audience").waitFor();
      assert.equal(await A.getByTestId("as-audience-pick-space").getAttribute("aria-selected"), "true");
      await snap(A, "ada-sheet-everyone");
    });

    await t.test("3 Only people added, then Bea as Can edit and Cal as Can view", async () => {
      await sheet(A);
      await A.getByTestId("as-audience-pick-added").click();
      await A.waitForFunction(
        () =>
          document.querySelector('[data-testid="as-audience-pick-added"]')?.getAttribute("aria-selected") === "true",
      );
      // the sheet picks everyone first, each with their own level, and one Share gives them all and closes it
      for (const [who, level] of [
        [bea, "Can edit records"],
        [cal, "Can view records"],
      ] as const) {
        await A.getByTestId("as-search").fill(who.name);
        await A.getByTestId(`as-row-person:${who.id}`).click();
        if (level !== "Can view records") {
          await A.getByTestId(`as-role-person:${who.id}`).click();
          await A.getByText(level, { exact: true }).last().click();
        }
      }
      await A.getByTestId("as-add").click();
      await A.getByTestId("records-share").waitFor({ state: "detached" });
      await sheet(A);
      for (const [who, level] of [
        [bea, "Can edit records"],
        [cal, "Can view records"],
      ] as const)
        await A.getByRole("button", { name: new RegExp(`Level for ${who.name}: ${level}`) }).waitFor();
      await sheet(A);
      await snap(A, "ada-sheet-added");
      const shares = (await api(ada, "access.shares_of", { resource: deal })).shares as Array<{
        grant: { subject: { id: string }; level: string };
        through: string;
      }>;
      assert.deepEqual(
        shares
          .filter((s) => s.through === "direct")
          .map((s) => [s.grant.subject.id, s.grant.level])
          .sort(),
        [
          [bea.id, "edit"],
          [cal.id, "view"],
        ].sort(),
      );
      await sheet(A, "records-share-btn");
      await A.getByTestId("as-cancel").click();
      await A.getByTestId("records-share").waitFor({ state: "detached" });
    });

    await t.test("4 Bea edits a deal", async () => {
      await toDeals(B);
      await snap(B, "bea-deals");
      await B.getByTestId(`rec-${deals["Acme renewal"]}`).dblclick();
      await B.getByTestId("record-page").waitFor({ timeout: 20_000 });
      await B.getByTestId("title").click();
      await B.getByTestId("edit-name").fill("Acme renewal 2027");
      await B.getByTestId("edit-name").press("Enter");
      await B.getByText("Acme renewal 2027").first().waitFor({ timeout: 15_000 });
      await snap(B, "bea-edits-a-deal");
      assert.equal(
        (await api(ada, "records.get", { type: "rt_deal", recordId: deals["Acme renewal"] })).record.fields.name,
        "Acme renewal 2027",
      );
    });

    await t.test("5 Cal sees the deals read only: no Export, no Share, and an edit is refused", async () => {
      await toDeals(C);
      assert.equal(await count(C, "records-export-btn"), 0, "no Export button at all");
      assert.equal(await count(C, "records-share-btn"), 0, "no Share button");
      await C.getByTestId("records-shared").waitFor({ timeout: 15_000 });
      await snap(C, "cal-deals");
      await C.getByTestId(`rec-${deals["Birch lease"]}`).dblclick();
      await C.getByTestId("record-page").waitFor({ timeout: 20_000 });
      assert.equal(await count(C, "record-share-btn"), 0);
      await C.getByTestId("record-readonly").waitFor({ timeout: 15_000 });
      await C.getByTestId("title").click();
      assert.equal(await count(C, "edit-name"), 0, "the title does not open for editing");
      assert.equal(await count(C, "record-share-btn"), 0);
      await snap(C, "cal-cannot-edit");
      assert.equal(
        (await api(ada, "records.get", { type: "rt_deal", recordId: deals["Birch lease"] })).record.fields.name,
        "Birch lease",
      );
      // back to the table the way a person goes: the record stays in front of it until then
      await C.goBack();
      await C.getByTestId(`rec-${deals["Acme renewal"]}`).waitFor({ timeout: 20_000 });
    });

    await t.test("6 Dee, who was not added, has no Deals type at all", async () => {
      await D.getByTestId("rail-records").or(D.getByTestId("rail-records-selected")).first().click();
      await D.getByTestId("records-place").waitFor({ timeout: 20_000 });
      await D.waitForTimeout(800);
      assert.equal(await count(D, "row-nav:type:rt_deal"), 0, "Deals is not in her sidebar");
      assert.equal(await D.getByText("Deals", { exact: true }).count(), 0);
      await snap(D, "dee-no-deals");
    });

    await t.test(
      "7 Ada turns Can export on for Cal; his Export button appears without a refresh and exports only his rows",
      async () => {
        // one deal is Only me already, so the export has a row Cal cannot see
        await api(ada, "access.audience_set", {
          resource: { type: "record", id: deals["Dune expansion"] },
          audience: "me",
        });
        await A.getByTestId("records-share-btn").click();
        await A.getByTestId(`as-export-${cal.id}`)
          .waitFor({ timeout: 15_000 })
          .catch(async (e: Error) => {
            await A.screenshot({ path: path.join(OUT, "debug-step7.png") });
            throw e;
          });
        assert.equal(await A.getByTestId(`as-export-${cal.id}`).getAttribute("aria-checked"), "false");
        await A.getByTestId(`as-export-${cal.id}`).click();
        await A.waitForFunction(
          (id: string) =>
            document.querySelector(`[data-testid="as-export-${id}"]`)?.getAttribute("aria-checked") === "true",
          cal.id,
        );
        await snap(A, "ada-export-for-cal");
        await sheet(A, "records-share-btn");
        await A.getByTestId("as-cancel").click();
        await C.getByTestId("records-export-btn").waitFor({ timeout: 20_000 });
        await snap(C, "cal-export-button-appears");
        const exported = C.waitForResponse((r: any) => r.url().includes("/v1/records/export"), { timeout: 20_000 }); // eslint-disable-line @typescript-eslint/no-explicit-any
        await C.getByTestId("records-export-btn").click();
        const answer = (await (await exported).json()) as { data?: { fileId?: string } };
        await C.getByTestId("records-export-note").filter({ hasText: "Exported" }).waitFor({ timeout: 20_000 });
        await snap(C, "cal-exported");
        const csv = (await api(cal, "files.read", { fileId: answer.data!.fileId, as: "text" })).text as string;
        assert.match(csv, /Acme renewal 2027/);
        assert.match(csv, /Birch lease/);
        assert.match(csv, /Cedar upsell/);
        assert.doesNotMatch(csv, /Dune expansion/, "the deal set to Only me is not in his file");
      },
    );

    await t.test("8 Ada sets one deal to Only me: Bea and Cal lose it at once, without a refresh", async () => {
      // back on the table, where the deal is on screen (both were on a record page)
      for (const page of [B, C]) {
        // the Records tab remembers the record page it was on (b-nav 07f0221a0), so the table is reached the way a person does: the Deals row in the Records sidebar
        await page.getByTestId("row-nav:type:rt_deal").click();
        const row = page.getByTestId(`rec-${deals["Cedar upsell"]}`);
        // a record tab left in front stays there: go back out of it, which keeps the page live (no reload)
        if (!(await row.waitFor({ timeout: 3000 }).then(() => true, () => false))) await page.goBack();
        await row.waitFor({ timeout: 20_000 });
      }
      assert.ok((await count(B, `rec-${deals["Cedar upsell"]}`)) > 0, "Bea has the deal on screen");
      assert.ok((await count(C, `rec-${deals["Cedar upsell"]}`)) > 0, "Cal has the deal on screen");
      await A.getByTestId(`rec-${deals["Cedar upsell"]}`).dblclick();
      await A.getByTestId("record-share-btn").waitFor({ timeout: 20_000 });
      await A.getByTestId("record-share-btn").click();
      await A.getByTestId("records-share").waitFor();
      await A.getByTestId("as-override").waitFor();
      await snap(A, "ada-record-follows-the-type");
      await sheet(A, "record-share-btn");
      await A.getByTestId("as-override").click();
      await A.getByTestId("as-audience-pick-me").click();
      await A.waitForFunction(
        () => document.querySelector('[data-testid="as-audience-pick-me"]')?.getAttribute("aria-selected") === "true",
      );
      await snap(A, "ada-record-only-me");
      await B.getByTestId(`rec-${deals["Cedar upsell"]}`).waitFor({ state: "detached", timeout: 20_000 });
      await C.getByTestId(`rec-${deals["Cedar upsell"]}`).waitFor({ state: "detached", timeout: 20_000 });
      await snap(B, "bea-lost-the-deal");
      await snap(C, "cal-lost-the-deal");
      assert.equal(
        (await post("records.get", { type: "rt_deal", recordId: deals["Cedar upsell"] }, bea.token)).status,
        403,
      );
      // back to following the type: the deal returns to both tables, still without a refresh
      await sheet(A, "record-share-btn");
      await A.getByTestId("as-audience-pick-space").click();
      await B.getByTestId(`rec-${deals["Cedar upsell"]}`).waitFor({ timeout: 20_000 });
      await C.getByTestId(`rec-${deals["Cedar upsell"]}`).waitFor({ timeout: 20_000 });
      await snap(A, "ada-back-to-the-type");
      await sheet(A, "record-share-btn");
      await A.getByTestId("as-cancel").click();
    });

    await t.test(
      "9 the table marks the deals that differ from their type, and Ada's Deals open to everyone again",
      async () => {
        await A.getByTestId("rail-records-selected")
          .click()
          .catch(() => undefined);
        await toDeals(A);
        assert.ok((await count(A, `mark-${deals["Dune expansion"]}`)) > 0, "the lock on the deal set apart");
        await snap(A, "ada-marks");
        await A.getByTestId("records-share-btn").click();
        await A.getByTestId("as-audience-pick-space").click();
        await A.waitForFunction(
          () =>
            document.querySelector('[data-testid="as-audience-pick-space"]')?.getAttribute("aria-selected") === "true",
        );
        await snap(A, "ada-everyone-again");
        await sheet(A, "records-share-btn");
        await A.getByTestId("as-cancel").click();
        await D.getByTestId("row-nav:type:rt_deal").waitFor({ timeout: 20_000 });
        await snap(D, "dee-has-deals-again");
      },
    );
  });
});
