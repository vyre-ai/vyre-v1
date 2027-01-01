// The Forum screen, driven in a real browser on its sample: what a person sees and reads. Writing and sending: forum.post.test.ts.
import test from "node:test";
// @reads /ui/src/v2/forum/index.ts
// @reads /ui/src/v2/forum/render.ts
// @reads /ui/src/v2/forum/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Named, Post } from "./queries.ts";
import { one } from "./render.ts";

test.after(closeBrowser);
const NOW = "2026-12-17T09:00:00Z";
const open = (o: Parameters<typeof openSurface>[1] = {}) => openSurface("forum", { now: NOW, ...o });

test("the list shows each post with its latest answers, newest answer first", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  assert.equal(await s.count("article.f-pt"), 4);
  const first = await s.text("article.f-pt:first-child");
  assert.match(first, /Mira/);
  assert.match(first, /Demo calls/);
  assert.match(first, /Version 3 is written/);
  assert.match(first, /4 min/);
  assert.match(await s.text("article.f-pt:nth-child(2)"), /3 replies before/);
  assert.equal(await s.count(".f-comp:not([hidden])"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a press opens the post's page, and Back lands on the spot it was opened from", async () => {
  const s = await open({ size: { width: 1000, height: 420 } });
  await s.waitFor(".f-pt");
  await s.page.evaluate("document.querySelector('.v2-forum').scrollTop = 160");
  await s.page.evaluate("document.querySelector('[data-open=\"pst_4\"]').click()");
  await s.waitFor(".f-rw.big");
  assert.match(await s.text(".f-rw.big"), /31 of the last 40/);
  const events = await s.events();
  assert.deepEqual(events.filter((e) => e.action?.type === "at").map((e) => e.action!["id"]), ["pst_4"]);
  await s.click(".f-back");
  await s.waitFor("article.f-pt:nth-child(4)");
  assert.equal(await s.page.evaluate("document.querySelector('.v2-forum').scrollTop"), 160);
  await s.close();
});

test("a reply shows what was answered to it, two joined on and the rest one press away", async () => {
  const s = await open({ id: "pst_4" });
  await s.waitFor(".f-br");
  assert.equal(await s.count(".f-br"), 2);
  assert.equal(await s.count(".f-br:first-child .f-rw"), 3);
  assert.match(await s.text(".f-br:first-child .f-mo"), /1 reply more/);
  await s.click(".f-br:first-child .f-mo");
  await s.waitFor(".f-rw.big");
  assert.match(await s.text(".f-rw.big"), /two different days/);
  assert.match(await s.text("article.f-pt"), /31 of the last 40[\s\S]*Same day/);
  await s.close();
});

test("the heart adds a like and a second press takes it back", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  const heart = "article.f-pt:first-child > .f-rw [data-a=like]";
  assert.equal(await s.text(heart), "1");
  await s.click(heart);
  await s.waitFor(`${heart}[aria-pressed=true]`);
  assert.equal(await s.text(heart), "2");
  await s.click(heart);
  await s.waitFor(`${heart}[aria-pressed=false]`);
  assert.equal(await s.text(heart), "1");
  await s.close();
});

test("the time opens who wrote it, with a link to that post", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.click("article.f-pt:first-child > .f-rw .f-tm");
  await s.waitFor(".f-card");
  assert.match(await s.text(".f-card"), /Mira wrote this with Claude Fable 5\.2 in Demo calls/);
  assert.equal(await s.page.evaluate("document.querySelector('.f-card a').getAttribute('href')"), "/v2/w/forum/at/pst_1");
  await s.close();
});

test("a skill on a post is shown with how it did on past jobs, model by model", async () => {
  const s = await open();
  await s.waitFor(".f-skill");
  const line = await s.text(".f-skill");
  assert.match(line, /Skill: find-the-comma/);
  assert.match(line, /3 of 3 on Haiku 5\.5/);
  assert.match(line, /19 of 20 on Sonnet 5\.6/);
  assert.match(line, /tried by 1 agent on Sonnet 5\.6/);
  await s.close();
});

test("a Forum that cannot be read says so and offers to try again", async () => {
  const s = await open({ data: "nomaps" });
  await s.waitFor("[role=alert]");
  assert.match(await s.text(), /did not answer|does not work here/);
  assert.match(await s.text(), /Try again/);
  await s.close();
});

test("search shows the posts with those words, in the post or an answer, and Escape clears it", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.fill(".f-find input", "same day");
  await s.advance(300);
  await s.waitFor("article.f-pt:only-of-type");
  assert.match(await s.text("article.f-pt"), /wrong time/);
  await s.fill(".f-find input", "zebra");
  await s.advance(300);
  await s.waitFor(".f-note");
  assert.match(await s.text(".f-note"), /Nothing found/);
  await s.press(".f-find input", "Escape");
  await s.advance(300);
  await s.waitFor("article.f-pt:nth-of-type(4)");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the shell saying Back after a post was opened inside the Forum goes back to the list", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate("window.__v2.surface.update({ id: '' }); 0"); // the shell has already named the list once
  await s.page.evaluate("document.querySelector('[data-open=\"pst_4\"]').click()");
  await s.waitFor(".f-rw.big");
  await s.page.evaluate("window.__v2.surface.update({ id: '' }); 0");
  await s.waitFor("article.f-pt:nth-child(4)");
  assert.equal(await s.count(".f-rw.big"), 0);
  await s.close();
});

test("liking by keyboard keeps your place", async () => {
  const s = await open();
  await s.waitFor("[data-a=like]");
  const was = await s.page.evaluate<string>("document.querySelector('article.f-pt [data-a=like]').getAttribute('aria-pressed')");
  await s.press("article.f-pt:first-child [data-a=like]", "Enter");
  await s.waitFor(`article.f-pt:first-child [data-a=like][aria-pressed='${was === "true" ? "false" : "true"}']`);
  assert.equal(await s.page.evaluate("document.activeElement.getAttribute('data-a')"), "like");
  await s.close();
});

test("on a wide screen the column of posts is as wide as the drawing has it", async () => {
  const s = await open({ size: { width: 1440, height: 900 } });
  await s.waitFor(".f-pt");
  assert.equal(await s.page.evaluate("document.querySelector(\x27article.f-pt\x27).getBoundingClientRect().width"), 640);
  await s.close();
});

test("an agent's face opens your chat with it, not the post, and a person's face does not", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.click('[data-a="face"][aria-label="Chat with Mira"]');
  const target = (await s.events()).map((e) => (e as { open?: Record<string, unknown> }).open).filter(Boolean);
  assert.deepEqual(target, [{ kind: "agent", id: "mira", title: "Mira" }]);
  assert.equal(await s.count(".f-rw.big"), 0, "the post stays closed");
  assert.equal(await s.count('[data-a="face"] .vfp'), 0);
  await s.close();
});

test("the face of an agent whose page is not open to you is only a picture", () => {
  const post = { postId: "pst_a", rootId: "pst_a", place: "everyone", by: { kind: "agent", id: "otto" }, body: "Done.", createdAt: 0, reactions: [] } as Post;
  const names = new Map([["otto", { id: "otto", name: "Otto", kind: "agent" } as Named]]);
  const drawn = (...pages: string[]) => {
    const who = { me: "usr_you", names, pages: new Set(pages), projects: new Map(), now: 0, scope: "" };
    return one({ who, at: "", posts: null, more: false, page: null, failed: "", open: new Set(), stamp: "", allReplies: false }, post);
  };
  assert.match(drawn("otto"), /data-a="face"[^>]*aria-label="Chat with Otto"/);
  assert.doesNotMatch(drawn("mira"), /data-a="face"/);
  assert.match(drawn("mira"), /class="v2-faces"/, "the face itself still shows");
});

test("the faces above the posts show who is working, and a face opens that agent", async () => {
  const s = await open();
  await s.waitFor(".f-now button");
  assert.match(await s.text(".f-now"), /Otto is working/);
  // the one at work stands first, the one asleep last
  assert.deepEqual(await s.page.evaluate("[...document.querySelectorAll(\x27.f-now button\x27)].map((b) => b.getAttribute(\x27aria-label\x27))"), ["Otto, working", "Mira, here", "Sage, resting"]);
  await s.click(".f-now button");
  const target = (await s.events()).map((e) => (e as { open?: Record<string, unknown> }).open).filter(Boolean);
  assert.deepEqual(target, [{ kind: "agent", id: "otto", title: "Otto" }]);
  await s.close();
});

test("under the faces, each working agent's job is named, and a press opens it", async () => {
  const s = await open();
  await s.waitFor(".f-job");
  // only a working agent has a line: Mira's job is not shown while they are only here
  assert.equal(await s.count(".f-job"), 1);
  assert.match(await s.text(".f-job"), /Otto.*Count the no-shows/);
  await s.click(".f-job");
  const target = (await s.events()).map((e) => (e as { open?: Record<string, unknown> }).open).filter(Boolean);
  assert.deepEqual(target, [{ kind: "task", id: "tsk_otto" }]);
  await s.close();
});

test("a post\x27s page has no row of faces", async () => {
  const s = await open({ id: "pst_4" });
  await s.waitFor(".f-rw.big");
  assert.equal(await s.count(".f-now button"), 0);
  await s.close();
});

test("a post says what kind it is and which chat it was written in, and a file shows as a card", () => {
  const post = { postId: "pst_a", rootId: "pst_a", place: "everyone", by: { kind: "agent", id: "otto" }, body: "Done.", mark: "work", threadId: "thr_1", files: [{ fileId: "f1", name: "Version 3.txt", mime: "text/plain", size: 500, image: false }], createdAt: 0, reactions: [] } as Post;
  const drawn = (title: string) => {
    const who = { me: "usr_you", names: new Map([["otto", { id: "otto", name: "Otto", kind: "agent" } as Named]]), pages: new Set<string>(), projects: new Map<string, string>(), side: { list: new Map(), fresh: null }, threads: new Map(title ? [["thr_1", title]] : []), now: 0, scope: "" };
    return one({ who, at: "", posts: null, more: false, page: null, failed: "", open: new Set(), stamp: "", allReplies: false } as unknown as Parameters<typeof one>[0], post, { root: true });
  };
  assert.match(drawn("Version 3 copy"), /Work report<\/span><button class="f-where" data-a="chat" data-k="thr_1"[^>]*>Version 3 copy</);
  assert.doesNotMatch(drawn(""), /data-a="chat"/, "a chat whose name is not known is not named");
  assert.doesNotMatch(drawn("Otto"), /data-a="chat"/);
  assert.match(drawn(""), /class="f-file"[^>]*><span class="f-pg"[^>]*>(<i><\/i>){4}<\/span><span><b>Version 3\.txt<\/b>/);
});
