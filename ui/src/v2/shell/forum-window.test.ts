// The Forum in a window: a post has its own address, Back returns to the list, and the one composer takes files for it.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { placeOf, targetOf } from "./place.ts";
import { paneFor } from "./stage.ts";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness } from "./tests/harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());
const t = (name: string, fn: () => Promise<void>) => test(name, { skip: ok ? false : "no Chromium on this machine" }, fn);

async function withShell(fn: (h: Harness) => Promise<void>, o: Parameters<typeof open>[0] = {}): Promise<void> {
  const h = await open(o);
  try {
    await fn(h);
    assert.deepEqual(h.errors, [], "no page errors");
  } finally {
    await h.close();
  }
}
const log = (h: Harness) => h.page.evaluate(() => window.__shell.log);
const places = (h: Harness) => h.page.evaluate(() => window.__shell.actions.filter((a) => a["type"] === "history").map((a) => a["place"]));
const go = (h: Harness, place: string) => h.page.evaluate((p) => window.__shell.surface.update({ place: p } as never), place);
const moved = (h: Harness, id: string) => h.page.evaluate((x) => window.__shell.ctxOf["forum"]?.onAction({ type: "at", surface: "forum", id: x }), id);
const chips = (h: Harness) => h.page.$$eval(".x7-tray .v-chip>span", (e) => e.map((x) => x.textContent));
const openForum = (h: Harness) => h.page.click('.x7-wall [data-act="open-tool"][data-k="forum"]');

test("a post has its own place, and the place opens the post", () => {
  const pane = paneFor({ kind: "forum", id: "calls", at: "pst_1" }, [{ id: "calls", title: "Calls" } as never]);
  assert.equal(placeOf(pane), "w/forum/calls/at/pst_1");
  assert.deepEqual(targetOf("w/forum/calls/at/pst_1"), { kind: "forum", id: "calls", at: "pst_1" });
  assert.deepEqual(targetOf("w/forum/at/pst_1"), { kind: "forum", at: "pst_1" });
  // a post's short address opens the same way, so Back leaves the post and the box knows it did
  assert.deepEqual(targetOf("w/forum/pst_1"), { kind: "forum", at: "pst_1" });
  assert.deepEqual(targetOf("w/forum/calls/pst_1"), { kind: "forum", id: "calls", at: "pst_1" });
  assert.deepEqual(targetOf("w/forum"), { kind: "forum" });
});

t("opening a post puts it in the address, and Back and Forward move the window with it", () =>
  withShell(async (h) => {
    await openForum(h);
    await moved(h, "pst_1");
    assert.equal((await places(h)).at(-1), "w/forum/at/pst_1");
    await go(h, "w/forum");
    assert.equal((await log(h)).at(-1), "update forum id=");
    await go(h, "w/forum/at/pst_1");
    assert.equal((await log(h)).at(-1), "update forum id=pst_1");
    assert.equal((await log(h)).filter((l) => l === "mount forum").length, 1, "the window is never made again");
  }));

t("a pasted link to a post opens the Forum on that post", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector('[data-stub="forum"]');
      assert.ok((await log(h)).includes("update forum id=pst_9"));
    },
    { place: "w/forum/at/pst_9" },
  ));

t("the plus picks files for the Forum, says who can open them, and sends them with the words", () =>
  withShell(async (h) => {
    await openForum(h);
    await h.page.click('[data-act="plus"]');
    await h.page.waitForSelector(".x7-tray .v-chip");
    assert.deepEqual(await chips(h), ["plan.txt"]);
    assert.match((await h.page.textContent(".x7-tray")) ?? "", /Guests cannot/);
    await h.page.fill(".x7-field", "Here it is");
    await h.page.press(".x7-field", "Enter");
    assert.ok((await log(h)).includes("say forum: Here it is [plan.txt]"));
    assert.deepEqual(await chips(h), []);
  }));

t("a chosen file can be taken out, and does not follow to another post", () =>
  withShell(async (h) => {
    await openForum(h);
    await h.page.click('[data-act="plus"]');
    await h.page.click('.x7-tray [aria-label="Remove plan.txt"]');
    assert.deepEqual(await chips(h), []);
    await h.page.click('[data-act="plus"]');
    await h.page.waitForSelector(".x7-tray .v-chip");
    await moved(h, "pst_1");
    assert.deepEqual(await chips(h), [], "who can open it may differ on another post");
  }));

t("where files cannot go, the box has no plus, and a file pasted there is refused in words", () =>
  withShell(async (h) => {
    const plus = () => h.page.isVisible('[data-act="plus"]');
    assert.equal(await plus(), true, "Home takes files");
    await h.page.click('.x7-wall [data-act="open-tool"][data-k="team"]');
    await h.page.waitForSelector('[data-act="plus"]', { state: "hidden" });
    await h.page.$eval(".x7-field", (field) => {
      const data = new DataTransfer();
      data.items.add(new File(["x"], "plan.txt"));
      field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    assert.match((await h.page.textContent(".x7-askn")) ?? "", /Files can't be added here/);
    await h.page.click(".sg-ph [data-act=\"close\"]");
    await h.page.waitForSelector(".x7-askn", { state: "detached" });
    await h.page.waitForSelector('[data-act="plus"]');
    assert.equal(await plus(), true, "back on Home the plus is there again");
  }));

const words = (h: Harness) => h.page.getAttribute(".x7-field", "placeholder");
const type = async (h: Harness, text: string) => {
  await h.page.fill(".x7-field", text);
  await h.page.press(".x7-field", "Enter");
};

t("the box says what the Forum says it will do with the words, and follows it", () =>
  withShell(async (h) => {
    await openForum(h);
    assert.equal(await words(h), "Post to everyone");
    assert.equal(await h.page.getAttribute(".x7-field", "aria-label"), "Post to everyone");
    await h.page.evaluate(() => document.querySelector('[data-stub="forum"]')?.insertAdjacentHTML("beforeend", "<i data-words>Reply to Mira. Everyone sees it.</i>"));
    await h.page.waitForFunction(() => document.querySelector(".x7-field")?.getAttribute("placeholder") === "Reply to Mira. Everyone sees it.");
  }));

t("with Home over the Forum, what is typed is asked and never posted", () =>
  withShell(async (h) => {
    await openForum(h);
    await go(h, "");
    assert.equal(await words(h), "Ask anyone, or start anything");
    await type(h, "when is my salary review?");
    assert.equal((await log(h)).filter((l) => l.startsWith("say forum")).length, 0);
  }));

t("beside a chat the Forum is told to show its own box", () =>
  withShell(async (h) => {
    await go(h, "p/calls");
    assert.equal((await log(h)).filter((l) => l.startsWith("update forum ownBox")).length, 0);
    await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onOpen({ kind: "forum" }));
    assert.ok((await log(h)).includes("update forum ownBox=true"), (await log(h)).join(" | "));
  }));

const typed = (h: Harness) => h.page.inputValue(".x7-field");
const posted = async (h: Harness) => (await log(h)).filter((l) => l.startsWith("say forum"));

t("words typed for one place never show up as a post in another, and are there on return", () =>
  withShell(async (h) => {
    await h.page.fill(".x7-field", "private: my salary question");
    await openForum(h);
    assert.equal(await typed(h), "", "typed on Home, not for the Forum");
    await h.page.press(".x7-field", "Enter");
    assert.deepEqual(await posted(h), []);
    await go(h, "");
    assert.equal(await typed(h), "private: my salary question");
  }));

t("a half written reply does not become a new post after Back", () =>
  withShell(async (h) => {
    await openForum(h);
    await moved(h, "pst_1");
    await h.page.fill(".x7-field", "only for this post");
    await moved(h, "");
    assert.equal(await typed(h), "");
    await moved(h, "pst_1");
    assert.equal(await typed(h), "only for this post");
  }));

t("Enter that only picks a word while composing sends nothing", () =>
  withShell(async (h) => {
    await openForum(h);
    await h.page.fill(".x7-field", "nihon");
    await h.page.dispatchEvent(".x7-field", "keydown", { key: "Enter", isComposing: true });
    assert.deepEqual(await posted(h), []);
    assert.equal(await typed(h), "nihon");
  }));

t("on a row's page the box says who the words go to", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector('[data-stub="data"]');
      await h.page.waitForFunction(() => document.querySelector(".x7-field")?.getAttribute("placeholder") === "Write to Mira");
    },
    { place: "w/data/leads~rec_1" },
  ));

t("beside a chat a row's page is told to show its own box", () =>
  withShell(async (h) => {
    await go(h, "p/calls");
    await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onOpen({ kind: "data", id: "leads~rec_1" }));
    await h.page.waitForFunction(() => window.__shell.log.includes("update data ownBox=true"));
  }));

t("beside a chat Team is told to show its own box", () =>
  withShell(async (h) => {
    await go(h, "p/calls");
    await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onOpen({ kind: "team" }));
    await h.page.waitForFunction(() => window.__shell.log.includes("update team ownBox=true"));
  }));

t("the notice and its Try again go away once what failed has gone through", () =>
  withShell(async (h) => {
    await openForum(h);
    const report = (a: Record<string, unknown>) => h.page.evaluate((x) => window.__shell.ctxOf["forum"]?.onAction(x as never), a);
    await report({ type: "failed", what: "reply", sentence: "Saved, but Vera was not started." });
    await report({ type: "failed", what: "reply", sentence: "Could not send.", retry: undefined });
    assert.deepEqual(await h.page.$$eval(".x7-notice span:first-child", (e) => e.map((x) => x.textContent)), ["Could not send."], "one line, and it says the latest");
    await report({ type: "sent", what: "like" });
    assert.equal(await h.page.locator(".x7-notice").count(), 1, "something else going through leaves it");
    await report({ type: "sent", what: "reply" });
    assert.equal(await h.page.locator(".x7-notice").count(), 0);
  }));

const press = (h: Harness, from: string, target: Record<string, unknown>) => h.page.evaluate(([f, x]) => window.__shell.ctxOf[f as string]?.onOpen(x as never), [from, target] as const);

t("a face in the Forum opens that agent's work, and a post pressed there turns the open Forum to it", () =>
  withShell(async (h) => {
    await openForum(h);
    await press(h, "forum", { kind: "team", id: "agt_1", view: "work" });
    assert.ok((await log(h)).includes("mount team"));
    assert.equal(await h.page.evaluate(() => window.__shell.ctxOf["team"]?.view), "work");
    await press(h, "team", { kind: "forum", at: "pst_7" });
    assert.equal((await log(h)).at(-1), "update forum id=pst_7");
    assert.equal((await places(h)).at(-1), "w/forum/at/pst_7");
    await press(h, "forum", { kind: "team", id: "agt_1", view: "work" });
    assert.deepEqual((await log(h)).slice(-2), ["update team view=work", "update team id=agt_1"]);
    assert.equal((await log(h)).filter((l) => l.startsWith("mount")).length, 2, "no window is made twice");
  }));

t("an agent's open work is in the address: it follows the tabs, a reload opens it, and Back leaves it in one step", () =>
  withShell(async (h) => {
    await openForum(h);
    await press(h, "forum", { kind: "team", id: "agt_1", view: "work" });
    assert.equal((await places(h)).at(-1), "w/team/agt_1/on/work");
    const tab = (a: Record<string, unknown>) => h.page.evaluate((x) => window.__shell.ctxOf["team"]?.onAction(x as never), a);
    await tab({ type: "at", id: "agt_1" });
    assert.equal((await places(h)).at(-1), "w/team/agt_1");
    await press(h, "team", { kind: "forum", at: "pst_7" });
    const before = (await places(h)).length;
    await press(h, "forum", { kind: "team", id: "agt_1", view: "work" });
    assert.deepEqual((await places(h)).slice(before), ["w/team/agt_1/on/work"], "one new address, so one press on Back");
  }));

t("a link to an agent's work, reached through the Team list, opens that agent on Work", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector('[data-stub="team"]');
      const said = (await log(h)).filter((l) => l.startsWith("update team")).join(" ");
      assert.match(said, /id=agt_1/);
      assert.match(said, /view=work/);
    },
    { place: "w/team/at/agt_1/on/work" },
  ));
