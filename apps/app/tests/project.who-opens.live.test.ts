// @tsx
// Who can open a project, in the real app with two people: Bea makes a project "Only people added" from New, Cal can not open it or its files; Bea opens it to everybody from Add people and Cal can;
// Bea closes it again. Photographed light and dark, desktop and phone. Needs VYRE_APP_DIST (the production web export) and a Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { OUT, recordsSharingSpace } from "./records-sharing-kit.test.ts";

test("who can open a project: chosen where it is made and under Add people", async (t) => {
  await recordsSharingSpace(t, async ({ ada, bea, cal, api, post, open }) => {
    await api(ada, "projects.create", { type: "project", title: "Office move" });
    const B = await open(bea);
    const snap = async (name: string): Promise<void> => {
      for (const mode of ["light", "dark"] as const) {
        await B.emulateMedia({ colorScheme: mode });
        await B.waitForTimeout(300);
        await B.screenshot({ path: path.join(OUT, `who-${name}-${mode}.png`) });
      }
      await B.emulateMedia({ colorScheme: "light" });
    };
    const calOpens = async (projectId: string): Promise<number> => (await post("projects.get", { projectId }, cal.token)).status;

    await B.getByTestId("rail-records").or(B.getByTestId("rail-records-selected")).first().click();
    await B.getByTestId("row-nav:type:project").click();
    await B.getByTestId("records-new").click();
    await B.getByTestId("records-adding-input").fill("Harbor dispute");
    await B.getByTestId("who-opens-pick-added").click();
    await snap("new-desktop");
    await B.getByTestId("records-adding-create").click();
    await B.getByTestId("project-page").waitFor({ timeout: 30_000 });

    const mine = (await api(bea, "projects.list", {})).projects as Array<{ projectId: string; title: string; recordId: string }>;
    const made = mine.find((p) => p.title === "Harbor dispute")!;
    assert.ok(made, "Bea, who made it, still sees it");
    assert.equal(await calOpens(made.projectId), 404, "Cal can not open a project made for the people added");

    const sheet = async (): Promise<void> => {
      await B.getByTestId("project-more").click();
      await B.getByTestId("menu-item-Add People…").click();
      await B.getByTestId("as-opens").waitFor({ timeout: 15_000 });
    };
    await sheet();
    assert.equal(await B.getByTestId("as-opens-pick-added").getAttribute("aria-selected"), "true");
    await snap("sheet-desktop");
    await B.getByTestId("as-opens-pick-space").click();
    await B.waitForTimeout(800);
    assert.equal(await calOpens(made.projectId), 200, "opened to everybody, Cal can open it");
    await B.getByTestId("as-opens-pick-added").click();
    await B.waitForTimeout(800);
    assert.equal(await calOpens(made.projectId), 404, "closed again");

    // pressed quickly, ending closed: what the screen says is what is true
    for (const pick of ["space", "added", "space", "added"]) await B.getByTestId(`as-opens-pick-${pick}`).click();
    await B.getByTestId("as-opens-line").filter({ hasText: "Only people added" }).waitFor({ timeout: 15_000 });
    assert.equal(await calOpens(made.projectId), 404, "closed, as the screen says");
    await B.waitForTimeout(2500);
    assert.equal(await calOpens(made.projectId), 404, "and it stays closed");

    // one press is slow on its way and the next comes right after: the slow one must not land last
    let release = (): void => {};
    const gate = new Promise<void>((go) => (release = go));
    let held = 0;
    await B.route("**/*", async (route) => {
      const r = route.request();
      const body = `${r.url()} ${r.postData() ?? ""}`;
      if (body.includes("access/audience_set") && body.includes('"space"') && held++ === 0) await gate;
      await route.fallback();
    });
    await B.getByTestId("as-opens-pick-space").click();
    const early = B.waitForResponse((r) => `${r.url()} ${r.request().postData() ?? ""}`.includes("access/audience_set"), { timeout: 3000 }).then(() => true, () => false);
    await B.getByTestId("as-opens-pick-added").click();
    const overtook = await early;
    release();
    await B.getByTestId("as-opens-line").filter({ hasText: "Only people added" }).waitFor({ timeout: 15_000 });
    await B.waitForTimeout(1500);
    assert.equal(held > 0, true, "the slow press was really held");
    assert.equal(await calOpens(made.projectId), 404, "closed, as the screen says, with a slow press before it");
    assert.equal(overtook, false, "the second change waits for the first");
    await B.unroute("**/*");

    // the server takes a press and its answer is lost: the newer press is still sent
    let lose = (): void => {};
    const lost = new Promise<void>((go) => (lose = go));
    let dropped = 0;
    await B.route("**/*", async (route) => {
      const r = route.request();
      const body = `${r.url()} ${r.postData() ?? ""}`;
      if (!body.includes("access/audience_set") || !body.includes('"space"') || dropped++ > 0) return route.fallback();
      await route.fetch();
      await lost;
      await route.abort();
    });
    await B.getByTestId("as-opens-pick-space").click();
    await B.getByTestId("as-opens-pick-added").click();
    lose();
    await B.getByTestId("as-opens-line").filter({ hasText: "Only people added" }).waitFor({ timeout: 15_000 });
    await B.waitForTimeout(1500);
    assert.equal(dropped > 0, true, "the answer was really lost");
    assert.equal(await calOpens(made.projectId), 404, "closed, as the screen says, after a lost answer");
    await B.unroute("**/*");

    await B.getByTestId("as-cancel").click();
    await B.setViewportSize({ width: 390, height: 780 });
    await B.waitForTimeout(800);
    await sheet();
    await snap("sheet-phone");

    // New project on the phone: the same choice under its name row, and it closes the project too
    await B.goto(new URL("/records#screen=records.projects&create=true", B.url()).href);
    await B.reload();
    await B.getByTestId("records-adding-input").fill("Quiet matter");
    await B.getByTestId("who-opens-pick-added").click();
    await snap("new-phone");
    await B.getByTestId("records-adding-create").click();
    await B.waitForTimeout(3000);
    const after = (await api(bea, "projects.list", {})).projects as Array<{ projectId: string; title: string }>;
    const quiet = after.find((p) => p.title === "Quiet matter")!;
    assert.ok(quiet, "made from the phone");
    assert.equal(await calOpens(quiet.projectId), 404, "and closed to Cal");
  });
});
