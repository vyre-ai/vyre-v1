// The one composer's door: a sentence goes to your main chat with the Assistant and opens it; with no AI account, no Assistant or a failure it says so and keeps the words. In a real browser.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness } from "./tests/harness.ts";
import { DRAFTS } from "./tests/shell-kit.ts";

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
const texts = (h: Harness, sel: string) => h.page.$$eval(sel, (els) => els.map((e) => (e.textContent ?? "").trim()));
const acts = (h: Harness) => h.page.evaluate(() => window.__shell.acts);
const keys = (h: Harness) => h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset["key"]));
const type = async (h: Harness, text: string) => {
  await h.page.fill(".x7-field", text);
  await h.page.press(".x7-field", "Enter");
};

t("a sentence in the bar goes to your main chat with the Assistant, and opens that chat", () =>
  withShell(async (h) => {
    await type(h, "Draft the Friday email");
    await h.page.waitForSelector(".sg-pane");
    const made = (await acts(h)).filter((a) => a.a.startsWith("shell.chat."));
    assert.deepEqual(made.map((a) => a.a), ["shell.chat.main", "shell.chat.post"], "find the chat, then post, in that order");
    assert.equal((made[0]?.input as { agentId: string }).agentId, "mira");
    assert.deepEqual([(made[1]?.input as { threadId: string; text: string }).threadId, (made[1]?.input as { text: string }).text], ["th_new", "Draft the Friday email"]);
    assert.deepEqual(await keys(h), ["room.c:th_new"], "the chat is open");
    assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Mira"]);
    assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "", "the bar is empty");
    assert.equal(await h.page.$$eval(".x7-askn", (e) => e.length), 0);
  }));

t("pressing the Send button sends the sentence too, and the bar holds no button that does nothing", () =>
  withShell(async (h) => {
    assert.deepEqual(await h.page.$$eval(".sg-dockbar button", (e) => e.map((b) => b.getAttribute("aria-label"))), ["Add", "Send"]);
    await h.page.fill(".x7-field", "Draft the Friday email");
    await h.page.click('.sg-dockbar button[aria-label="Send"]');
    await h.page.waitForSelector(".sg-pane");
    assert.deepEqual((await acts(h)).filter((a) => a.a.startsWith("shell.chat.")).map((a) => a.a), ["shell.chat.main", "shell.chat.post"]);
  }));

t("the sentence from the search row 'Ask: ...' does the same", () =>
  withShell(async (h) => {
    await h.page.keyboard.press("Control+k");
    await h.page.keyboard.type("draft the Friday email");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 0);
    await h.page.keyboard.press("Enter");
    await h.page.waitForSelector(".sg-pane");
    assert.deepEqual(await keys(h), ["room.c:th_new"]);
  }));

t("no AI account: it says so plainly, keeps the words in the bar, sends nothing, and the button opens AI accounts", () =>
  withShell(
    async (h) => {
      await type(h, "Draft the Friday email");
      await h.page.waitForSelector(".x7-askn");
      assert.deepEqual(await texts(h, ".x7-askn span"), ["No AI account is set up, so nobody can answer yet."]);
      assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "Draft the Friday email");
      assert.equal((await acts(h)).some((a) => a.a.startsWith("shell.chat.")), false, "no chat was started");
      assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0);
      await h.page.click(".x7-askn-b");
      assert.ok((await keys(h)).includes("ai"), "AI accounts opened");
    },
    { reads: { "shell.accounts": { count: 0 } } },
  ));

t("no Assistant in the Space: it says so and keeps the words", () =>
  withShell(
    async (h) => {
      await type(h, "hello");
      await h.page.waitForSelector(".x7-askn");
      assert.deepEqual(await texts(h, ".x7-askn span"), ["There is no Assistant in this Space yet."]);
      assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "hello");
      assert.equal(await h.page.$$eval(".x7-askn-b", (e) => e.length), 0, "no button when there is nothing to press");
    },
    { reads: { "shell.assistant": null } },
  ));

t("when the product cannot say how many accounts there are, the shell just tries", () =>
  withShell(
    async (h) => {
      await type(h, "hello");
      await h.page.waitForSelector(".sg-pane");
      assert.deepEqual(await keys(h), ["room.c:th_new"]);
    },
    { reads: { "shell.accounts": null } },
  ));

t("a failure to find the chat shows the server's sentence, keeps the words, and opens nothing; Dismiss puts the notice away", () =>
  withShell(
    async (h) => {
      await type(h, "hello again");
      await h.page.waitForSelector(".x7-askn");
      assert.deepEqual(await texts(h, ".x7-askn span"), ["The server said no."]);
      assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "hello again");
      assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0);
      await h.page.click('.x7-askn [data-act="askn-x"]');
      assert.equal(await h.page.$$eval(".x7-askn", (e) => e.length), 0);
    },
    { fail: ["shell.chat.main"] },
  ));

/* ---------- approving, the need-you card, and "new messages" ---------- */
const ASKS = [
  { id: "t1", project: "calls", by: "mira", text: "Send version 3 to 120 clinics?", detail: "Send version 3 to 120 clinics?", action: "Approve", waited: "40 min", kind: "approve" },
  { id: "t2", project: "calls", by: "mira", text: "Version 3 is ready for your look", action: "Approve", kind: "work" },
];

t("Approve picks the call by the task's kind: a held act is answered, a work hand-in is decided", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      await h.page.click('.sg-tray .dcard[data-id="t1"] .wkp');
      await h.page.click('.sg-tray .dcard[data-id="t2"] .wkp');
      const names = (await acts(h)).filter((a) => a.a === "shell.approve" || a.a === "shell.decide");
      assert.deepEqual(names.map((a) => [a.a, (a.input as { ask: string }).ask]), [["shell.approve", "t1"], ["shell.decide", "t2"]]);
    },
    { reads: { "shell.asks": ASKS } },
  ));

t("when the server refuses an approval, its sentence shows (not nothing)", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      await h.page.click('.sg-tray .dcard[data-id="t1"] .wkp');
      await h.page.waitForSelector(".x7-askn");
      assert.deepEqual(await texts(h, ".x7-askn span"), ["The server said no."]);
    },
    { reads: { "shell.asks": ASKS }, fail: ["shell.approve"] },
  ));

t("the need-you card says it once: no repeated line under the question, no project line that repeats it, no '1 of 1'", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      const one = '.sg-tray .dcard[data-id="t1"]';
      assert.equal(await h.page.$$eval(`${one} .cost`, (e) => e.length), 1, "only the wait line, which adds something");
      assert.ok(!(await texts(h, `${one} .cost`))[0]?.includes("Send version 3 to 120 clinics?"), "the question is not said again");
      assert.equal(await h.page.$$eval(".sg-tray .dn-pos", (e) => e.length), 2, "two asks: positions shown");
    },
    { reads: { "shell.asks": ASKS } },
  ));

t("the card says yes or not now: Approve is primary, Not now is secondary, and there is no Open button (pressing the card opens it)", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      assert.deepEqual(await texts(h, '.sg-tray .dcard[data-id="t1"] .nacts button'), ["Approve", "Not now"]);
      assert.ok(await h.page.$eval('.sg-tray .dcard[data-id="t1"] .nacts button:first-child', (e) => e.classList.contains("wkp")), "Approve is the primary");
      await h.page.click('.sg-tray .dcard[data-id="t1"] .dc-t b');
      assert.deepEqual(await keys(h), ["room.calls"], "the card's body opens its project");
    },
    { reads: { "shell.asks": ASKS } },
  ));

t("Not now says no through tasks.act (a held act) or tasks.decide (a work hand-in), and a refusal shows the server's sentence", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      await h.page.click('.sg-tray .dcard[data-id="t1"] [data-act="reject"]');
      await h.page.click('.sg-tray .dcard[data-id="t2"] [data-act="reject"]');
      const no = (await acts(h)).filter((a) => a.a === "shell.reject" || a.a === "shell.decide.reject");
      assert.deepEqual(no.map((a) => [a.a, (a.input as { ask: string }).ask]), [["shell.reject", "t1"], ["shell.decide.reject", "t2"]]);
      await h.page.waitForSelector(".x7-askn");
      assert.deepEqual(await texts(h, ".x7-askn span"), ["The server said no."]);
    },
    { reads: { "shell.asks": ASKS }, fail: ["shell.reject"] },
  ));

const LIMIT = [{ id: "t9", project: "", text: "Ben hit their daily limit", detail: "Used 40 of 40 turns.", action: "Raise once", kind: "unblock", yes: { key: "resolved", label: "Raise once" }, no: { key: "cannot", label: "Stop" } }];
t("a used-up limit says Raise once and Stop, with what was used, and each button sends its own answer", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      const card = '.sg-tray .dcard[data-id="t9"]';
      assert.deepEqual(await texts(h, `${card} .nacts button`), ["Raise once", "Stop"]);
      assert.deepEqual(await texts(h, `${card} .cost`), ["Used 40 of 40 turns."]);
      await h.page.click(`${card} [data-act="approve"]`);
      await h.page.click(`${card} [data-act="reject"]`);
      const sent = (await acts(h)).filter((a) => a.a === "shell.approve" || a.a === "shell.reject");
      assert.deepEqual(sent.map((a) => [a.a, a.input]), [["shell.approve", { ask: "t9", key: "resolved" }], ["shell.reject", { ask: "t9", note: "Stop", key: "cannot" }]]);
    },
    { reads: { "shell.asks": LIMIT } },
  ));

t("the card shows the hold's sentence whole, wrapping, never cut", () =>
  withShell(
    async (h) => {
      const long = "Dana Kim at Tidewater Clinic asks you to let the Assistant send the price list to everyone, the default list included, before Friday at nine.";
      await h.page.click(".sg-need");
      const b = '.sg-tray .dcard .dc-t b';
      assert.equal((await texts(h, b))[0], long);
      const css = await h.page.$eval(b, (e) => ({ ws: getComputedStyle(e).whiteSpace, to: getComputedStyle(e).textOverflow, of: getComputedStyle(e).overflow }));
      assert.equal(css.ws, "normal");
      assert.notEqual(css.to, "ellipsis");
      assert.equal(await h.page.$eval(b, (e) => e.scrollWidth <= e.clientWidth + 1), true, "nothing runs past its box");
    },
    { reads: { "shell.asks": [{ id: "t9", project: "calls", by: "mira", text: "Dana Kim at Tidewater Clinic asks you to let the Assistant send the price list to everyone, the default list included, before Friday at nine.", action: "Approve", kind: "approve" }] } },
  ));

t("a single ask has no '1 of 1'", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      assert.equal(await h.page.$$eval(".sg-tray .dn-pos", (e) => e.length), 0);
    },
    { reads: { "shell.asks": [ASKS[0]] } },
  ));

t("'new messages' opens the chat the message is in, or Mail when it cannot tell", () =>
  withShell(
    async (h) => {
      assert.equal(await h.page.getAttribute(".x7-msgw", "aria-label"), "7 new messages", "the button has a name a person using a screen reader or a script can find");
      await h.page.getByRole("button", { name: "7 new messages" }).click();
      await h.page.waitForSelector(".sg-pane");
      assert.deepEqual(await keys(h), ["room.c:th_5"]);
      assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Assistant"]);
    },
    { reads: { "shell.unread": { threadId: "th_5", title: "Assistant" } } },
  ));

t("'new messages' with nothing to point at opens Mail", () =>
  withShell(async (h) => {
    await h.page.click(".x7-msgw");
    await h.page.waitForSelector(".sg-pane");
    assert.deepEqual(await keys(h), ["mail"]);
  }));

t("a chat window is named by what the room says it is, and never by the raw id", () =>
  withShell(
    async (h) => {
      await h.page.keyboard.press("Control+k");
      await h.page.keyboard.type("sam");
      await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 1);
      await h.page.keyboard.press("Enter");
      await h.page.waitForSelector(".sg-pane");
      assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Sam Ortiz"], "a search hit brings its own name");
      await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onAction({ type: "thread", id: "thr_9f2", title: "Pricing page review" }));
      assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Pricing page review"]);
      assert.equal(await h.page.getAttribute(".sg-pane .x7-cap", "aria-label"), "Pricing page review");
      await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onAction({ type: "thread", id: "thr_9f2" }));
      assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Pricing page review"], "a thread message with no title changes nothing");
    },
  ));

t("a chat that has no name yet reads Chat, not its id", () =>
  withShell(async (h) => {
    await h.page.evaluate(() => window.__shell.surface.update({ place: "c/thr_77ab" } as never));
    await h.page.waitForSelector(".sg-pane");
    assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Chat"]);
    assert.ok(!(await h.page.$eval(".sg-pane .x7-capslot", (e) => e.outerHTML)).includes("thr_77ab"), "the id is in neither the name nor its labels");
  }));

t("a failure to post leaves no half-opened window and keeps the words", () =>
  withShell(
    async (h) => {
      await type(h, "one more");
      await h.page.waitForSelector(".x7-askn");
      assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0, "the chat opens only after the post went through");
      assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "one more");
    },
    { fail: ["shell.chat.post"] },
  ));

t("Getting started: Meet your Assistant opens your main chat with it", () =>
  withShell(async (h) => {
    await h.page.click("[data-act=\"ck-all\"]");
    await h.page.click("[data-act=\"ck-step\"][data-key=\"meet_assistant\"]");
    await h.page.waitForSelector(".sg-pane");
    const made = (await acts(h)).filter((a) => a.a.startsWith("shell.chat."));
    assert.deepEqual(made.map((a) => [a.a, (a.input as { agentId: string }).agentId]), [["shell.chat.main", "mira"]]);
    assert.deepEqual(await keys(h), ["room.c:th_new"]);
  }, { patch: DRAFTS }));

const LINES = ["enter_license", "connect_ai_account", "photo_and_title", "connect_mailbox_and_calendar", "meet_assistant", "open_first_project", "import", "invite_someone"];
const newCompany = { "shell.checklist": { visible: true, items: LINES.map((key) => ({ key, title: key, done: false })) } };

const NOWHERE = ["photo_and_title", "connect_mailbox_and_calendar", "import"];

t("Getting started in a new company lists only the lines that can be done", () =>
  withShell(
    async (h) => {
      await h.page.click("[data-act=\"ck-all\"]");
      const listed = await h.page.$$eval("li [data-act=\"ck-step\"]", (e) => e.map((x) => x.getAttribute("data-key")));
      assert.deepEqual(listed, LINES.filter((l) => l !== "open_first_project" && !NOWHERE.includes(l)));
    },
    { reads: newCompany, patch: DRAFTS },
  ));

for (const line of LINES.filter((l) => l !== "open_first_project" && !NOWHERE.includes(l)))
  t(`Getting started in a new company: the line ${line} opens its place and says nothing went wrong`, () =>
    withShell(
      async (h) => {
        await h.page.click("[data-act=\"ck-all\"]");
        await h.page.click(`li [data-act="ck-step"][data-key="${line}"]`);
        await h.page.waitForSelector(".sg-pane");
        assert.equal(await h.page.$$eval(".x7-askn", (e) => e.length), 0, "no complaint");
        const chats = (await acts(h)).filter((a) => a.a.startsWith("shell.chat."));
        assert.deepEqual(chats.map((a) => a.a), line === "meet_assistant" ? ["shell.chat.main"] : []);
        if (line === "meet_assistant") assert.deepEqual(await keys(h), ["room.c:th_new"], "the chat the product named, where the person can write");
      },
      { reads: newCompany, patch: DRAFTS },
    ));

t("with no project yet, Make an agent that puts the sentence in the box, ready to finish", () =>
  withShell(
    async (h) => {
      await h.page.click("[data-act=\"begin\"][data-b=\"agent\"]");
      assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "Make an agent that ");
      assert.equal(await h.page.evaluate(() => document.activeElement?.classList.contains("x7-field")), true, "the field is ready to type in");
      assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0, "no empty page");
    },
    { reads: { ...newCompany, "shell.projects": [] } },
  ));

t("with no project yet, Set a goal starts that sentence in the box, and no blank page opens", () =>
  withShell(
    async (h) => {
      await h.page.click("[data-act=\"begin\"][data-b=\"goal\"]");
      assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "Set a goal to ");
      assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0, "no empty page");
    },
    { reads: { ...newCompany, "shell.projects": [] } },
  ));

t("with no project yet, Bring in your files opens Files", () =>
  withShell(
    async (h) => {
      await h.page.click("[data-act=\"begin\"][data-b=\"files\"]");
      await h.page.waitForSelector(".sg-pane");
      assert.equal(await h.page.$$eval(".x7-askn", (e) => e.length), 0, "no complaint");
    },
    { reads: { ...newCompany, "shell.projects": [] } },
  ));

t("Getting started: with a project there, Open your first project is ticked, not asked", () =>
  withShell(async (h) => {
    await h.page.click("[data-act=\"ck-all\"]");
    assert.equal(await h.page.$$eval("li [data-act=\"ck-step\"][data-key=\"open_first_project\"]", (e) => e.length), 0);
    assert.match(await h.page.$$eval(".x7-first li.done", (e) => e.map((x) => x.textContent).join(" ")), /Open your first project\./);
  }, { patch: DRAFTS }));

t("an agent somebody made is named on the empty Home, and pressing the name opens your chat with them", () =>
  withShell(
    async (h) => {
      await h.page.click('[data-act="begin"][data-b="meet"]');
      await h.page.waitForSelector(".sg-pane");
      const made = (await acts(h)).filter((a) => a.a === "shell.chat.main");
      assert.deepEqual(made.map((a) => (a.input as { agentId: string }).agentId), ["agent_nora"]);
    },
    { reads: { ...newCompany, "shell.projects": [], "shell.faces": { count: 2, made: [{ id: "agent_nora", name: "Nora", status: "asleep" }] } } },
  ));

/* a goal nobody has started yet: it waits for its owner, and for nobody else */
const draft = { id: "g_draft", projectId: "g_draft", short: "Book 10", title: "Book 10 demo calls", team: [], num: "", of: "", word: "Draft", trend: "", line: "", spent: 0, running: 0, draft: true };
const drafted = (may: boolean) => ({ "shell.projects": [draft], "shell.screens": null, "shell.asks": [], "shell.count.needs": { count: 0 }, "shell.pause": { may, draft: true, live: false, paused: false, by: "", at: 0, budget: false } });

t("a drafted goal needs its owner: Home counts it, the card says Ready to start, and Start starts it", () =>
  withShell(
    async (h) => {
      assert.match((await texts(h, ".x7-say"))[0] ?? "", /^One thing needs you\./);
      assert.deepEqual(await texts(h, ".x7-pask b"), ["Ready to start"]);
      await h.page.click('.x7-pask [data-act="approve"]');
      await h.page.waitForFunction(() => window.__shell.acts.some((a) => a.a === "shell.start"));
      assert.deepEqual((await acts(h)).filter((a) => a.a === "shell.start").map((a) => a.input), [{ id: "g_draft" }]);
      assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0, "Start does not open the goal");
    },
    { reads: drafted(true) },
  ));

t("a drafted goal in the needs-you list has Start and no Not now", () =>
  withShell(
    async (h) => {
      await h.page.click('.x7-say [data-act="tray"]');
      assert.deepEqual(await texts(h, ".dcard .nacts button"), ["Start"]);
    },
    { reads: drafted(true) },
  ));

t("someone who may not start a drafted goal is not asked to", () =>
  withShell(
    async (h) => {
      assert.equal((await texts(h, ".x7-say"))[0], "Nothing needs you.");
      assert.equal(await h.page.$$eval('[data-act="approve"]', (e) => e.length), 0);
      assert.deepEqual(await texts(h, ".x7-c2n b"), ["Draft"]);
    },
    { reads: drafted(false) },
  ));

t("a drafted goal shows who is behind it, and no big Draft word", () =>
  withShell(
    async (h) => {
      assert.match((await texts(h, ".x7-who"))[0] ?? "", /Nora wrote the plan\./);
      assert.equal(await h.page.$$eval('.x7-who [aria-label="Nora"]', (e) => e.length), 1);
      assert.equal(await h.page.$$eval(".x7-c2n", (e) => e.length), 0);
    },
    { reads: { ...drafted(true), "shell.projects": [{ ...draft, team: [{ id: "agent_nora", name: "Nora" }], line: "Nora wrote the plan." }] } },
  ));
