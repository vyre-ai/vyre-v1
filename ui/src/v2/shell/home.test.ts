// Home as approved: the line that says what needs you, the card with its coloured chart and the lead's face, the one line checklist. Pure markup, no browser.
import assert from "node:assert/strict";
import test from "node:test";
import { panelHtml } from "./card.ts";
import { checklistHtml, headlineHtml } from "./home.ts";
import { namingHtml } from "./first-project.ts";
import type { Checklist, Project } from "./types.ts";

const p = (o: Partial<Project> = {}): Project => ({ id: "a", short: "A", title: "Book 10 demo calls", team: [{ id: "mira", name: "Mira" }, { id: "otto", name: "Otto" }], num: "3", of: "of 10", trend: "On pace", traj: [0, 1, 2, 3], line: "Testing the form", spent: 0, running: 0, ...o });
const words = (html: string): string => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

test("the headline says how many things need you, in words, and the number opens the list", () => {
  const html = headlineHtml({ needs: 4, projects: [p()] });
  assert.equal(words(html), "Four things need you. Everything else is moving.");
  assert.match(html, /<button data-act="tray"[^>]*>Four things<\/button>/);
  assert.equal(words(headlineHtml({ needs: 1, projects: [p()] })), "One thing needs you. Everything else is moving.");
  assert.equal(words(headlineHtml({ needs: 12, projects: [p()] })), "12 things need you. Everything else is moving.");
});

test("the headline never says all is moving when something is paused or stuck, or when there is nothing to move", () => {
  assert.equal(words(headlineHtml({ needs: 0, projects: [p(), p({ id: "b" })] })), "Nothing needs you. All 2 projects are moving.");
  assert.equal(words(headlineHtml({ needs: 0, projects: [p()] })), "Nothing needs you. Your project is moving.");
  assert.equal(words(headlineHtml({ needs: 0, projects: [p({ paused: true })] })), "Nothing needs you.");
  assert.equal(words(headlineHtml({ needs: 2, projects: [p({ trend: "Stuck" })] })), "Two things need you.");
  assert.equal(words(headlineHtml({ needs: 0, projects: [] })), "Nothing needs you.");
});

test("a project that is planning, waiting or a draft is not called moving, and a finished one is not counted", () => {
  for (const trend of ["Planning", "Waiting", "Needs you", "Draft", ""]) assert.equal(words(headlineHtml({ needs: 0, projects: [p({ trend })] })), "Nothing needs you.", trend);
  assert.equal(words(headlineHtml({ needs: 0, projects: [p({ trend: "Done" })] })), "Nothing needs you.");
  assert.equal(words(headlineHtml({ needs: 0, projects: [p({ trend: "Running" }), p({ id: "b", trend: "Behind" }), p({ id: "c", trend: "Done" })] })), "Nothing needs you. All 2 projects are moving.");
});

test("a card draws its line in the lead agent's colour with that face on it, and only the lead's", () => {
  const html = panelHtml(p(), null);
  assert.match(html, /class="x7-panel[^"]*x7-tile" style="--c:#[0-9a-fA-F]{6}"/);
  assert.match(html, /<span class="x7-pic">/);
  assert.match(html, /data-agent="mira"/);
  assert.doesNotMatch(html, /data-agent="otto"/);
  assert.notEqual(panelHtml(p({ team: [{ id: "otto", name: "Otto" }] }), null).match(/--c:(#\w+)/)?.[1], html.match(/--c:(#\w+)/)?.[1]);
});

test("a card with a question shows the question instead of the sentence; spend is on the trend word, and nothing at zero", () => {
  const asking = panelHtml(p({ ask: { id: "t", project: "a", text: "Send version 3?", action: "Approve" } }), null);
  assert.match(asking, /x7-pask[^>]*>Send version 3\?</);
  assert.doesNotMatch(asking, /x7-pline/);
  assert.match(panelHtml(p({ spent: 212, budget: 600 }), null), /<i class="tr" title="\$212 of \$600 spent so far">On pace<\/i>/);
  assert.doesNotMatch(panelHtml(p(), null), /spent so far/);
});

test("a card with no agent has no face, and its words are only text", () => {
  const html = panelHtml(p({ team: [], title: "<img src=x>", line: "<b>hi</b>" }), null);
  assert.doesNotMatch(html, /x7-tip|<img|<b>hi/);
});

const list: Checklist = { visible: true, items: [{ key: "open_first_project", title: "Open", done: true }, { key: "connect_ai_account", title: "Connect", done: false }, { key: "meet_assistant", title: "Meet", done: false }] };

test("the checklist is one line: how far, the next step to press, the rest on request", () => {
  const short = checklistHtml(list, false);
  assert.equal(words(short), "Getting started. 1 of 3 done. Connect an AI account See all Hide this");
  assert.match(short, /data-act="ck-step" data-key="connect_ai_account"/);
  assert.doesNotMatch(short, /<li/);
  const all = checklistHtml(list, true);
  assert.equal(all.match(/<li/g)?.length, 3);
  assert.match(all, /data-key="meet_assistant"/);
  assert.match(all, />See less</);
});

test("no checklist when it is hidden or finished", () => {
  assert.equal(checklistHtml(null, false), "");
  assert.equal(checklistHtml({ visible: true, items: [{ key: "meet_assistant", title: "M", done: true }] }, false), "");
});

test("a step with no screen to do it in is not listed and not counted", () => {
  const items = ["photo_and_title", "connect_mailbox_and_calendar", "import", "connect_ai_account", "meet_assistant"].map((key) => ({ key, title: key, done: key === "photo_and_title" }));
  const all = checklistHtml({ visible: true, items }, true);
  assert.deepEqual([...all.matchAll(/<li><button data-act="ck-step" data-key="([a-z_]+)"/g)].map((m) => m[1]), ["connect_ai_account", "meet_assistant"]);
  assert.match(all, /0 of 2 done\./);
  assert.equal(checklistHtml({ visible: true, items: items.slice(0, 3) }, true), "");
});

test("inviting someone has a screen now, so it is listed", () => {
  assert.match(checklistHtml({ visible: true, items: [{ key: "invite_someone", title: "x", done: false }] }, true), /Invite someone to your company\./);
});

test("a member reads who can enter the license code, with nothing to press, and keeps their own steps", () => {
  const told = { key: "license_other", title: "Olivia Owner can enter the license code. No agent works without one.", done: false };
  const html = checklistHtml({ visible: true, items: [told, ...list.items] }, false);
  assert.match(words(html), /^Olivia Owner can enter the license code\. No agent works without one\.Getting started\. 1 of 3 done\./);
  assert.doesNotMatch(html, /data-key="license_other"/);
  assert.equal(words(checklistHtml({ visible: true, items: [told] }, false)), "Olivia Owner can enter the license code. No agent works without one.");
});

test("the license line alone (a hidden checklist) is one press to where the code goes: no count, nothing to hide", () => {
  const html = checklistHtml({ visible: true, items: [{ key: "enter_license", title: "Enter your license code", done: false }] }, false);
  assert.match(html, /data-key="enter_license"/);
  assert.doesNotMatch(html, /Hide this|done\.|See all/);
});

test("the extra days after a license ended are said above the steps, one press to where the code goes, and are not counted as a step", () => {
  const running = "License ended on 1 December. Agents keep working for 6 more days.";
  const grace = { key: "license_grace", title: running, done: false };
  const html = checklistHtml({ visible: true, items: [grace, ...list.items] }, false);
  assert.match(words(html), /^License ended on 1 December\. Agents keep working for 6 more days\.Getting started\. 1 of 3 done\./);
  assert.match(html, /data-key="license_grace"/);
  const alone = checklistHtml({ visible: true, items: [grace] }, false);
  assert.equal(words(alone), running);
  assert.doesNotMatch(alone, /Hide this|done\.|See all/);
});

test("naming a project: a name field and Start project, and what was typed is only text", () => {
  const none: Checklist = { visible: true, items: [{ key: "open_first_project", title: "Open", done: false }] };
  assert.doesNotMatch(checklistHtml(none, false), /<input/, "no field until the step is pressed");
  const html = namingHtml({ name: '"><img src=x>', busy: false, error: "" });
  assert.match(html, /<input[^>]*aria-label="Project name"/);
  assert.match(html, /data-act="ck-start">Start project</);
  assert.match(html, /data-act="ck-cancel">Cancel</);
  assert.doesNotMatch(html, /<img/);
  assert.match(namingHtml({ name: "x", busy: true, error: "" }), /data-act="ck-start" disabled>Starting</);
  assert.match(namingHtml({ name: "x", busy: false, error: "A <b> name" }), /role="alert">A &lt;b&gt; name</);
});

test("naming a project in a company says who will be able to open its files, and a personal space says nothing", () => {
  assert.match(namingHtml({ name: "", busy: false, error: "", shared: true }), /Everyone in the company will be able to open its files\. You can limit that inside the project\./);
  assert.doesNotMatch(namingHtml({ name: "", busy: false, error: "" }), /open its files/);
});
