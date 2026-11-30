// The second polish sweep (rc.45): the places the first pass covered least, with data in them, so what a person sees on a used Space is looked at: Records (table, board, list), Files, Vault, Console pages,
// Inbox with mail, and the whole phone layout. Pictures light and dark, desktop and phone, in shots-evidence/polish-sweep2. Needs the production web export (VYRE_APP_DIST) and Chromium; with
// VYRE_REQUIRE_CHROME=1 (CI) it fails instead of skipping. It asserts only that each place draws and the page raises no error: the pictures are what is looked at.
import test from "node:test";
import assert from "node:assert/strict";
import { guardCrashes } from "../apps/app/tests/crash-guard.ts";
import { unlockVault } from "./support/mail-world.ts";
import { SIZES, bootScreens, browserOrSkip, open, seat, shoot } from "./support/mail-browser.ts";

const OUT = "shots-evidence/polish-sweep2";

test("a used team Space: Records views, Files, Vault, Console, Inbox and the phone layout draw and look finished", async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const s = await bootScreens({ kind: "team" }, env);
  try {
    const w = s.world;
    await unlockVault(w);
    const names = ["Dana Fox", "Omar Reyes", "Lena Park", "Marcus Webb", "Priya Nair", "Tom Alvarez"];
    for (const [i, name] of names.entries())
      await w.owner
        .ok("records.create", {
          type: "contact",
          fields: { name, email: `${name.split(" ")[0]!.toLowerCase()}@example.test` },
          idempotencyKey: `sw-c-${i}`,
        })
        .catch(() => undefined);
    for (const [i, title] of ["Rivera account", "Website rebuild", "Q4 filings"].entries())
      await w.owner
        .ok("projects.create", { type: "project", title, idempotencyKey: `sw-p-${i}` })
        .catch(() => undefined);
    const tree = (await w.owner.ok("files.tree", {}).catch(() => ({ roots: [] }))) as {
      roots: Array<{ key: string; folderId?: string }>;
    };
    const root = tree.roots.find((r) => r.key === "personal" && r.folderId !== undefined)?.folderId;
    tree.roots.find((r) => r.folderId !== undefined && r.key !== "personal")?.folderId ??
      tree.roots.find((r) => r.folderId !== undefined)?.folderId;
    for (const [i, name] of ["Contracts", "Invoices", "Client intake"].entries())
      if (root)
        await w.owner
          .ok("files.folder.create", { parentId: root, name, idempotencyKey: `sw-f-${i}` })
          .catch(() => undefined);
    const folder = await w.owner
      .ok("vault.folders.create", { name: "Accounts", scope: "mine" })
      .catch(() => ({ folder: { id: "" } }));
    for (const [i, item] of ["Stripe live key", "Mailgun domain", "Bank portal login"].entries())
      await w.owner
        .ok("vault.item.put", {
          folderId: folder.folder.id,
          name: item,
          kind: i === 2 ? "login" : "api_key",
          fields: [{ key: "value", value: `sw-secret-${i}`, secret: true }],
          idempotencyKey: `sw-v-${i}`,
        })
        .catch(() => undefined);

    const me = await seat(s, w.owner, "Owner");
    const guard = guardCrashes(me.page);
    const go = async (route: string, name: string, ready?: string): Promise<void> => {
      await open(me, s, route);
      if (ready) await me.page.getByTestId(ready).first().waitFor({ timeout: 20_000 });
      await me.page.waitForTimeout(1200);
      await shoot(me.page, OUT, name);
    };
    // Records: the table with rows, then the other views of the same type
    await go("/records", "records-table", "records-new");
    for (const kind of ["Board", "List", "Gallery", "Calendar"]) {
      await me.page
        .getByTestId("records-kind")
        .click()
        .catch(() => undefined);
      const item = me.page.getByRole("menuitem", { name: kind, exact: true });
      if ((await item.count()) === 0) {
        await me.page.keyboard.press("Escape");
        continue;
      }
      await item.first().click();
      await me.page.waitForTimeout(1200);
      if (kind === "List")
        assert.ok(
          (await me.page.locator("body").innerText()).includes("dana@example.test"),
          "a list row shows the values it has (the email), not the type name",
        );
      await shoot(me.page, OUT, `records-${kind.toLowerCase()}`);
      if (kind === "Board") {
        // a board with no lanes yet offers its next step: one press groups by the first field it can run on
        const group = me.page.getByRole("button", { name: /^Group by / });
        assert.equal(await group.count(), 1, "the empty board has a Group by button");
        await group.click();
        await me.page.waitForTimeout(1000);
        assert.equal(await me.page.getByText("Pick a field to group by.").count(), 0, "lanes drawn after the press");
        await shoot(me.page, OUT, "records-board-grouped");
      }
    }
    await go("/files", "files");
    await go("/vault", "vault");
    await go("/console", "console-home", "console");
    for (const page of ["People", "Agents", "AI", "Data", "Messaging", "Apps", "Computers", "Security", "Space"]) {
      await me.page.getByTestId("place-sidebar").getByText(page, { exact: true }).first().click();
      await me.page.waitForTimeout(1200);
      if (page === "Space")
        assert.equal(
          await me.page.getByTestId("infra-space-legal").getAttribute("placeholder"),
          "Add your legal name",
          "an empty box says what goes in it",
        );
      if (page === "AI") {
        // the card above the Space's AI accounts has the space every Section has: the Add account button does not touch it
        const card = await me.page.getByTestId("ai-own-card").boundingBox();
        const head = await me.page.getByTestId("section-The Space's AI accounts").boundingBox();
        assert.ok(
          card && head && head.y - (card.y + card.height) >= 16,
          `a gap above the Space's AI accounts: ${JSON.stringify([card, head])}`,
        );
      }
      if (page === "Messaging" || page === "Security" || page === "Apps") {
        // the sub-tabs sit close under the page's tabs, not under a blank band
        const tabs = await me.page.getByTestId("console-tabs").boundingBox();
        const views = await me.page.getByTestId("console-views").boundingBox();
        assert.ok(
          tabs && views && views.y - (tabs.y + tabs.height) <= 30,
          `sub-tabs close under the tabs: ${JSON.stringify([tabs, views])}`,
        );
      }
      await shoot(me.page, OUT, `console-${page.toLowerCase()}`);
    }
    await go("/mail", "inbox");
    if ((await me.page.getByTestId("connect-gmail").count()) > 0) {
      await me.page.getByTestId("connect-gmail").first().click();
      await me.page.getByTestId("connect-mailbox").waitFor({ timeout: 15_000 });
      assert.ok(await me.page.getByTestId("connect-google-chosen").count(), "the chosen provider has the dot");
      await shoot(me.page, OUT, "inbox-connect-sheet");
      await me.page.keyboard.press("Escape");
    }
    // the phone layout: every tab and the places reached from You
    await me.page.setViewportSize(SIZES.phone);
    for (const [name, route] of [
      ["chats", "/chat"],
      ["inbox", "/mail"],
      ["records", "/records"],
      ["files", "/files"],
      ["vault", "/vault"],
      ["apps", "/sites"],
      ["automations", "/automations"],
      ["console", "/console"],
      ["settings", "/settings"],
    ] as const)
      await go(route, `phone-${name}`);
    await open(me, s, "/automations");
    await me.page.getByTestId("al-new").waitFor({ timeout: 20_000 });
    assert.match(
      await me.page.getByTestId("al-new").innerText(),
      /New automation/,
      "the phone can make the first automation",
    );
    await open(me, s, "/records");
    await me.page.waitForTimeout(1200);
    assert.ok(
      (await me.page.locator("body").innerText()).includes("example.test"),
      "the phone Records list shows the email under a contact",
    );
    await guard.check("end of the walk");
    assert.deepEqual(me.errors, [], "no page errors");
  } finally {
    await s.close();
  }
});
