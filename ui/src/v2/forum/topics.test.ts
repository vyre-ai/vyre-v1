// Topics on the Forum, driven in a real browser on the sample: the names down the side, starting one, follow and mute, and what waits for you.
import test from "node:test";
// @reads /ui/src/v2/forum/index.ts
// @reads /ui/src/v2/forum/rail.ts
// @reads /ui/src/v2/forum/topics.ts
// @reads /ui/src/v2/forum/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { exactly, needsMe, rowsHtml, type Side } from "./topics.ts";
import type { Listed } from "./queries.ts";

test.after(closeBrowser);
const NOW = "2026-12-17T09:00:00Z";
const open = (o: Parameters<typeof openSurface>[1] = {}) => openSurface("forum", { now: NOW, size: { width: 1440, height: 900 }, ...o });
type Screen = Awaited<ReturnType<typeof open>>;
const start = async (s: Screen, name: string) => {
  await s.fill(".f-name", name);
  await s.press(".f-name", "Enter");
  await s.waitFor(".f-for");
};
const acts = async (s: Screen, name: string) => (await s.calls()).filter((c) => c.kind === "act" && c.name === name).map((c) => c.input as Record<string, unknown>);

test("projects stand down the side, and a press shows that project's posts alone", async () => {
  const s = await open();
  await s.waitFor(".f-rows .f-tr");
  assert.match(await s.text(".f-rail"), /Everything[\s\S]*Projects[\s\S]*Demo calls/);
  await s.click(".f-rows .f-tr");
  await s.waitFor(".f-title");
  assert.match(await s.text(".f-title"), /Demo calls\s*Seen by the people on this project/);
  assert.equal(await s.count("article.f-pt"), 2);
  await s.click(".f-tr.all");
  await s.waitFor("article.f-pt:nth-child(4)");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a new topic is a name typed and a first post, and you choose who sees it", async () => {
  const s = await open();
  await s.waitFor(".f-rows .f-tr");
  await start(s, "Office move");
  assert.equal(await s.count("article.f-pt"), 0);
  await s.click('.f-for [data-k="me"]');
  await s.say("Boxes arrive on Monday.");
  await s.waitFor(".f-title .f-lock, .f-title span .f-lock");
  assert.match(await s.text(".f-title"), /Office move\s*Only you see it/);
  await s.waitFor("article.f-pt");
  assert.match(await s.text("article.f-pt"), /Boxes arrive on Monday/);
  assert.match(await s.text(".f-rail"), /Topics[\s\S]*Office move/);
  const [sent] = await acts(s, "forum.post");
  assert.deepEqual([sent!["place"], sent!["topic"], sent!["topicFor"]], ["topic", "Office move", "me"]);
  // the next post goes to the topic itself, not to another new one
  await s.say("And the desks on Tuesday.");
  await s.waitFor("article.f-pt:nth-of-type(2)");
  const again = (await acts(s, "forum.post"))[1]!;
  assert.equal(again["place"], "topic");
  assert.match(String(again["topicId"]), /^top_/);
  assert.equal(again["topic"], undefined);
  await s.close();
});

test("a muted topic leaves Everything and stays in its own place; a second press brings it back", async () => {
  const s = await open();
  await s.waitFor(".f-rows .f-tr");
  await start(s, "Lunch");
  await s.say("Noodles today?");
  await s.waitFor('[data-a="mute"]');
  await s.click('[data-a="mute"]');
  await s.waitFor('[data-a="mute"][aria-pressed="true"]');
  assert.equal(await s.count("article.f-pt"), 1);
  await s.click(".f-tr.all");
  await s.waitFor("article.f-pt:nth-child(4)");
  assert.doesNotMatch(await s.text(".f-body"), /Noodles/);
  await s.click(".f-tr.muted");
  await s.waitFor('[data-a="mute"][aria-pressed="true"]');
  await s.click('[data-a="mute"]');
  await s.waitFor('[data-a="mute"][aria-pressed="false"]');
  assert.deepEqual((await acts(s, "forum.follow")).map((c) => c["state"]), ["mute", "none"]);
  await s.close();
});

test("a name already there opens that topic instead of making a second one", async () => {
  const s = await open();
  await s.waitFor(".f-rows .f-tr");
  await start(s, "Lunch");
  await s.say("Noodles today?");
  await s.waitFor('[data-a="follow"]');
  await s.click(".f-tr.all");
  await s.fill(".f-name", "lunch");
  await s.press(".f-name", "Enter");
  await s.waitFor('[data-a="follow"]');
  assert.equal(await s.count(".f-for"), 0);
  await s.close();
});

test("who will read a new topic is said before you send, and a closed one names its people", async () => {
  const s = await open();
  await s.waitFor(".f-rows .f-tr");
  await start(s, "Salaries");
  assert.match(await s.text(".f-note"), /Everyone sees it/);
  await s.click('.f-for [data-k="me"]');
  assert.match(await s.text(".f-note"), /Only you see it/);
  await s.click('.f-for [data-k="people"]');
  const name = (await s.text(".f-people button")).trim();
  await s.click(".f-people button");
  assert.match(await s.text(".f-note"), /Only the people in this topic see it/);
  await s.say("Draft is ready.");
  await s.waitFor("article.f-pt");
  await s.waitFor('[data-a="follow"]');
  assert.ok((await s.text(".f-title")).includes(`Seen by you, ${name}`));
  await s.close();
});

test("Enter takes the topic with that very name, not the first one that only contains it", async () => {
  const s = await open();
  await s.waitFor(".f-rows .f-tr");
  await start(s, "Pay");
  await s.say("First.");
  await s.waitFor('[data-a="follow"]');
  await start(s, "Payroll");
  await s.say("Second.");
  await s.waitFor('[data-a="follow"]');
  await s.fill(".f-name", "pay");
  await s.press(".f-name", "Enter");
  await s.waitFor('[data-a="follow"]');
  assert.match(await s.text(".f-title b"), /^Pay$/);
  await s.close();
});

test("two topics of one name are both found, so neither is picked for you", () => {
  const side = { list: new Map([["top_1", { topicId: "top_1", name: "Salaries", lastAt: 2 }], ["top_2", { topicId: "top_2", name: "salaries", lastAt: 1 }]]), fresh: null } as Side;
  assert.deepEqual(exactly(side, new Map(), " Salaries ").map((r) => r.key), ["top_1", "top_2"]);
  assert.deepEqual(exactly(side, new Map(), "Sal"), []);
});

test("on a narrow screen the topics are one press away", async () => {
  const s = await open({ size: { width: 420, height: 900 } });
  await s.waitFor(".f-pt");
  const seen = () => s.page.evaluate("getComputedStyle(document.querySelector('.f-rail')).display !== 'none'");
  assert.equal(await seen(), false);
  await s.click(".f-sheet");
  assert.equal(await seen(), true);
  await s.click(".f-rows .f-tr");
  await s.waitFor(".f-title");
  assert.equal(await seen(), false);
  await s.close();
});

test("a project's own Forum has no list of topics at its side", async () => {
  const s = await open({ id: "prj_calls" });
  await s.waitFor(".f-pt");
  assert.equal(await s.count(".f-rail:not([hidden])"), 0);
  await s.close();
});

test("what waits for you: an unanswered question, or your name with no answer of yours after it", () => {
  const post = (kind: "person" | "agent", id: string, body: string, x: Partial<Listed> = {}): Listed => ({ postId: "pst_1", rootId: "pst_1", place: "everyone", by: { kind, id }, body, createdAt: 1, reactions: [], replies: 0, latest: [], ...x });
  const asked = [{ text: "Yes", count: 0, mine: false, who: [] }];
  assert.equal(needsMe(post("agent", "mira", "Send now?", { choices: asked }), "me", "Jordan"), true);
  assert.equal(needsMe(post("agent", "mira", "Send now?", { choices: [{ text: "Yes", count: 1, mine: false, who: ["sam"] }] }), "me", "Jordan"), false);
  assert.equal(needsMe(post("person", "sam", "Can you look, @jordan?"), "me", "Jordan"), true);
  assert.equal(needsMe(post("person", "sam", "@Jordana knows."), "me", "Jordan"), false);
  assert.equal(needsMe(post("person", "sam", "@Jordan?", { latest: [post("person", "me", "Done.")] }), "me", "Jordan"), false);
});

test("Some people with nobody picked is only you, and says so before and after you send", async () => {
  const s = await open();
  await s.waitFor(".f-rows .f-tr");
  await start(s, "Bonus plan");
  await s.click(`.f-for [data-k="people"]`);
  assert.match(await s.text(".f-note"), /Only you see it until you pick someone/);
  await s.say("First thoughts.");
  await s.waitFor("article.f-pt");
  await s.waitFor(`[data-a="follow"]`);
  const sent = (await acts(s, "forum.post"))[0]!;
  assert.equal(sent["topicFor"], "me");
  assert.equal(sent["topicPeople"], undefined);
  assert.ok((await s.text(".f-title")).includes("Only you see it"));
  await s.close();
});

test("in Everything a post from a closed topic carries the lock, so two of one name are told apart", async () => {
  const s = await open();
  await s.waitFor(".f-rows .f-tr");
  await start(s, "Salaries");
  await s.click(`.f-for [data-k="me"]`);
  await s.say("Mine alone.");
  await s.waitFor(`[data-a="follow"]`);
  await s.click(".f-tr.all");
  await s.waitFor("button.f-where .f-lock");
  assert.equal(await s.count("button.f-where .f-lock"), 1);
  await s.close();
});

test("a Forum where nothing was written lists no projects beside it, until one is looked for", () => {
  const projects = new Map([["prj_a", "bakery-orders"], ["prj_b", "House move"]]);
  const side: Side = { list: new Map(), fresh: null };
  assert.equal(rowsHtml(side, projects, "", "", true, false), "");
  assert.match(rowsHtml(side, projects, "", "house", true, false), /House move/);
  // something posted to everyone: the projects stand there as before
  assert.match(rowsHtml(side, projects, "", "", true, true), /bakery-orders/);
  // inside one, or with a post in one, or where there are no topics to start, they stay
  assert.match(rowsHtml(side, projects, "prj_a", "", true, false), /House move/);
  assert.match(rowsHtml({ list: new Map([["prj_a", { projectId: "prj_a", lastAt: 5 }]]), fresh: null }, projects, "", "", true, false), /House move/);
  assert.match(rowsHtml(side, projects, "", "", false, false), /House move/);
});

test("with little to read, the box to write in stands at the bottom of the phone and the computer", async () => {
  for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const s = await open({ size });
    await s.waitFor("article.f-pt");
    await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
    await s.fill(".f-find input", "zzzz nothing says this");
    await s.advance(300);
    await s.waitFor(".f-note");
    const gap = await s.page.evaluate<number>("document.querySelector('.v2-forum').getBoundingClientRect().bottom - document.querySelector('.f-comp').getBoundingClientRect().bottom");
    assert.ok(gap >= 0 && gap <= 48, `at ${size.width} the box ends ${gap}px above the bottom`);
    await s.close();
  }
});
