// Getting started in a new company, and a drafted goal that waits for its owner. In a real browser.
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
const drafted = (may: boolean, allows: string[] = []) => ({ "shell.projects": [draft], "shell.screens": null, "shell.asks": [], "shell.count.needs": { count: 0 }, "shell.pause": { may, draft: true, allows, live: false, paused: false, by: "", at: 0, budget: false } });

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

t("a drafted goal says what Start allows, on its card and in the needs-you list", () =>
  withShell(
    async (h) => {
      const says = "Start also allows this without asking: Send anything to anyone.";
      assert.ok((await texts(h, ".x7-pask"))[0]?.includes(says));
      await h.page.click('.x7-say [data-act="tray"]');
      assert.ok((await texts(h, ".dcard"))[0]?.includes(says));
    },
    { reads: drafted(true, ["Send anything to anyone"]) },
  ));

const FAR = `Send anything to reports@team-1.${"verylongdepartmentname".repeat(6)}.example.com, noted as "Weekly note"`;
const FOUR = ["Change protected code in any repository", FAR, "Send anything to maria@northlight.example", "Send anything to press@northlight.example"];
/** What sticks out of its card, or is covered by something else. */
const cut = (h: Harness, sel: string): Promise<string[]> =>
  h.page.$$eval(sel, (es) =>
    es.flatMap((e) => {
      e.scrollIntoView({ block: "center" });
      const b = e.getBoundingClientRect();
      const box = (e.closest(".x7-panel,.dcard") as Element).getBoundingClientRect();
      const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      const out = b.bottom > box.bottom || b.right > box.right || e.scrollWidth > e.clientWidth + 1;
      return out || !hit || !e.contains(hit) ? [`${e.className} ${Math.round(b.right - box.right)} ${Math.round(b.bottom - box.bottom)}`] : [];
    }),
  );

t("four permissions on a card: three are named, the rest is one press away, and Start is inside the card", () =>
  withShell(
    async (h) => {
      const says = (await texts(h, ".x7-pask"))[0] ?? "";
      assert.ok(says.includes("Change protected code in any repository"), says);
      assert.doesNotMatch(says, /press@/);
      assert.deepEqual(await cut(h, '.x7-pask [data-act="approve"], .x7-pask>span'), []);
      assert.deepEqual(await texts(h, ".x7-pask .x7-rest"), ["and 1 more"]);
      await h.page.click(".x7-pask .x7-rest");
      await h.page.waitForSelector(".sg-pane");
      assert.equal((await acts(h)).filter((a) => a.a === "shell.start").length, 0);
    },
    { reads: drafted(true, FOUR) },
  ));

t("the needs-you list says all four, and a long address stays inside it", () =>
  withShell(
    async (h) => {
      await h.page.click('.x7-say [data-act="tray"]');
      assert.match((await texts(h, ".dcard"))[0] ?? "", /press@northlight\.example\./);
      assert.deepEqual(await cut(h, ".dcard .cost.n, .dcard .nacts .btn"), []);
    },
    { reads: drafted(true, FOUR) },
  ));
