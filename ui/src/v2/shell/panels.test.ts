// The account menu, the need-you panel, search, back and forward, and Away, in a real browser on the sample provider.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness } from "./tests/harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());
const t = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: ok ? false : "no Chromium on this machine" }, fn);

async function withShell(fn: (h: Harness) => Promise<void>, o: Parameters<typeof open>[0] = {}): Promise<void> {
  const h = await open(o);
  try {
    await fn(h);
    assert.deepEqual(h.errors, [], "no page errors");
  } finally {
    await h.close();
  }
}
const texts = (h: Harness, sel: string) => h.page.$$eval(sel, (els) => els.map((e) => (e.textContent ?? "").trim()));
const acts = (h: Harness) => h.page.evaluate(() => window.__shell.acts);
const keys = (h: Harness) => h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset.key));
const openCalls = (h: Harness) => h.page.click('.x7-panel[data-id="calls"]');
const through = (h: Harness, target: { kind: string; id?: string }) =>
  h.page.evaluate((x) => window.__shell.ctxOf["room"]?.onOpen(x), target);

/* ---------- the account menu ---------- */
t("the account menu: Spaces with a plus, Team, AI accounts, Skills and Connectors, one icon row", () =>
  withShell(async (h) => {
    await h.page.click(".sg-me");
    assert.deepEqual(await texts(h, ".x7-acct .sg-mh b"), ["Jordan Lee"]);
    assert.deepEqual(
      await texts(h, ".x7-acct .sg-mh .dim"),
      ["Owner \u00b7 jordan@northwind.example"],
      "the role in this Space and the email, from the product",
    );
    assert.deepEqual(await texts(h, ".x7-acct .x7-ml span"), ["Spaces"]);
    assert.deepEqual(await texts(h, ".x7-acct > button"), [
      "Northwind",
      "Personal",
      "Team",
      "AI accounts",
      "Skills & Connectors",
      "Add your iPhone",
    ]);
    assert.deepEqual(await h.page.$$eval(".x7-acct .x7-mi button", (b) => b.map((x) => x.getAttribute("aria-label"))), [
      "Customize",
      "Settings",
      "Away",
      "Sign out",
    ]);
    assert.equal(await h.page.getAttribute('.x7-acct [data-act="space"][data-id=""]', "aria-checked"), "true");
    assert.equal(await h.page.getAttribute(".sg-me", "aria-expanded"), "true");
  }),
);

t("the menu: arrow keys move between rows, Esc and a press elsewhere put it away", () =>
  withShell(async (h) => {
    await h.page.click(".sg-me");
    assert.equal(
      await h.page.evaluate(() => document.activeElement?.textContent?.trim()),
      "Northwind",
      "the first row has the focus",
    );
    await h.page.keyboard.press("ArrowDown");
    assert.equal(await h.page.evaluate(() => document.activeElement?.textContent?.trim()), "Personal");
    await h.page.keyboard.press("ArrowUp");
    await h.page.keyboard.press("ArrowUp");
    assert.equal(
      await h.page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
      "Sign out",
      "it wraps",
    );
    await h.page.keyboard.press("Escape");
    assert.equal(await h.page.$$eval(".x7-acct", (e) => e.length), 0);
    await h.page.click(".sg-me");
    await h.page.click(".x7-wall");
    assert.equal(await h.page.$$eval(".x7-acct", (e) => e.length), 0);
  }),
);

t("Team, AI accounts, Skills & Connectors, Customize and Settings open as windows", () =>
  withShell(async (h) => {
    for (const [row, key] of [
      ["Team", "team"],
      ["AI accounts", "ai"],
      ["Skills & Connectors", "skills"],
    ] as const) {
      await h.page.click(".sg-me");
      await h.page.click(`.x7-acct button:has-text("${row}")`);
      assert.ok((await keys(h)).includes(key), row + " opened");
    }
    await h.page.click(".sg-me");
    await h.page.click('.x7-acct [aria-label="Settings"]');
    assert.ok((await keys(h)).includes("settings"));
    assert.ok(
      (await h.page.evaluate(() => window.__shell.log)).includes("mount settings") === false,
      "not registered in the stand-in, shows its name",
    );
  }),
);

t("another Space: the name, the wall and the counts change, and the windows are put away", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".sg-me");
    await h.page.click('.x7-acct [data-act="space"][data-id="own"]');
    await h.page.waitForFunction(() => document.querySelector(".sg-space span")?.textContent === "Personal");
    assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0);
    assert.equal(await h.page.$$eval(".x7-panel", (e) => e.length), 0);
    assert.equal(
      await h.page.$$eval(".x7-state button", (e) => e.length),
      0,
      "nothing running, nothing waiting, no messages: nothing shown",
    );
    assert.ok((await acts(h)).some((a) => a.a === "shell.space.switch" && (a.input as { id: string }).id === "own"));
    assert.ok((await h.page.evaluate(() => window.__shell.log)).includes("unmount room"));
  }),
);

t("another Space that has an address is opened by the host, not switched inside the shell", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-me");
      await h.page.click('.x7-acct [data-act="space"][data-id="sp_2"]');
      const opens = (await h.page.evaluate(() => window.__shell.actions)).filter((a) => a["type"] === "open-space");
      assert.deepEqual(opens, [{ type: "open-space", id: "sp_2", address: "https://harbor.example/v2" }]);
      assert.equal(await h.page.$$eval(".x7-acct", (e) => e.length), 0, "the menu is put away");
      assert.deepEqual(
        (await acts(h)).filter((a) => a.a === "shell.space.switch"),
        [],
        "no switch call: the address is the switch",
      );
      assert.deepEqual(await texts(h, ".sg-space span"), ["Northwind"], "nothing changed in this window");
    },
    {
      reads: {
        "shell.spaces": [
          { id: "sp_1", name: "Northwind", active: true },
          { id: "sp_2", name: "Harbor Dental", active: false, address: "https://harbor.example/v2" },
        ],
      },
    },
  ),
);

t("the Spaces this device is signed in to are listed with the current one, and a press asks the app to open one", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-me");
      assert.deepEqual(
        await h.page.$$eval('.x7-acct [data-act="space"]', (e) => e.map((x) => (x as HTMLElement).dataset["id"])),
        ["sp_1", "sp_9"],
        "one row each, the current one once",
      );
      await h.page.click('.x7-acct [data-act="space"][data-id="sp_9"]');
      const opens = (await h.page.evaluate(() => window.__shell.actions)).filter((a) => a["type"] === "open-space");
      assert.deepEqual(opens, [{ type: "open-space", id: "sp_9", here: true }]);
      assert.deepEqual(
        (await acts(h)).filter((a) => a.a === "shell.space.switch"),
        [],
      );
    },
    {
      reads: {
        "shell.spaces": [{ id: "sp_1", name: "Northwind", active: true }],
        "session.spaces": [
          { id: "sp_1", name: "Northwind", active: true },
          { id: "sp_9", name: "Acme Legal", active: false },
        ],
      },
    },
  ),
);

t("sign out goes through the app and tells it", () =>
  withShell(async (h) => {
    await h.page.click(".sg-me");
    await h.page.click('.x7-acct [aria-label="Sign out"]');
    assert.ok((await acts(h)).some((a) => a.a === "shell.signout"));
    assert.deepEqual(
      (await h.page.evaluate(() => window.__shell.actions)).filter((a) => a["type"] !== "history"),
      [{ type: "signout" }],
    );
  }),
);

t("the account menu adds your iPhone: the press closes the menu and asks the app for its window", () =>
  withShell(async (h) => {
    await h.page.click(".sg-me");
    await h.page.click('.x7-acct [data-act="add-phone"]');
    assert.equal(await h.page.$(".x7-acct"), null);
    assert.deepEqual(
      (await h.page.evaluate(() => window.__shell.actions)).filter((a) => a["type"] !== "history"),
      [{ type: "add-phone" }],
    );
  }),
);

/* ---------- the need-you panel ---------- */
t("the need-you panel: the head says what the top line said, one card per question, each names its project", () =>
  withShell(async (h) => {
    await h.page.click(".sg-need");
    assert.deepEqual(await texts(h, ".sg-trh b"), ["4 need you"]);
    assert.equal(await h.page.$$eval(".sg-tray .dcard", (e) => e.length), 4);
    assert.deepEqual(await texts(h, ".sg-tray .dcard .dc-t b").then((x) => x.slice(0, 2)), [
      "Send version 3 to 120 clinics?",
      "Book Dr. Patel for Thursday 15:00?",
    ]);
    assert.ok((await texts(h, ".sg-tray .dcard .dc-j"))[0]?.includes("Book 10 demo calls"));
    assert.ok((await texts(h, ".sg-tray .dcard .cost"))[0]?.includes("Blocking Mira, 40 min"));
    assert.equal(await h.page.getAttribute(".sg-need", "class").then((c) => c?.includes("on")), true);
  }),
);

t("approving in the panel takes the action; the card goes and the count follows; with nothing left it says so", () =>
  withShell(async (h) => {
    await h.page.click(".sg-need");
    for (let n = 3; n >= 0; n--) {
      await h.page.click(".sg-tray .dcard .wkp");
      await h.page.waitForFunction((k) => document.querySelectorAll(".sg-tray .dcard").length === k, n);
    }
    assert.deepEqual(await texts(h, ".sg-trh b"), ["Nothing needs you"]);
    assert.equal(await h.page.$$eval(".sg-tray .x7-scre", (e) => e.length), 1, "one grey line, not a blank body");
    assert.equal((await acts(h)).filter((a) => a.a === "shell.approve").length, 4);
    assert.equal(await h.page.$$eval(".x7-state .sg-need", (e) => e.length), 0, "no count at zero");
  }),
);

t("Pressing a card opens its project; Esc and the scrim put the panel away", () =>
  withShell(async (h) => {
    await h.page.click(".sg-need");
    await h.page.click(".sg-tray .dcard .dc-t b");
    assert.equal(await h.page.$$eval(".sg-tray", (e) => e.length), 0);
    assert.deepEqual(await keys(h), ["room.calls"]);
    await h.page.click(".sg-need");
    await h.page.keyboard.press("Escape");
    assert.equal(await h.page.$$eval(".sg-tray", (e) => e.length), 0);
    await h.page.click(".sg-need");
    await h.page.click(".sg-trayscrim", { position: { x: 20, y: 300 } });
    assert.equal(await h.page.$$eval(".sg-tray", (e) => e.length), 0);
  }),
);

/* ---------- search ---------- */
t("search: Cmd K opens it with the focus in the field; typing narrows; Return opens the lit row", () =>
  withShell(async (h) => {
    await h.page.keyboard.press("Control+k");
    assert.equal(await h.page.evaluate(() => document.activeElement?.className), "x7-palq");
    assert.equal(await h.page.$$eval(".pal-r", (e) => e.length), 8);
    await h.page.keyboard.type("sam");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 1);
    assert.deepEqual(await texts(h, ".pal-r b"), ["Sam Ortiz", "Ask: sam"]);
    await h.page.keyboard.press("Enter");
    assert.deepEqual(await keys(h), ["room.c:th_new_sam"]);
    assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Sam Ortiz"]);
    assert.equal(await h.page.$$eval(".pal", (e) => e.length), 0);
  }),
);

t("search: arrow keys move the lit row; a project row opens the project; a place opens the place", () =>
  withShell(async (h) => {
    await h.page.click(".sg-search");
    await h.page.keyboard.type("pr");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 2);
    assert.deepEqual(await texts(h, ".pal-r:not(.ask) b"), ["Priya Nair", "15% more trial starts from pricing"]);
    await h.page.keyboard.press("ArrowDown");
    assert.equal(await h.page.$eval(".pal-r.on b", (e) => e.textContent), "15% more trial starts from pricing");
    await h.page.keyboard.press("ArrowDown");
    assert.equal(
      await h.page.$eval(".pal-r.on b", (e) => e.textContent),
      "15% more trial starts from pricing",
      "it stops at the last row",
    );
    await h.page.keyboard.press("Enter");
    assert.deepEqual(await keys(h), ["room.ab"]);
    await h.page.keyboard.press("/");
    await h.page.keyboard.type("mail");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 1);
    await h.page.keyboard.press("Enter");
    assert.ok((await keys(h)).includes("mail"));
  }),
);

t("search: a sentence can always be asked; Esc puts it away", () =>
  withShell(async (h) => {
    await h.page.keyboard.press("Control+k");
    await h.page.keyboard.type("draft the Friday email");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 0);
    await h.page.keyboard.press("Enter");
    await h.page.waitForFunction(() => window.__shell.acts.some((a) => a.a === "shell.chat.post"));
    assert.deepEqual(
      (await acts(h)).filter((a) => a.a === "shell.chat.post").map((a) => (a.input as { text: string }).text),
      ["draft the Friday email"],
    );
    await h.page.keyboard.press("Control+k");
    await h.page.keyboard.press("Escape");
    assert.equal(await h.page.$$eval(".pal", (e) => e.length), 0);
  }),
);

/* ---------- back and forward ---------- */
t("back and forward are dim with nowhere to go, and say where they would go", () =>
  withShell(async (h) => {
    assert.equal(await h.page.$eval(".x7-back", (e) => e.classList.contains("off")), true);
    assert.equal(await h.page.getAttribute(".x7-back", "aria-label"), "Back");
    await openCalls(h);
    assert.equal(await h.page.$eval(".x7-back", (e) => e.classList.contains("off")), false);
    assert.equal(await h.page.getAttribute(".x7-back", "aria-label"), "Back to All projects");
    assert.equal(await h.page.$eval(".x7-fwd", (e) => e.classList.contains("off")), true);
  }),
);

t("back shows the wall over the windows, which stay as they were; forward comes back to the window", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".x7-wk");
    await h.page.click(".x7-back"); // the thing before is the conversation, still open: it gets the focus
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), false);
    assert.equal(await h.page.$eval(".sg-pane.focus", (e) => (e as HTMLElement).dataset.key), "room.calls");
    assert.deepEqual(await keys(h), ["room.calls", "work.calls"], "nothing else moved");
    await h.page.click(".x7-back"); // before that, the wall
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
    assert.deepEqual(await h.page.$$eval(".x7-ghost7", (e) => e.length), 2);
    assert.equal(await h.page.getAttribute(".x7-fwd", "aria-label"), "Forward to Book 10 demo calls");
    await h.page.click(".x7-fwd");
    await h.page.click(".x7-fwd");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), false);
    assert.equal(await h.page.$eval(".sg-pane.focus", (e) => (e as HTMLElement).dataset.key), "work.calls");
    assert.deepEqual(await keys(h), ["room.calls", "work.calls"]);
  }),
);

t("moving between two windows that are both on screen adds no entry; opening a new one does", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".x7-wk");
    /* the focus moves to the conversation: both windows were on screen, so that is no new entry */
    await h.page.evaluate(() => (document.querySelector(".sg-pane[data-kind=room7] .sg-ph") as HTMLElement).click());
    assert.equal(await h.page.$eval(".sg-pane.focus", (e) => (e as HTMLElement).dataset["key"]), "room.calls");
    await h.page.click(".x7-back");
    assert.equal(
      await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")),
      true,
      "back goes past the entry that changes nothing, to the wall",
    );
    assert.equal(await h.page.getAttribute(".x7-back", "aria-label"), "Back", "and there is nothing before the wall");
  }),
);

t("back to a window that was closed brings it back in place of the one being left, and sets that one aside", () =>
  withShell(async (h) => {
    await openCalls(h); // 1: calls
    await h.page.click('.sg-pane .sg-ph [data-act="close"]'); // closing the last window leaves the wall: 2: wall
    await h.page.click('.x7-panel[data-id="ads"]'); // 3: ads
    assert.deepEqual(await keys(h), ["room.ads"]);
    await h.page.click(".x7-back"); // the wall
    await h.page.click(".x7-back"); // calls, closed: it comes back
    assert.deepEqual(await keys(h), ["room.calls"], "in place of ads");
    assert.deepEqual(
      await h.page.$$eval(".x7-ov", (e) => e.map((x) => x.getAttribute("aria-label"))),
      ["1 minimized"],
      "ads is set aside, not closed",
    );
  }),
);

t("Cmd [ and Cmd ] do the same as the arrows, and a right click lists the last places", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.keyboard.press("Control+[");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
    await h.page.keyboard.press("Control+]");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), false);
    await h.page.click(".x7-back", { button: "right" });
    assert.deepEqual(await texts(h, ".x7-hist button"), ["Book 10 demo calls", "All projects"]);
    await h.page.click('.x7-hist button:has-text("All projects")');
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
  }),
);

t("a press of back also puts away an open panel", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".sg-need");
    await h.page.click(".x7-back");
    assert.equal(await h.page.$$eval(".sg-tray", (e) => e.length), 0);
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
  }),
);

/* ---------- places: the browser's Back and Forward and a pasted link ---------- */
const places = (h: Harness) =>
  h.page.evaluate(() => window.__shell.actions.filter((a) => a["type"] === "history").map((a) => a["place"]));
const goPlace = (h: Harness, place: string) =>
  h.page.evaluate((p) => window.__shell.surface.update({ place: p } as never), place);

t("the shell tells the host where the person is: Home at the start, then each window that comes to the front", () =>
  withShell(async (h) => {
    assert.deepEqual(await places(h), [""]);
    await openCalls(h);
    await h.page.click(".x7-wk");
    await through(h, { kind: "mail" });
    assert.deepEqual(await places(h), ["", "p/calls", "w/work/calls", "w/mail"]);
    await h.page.click(".x7-home");
    assert.deepEqual((await places(h)).slice(-1), [""], "the wall over the windows is Home");
  }),
);

t("the host asks for a place and the shell goes there without telling it back", () =>
  withShell(async (h) => {
    await goPlace(h, "p/ads");
    assert.deepEqual(await keys(h), ["room.ads"]);
    assert.deepEqual(await places(h), [""], "the host already knows; no second event");
    await goPlace(h, "");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
    await goPlace(h, "w/mail");
    assert.ok((await keys(h)).includes("mail"));
  }),
);

t("a pasted link opens its window first, and the host is never told Home on the way", () =>
  withShell(
    async (h) => {
      assert.deepEqual(await keys(h), ["room.calls"]);
      assert.equal(
        await h.page.evaluate(() => window.__shell.ctxOf["room"]?.view),
        "t7",
        "the thread reaches the conversation",
      );
      assert.deepEqual(await places(h), [], "the host gave the place, so it is not told it back, and never told Home");
    },
    { place: "p/calls/t/t7" },
  ),
);

t("another thread of the same project is the same window; a place that names nothing is Home", () =>
  withShell(async (h) => {
    await goPlace(h, "p/calls/t/t1");
    await goPlace(h, "p/calls/t/t2");
    assert.deepEqual(await keys(h), ["room.calls"]);
    assert.ok((await h.page.evaluate(() => window.__shell.log)).includes("update room view=t2"));
    await goPlace(h, "nonsense");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
  }),
);

/* ---------- Away ---------- */
t(
  "Away: the menu's moon starts it; the top line says since when, the count of waiting things steps aside, work is not stopped",
  () =>
    withShell(async (h) => {
      await h.page.click(".sg-me");
      assert.equal(await h.page.getAttribute(".x7-awayb", "aria-pressed"), "false");
      await h.page.click(".x7-awayb");
      await h.page.waitForSelector(".x7-awayw");
      assert.deepEqual(await texts(h, ".x7-state button"), ["21", "Away since 09:00", "7"]);
      assert.equal(await h.page.getAttribute(".x7-awayw", "title"), "Away since 09:00");
      assert.equal(await h.page.$$eval(".x7-runw", (e) => e.length), 1, "automations are still shown running");
      await h.page.click(".sg-me");
      assert.equal(await h.page.getAttribute(".x7-awayb", "aria-pressed"), "true");
    }),
);

t("Away that ended on the server because the person acted: the shell makes the catch-up as it opens", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector(".sg-tray");
      assert.deepEqual(await texts(h, ".sg-trh b"), ["While you were away"]);
      assert.equal(await h.page.$$eval(".x7-awayw", (e) => e.length), 0, "it is not Away any more");
      assert.ok((await acts(h)).some((a) => a.a === "shell.away.clear"));
    },
    { reads: { "shell.away.state": { away: false, catchUp: true } } },
  ),
);

t(
  "coming back is one catch-up: decisions first, then what was done without asking with Undo, then what changed; it goes when read",
  () =>
    withShell(async (h) => {
      await h.page.click(".sg-me");
      await h.page.click(".x7-awayb");
      await h.page.click(".x7-awayw");
      await h.page.waitForSelector(".sg-tray");
      assert.deepEqual(await texts(h, ".sg-trh b"), ["While you were away"]);
      assert.deepEqual(await texts(h, ".sg-tray h5"), ["Done without asking", "What changed"]);
      const names = (await acts(h)).map((a) => a.a);
      assert.ok(
        names.indexOf("shell.away") >= 0 && names.indexOf("shell.away.clear") > names.indexOf("shell.away"),
        "coming back asks the server to let the waiting things through",
      );
      assert.equal(await h.page.$$eval(".sg-tray .dcard", (e) => e.length), 4, "the decisions come first");
      assert.equal(
        await h.page.$eval(
          ".sg-tray .dcard",
          (e) =>
            e.compareDocumentPosition(document.querySelector(".x7-catch-h") as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
        4,
      );
      await h.page.click(".x7-catch-u");
      await h.page.waitForFunction(() => document.querySelectorAll(".x7-catch-u").length === 0);
      assert.deepEqual(
        (await acts(h)).find((a) => a.a === "shell.undo"),
        { a: "shell.undo", input: { id: "u1" } },
      );
      await h.page.keyboard.press("Escape");
      await h.page.click(".sg-need");
      assert.deepEqual(await texts(h, ".sg-trh b"), ["4 need you"], "the catch-up is gone; the panel is the plain one");
    }),
);

t(
  "Away turns itself on after 15 minutes without the person, and ends when they are active again, with the catch-up",
  () =>
    withShell(async (h) => {
      await h.page.evaluate(() => window.__shell.clock.advance(14 * 60_000));
      assert.equal(await h.page.$$eval(".x7-awayw", (e) => e.length), 0, "14 minutes is not enough");
      await h.page.evaluate(() => window.__shell.clock.advance(2 * 60_000));
      await h.page.waitForSelector(".x7-awayw");
      await h.page.mouse.move(300, 300);
      await h.page.waitForSelector(".sg-tray");
      assert.equal(await h.page.$$eval(".x7-awayw", (e) => e.length), 0);
      assert.deepEqual(await texts(h, ".sg-trh b"), ["While you were away"]);
    }),
);

t(
  "a surface that reports a failure gets one quiet line in its window; a repeat inside ten seconds is the same line; Try again runs its retry",
  () =>
    withShell(async (h) => {
      await openCalls(h);
      await h.page.evaluate(() => {
        const c = window.__shell.ctxOf["room"];
        (window as unknown as { __tries: number }).__tries = 0;
        c?.onAction({
          type: "failed",
          what: "chat.list",
          sentence: "Couldn't load the chat.",
          retry: () => void ((window as unknown as { __tries: number }).__tries += 1),
        });
        c?.onAction({ type: "failed", what: "chat.list", sentence: "Couldn't load the chat." });
      });
      assert.deepEqual(
        await texts(h, ".sg-pane .x7-notice span:first-child"),
        ["Couldn't load the chat."],
        "one line, not two",
      );
      assert.equal(await h.page.$$eval(".x7-notice", (e) => e.length), 1);
      assert.deepEqual(
        (await h.page.evaluate(() => window.__shell.actions)).filter((a) => a["type"] === "failed"),
        [],
        "it stays in its window and is not passed up",
      );
      await h.page.click('.x7-notice [data-act="notice-retry"]');
      assert.equal(await h.page.evaluate(() => (window as unknown as { __tries: number }).__tries), 1);
      assert.equal(await h.page.$$eval(".x7-notice", (e) => e.length), 0);
      await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onAction({ type: "failed", what: "chat.send" }));
      assert.deepEqual(await texts(h, ".x7-notice span:first-child"), ["Couldn't load this. Try again."]);
      assert.equal(
        await h.page.$$eval('.x7-notice [data-act="notice-retry"]', (e) => e.length),
        0,
        "no retry given: no retry icon",
      );
      await h.page.click('.x7-notice [data-act="notice-x"]');
      assert.equal(await h.page.$$eval(".x7-notice", (e) => e.length), 0);
    }),
);

t("Team chosen from the menu again goes back to everyone: the open screen is told there is no profile", () =>
  withShell(async (h) => {
    const team = '.x7-acct [data-act="open-tool"][data-k="team"]';
    await h.page.click(".sg-me");
    await h.page.click(team);
    await h.page.evaluate(() => void window.__shell.log.splice(0));
    await h.page.click(".sg-me");
    await h.page.click(team);
    assert.ok((await h.page.evaluate(() => window.__shell.log)).includes("update team id="));
  }),
);
