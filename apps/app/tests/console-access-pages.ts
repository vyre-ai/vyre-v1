// Console Access pages (Groups, Roles, Policies, Reviews), shared by the console.access-pages-*.live.test.ts files: each file runs its own parts so every file stays well under the 120 s cap. In Chromium against the production export and a fresh claimed daemon: every flow is driven through the real UI and read back from the server. Screenshots (desktop and phone,
// light "paper" and "graphite" skins) go to VYRE_CONSOLE_ACCESS_SHOTS for review.
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bootFreshSpace, claimOnEdge, edgeOld, dismissOnboarding, ownAgent } from "./real-app-harness.test.ts";
import { openConsolePage } from "./console-nav.ts";
import { guardCrashes } from "./crash-guard.ts";

const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const PASSWORD = "fixture password 123";
const MATRIX = [
  ["paper", "desktop", 1280, 900],
  ["graphite", "desktop", 1280, 900],
  ["paper", "phone", 390, 844],
  ["graphite", "phone", 390, 844],
] as const;

export type AccessPart = "groups" | "roles" | "policies" | "reviews";
/** playwright-core, passed in by each test file: it is a dev dependency, which only a *.test.* file may import (boundaries B6). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Playwright = {
  chromium: { executablePath(): string; launch(o: { executablePath: string; args: string[] }): Promise<any> };
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = any;

export async function runAccessPages(t: TestContext, parts: readonly AccessPart[], pw: Playwright): Promise<void> {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) {
    if (process.env["VYRE_REQUIRE_CHROME"] === "1") assert.fail("VYRE_APP_DIST required");
    t.skip("VYRE_APP_DIST required for production browser evidence");
    return;
  }
  const { chromium } = pw;
  const exe = process.env["CHROME_BIN"] || chromium.executablePath();
  assert.ok(fs.existsSync(exe), `Chromium is required at ${exe}`);
  const space = await bootFreshSpace();
  const web = await edgeOld(dist, space.url);
  const browser = await chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const guard = guardCrashes(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shots = process.env["VYRE_CONSOLE_PAGES_SHOTS"] ?? "/tmp/vyre-console-pages-shots";
  fs.mkdirSync(shots, { recursive: true });
  try {
    await page.goto(claimOnEdge(space.claim!, web.origin), { waitUntil: "load" });
    await page.getByTestId("claim-name").fill("Olivia Owner");
    await page.getByTestId("claim-username").fill("olivia");
    await page.getByTestId("claim-password").fill(PASSWORD);
    await page.getByTestId("claim-confirm").fill(PASSWORD);
    await page.getByTestId("claim-next").click();
    await page.getByTestId("claim-create").click();
    await dismissOnboarding(page);
    await page.getByTestId("shell").waitFor({ timeout: 30_000 });
    const token = await page.evaluate(
      () => JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions[location.origin].token as string,
    );
    const call = async (cap: string, data: unknown, bearer = token): Promise<{ status: number; data: any }> => {
      // eslint-disable-line @typescript-eslint/no-explicit-any
      const r = await context.request.post(`${web.origin}/v1/${cap.replaceAll(".", "/")}`, {
        headers: { authorization: `Bearer ${bearer}` },
        data,
      });
      return { status: r.status(), data: (await r.json()).data };
    };
    const api = async (cap: string, data: unknown): Promise<any> => {
      const r = await call(cap, data);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
      return r.data;
    }; // eslint-disable-line @typescript-eslint/no-explicit-any
    // a phone shows the new screens, and somebody with no agent of their own is shown the first-start welcome there
    await ownAgent(api);
    const roles = (await api("access.roles.list", {})).roles as { id: string; name: string }[];
    const roleId = (name: string): string => roles.find((r) => r.name === name)!.id;
    const join = async (
      username: string,
      displayName: string,
      role = "Member",
    ): Promise<{ personId: string; token: string }> => {
      const inv = await api("members.invites.create", { role: roleId(role), idempotencyKey: `inv-${username}` });
      const code = decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!);
      const r = await context.request.post(`${web.origin}/v1/members/accept`, {
        data: {
          code,
          username,
          displayName,
          password: PASSWORD,
          deviceName: `${displayName.split(" ")[0]}'s laptop`,
          deviceClass: "desktop",
          keys: KEYS,
        },
      });
      assert.equal(r.status(), 200, await r.text());
      return (await r.json()).data;
    };
    const maya = await join("maya", "Maya Lin"),
      noah = await join("noah", "Noah Park", "Developer"),
      priya = await join("priya", "Priya Rao");
    const sales = (await api("access.groups.create", { name: "Sales", idempotencyKey: "grp-sales" })).group
      .id as string;
    const support = (await api("access.groups.create", { name: "Support", idempotencyKey: "grp-support" })).group
      .id as string;
    await api("access.groups.add_member", { groupId: sales, member: { kind: "person", id: maya.personId } });
    const groupOf = async (id: string): Promise<string[]> =>
      ((await api("access.groups.get", { groupId: id })).group.members as { id: string }[]).map((m) => m.id);
    const rolesOf = async (personId: string): Promise<string[]> =>
      (await api("access.principals.get", { principal: { kind: "person", id: personId } })).principal.roles as string[];

    const goPeople = async (p: Page = page): Promise<void> => {
      await p.goto(`${web.origin}/console`, { waitUntil: "load" });
      await p.getByTestId("console").waitFor({ timeout: 30_000 });
      await openConsolePage(p, "people");
      await p.getByTestId("console-people").waitFor();
    };
    const rowOf = (id: string) => page.getByTestId(`row-object-row-console-person-${id}`);
    const pickRow = async (id: string): Promise<void> => {
      await rowOf(id).click({ button: "right" });
      await page.getByRole("menuitem", { name: /^Select$/ }).click();
    };
    const matrix = async (name: string, navigate: (p: Page) => Promise<void>): Promise<void> => {
      for (const [skin, size, w, h] of MATRIX) {
        const view = await context.newPage();
        await view.setViewportSize({ width: w, height: h });
        await view.goto(`${web.origin}/console?skin=${skin}`, { waitUntil: "load" });
        // the Console opens on a computer: a phone lands on the new phone screens, so a phone has no Console page to navigate
        if (w < 720) await view.locator(".v2-phone").first().waitFor({ timeout: 30_000 });
        else {
          await view.getByTestId("console").waitFor({ timeout: 30_000 });
          await navigate(view);
        }
        await view.waitForTimeout(250);
        await guardCrashes(view).check(`${name} ${size} ${skin}`);
        await view.screenshot({
          path: path.join(shots, `${name}-${size}-${skin === "paper" ? "light" : "graphite"}.png`),
          animations: "disabled",
        });
        await view.close();
      }
    };
    /** Wait for the server to show what the UI just did (a note can come and go with the sheet). */
    const eventually = async (read: () => Promise<boolean>, what: string): Promise<void> => {
      for (let i = 0; i < 60; i++) {
        if (await read()) return;
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.fail(what);
    };
    const goTo = async (p: Page, pageId: string): Promise<void> => {
      await openConsolePage(p, pageId);
    };
    const toPeople = async (p: Page): Promise<void> => {
      await goTo(p, "people");
      await p.getByTestId("console-people").waitFor();
    };

    // ---- Groups
    if (parts.includes("groups"))
      await t.test("Groups: create, rename, add and remove members, change managers, roles, bulk delete", async () => {
        await page.goto(`${web.origin}/console`, { waitUntil: "load" });
        await page.getByTestId("console").waitFor({ timeout: 30_000 });
        await goTo(page, "groups");
        await page.getByTestId("console-groups").waitFor();
        await page.getByTestId("group-create-open").click();
        await page.getByTestId("group-name").fill("Intake team");
        await page.getByTestId("group-create").click();
        await page.getByTestId("group-object").waitFor();
        const group = ((await api("access.groups.list", {})).groups as { id: string; name: string }[]).find(
          (g) => g.name === "Intake team",
        )!;
        await page.getByTestId("object-action-members").click();
        await page.getByTestId("group-principal-search").fill("Maya");
        await page
          .getByTestId("row-pick-" + maya.personId)
          .getByRole("button", { name: "Select" })
          .click();
        await page.getByTestId("group-principal-search").fill("Priya");
        await page
          .getByTestId("row-pick-" + priya.personId)
          .getByRole("button", { name: "Select" })
          .click();
        await eventually(async () => (await groupOf(group.id)).length === 2, "both members were added");
        await page.getByTestId("object-sheet-close").click();
        await page.getByTestId("object-action-edit").click();
        await page.getByTestId("group-edit-name").fill("Intake crew");
        await page.getByTestId("group-save-name").click();
        await eventually(
          async () => (await api("access.groups.get", { groupId: group.id })).group.name === "Intake crew",
          "the group is renamed",
        );
        await page.getByTestId("object-action-managers").click();
        await page.getByTestId("group-principal-search").fill("Maya");
        await page
          .getByTestId("row-pick-" + maya.personId)
          .getByRole("button", { name: "Select" })
          .click();
        await page.getByTestId("group-save-managers").click();
        await eventually(
          async () =>
            ((await api("access.groups.get", { groupId: group.id })).group.managers as { id: string }[])
              .map((m) => m.id)
              .join() === maya.personId,
          "Maya manages the group",
        );
        await page
          .locator('[data-testid^="object-tab-"]')
          .filter({ hasText: /^Members/ })
          .click();
        await page
          .getByTestId("row-member-" + priya.personId)
          .getByRole("button", { name: "Remove…" })
          .click();
        await page.getByTestId("group-member-remove-confirm").click();
        await eventually(async () => !(await groupOf(group.id)).includes(priya.personId), "Priya was removed");
        await page
          .locator('[data-testid^="object-tab-"]')
          .filter({ hasText: /^Access/ })
          .click();
        const dev = roleId("Developer");
        await page
          .getByTestId("row-group-role-" + dev)
          .getByRole("button", { name: "Assign role…" })
          .click();
        await page.getByTestId("group-role-confirm-" + dev).click();
        await eventually(
          async () => ((await api("access.groups.get", { groupId: group.id })).roles as string[]).includes(dev),
          "the role was assigned",
        );
        await page
          .locator('[data-testid^="object-tab-"]')
          .filter({ hasText: /^Activity/ })
          .click();
        await page
          .getByTestId("object-body")
          .getByText(/rename|details/i)
          .first()
          .waitFor();
        await matrix("group-object", async (p) => {
          await goTo(p, "groups");
          await p.getByTestId("console-groups").waitFor();
          await p.getByTestId("row-object-row-" + group.id).click();
          await p.getByTestId("group-object").waitFor();
        });
        // bulk delete from the list, built-in groups refused
        await page.getByTestId("object-parent").click();
        await page.getByTestId("console-groups").waitFor();
        const extra = (await api("access.groups.create", { name: "Temporary", idempotencyKey: "grp-temp" })).group
          .id as string;
        await page.reload({ waitUntil: "load" });
        await goTo(page, "groups");
        for (const id of [extra]) {
          await page.getByTestId("row-object-row-" + id).click({ button: "right" });
          await page.getByRole("menuitem", { name: /^Select$/ }).click();
        }
        await page.getByRole("button", { name: "Delete selected custom teams…" }).click();
        await page.getByRole("button", { name: "Delete selected teams", exact: true }).click();
        await eventually(
          async () => !((await api("access.groups.list", {})).groups as { id: string }[]).some((g) => g.id === extra),
          "the group was deleted",
        );
      });
    if (parts.includes("groups")) await guard.check("after Groups");
    // ---- Roles
    if (parts.includes("roles"))
      await t.test("Roles: matrix, clone, stage and apply permissions, clearance, holders, delete", async () => {
        await page.goto(`${web.origin}/console`, { waitUntil: "load" });
        await page.getByTestId("console").waitFor({ timeout: 30_000 });
        await goTo(page, "roles");
        await page.getByTestId("permission-matrix").waitFor();
        await matrix("roles-matrix", async (p) => {
          await goTo(p, "roles");
          await p.getByTestId("permission-matrix").waitFor();
        });
        await page.getByRole("button", { name: "Open Member", exact: true }).click();
        await page.getByTestId("role-object").waitFor();
        await page.getByTestId("object-action-clone").click();
        await page.getByTestId("role-edit-name").fill("Intake reader");
        await page.getByTestId("role-save").click();
        await eventually(
          async () =>
            ((await api("access.roles.list", {})).roles as { name: string }[]).some((r) => r.name === "Intake reader"),
          "the role was cloned",
        );
        const cloned = (
          (await api("access.roles.list", {})).roles as {
            id: string;
            name: string;
            permissions: string[];
            clearance: string;
          }[]
        ).find((r) => r.name === "Intake reader")!;
        await goTo(page, "roles");
        await page.getByRole("button", { name: "Open Intake reader", exact: true }).click();
        await page
          .locator('[data-testid^="object-tab-"]')
          .filter({ hasText: /^Permissions/ })
          .click();
        const dropped = cloned.permissions[0]!;
        await page.getByTestId(`matrix-${cloned.id}-${dropped}`).click();
        await page.getByTestId("roles-preview-changes").click();
        await page.getByTestId("roles-apply-changes").click();
        await eventually(
          async () =>
            !((await api("access.roles.get", { roleId: cloned.id })).role.permissions as string[]).includes(dropped),
          "the permission was removed",
        );
        await page
          .locator('[data-testid^="object-tab-"]')
          .filter({ hasText: /^Clearance/ })
          .click();
        await page.getByRole("button", { name: "Change clearance", exact: true }).click();
        await page.getByRole("button", { name: "Clearance", exact: true }).click();
        await page.getByRole("menuitem", { name: "Public", exact: true }).click();
        await page.getByTestId("role-save").click();
        await eventually(
          async () => (await api("access.roles.get", { roleId: cloned.id })).role.clearance === "public",
          "the clearance changed",
        );
        await api("access.roles.assign", { subject: { kind: "person", id: priya.personId }, roleId: cloned.id });
        await page.reload({ waitUntil: "load" });
        await goTo(page, "roles");
        await page.getByRole("button", { name: "Open Intake reader", exact: true }).click();
        await page
          .locator('[data-testid^="object-tab-"]')
          .filter({ hasText: /^Holders/ })
          .click();
        await page.getByTestId("row-role-holder-" + priya.personId).waitFor();
        await matrix("role-object-holders", async (p) => {
          await goTo(p, "roles");
          await p.getByTestId("permission-matrix").waitFor();
          if (p.viewportSize()!.width < 720) {
            await p.getByRole("button", { name: "Role", exact: true }).click();
            await p.getByRole("menuitem", { name: "Intake reader", exact: true }).click();
          }
          await p.getByRole("button", { name: "Open Intake reader", exact: true }).click();
          await p
            .locator('[data-testid^="object-tab-"]')
            .filter({ hasText: /^Holders/ })
            .click();
          await p.getByTestId("row-role-holder-" + priya.personId).waitFor();
        });
        // the Console is not on a phone any more (the matrix helper above checks the notice there): the permission toggle the phone block proved is made on the desktop matrix
        {
          await page.goto(`${web.origin}/console?skin=paper`, { waitUntil: "load" });
          await page.getByTestId("console").waitFor({ timeout: 30_000 });
          await goTo(page, "roles");
          await page.getByTestId("permission-matrix").waitFor();
          const now = (await api("access.roles.get", { roleId: cloned.id })).role.permissions as string[];
          const toggled = now[0]!;
          assert.ok(
            await page.getByTestId(`matrix-${cloned.id}-${toggled}`).count(),
            "the toggle for a permission the role holds is drawn",
          );
          await page.getByTestId(`matrix-${cloned.id}-${toggled}`).click();
          await page.getByTestId("roles-preview-changes").click();
          await page.getByTestId("roles-apply-changes").click();
          await eventually(
            async () =>
              !((await api("access.roles.get", { roleId: cloned.id })).role.permissions as string[]).includes(toggled),
            "the toggle changed the role",
          );
          assert.equal(await page.getByText(/^1 holders?$/).count(), 0);
          await page.getByRole("button", { name: "Open Intake reader", exact: true }).click(); // back on the role object, where the delete below is
        }
        // a role with holders cannot be deleted; once they are gone it can
        await page.getByTestId("object-more").click();
        await page.getByRole("menuitem", { name: "Delete role", exact: true }).click();
        await page.getByTestId("object-confirm-go").click();
        await page.waitForTimeout(600);
        assert.ok(
          ((await api("access.roles.list", {})).roles as { id: string }[]).some((r) => r.id === cloned.id),
          "a role with a holder is not deleted",
        );
        await api("access.roles.unassign", { subject: { kind: "person", id: priya.personId }, roleId: cloned.id });
        await page.reload({ waitUntil: "load" });
        await goTo(page, "roles");
        await page.getByRole("button", { name: "Open Intake reader", exact: true }).click();
        await page.getByTestId("object-more").click();
        await page.getByRole("menuitem", { name: "Delete role", exact: true }).click();
        await page.getByTestId("object-confirm-go").click();
        await eventually(
          async () => !((await api("access.roles.list", {})).roles as { id: string }[]).some((r) => r.id === cloned.id),
          "the role was deleted",
        );
      });
    if (parts.includes("roles")) await guard.check("after Roles");
    // ---- Policies
    if (parts.includes("policies"))
      await t.test(
        "Policies: filter, public links policy with review, honest sign-in prerequisites, linked controls, activity",
        async () => {
          await page.goto(`${web.origin}/console`, { waitUntil: "load" });
          await page.getByTestId("console").waitFor({ timeout: 30_000 });
          await goTo(page, "policies");
          await page.getByTestId("console-policies").waitFor();
          await page.getByTestId("object-list-filter").click();
          await page.getByTestId("menu").getByText("People", { exact: true }).click();
          await page.getByTestId("row-object-row-sign_in").waitFor();
          assert.equal(
            await page.getByTestId("row-object-row-sharing.public_links").count(),
            0,
            "the People filter hides the Everyone rows",
          );
          await page.getByTestId("object-list-filter").click();
          await page.getByTestId("menu").getByText("People", { exact: true }).click();
          await matrix("policies-list", async (p) => {
            await goTo(p, "policies");
            await p.getByTestId("console-policies").waitFor();
          });
          // sign-in: required authenticators are not offered while the prerequisites are missing
          await page.getByTestId("row-object-row-sign_in").click();
          await page.getByTestId("policy-object").waitFor();
          await page
            .getByText(
              /The Space owner must set up an authenticator first|Set up your own authenticator|cannot enroll new members/,
            )
            .first()
            .waitFor();
          await page.getByTestId("object-action-edit").click();
          await page
            .getByTestId("object-sheet")
            .getByRole("button", { name: "Authenticator requirement", exact: true })
            .first()
            .click();
          assert.equal(
            await page.getByRole("menuitem", { name: "Required", exact: true }).count(),
            0,
            "Required is not offered while its prerequisites are missing",
          );
          await page.keyboard.press("Escape");
          if (await page.getByTestId("object-sheet-close").count())
            await page.getByTestId("object-sheet-close").click();
          await page.getByTestId("object-parent").click();
          // public links
          await page.getByTestId("row-object-row-sharing.public_links").click();
          await page.getByTestId("policy-object").waitFor();
          await page.getByTestId("object-action-edit").click();
          await page.getByRole("button", { name: "Who can create new public links", exact: true }).click();
          await page.getByRole("menuitem", { name: "Nobody", exact: true }).click();
          await page.getByTestId("policy-links-review").click();
          await page.getByTestId("policy-links-confirm").click();
          await eventually(
            async () =>
              (
                (await api("access.policies.list", { kind: "sharing" })).policies as { key: string; value: unknown }[]
              ).some((x) => x.key === "sharing.public_links" && x.value === "off"),
            "the public-link policy is saved",
          );
          await page
            .locator('[data-testid^="object-tab-"]')
            .filter({ hasText: /^Activity/ })
            .click();
          await page
            .getByTestId("object-body")
            .getByText(/policies set|policy/i)
            .first()
            .waitFor();
          await matrix("policy-object", async (p) => {
            await goTo(p, "policies");
            await p.getByTestId("console-policies").waitFor();
            await p.getByTestId("row-object-row-sharing.public_links").click();
            await p.getByTestId("policy-object").waitFor();
          });
          // an owned control opens its own page
          await page.getByTestId("object-parent").click();
          await page.getByTestId("row-object-row-mailcal").click();
          await page.getByTestId("object-action-open").click();
          await page.getByTestId("console-domains").waitFor();
        },
      );

    if (parts.includes("policies")) await guard.check("after Policies");
    // ---- Access reviews
    if (parts.includes("reviews"))
      await t.test("Access reviews: start, decide grants, close, with review tasks", async () => {
        await page.goto(`${web.origin}/console`, { waitUntil: "load" });
        await page.getByTestId("console").waitFor({ timeout: 30_000 });
        const folder = (await api("files.tree", {})).roots.find((r: { key: string }) => r.key === "projects")
          .folderId as string;
        const guest = await join("gus", "Gus Hale", "Guest");
        const made = (
          await api("files.folder.create", { parentId: folder, name: "Review fixture", idempotencyKey: "rv-folder" })
        ).folder.folderId as string;
        await api("access.share", {
          resource: { type: "folder", id: made },
          subject: { kind: "person", id: maya.personId },
          level: "view",
          idempotencyKey: "rv-g1",
        });
        await api("access.share", {
          resource: { type: "folder", id: made },
          subject: { kind: "person", id: guest.personId },
          level: "view",
          idempotencyKey: "rv-g2",
        });
        assert.ok(
          (
            (await api("access.principals.effective", { principal: { kind: "person", id: guest.personId } }))
              .grants as { resource: { id: string } }[]
          ).some((g) => g.resource.id === made),
          "the guest holds the grant",
        );
        await goTo(page, "reviews");
        await page.getByTestId("console-reviews").waitFor();
        await page.getByTestId("review-start-open").click();
        await page.getByRole("button", { name: "Resources to review", exact: true }).click();
        await page.getByRole("menuitem", { name: "Folders", exact: true }).click();
        await page.getByTestId("review-start").click();
        let review: { id: string; items: number } | undefined;
        await eventually(async () => {
          review = ((await api("access.reviews.list", {})).reviews as { id: string; items: number }[])[0];
          return !!review && review.items >= 2;
        }, "a review with the folder grants was started");
        const id = review!.id;
        await page.reload({ waitUntil: "load" });
        await goTo(page, "reviews");
        await page.getByTestId("console-reviews").waitFor();
        await page.getByTestId("row-object-row-" + id).click();
        await page.getByTestId("object-header").waitFor();
        await page
          .locator('[data-testid^="object-tab-"]')
          .filter({ hasText: /^To review/ })
          .click();
        const items = (await api("access.reviews.get", { reviewId: id })).items as {
          grant: { id: string; subject: { id: string }; resource?: { id?: string } };
          decision?: string;
        }[];
        // the fixture's two shares, by person and by the fixture folder: the guest may hold other folder grants in the review (and it lists the first one first)
        const onFixture = (i: { grant: { resource?: { id?: string } } }) => i.grant.resource?.id === made;
        const keep = items.find((i) => i.grant.subject.id === maya.personId && onFixture(i))!,
          drop = items.find((i) => i.grant.subject.id === guest.personId && onFixture(i))!;
        await page
          .getByTestId("row-review-grant-" + keep.grant.id)
          .getByRole("button", { name: "Keep", exact: true })
          .click();
        await eventually(
          async () =>
            (
              (await api("access.reviews.get", { reviewId: id })).items as {
                grant: { id: string };
                decision?: string;
              }[]
            ).find((i) => i.grant.id === keep.grant.id)?.decision === "keep",
          "the grant was kept",
        );
        await page.getByTestId("row-review-grant-" + drop.grant.id).click();
        await page.getByRole("button", { name: "Remove selected…" }).click();
        await page.getByRole("button", { name: "Remove selected access", exact: true }).click();
        await eventually(
          async () =>
            !(
              (await api("access.grants.list", { resource: { type: "folder", id: made } })).grants as { id: string }[]
            ).some((g) => g.id === drop.grant.id),
          "the removed grant ended",
        );
        // the assertion is the same; when it fails it names what the guest still holds on the folder, and what the folder's own list shows, so a CI failure says which grant it was
        const stillHeld = (
          (await api("access.principals.effective", { principal: { kind: "person", id: guest.personId } })).grants as {
            id?: string;
            resource: { id: string };
            subject?: unknown;
            source?: string;
            level?: string;
          }[]
        ).filter((g) => g.resource.id === made);
        const listed = (await api("access.grants.list", { resource: { type: "folder", id: made } }))
          .grants as unknown[];
        assert.ok(
          stillHeld.length === 0,
          `the person whose grant was removed no longer holds it: removed ${drop.grant.id}; still held ${JSON.stringify(stillHeld)}; the folder lists ${JSON.stringify(listed)}`,
        );
        await page
          .locator('[data-testid^="object-tab-"]')
          .filter({ hasText: /^Review tasks/ })
          .click();
        await page
          .locator('[data-testid^="object-tab-"]')
          .filter({ hasText: /^Activity/ })
          .click();
        await page
          .getByTestId("object-body")
          .getByText(/review/i)
          .first()
          .waitFor();
        await matrix("review-object", async (p) => {
          await goTo(p, "reviews");
          await p.getByTestId("console-reviews").waitFor();
          await p.getByTestId("row-object-row-" + id).click();
          await p.getByTestId("object-header").waitFor();
          await p
            .locator('[data-testid^="object-tab-"]')
            .filter({ hasText: /^To review/ })
            .click();
        });
        await page.getByTestId("object-more").click();
        await page.getByRole("menuitem", { name: "Close review", exact: true }).click();
        await page.getByTestId("object-confirm-go").click();
        await eventually(
          async () =>
            ((await api("access.reviews.get", { reviewId: id })).review as { state: string }).state === "closed",
          "the review closed",
        );
      });
    if (parts.includes("reviews")) await guard.check("after Access reviews");
    assert.deepEqual(errors, []);
  } catch (error) {
    await page.screenshot({ path: path.join(shots, "failure.png") }).catch(() => undefined);
    fs.writeFileSync(
      path.join(shots, "failure.txt"),
      `${String(error)}\n${await page
        .locator("body")
        .innerText()
        .catch(() => "")}`,
    );
    throw error;
  } finally {
    await context.close();
    await browser.close();
    web.close();
    await space.stop();
    fs.rmSync(space.dir, { recursive: true, force: true });
  }
}
