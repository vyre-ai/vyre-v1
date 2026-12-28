// The need-you panel, search, Away and the line for a failure, in a real browser on the sample provider.
import assert from "node:assert/strict";
import { acts, keys, openCalls, t, texts, withShell } from "./tests/panels.ts";

/* ---------- the need-you panel ---------- */
t("the need-you panel: the head says what the top line said, one card per question, each names its project", () =>
  withShell(async (h) => {
    await h.page.click(".sg-need");
    assert.deepEqual(await texts(h, ".sg-trh b"), ["4 need you"]);
    assert.equal(await h.page.$$eval(".sg-tray .dcard", (e) => e.length), 4);
    assert.deepEqual(await texts(h, ".sg-tray .dcard .dc-t b").then((x) => x.slice(0, 2)), ["Send version 3 to 120 clinics?", "Book Dr. Patel for Thursday 15:00?"]);
    assert.ok((await texts(h, ".sg-tray .dcard .dc-j"))[0]?.includes("Book 10 demo calls"));
    assert.ok((await texts(h, ".sg-tray .dcard .cost"))[0]?.includes("Blocking Mira, 40 min"));
    assert.equal(await h.page.getAttribute(".sg-need", "class").then((c) => c?.includes("on")), true);
  }));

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
  }));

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
  }));

/* ---------- search ---------- */
t("search: Cmd K opens it with the focus in the field; typing narrows; Return opens the lit row", () =>
  withShell(async (h) => {
    await h.page.keyboard.press("Control+k");
    assert.equal(await h.page.evaluate(() => document.activeElement?.className), "x7-palq");
    assert.equal(await h.page.$$eval(".pal-r", (e) => e.length), 11, "the three sample chats, then eight of the rest");
    await h.page.keyboard.type("sam");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 1);
    assert.deepEqual(await texts(h, ".pal-r b"), ["Sam Ortiz", "Ask: sam"]);
    await h.page.keyboard.press("Enter");
    assert.deepEqual(await keys(h), ["room.c:th_new_sam"]);
    assert.deepEqual(await texts(h, ".sg-pane .x7-path [aria-current] bdi"), ["Sam Ortiz"]);
    assert.equal(await h.page.$$eval(".pal", (e) => e.length), 0);
  }));

t("search: arrow keys move the lit row; a project row opens the project; a place opens the place", () =>
  withShell(async (h) => {
    await h.page.click(".sg-search");
    await h.page.keyboard.type("pr");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 2);
    assert.deepEqual(await texts(h, ".pal-r:not(.ask) b"), ["Priya Nair", "15% more trial starts from pricing"]);
    await h.page.keyboard.press("ArrowDown");
    assert.equal(await h.page.$eval(".pal-r.on b", (e) => e.textContent), "15% more trial starts from pricing");
    await h.page.keyboard.press("ArrowDown");
    assert.equal(await h.page.$eval(".pal-r.on b", (e) => e.textContent), "15% more trial starts from pricing", "it stops at the last row");
    await h.page.keyboard.press("Enter");
    assert.deepEqual(await keys(h), ["room.ab"]);
    await h.page.keyboard.press("/");
    await h.page.keyboard.type("mail");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 1);
    await h.page.keyboard.press("Enter");
    assert.ok((await keys(h)).includes("mail"));
  }));

t("search: a sentence can always be asked; Esc puts it away", () =>
  withShell(async (h) => {
    await h.page.keyboard.press("Control+k");
    await h.page.keyboard.type("draft the Friday email");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 0);
    await h.page.keyboard.press("Enter");
    await h.page.waitForFunction(() => window.__shell.acts.some((a) => a.a === "shell.home.say"));
    assert.deepEqual((await acts(h)).filter((a) => a.a === "shell.home.say").map((a) => (a.input as { text: string }).text), ["draft the Friday email"]);
    await h.page.keyboard.press("Control+k");
    await h.page.keyboard.press("Escape");
    assert.equal(await h.page.$$eval(".pal", (e) => e.length), 0);
  }));

t("search: while files are still being read the list is asked for again, and the lit row stays the one the arrows chose", () =>
  withShell(async (h) => {
    await h.page.evaluate(() => {
      const data = window.__shell.data;
      const get = data.get.bind(data);
      data.get = (async (q: string, i: never) => {
        if (q !== "shell.search") return get(q, i);
        const row = (id: string, title: string) => ({ id, kind: "chat", title, sub: "" });
        const rows = [row("th_a", "Harbor one"), row("th_b", "Harbor two"), row("th_c", "Harbor three")];
        // a file that has been read since comes in above
        return Object.assign(document.body.dataset["read"] ? [row("th_n", "Harbor new"), ...rows] : rows, { reading: 3 });
      }) as typeof data.get;
    });
    await h.page.keyboard.press("Control+k");
    await h.page.keyboard.type("harbor");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r").length >= 3 && document.querySelector(".pal-r.on b")?.textContent === "Harbor one");
    await h.page.keyboard.press("ArrowDown");
    const lit = () => h.page.$eval(".pal-r.on b", (e) => e.textContent);
    assert.equal(await lit(), "Harbor two");
    await h.page.evaluate(() => {
      document.body.dataset["read"] = "1";
      window.__shell.clock.advance(1000);
    });
    await h.page.waitForFunction(() => [...document.querySelectorAll(".pal-r b")].some((e) => e.textContent === "Harbor new"));
    assert.equal(await lit(), "Harbor two", "still the row the person chose");
  }));

/* ---------- Away ---------- */
t("Away: the menu's Away line starts it; the top line says since when, the count of waiting things steps aside, work is not stopped", () =>
  withShell(async (h) => {
    await h.page.click(".sg-me");
    assert.equal(await h.page.getAttribute(".x7-awayb", "aria-checked"), "false");
    await h.page.click(".x7-awayb");
    await h.page.waitForSelector(".x7-awayw");
    assert.deepEqual(await texts(h, ".x7-state button"), ["21", "Away since 09:00", "7"]);
    assert.equal(await h.page.getAttribute(".x7-awayw", "title"), "Away since 09:00");
    assert.equal(await h.page.$$eval(".x7-runw", (e) => e.length), 1, "automations are still shown running");
    await h.page.click(".sg-me");
    assert.equal(await h.page.getAttribute(".x7-awayb", "aria-checked"), "true");
    assert.equal((await h.page.locator(".x7-awayb").innerText()).replace(/\s+/g, " "), "Away On since 09:00", "the line says when it is on");
  }));

t("Away that ended on the server because the person acted: the shell makes the catch-up as it opens", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector(".sg-tray");
      assert.deepEqual(await texts(h, ".sg-trh b"), ["While you were away"]);
      assert.equal(await h.page.$$eval(".x7-awayw", (e) => e.length), 0, "it is not Away any more");
      assert.ok((await acts(h)).some((a) => a.a === "shell.away.clear"));
    },
    { reads: { "shell.away.state": { away: false, catchUp: true } } },
  ));

t("coming back is one catch-up: decisions first, then what was done without asking with Undo, then what changed; it goes when read", () =>
  withShell(async (h) => {
    await h.page.click(".sg-me");
    await h.page.click(".x7-awayb");
    await h.page.click(".x7-awayw");
    await h.page.waitForSelector(".sg-tray");
    assert.deepEqual(await texts(h, ".sg-trh b"), ["While you were away"]);
    assert.deepEqual(await texts(h, ".sg-tray h5"), ["Done without asking", "What changed"]);
    const names = (await acts(h)).map((a) => a.a);
    assert.ok(names.indexOf("shell.away") >= 0 && names.indexOf("shell.away.clear") > names.indexOf("shell.away"), "coming back asks the server to let the waiting things through");
    assert.equal(await h.page.$$eval(".sg-tray .dcard", (e) => e.length), 4, "the decisions come first");
    assert.equal(await h.page.$eval(".sg-tray .dcard", (e) => e.compareDocumentPosition(document.querySelector(".x7-catch-h") as Node) & Node.DOCUMENT_POSITION_FOLLOWING), 4);
    await h.page.click(".x7-catch-u");
    await h.page.waitForFunction(() => document.querySelectorAll(".x7-catch-u").length === 0);
    assert.deepEqual((await acts(h)).find((a) => a.a === "shell.undo"), { a: "shell.undo", input: { id: "u1" } });
    await h.page.keyboard.press("Escape");
    await h.page.click(".sg-need");
    assert.deepEqual(await texts(h, ".sg-trh b"), ["4 need you"], "the catch-up is gone; the panel is the plain one");
  }));

t("Away turns itself on after 15 minutes without the person, and ends when they are active again, with the catch-up", () =>
  withShell(async (h) => {
    await h.page.evaluate(() => window.__shell.clock.advance(14 * 60_000));
    assert.equal(await h.page.$$eval(".x7-awayw", (e) => e.length), 0, "14 minutes is not enough");
    await h.page.evaluate(() => window.__shell.clock.advance(2 * 60_000));
    await h.page.waitForSelector(".x7-awayw");
    await h.page.mouse.move(300, 300);
    await h.page.waitForSelector(".sg-tray");
    assert.equal(await h.page.$$eval(".x7-awayw", (e) => e.length), 0);
    assert.deepEqual(await texts(h, ".sg-trh b"), ["While you were away"]);
  }));

t("a surface that reports a failure gets one quiet line in its window; a repeat inside ten seconds is the same line; Try again runs its retry", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.evaluate(() => {
      const c = window.__shell.ctxOf["room"];
      (window as unknown as { __tries: number }).__tries = 0;
      c?.onAction({ type: "failed", what: "chat.list", sentence: "Couldn't load the chat.", retry: () => void ((window as unknown as { __tries: number }).__tries += 1) });
      c?.onAction({ type: "failed", what: "chat.list", sentence: "Couldn't load the chat." });
    });
    assert.deepEqual(await texts(h, ".sg-pane .x7-notice span:first-child"), ["Couldn't load the chat."], "one line, not two");
    assert.equal(await h.page.$$eval(".x7-notice", (e) => e.length), 1);
    assert.deepEqual((await h.page.evaluate(() => window.__shell.actions)).filter((a) => a["type"] === "failed"), [], "it stays in its window and is not passed up");
    await h.page.click('.x7-notice [data-act="notice-retry"]');
    assert.equal(await h.page.evaluate(() => (window as unknown as { __tries: number }).__tries), 1);
    assert.equal(await h.page.$$eval(".x7-notice", (e) => e.length), 0);
    await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onAction({ type: "failed", what: "chat.send" }));
    assert.deepEqual(await texts(h, ".x7-notice span:first-child"), ["Couldn't load this. Try again."]);
    assert.equal(await h.page.$$eval('.x7-notice [data-act="notice-retry"]', (e) => e.length), 0, "no retry given: no retry icon");
    await h.page.click('.x7-notice [data-act="notice-x"]');
    assert.equal(await h.page.$$eval(".x7-notice", (e) => e.length), 0);
  }));
