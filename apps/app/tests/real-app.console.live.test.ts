// The Console in its place in the shell, against a real daemon (split from real-app.e2e.test.ts on 11 Nov 2026: with this walk inside it, that file ran past its 120 s cap on a busy runner).
// A fresh Space is claimed the way a person claims one, then the Console pages for backups, devices, people, roles, groups and grants are driven with real capabilities.
// Needs a Chromium (CHROME_BIN, or playwright-core's own) and a web export (VYRE_APP_DIST; without it the test skips). VYRE_REQUIRE_CHROME=1 turns a missing Chromium into a failure.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createCapCaller } from "../../../client/src/gateway/index.ts";
import { routes } from "../../../generated/routes.ts";
import { bootFreshSpace, claimOnEdge, edge, dismissOnboarding } from "./real-app-harness.test.ts";

test("the real app on a booted daemon: the Console uses real backup, device and access capabilities", async (t) => {
  if (!process.env["VYRE_APP_DIST"]) {
    t.skip("VYRE_APP_DIST is not set: the walks job runs this test after the production export");
    return;
  }
  const pw = await import("playwright-core");
  const chromium = pw.chromium ?? (pw as unknown as { default: typeof pw }).default.chromium;
  const exe = process.env["CHROME_BIN"] || chromium.executablePath();
  if (!fs.existsSync(exe)) {
    if (process.env["VYRE_REQUIRE_CHROME"] === "1") assert.fail(`no Chromium at ${exe}`);
    t.skip("no Chromium on this machine");
    return;
  }
  const space = await bootFreshSpace(undefined, true);
  const web = await edge(process.env["VYRE_APP_DIST"] ?? "", space.url);
  const browser = await chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // The skin is chosen in Cmd-K: the window changes at once and the page under it stays as it is, so a step can shoot the same screen in another skin and carry on.
  const pickSkin = async (name: string): Promise<void> => {
    await page.getByTestId("title-search").click();
    await page.getByTestId("cmdk-input").fill("> skin");
    await page.getByTestId("cmdk-list").getByText(name, { exact: true }).click();
    await page.getByTestId("cmdk").waitFor({ state: "detached" });
  };
  /** The Console is not on a phone (it opens on a computer, mobile-map.ts desktopLine): a phone window on the same address says so and does not overflow. A second window, so the staged work in this one stays. */
  const phoneConsole = async (shot: string): Promise<void> => {
    const phone = await ctx.newPage();
    try {
      await phone.setViewportSize({ width: 390, height: 844 });
      await phone.goto(page.url(), { waitUntil: "load" });
      await phone.getByText(/The Console opens on a computer/).waitFor({ timeout: 20_000 });
      await phone.screenshot({ path: `shots-evidence/console/${shot}.png` });
      assert.ok(
        await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `the phone notice for ${shot} does not overflow horizontally`,
      );
    } finally {
      await phone.close();
    }
  };

  try {
    await page.goto(claimOnEdge(space.claim ?? "", web.origin), { waitUntil: "load" });
    await page.getByTestId("claim-name").fill("Olivia Owner");
    await page.getByTestId("claim-username").fill("olivia");
    await page.getByTestId("claim-password").fill("correct horse battery 9");
    await page.getByTestId("claim-confirm").fill("correct horse battery 9");
    await page.getByTestId("claim-next").click();
    await page.getByTestId("claim-create").click();
    await dismissOnboarding(page);
    await page.getByTestId("shell").waitFor({ timeout: 30_000 });
    await t.test("6c Console uses real backup, device and access capabilities in its place in the shell", async () => {
      const token = await page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem("vyre.session.v1") ?? "{}");
        return saved.sessions?.[location.origin]?.token ?? saved.token;
      });
      const api = createCapCaller({ baseUrl: web.origin, token: () => token, routes: async () => routes });
      const backupDir = fs.mkdtempSync("/tmp/vyre-console-backups-");
      const openConsole = async (screen: string): Promise<void> => {
        await page.goto(`${web.origin}/console#screen=${screen}`, { waitUntil: "load" });
        await page.getByTestId("console").waitFor({ timeout: 15_000 });
        assert.equal(await page.getByTestId("shell").count(), 1, "the Console is a place in the shell");
      };
      try {
        await openConsole("console.backups");
        await page.getByTestId("backup-edit").click();
        await page.getByTestId("backup-path").fill(backupDir);
        await page.getByTestId("backup-sheet").getByRole("button", { name: "Save", exact: true }).click();
        await page.getByText("Backup target saved", { exact: true }).waitFor();
        page.on("response", async (response) => {
          if (new URL(response.url()).pathname === "/v1/backup/run" && response.status() >= 400)
            console.log(`backup refusal: ${await response.text()}`);
        });
        await page.getByTestId("backup-run").click();
        const restore = page.locator('[data-testid^="restore-bkp_"]').first();
        await restore.waitFor({ timeout: 20_000 }).catch(async (error) => {
          console.log(
            `backup run: list=${JSON.stringify(await api("backup.list", {}))}, screen=${(await page.locator("body").innerText()).replace(/\s+/g, " ").slice(-1200)}`,
          );
          throw error;
        });
        const backupId = (await restore.getAttribute("data-testid"))!.replace("restore-", "");
        await page.getByTestId(`verify-${backupId}`).click();
        await page.getByText("Backup verified", { exact: true }).waitFor({ timeout: 20_000 });
        await restore.click();
        await page.getByTestId("backup-restore-confirm").waitFor();
        fs.mkdirSync("shots-evidence/console", { recursive: true });
        await page.screenshot({ path: "shots-evidence/console/restore-confirm.png" });
        await page.getByTestId("backup-restore-confirm").click();
        await page
          .getByText("Restore requested. A staged restore takes effect when the server restarts.", { exact: true })
          .waitFor({ timeout: 20_000 });
        const pair = (await api("identity.pair_create", { purpose: "app", idempotencyKey: "e2e.console.pair" })) as {
          code: string;
        };
        const anonymous = createCapCaller({ baseUrl: web.origin, token: () => null, routes: async () => routes });
        const second = (await anonymous("identity.pair_redeem", {
          code: pair.code,
          deviceName: "Console revocation proof",
          deviceClass: "desktop",
        })) as { session: { token: string; deviceId: string } };
        await openConsole("devices.sessions");
        await page
          .getByTestId(`row-console-device-${second.session.deviceId}`)
          .getByRole("button", { name: "Revoke…", exact: true })
          .click();
        await page.getByTestId("console-revoke-confirm").click();
        await page.getByText("Revoked", { exact: true }).waitFor();
        const secondApi = createCapCaller({
          baseUrl: web.origin,
          token: () => second.session.token,
          routes: async () => routes,
        });
        await assert.rejects(secondApi("identity.whoami", {}));
        await api("identity.whoami", {});
        await page.screenshot({ path: "shots-evidence/console/devices.png" });
        assert.equal(
          ((await api("spaces.get", {})) as { space: { address?: { host: string } } }).space.address?.host,
          new URL(space.url).host,
        );
        await openConsole("access.people");
        const roles = (await api("access.roles.list", {})) as {
          roles: { id: string; name: string; permissions: string[] }[];
        };
        const member = roles.roles.find((role) => /member/i.test(role.name))!;
        await page.getByTestId("console-invite-open").click();
        await page.getByTestId("invite-sheet").waitFor();
        await page.getByRole("button", { name: "Role", exact: true }).click();
        await page.getByRole("menuitem", { name: member.name, exact: true }).click();
        await page.getByTestId("invite-sheet").getByRole("button", { name: "Create invite", exact: true }).click();
        await page.getByTestId("console-invite-link").waitFor();
        // the row holds its label, the link and a Copy button (first-hour fix, 11 Nov 2026): the link is the one address in it
        const inviteRow = await page.getByTestId("console-invite-link").innerText();
        const inviteLinks = inviteRow.match(/https?:\/\/\S+/g) ?? [];
        assert.equal(inviteLinks.length, 1, `one link in the invite row: ${inviteRow}`);
        assert.equal(new URL(inviteLinks[0]!).host, new URL(space.url).host);
        const lifecycleCode = decodeURIComponent(new URL(inviteLinks[0]!).pathname.split("/").pop() ?? "");
        await page.getByTestId("invite-sheet").getByRole("button", { name: "Done", exact: true }).click();
        await page.getByTestId("invite-sheet").waitFor({ state: "detached" });
        const lifecycleKeys = {
          personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
          publicKey: "cHVibGljLWtleQ==",
          privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
          spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
        };
        const lifecycle = (await anonymous("members.accept", {
          code: lifecycleCode,
          username: "console.lifecycle",
          displayName: "Lifecycle Person",
          password: "lifecycle old password 9",
          keys: lifecycleKeys,
          deviceName: "Lifecycle client",
          deviceClass: "web",
        })) as { personId: string; token: string };
        let lifecycleApi = createCapCaller({
          baseUrl: web.origin,
          token: () => lifecycle.token,
          routes: async () => routes,
        });
        const ownedProject = (await lifecycleApi("projects.create", {
          type: "project",
          title: "Lifecycle handoff project",
          idempotencyKey: "lifecycle-owned-project",
        })) as { projectId: string; folderId: string };
        await page.getByTestId(`row-object-row-console-person-${lifecycle.personId}`).click();
        await page.getByRole("button", { name: "Suspend…", exact: true }).click();
        await page.getByTestId("person-suspend-confirm").click();
        await page.getByText("Person suspended", { exact: true }).waitFor();
        await assert.rejects(lifecycleApi("identity.whoami", {}));
        assert.equal(
          (
            (await api("access.principals.get", { principal: { kind: "person", id: lifecycle.personId } })) as {
              principal: { status: string };
            }
          ).principal.status,
          "suspended",
        );
        await page.reload();
        await page.getByTestId(`row-object-row-console-person-${lifecycle.personId}`).click();
        await page.getByTestId("person-reactivate").click();
        await page.getByText("Person reactivated", { exact: true }).waitFor();
        const restored = (await anonymous("identity.sign_in", {
          username: "console.lifecycle",
          password: "lifecycle old password 9",
          deviceName: "Lifecycle restored",
          deviceClass: "web",
        })) as { session: { token: string } };
        lifecycleApi = createCapCaller({
          baseUrl: web.origin,
          token: () => restored.session.token,
          routes: async () => routes,
        });
        await lifecycleApi("identity.whoami", {});
        assert.equal(
          (
            (await api("access.principals.get", { principal: { kind: "person", id: lifecycle.personId } })) as {
              principal: { name: string };
            }
          ).principal.name,
          "Lifecycle Person",
        );
        await page.getByTestId("person-reset-open").click();
        await page.getByTestId("person-reset-review").click();
        assert.ok(
          !(await page.getByTestId("person-reset-flow").innerText()).includes(lifecycle.personId),
          "risk review uses the verified name, not an internal id",
        );
        await page.screenshot({ path: "shots-evidence/console/person-reset-impact.png" });
        await page.getByTestId("person-reset-confirm").click();
        await page.getByTestId("person-reset-code").waitFor();
        const issuedCode = await page.getByTestId("person-reset-code").innerText();
        assert.ok(
          !(await page.evaluate((code) => JSON.stringify(localStorage).includes(code), issuedCode)),
          "reset code stays out of device storage",
        );
        assert.ok(!page.url().includes(issuedCode));
        assert.ok(
          !JSON.stringify(await api("audit.list", { limit: 100 })).includes(issuedCode),
          "reset credential never enters audit metadata",
        );
        await assert.rejects(lifecycleApi("identity.whoami", {}));
        await page.getByTestId("person-reset-hide").click();
        assert.equal(await page.getByTestId("person-reset-code").count(), 0);
        const resetMember = (await anonymous("identity.reset_complete", {
          resetCode: issuedCode,
          newPassword: "lifecycle new password 9",
          keys: lifecycleKeys,
          deviceName: "Lifecycle reset",
          deviceClass: "web",
        })) as { session: { token: string } };
        lifecycleApi = createCapCaller({
          baseUrl: web.origin,
          token: () => resetMember.session.token,
          routes: async () => routes,
        });
        await lifecycleApi("identity.whoami", {});
        await page.getByTestId("person-remove-review").click();
        const offboard = (await api("members.remove_preview", { personId: lifecycle.personId })) as {
          items: { kind: string; count: number }[];
        };
        assert.ok(
          offboard.items.some((item) => item.kind === "projects" && item.count > 0),
          "real owned project is part of the removal plan",
        );
        await page.getByTestId("person-remove-impact").click();
        await page.screenshot({ path: "shots-evidence/console/person-removal-impact.png" });
        await page.getByTestId("person-remove-confirm").click();
        await page.getByTestId("person-lifecycle").getByText("removed", { exact: true }).waitFor(); // the sentence "This person was removed..." is now the tooltip of the info mark, so the status row is what the page shows
        await assert.rejects(lifecycleApi("identity.whoami", {}));
        assert.equal(
          (
            (await api("access.principals.get", { principal: { kind: "person", id: lifecycle.personId } })) as {
              principal: { status: string };
            }
          ).principal.status,
          "removed",
        );
        const handed = (await api("projects.get", { projectId: ownedProject.projectId })) as {
          project: { lead?: string };
        };
        assert.equal(
          handed.project.lead,
          ((await api("identity.whoami", {})) as { principal: { id: string } }).principal.id,
          "project lead follows the reviewed handoff",
        );
        await page.reload();
        await page.getByTestId(`row-object-row-console-person-${lifecycle.personId}`).click();
        await page.getByTestId("person-lifecycle").getByText("removed", { exact: true }).waitFor(); // the sentence "This person was removed..." is now the tooltip of the info mark, so the status row is what the page shows
        await page.screenshot({ path: "shots-evidence/console/person-removed.png" });
        await openConsole("access.roles");
        await page.getByTestId("permission-matrix").waitFor();
        await page.screenshot({ path: "shots-evidence/console/roles-matrix.png" });
        await page.getByRole("button", { name: "Open Member", exact: true }).click();
        await page.getByRole("button", { name: "Clone role", exact: true }).click();
        await page.getByTestId("role-edit-name").fill("Release role proof");
        await page.getByTestId("role-save").click();
        await page.getByText("Role cloned", { exact: true }).waitFor();
        const cloned = (
          (await api("access.roles.list", {})) as { roles: { id: string; name: string; permissions: string[] }[] }
        ).roles.find((role) => role.name === "Release role proof")!;
        await openConsole("access.roles");
        await page.getByRole("button", { name: "Open Release role proof", exact: true }).click();
        await page.getByRole("tab", { name: /^Permissions/ }).click();
        const removedPermission = member.permissions[0]!;
        await page.getByTestId(`matrix-${cloned.id}-${removedPermission}`).click();
        await page.getByTestId("roles-preview-changes").click();
        await page.getByTestId("roles-apply-changes").click();
        await page.getByText("Role permissions updated", { exact: true }).waitFor();
        const changedRole = (await api("access.roles.get", { roleId: cloned.id })) as {
          role: { permissions: string[] };
          lastChange: { before: string[]; after: string[] };
        };
        assert.ok(!changedRole.role.permissions.includes(removedPermission));
        assert.ok(changedRole.lastChange.before.includes(removedPermission));
        assert.ok(!changedRole.lastChange.after.includes(removedPermission));
        await page.reload({ waitUntil: "load" });
        await page.getByTestId("role-object").waitFor();
        await page.getByRole("tab", { name: /^Permissions/ }).click();
        await page.getByText("Last permission change", { exact: true }).waitFor();
        await page.screenshot({ path: "shots-evidence/console/roles.png" });
        await openConsole("access.groups");
        await page.getByTestId("group-list").focus();
        await page.keyboard.press("ArrowDown");
        assert.equal(
          await page.getByTestId("group-object").count(),
          0,
          "Arrow movement focuses a list row before opening an object",
        );
        await page.keyboard.press("Space");
        await page.getByText("1 selected", { exact: true }).waitFor();
        await page.keyboard.press("Shift+F10");
        await page.getByText("Open", { exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await page.getByTestId("group-create-open").click();
        await page.getByTestId("group-name").fill("Release group proof");
        await page.getByTestId("group-create").click();
        await page.getByTestId("group-object").waitFor();
        const createdGroup = (
          (await api("access.groups.list", { q: "Release group proof" })) as { groups: { id: string }[] }
        ).groups[0]!;
        await page.getByRole("button", { name: "Add members", exact: true }).click();
        await page.getByTestId("object-sheet").getByRole("button", { name: "Select", exact: true }).first().click();
        await page.getByText("Member added", { exact: true }).waitFor();
        await page.getByTestId("object-sheet-close").click();
        await page.getByRole("button", { name: "Change managers", exact: true }).click();
        await page.getByTestId("object-sheet").getByRole("button", { name: "Select", exact: true }).first().click();
        await page.getByTestId("group-save-managers").click();
        await page.getByText("Managers updated", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Rename", exact: true }).click();
        await page.getByTestId("group-edit-name").fill("Release reviewers");
        await page.getByTestId("group-save-name").click();
        await page.getByText("Team renamed", { exact: true }).waitFor();
        await page.getByRole("tab", { name: "Access", exact: true }).click();
        await page
          .getByTestId(`row-group-role-${member.id}`)
          .getByRole("button", { name: "Assign role…", exact: true })
          .click();
        await page.getByTestId(`group-role-confirm-${member.id}`).click();
        await page.getByText("Team role updated", { exact: true }).waitFor();
        await page.screenshot({ path: "shots-evidence/console/groups-access.png" });
        let groupProof = (await api("access.groups.get", { groupId: createdGroup.id })) as {
          group: { name: string; members: unknown[]; managers: unknown[] };
          roles: string[];
        };
        assert.equal(groupProof.group.name, "Release reviewers");
        assert.equal(groupProof.group.members.length, 1);
        assert.equal(groupProof.group.managers.length, 1);
        assert.ok(groupProof.roles.includes(member.id));
        await page.reload({ waitUntil: "load" });
        await page.getByTestId("group-object").waitFor();
        await page.getByRole("tab", { name: "Activity", exact: true }).click();
        await page.getByText("Team details changed", { exact: true }).first().waitFor();
        await page.getByText("Role assigned", { exact: true }).waitFor();
        await page.screenshot({ path: "shots-evidence/console/groups-activity.png" });
        await pickSkin("Obsidian");
        await page.screenshot({ path: "shots-evidence/console/groups-dark.png" });
        await phoneConsole("groups-phone");
        await pickSkin("Vyre");
        await page.getByTestId("object-tab-members").click();
        await page.getByRole("button", { name: "Remove…", exact: true }).click();
        await page.getByTestId("group-member-remove-confirm").click();
        await page.getByText("Member removed", { exact: true }).waitFor();
        groupProof = (await api("access.groups.get", { groupId: createdGroup.id })) as typeof groupProof;
        assert.equal(groupProof.group.members.length, 0);
        await page.getByTestId("object-more").click();
        await page.getByText("Delete team", { exact: true }).click();
        await page.getByTestId("object-confirm").waitFor();
        assert.match(await page.getByTestId("object-confirm").innerText(), /cannot be undone/);
        await page.getByTestId("object-confirm-go").click();
        await page.getByTestId("group-list").waitFor();
        assert.equal(
          ((await api("access.groups.list", { q: "Release reviewers" })) as { groups: unknown[] }).groups.length,
          0,
        );
        const project = (await api("projects.create", {
          type: "project",
          title: "Console access proof",
          idempotencyKey: "e2e.console.resource",
        })) as { folderId: string };
        await openConsole("access.grants");
        await page.getByRole("button", { name: "Filter by resource", exact: true }).click();
        await page.getByTestId("grant-filter-search").fill("Console access proof");
        await page.getByTestId(`row-grant-filter-${project.folderId}`).click();
        await page.getByTestId("grant-create-open").click();
        await page.getByRole("button", { name: "Choose subject", exact: true }).click();
        await page.getByRole("button", { name: "Subject kind", exact: true }).click();
        await page.getByTestId("menu-item-Role").click();
        await page.getByTestId("grant-subject-picker-search").fill("Member");
        await page.getByTestId(`row-grant-subject-picker-${member.id}`).click();
        await page.getByTestId("grant-add").click();
        await page.getByTestId("grant-save-confirm").click();
        await page.getByText("Access granted", { exact: true }).waitFor();
        const grants = (await api("access.grants.list", { resource: { type: "folder", id: project.folderId } })) as {
          grants: { id: string; subject: { kind: string; id: string }; conditions: { expiresAt?: number } }[];
        };
        const grant = grants.grants.find((item) => item.subject.kind === "role" && item.subject.id === member.id)!;
        assert.ok(grant);
        await page.getByTestId(`row-object-row-${grant.id}`).click();
        await page.getByRole("button", { name: "Edit access", exact: true }).click();
        await page.getByTestId("object-sheet").locator('button[aria-label="Grant expiry"]').click();
        await page.getByTestId("menu-item-In one week").click();
        await page.getByTestId("grant-add").click();
        await page.getByTestId("grant-save-confirm").click();
        await page.getByTestId("object-sheet").waitFor({ state: "detached" });
        await page
          .getByTestId("grant-object")
          .getByTestId("object-body")
          .getByText("Grant updated", { exact: true })
          .waitFor();
        const afterEdit = (await api("access.grants.list", {
          resource: { type: "folder", id: project.folderId },
        })) as typeof grants;
        const expiry = afterEdit.grants.find((row) => row.id === grant.id)!.conditions.expiresAt!;
        assert.ok(expiry > Date.now() + 6 * 86400000);
        await page.screenshot({ path: "shots-evidence/console/grant-expiry.png" });
        await page.reload();
        await page.getByTestId("grants-list").waitFor();
        assert.equal(
          (
            (await api("access.grants.list", { resource: { type: "folder", id: project.folderId } })) as typeof grants
          ).grants.find((row) => row.id === grant.id)!.conditions.expiresAt,
          expiry,
        );
        await page
          .getByTestId(`row-object-row-${grant.id}`)
          .getByRole("button", { name: "Revoke…", exact: true })
          .click();
        await page.getByTestId("grant-revoke-confirm").click();
        await page.getByText("Grant revoked", { exact: true }).waitFor();
        await api("schema.apply", {
          idempotencyKey: "e2e.grant.conditions.type",
          ops: [
            {
              op: "type.create",
              type: "grant_conditions",
              def: {
                title: "Grant conditions proof",
                plural: "Grant conditions proofs",
                icon: "table",
                titleField: "name",
                fields: [
                  { key: "name", title: "Name", type: "text" },
                  { key: "secret", title: "Secret", type: "text" },
                ],
              },
            },
          ],
        });
        await page.getByTestId("grant-create-open").click();
        await page.getByRole("button", { name: "Choose resource", exact: true }).click();
        await page.getByRole("button", { name: "Resource kind", exact: true }).click();
        await page.getByTestId("menu-item-Record types").click();
        await page.getByTestId("grant-resource-picker").getByText("Grant conditions proof", { exact: true }).click();
        await page.getByRole("button", { name: "Choose subject", exact: true }).click();
        await page.getByRole("button", { name: "Subject kind", exact: true }).click();
        await page.getByTestId("menu-item-Role").click();
        await page.getByTestId("grant-subject-picker-search").fill("Member");
        await page.getByTestId(`row-grant-subject-picker-${member.id}`).click();
        await page.getByRole("button", { name: "Rows available", exact: true }).click();
        await page.getByTestId("menu-item-Match record fields").click();
        await page.getByTestId("grant-condition-add").click();
        await page.getByTestId("grant-condition-value-0").fill("Allowed");
        await page.getByRole("button", { name: "Hidden fields", exact: true }).click();
        await page.getByTestId("menu-item-Choose fields to hide").click();
        await page.getByText("Secret", { exact: true }).click();
        await page.getByRole("button", { name: "Sensitivity ceiling", exact: true }).click();
        await page.getByTestId("menu-item-Public").click();
        await page.getByRole("button", { name: "Access window", exact: true }).click();
        await page.getByTestId("menu-item-Set UTC start and end").click();
        const from = new Date(Date.now() - 60000).toISOString().slice(0, 16).replace("T", " "),
          to = new Date(Date.now() + 86400000).toISOString().slice(0, 16).replace("T", " ");
        await page.getByTestId("grant-window-from").fill(from);
        await page.getByTestId("grant-window-to").fill(to);
        await page.screenshot({ path: "shots-evidence/console/grant-conditions.png", fullPage: true });
        await pickSkin("Obsidian");
        await page.getByTestId("grant-window-to").scrollIntoViewIfNeeded();
        await page.screenshot({ path: "shots-evidence/console/grant-conditions-dark.png" });
        await phoneConsole("grant-conditions-phone");
        await pickSkin("Vyre");
        await page.getByTestId("grant-add").click();
        await page.getByTestId("grant-save-confirm").click();
        await page
          .getByText("Access granted", { exact: true })
          .waitFor({ timeout: 5000 })
          .catch(async (error) => {
            console.log("grant conditions save: " + (await page.locator("body").innerText()).slice(-1800));
            throw error;
          });
        const conditionReadback = (await api("access.grants.list", {
          resource: { type: "record_type", id: "grant_conditions" },
        })) as {
          grants: {
            id: string;
            conditions: {
              rowFilter: unknown;
              hiddenFields: string[];
              labelCeiling: string;
              window: { from: number; to: number };
            };
          }[];
        };
        const bounded = conditionReadback.grants[0]!;
        assert.deepEqual(bounded.conditions.rowFilter, { field: "name", op: "eq", value: "Allowed" });
        assert.deepEqual(bounded.conditions.hiddenFields, ["secret"]);
        assert.equal(bounded.conditions.labelCeiling, "public");
        assert.equal(bounded.conditions.window.from, Date.parse(from.replace(" ", "T") + ":00Z"));
        await page.reload();
        await page.getByTestId("grants-list").waitFor();
        const persisted = (await api("access.grants.list", {
          resource: { type: "record_type", id: "grant_conditions" },
        })) as typeof conditionReadback;
        assert.deepEqual(persisted.grants[0]!.conditions, bounded.conditions);
        await api("access.unshare", { grantId: bounded.id });
        const templateAgent = (await api("agents.create", {
          name: "Template proof assistant",
          computer: false,
          idempotencyKey: "e2e.template.agent",
        })) as { agent: { agentId: string; folderId: string } };
        await openConsole("console.agent-template");
        await page.getByTestId("console-agent-template").waitFor();
        await page.getByTestId("template-file-new").click();
        await page.getByTestId("template-file-name").fill("RELEASE.md");
        await page
          .getByTestId("template-file-content")
          .fill("# Release checklist\nVerify the release before publishing.\n");
        await page.getByTestId("template-file-save").click();
        const templateRoot = (
          (await api("files.tree", {})) as { roots: { key: string; folderId?: string }[] }
        ).roots.find((root) => root.key === "agent_template")!.folderId!;
        await page.getByTestId("row-template-file-RELEASE.md").waitFor();
        const templateListing = (await api("files.list", { section: "space", folder: templateRoot })) as {
          files: { fileId: string; version: number; name: string }[];
        };
        const templateFile = templateListing.files.find((file) => file.name === "RELEASE.md")!;
        assert.ok(templateFile);
        await page
          .getByTestId(`row-template-edit-${templateFile.fileId}`)
          .getByRole("button", { name: "Edit text", exact: true })
          .click();
        await page
          .getByTestId("template-file-content")
          .fill("# Release checklist\nVerify and record the release evidence.\n");
        await page.getByTestId("template-file-save").click();
        await page.getByTestId("template-text-editor").waitFor({ state: "detached" });
        assert.match(
          ((await api("files.read", { fileId: templateFile.fileId, as: "text" })) as { text: string }).text,
          /record the release evidence/,
        );
        await page.reload();
        await page.getByTestId("console-agent-template").waitFor();
        await page.getByTestId("row-template-file-RELEASE.md").waitFor();
        await page.getByRole("button", { name: "Target agent", exact: true }).click();
        await page.getByTestId("menu-item-Template proof assistant").click();
        await page.getByTestId("template-preview").click();
        await page.getByRole("button", { name: "Update agents", exact: true }).waitFor();
        await page.screenshot({ path: "shots-evidence/console/template-files-preview.png" });
        await pickSkin("Obsidian");
        await page.getByTestId("template-preview").scrollIntoViewIfNeeded();
        await page.screenshot({ path: "shots-evidence/console/template-files-dark.png" });
        await phoneConsole("template-files-phone");
        await pickSkin("Vyre");
        await page.getByRole("button", { name: "Update agents", exact: true }).click();
        await page.getByText("Defaults applied", { exact: true }).waitFor();
        const appliedFiles = (await api("files.list", { section: "space", folder: templateAgent.agent.folderId })) as {
          files: { fileId: string; name: string }[];
        };
        const appliedFile = appliedFiles.files.find((file) => file.name === "RELEASE.md")!;
        assert.ok(appliedFile, "one-agent apply creates the actual template file in the target agent home");
        assert.match(
          ((await api("files.read", { fileId: appliedFile.fileId, as: "text" })) as { text: string }).text,
          /record the release evidence/,
        );
        await openConsole("console.machines&page=agentcomputers");
        const hostHealth = (await api("computers.health", {})) as { state: string; runtime?: string };
        const hostState = hostHealth.state;
        const hostLabel =
          hostHealth.runtime === "missing" && hostState === "healthy"
            ? "No container runtime"
            : hostState === "down"
              ? "Host unavailable"
              : hostState === "degraded"
                ? "Host needs attention"
                : "Host ready";
        await page.getByText(hostLabel, { exact: true }).waitFor();
        assert.equal(
          await page.getByTestId("computer-new").count(),
          0,
          "Agent computers lists the old desktops; nothing offers to make a new one",
        );
        await page.screenshot({ path: "shots-evidence/console/computer-host-unavailable.png" });
        await openConsole("access.grants");
        const reviewKeep = (await api("access.share", {
          resource: { type: "folder", id: project.folderId },
          subject: { kind: "role", id: cloned.id },
          level: "view",
          idempotencyKey: "e2e.review.keep",
        })) as { grant: { id: string } };
        const developer = (
          (await api("access.roles.list", {})) as { roles: { id: string; name: string }[] }
        ).roles.find((role) => role.name === "Developer")!;
        const reviewRemove = (await api("access.share", {
          resource: { type: "folder", id: project.folderId },
          subject: { kind: "role", id: developer.id },
          level: "view",
          idempotencyKey: "e2e.review.remove",
        })) as { grant: { id: string } };
        await openConsole("access.reviews");
        await page.getByTestId("review-start-open").click();
        await page.getByRole("button", { name: "Resources to review", exact: true }).click();
        await page.getByText("Folders", { exact: true }).click();
        await page.getByTestId("review-start").click();
        await page.getByTestId("review-object").waitFor();
        const review = ((await api("access.reviews.list", { state: "open" })) as { reviews: { id: string }[] })
          .reviews[0]!;
        await page.getByRole("button", { name: "Review access", exact: true }).click();
        await page
          .getByTestId(`row-review-grant-${reviewKeep.grant.id}`)
          .getByRole("button", { name: "Keep", exact: true })
          .click();
        await page.getByText("Access kept", { exact: true }).waitFor();
        await page
          .getByTestId(`row-review-grant-${reviewRemove.grant.id}`)
          .getByRole("button", { name: "Remove…", exact: true })
          .click();
        await page.getByTestId(`review-remove-${reviewRemove.grant.id}`).click();
        await page.getByText("Access removed", { exact: true }).waitFor();
        const reviewed = (await api("access.reviews.get", { reviewId: review.id })) as {
          items: { grant: { id: string }; decision?: string; taskId?: string }[];
        };
        assert.equal(reviewed.items.find((item) => item.grant.id === reviewKeep.grant.id)?.decision, "keep");
        assert.equal(reviewed.items.find((item) => item.grant.id === reviewRemove.grant.id)?.decision, "remove");
        const remaining = (await api("access.grants.list", { resource: { type: "folder", id: project.folderId } })) as {
          grants: { id: string }[];
        };
        assert.ok(remaining.grants.some((grant) => grant.id === reviewKeep.grant.id));
        assert.ok(!remaining.grants.some((grant) => grant.id === reviewRemove.grant.id));
        await page.reload({ waitUntil: "load" });
        await page.getByTestId("review-object").waitFor();
        await page.getByRole("tab", { name: /^Review tasks/ }).click();
        await page.getByRole("button", { name: "Open task", exact: true }).first().click();
        await page.getByTestId("review-task-sheet").waitFor();
        await page.screenshot({ path: "shots-evidence/console/review-task.png" });
        await page.getByTestId("object-sheet-close").click();
        await page.getByTestId("object-more").click();
        await page.getByText("Close review", { exact: true }).click();
        await page.getByTestId("object-confirm-go").click();
        await page.getByText("Review closed", { exact: true }).waitFor();
        assert.equal(
          ((await api("access.reviews.get", { reviewId: review.id })) as { review: { state: string } }).review.state,
          "closed",
        );
        await openConsole("access.policies");
        await page.getByText("Sharing outside the Space", { exact: true }).click();
        await page.getByRole("button", { name: "Edit rule", exact: true }).click();
        await page.getByRole("button", { name: "Who can create new public links", exact: true }).click();
        await page.getByText("Nobody", { exact: true }).click();
        await page.getByTestId("policy-links-review").click();
        await page.getByTestId("policy-links-confirm").click();
        await page.getByTestId("object-sheet-close").waitFor({ state: "hidden" });
        const links = (await api("access.policies.list", { kind: "sharing" })) as {
          policies: { key: string; value: unknown }[];
        };
        assert.equal(links.policies.find((row) => row.key === "sharing.public_links")?.value, "off");
        await page.reload();
        await page.getByText("Nobody", { exact: true }).waitFor();
        await page.screenshot({ path: "shots-evidence/console/policies-links.png" });
        await page.getByRole("tab", { name: "Activity", exact: true }).click();
        await page.getByText("Changed an access policy", { exact: true }).waitFor();
        await openConsole("access.policies");
        // The rule opened before can still be on screen here, and the menu has a "Sign-in" too: press the one in the list
        await page.getByTestId("row-object-row-sign_in").click();
        await page.getByText("The Space owner must set up an authenticator first.", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Edit rule", exact: true }).click();
        await page.getByTestId("object-sheet").locator('button[aria-label="Authenticator requirement"]').click();
        assert.equal(
          await page.getByText("Required", { exact: true }).count(),
          0,
          "unsupported required enrollment is not offered",
        );
        await page.keyboard.press("Escape");
        await page.getByTestId("object-sheet-close").click();
        await page.screenshot({ path: "shots-evidence/console/policies-signin.png" });
        await pickSkin("Obsidian");
        await page.screenshot({ path: "shots-evidence/console/policies-dark.png" });
        await phoneConsole("policies-phone");
        await pickSkin("Vyre");

        await openConsole("access.checker");
        await page.getByRole("button", { name: "Check someone's access", exact: true }).click(); // (Check access lives in People > Members now; the resource picker is open under it)
        await page.getByTestId("checker-resource-picker-search").fill("Console access proof");
        await page.getByTestId(`row-checker-resource-picker-${project.folderId}`).click();
        await page.getByTestId("checker-run").click();
        await page.getByTestId("checker-decision").filter({ hasText: "allow" }).waitFor();
        await page.screenshot({ path: "shots-evidence/console/access-checker.png" });
        await page.getByTestId("rail-chats").click();
        await page.getByTestId("shell").waitFor();
      } finally {
        fs.rmSync(backupDir, { recursive: true, force: true });
      }
    });

    assert.deepEqual(errors, [], "the page threw no errors");
  } finally {
    await browser.close();
    web.close();
    await space.stop();
    fs.rmSync(space.dir, { recursive: true, force: true });
  }
});
