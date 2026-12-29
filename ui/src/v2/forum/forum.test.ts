// The Forum screen, driven in a real browser on its sample: what a person sees and does.
import test from "node:test";
// @reads /ui/src/v2/forum/index.ts
// @reads /ui/src/v2/forum/render.ts
// @reads /ui/src/v2/forum/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Named, Post } from "./queries.ts";
import { one, type View } from "./render.ts";
import { hint, openers } from "./says.ts";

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

test("the composer posts from the list and replies on a post's page", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  assert.equal(await s.say("Lunch is at one today."), true);
  await s.waitFor("article.f-pt:nth-child(5)");
  assert.match(await s.text("article.f-pt:first-child"), /Lunch is at one today/);
  await s.click("article.f-pt:first-child .f-tx");
  await s.waitFor(".f-rw.big");
  await s.say("I will be there.");
  await s.waitFor(".f-br");
  assert.match(await s.text(".f-rs"), /I will be there/);
  const acts = (await s.calls()).filter((c) => c.kind === "act").map((c) => c.name);
  assert.deepEqual(acts, ["forum.post", "forum.reply"]);
  await s.close();
});

test("a project's Forum beside its chat has its own box, shows only its posts and posts into the project", async () => {
  const s = await open({ id: "prj_calls", theme: "dark" });
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.waitFor(".f-comp:not([hidden])");
  assert.equal(await s.count("article.f-pt"), 2);
  await s.fill(".f-comp textarea", "Sending at nine tomorrow.");
  await s.press(".f-comp textarea", "Enter");
  await s.waitFor("article.f-pt:nth-child(4)");
  assert.match(await s.text("article.f-pt:nth-of-type(1)"), /Sending at nine/);
  assert.equal(await s.page.evaluate("document.querySelector('.f-comp textarea').value"), "");
  assert.deepEqual(s.errors(), []);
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

test("words from a post are shown as words, never as markup", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.say("<img src=x onerror=window.__pwned=1> @Mira");
  await s.waitFor("article.f-pt:nth-child(5)");
  assert.match(await s.text("article.f-pt:first-child .f-tx"), /<img src=x/);
  assert.equal(await s.count(".f-tx img"), 0);
  assert.equal(await s.count("article.f-pt:first-child .f-tx b.at"), 1);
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

test("a photo and a file chosen in the box are posted, shown, and said who can open them first", async () => {
  const s = await open({ id: "prj_calls" });
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.waitFor(".f-comp:not([hidden])");
  await s.chooseFile(".f-add", { name: "desk.png", type: "image/png", text: "a picture" });
  await s.waitFor(".v-chip");
  await s.chooseFile(".f-add", { name: "notes.txt", text: "hello" });
  await s.waitFor(".v-chip:nth-child(2)");
  assert.match(await s.text(".f-who"), /Everyone who can see Demo calls can open this/);
  await s.click(".f-send");
  await s.waitFor("img.f-pic[src^='data:image/png']");
  assert.match(await s.text(".f-file"), /notes\.txt/);
  assert.equal(await s.count(".v-chip"), 0);
  await s.page.evaluate("HTMLAnchorElement.prototype.click = function () { window.saved = [this.download, this.href.slice(0, 5)]; }; 0");
  await s.click(".f-file");
  assert.deepEqual(await s.page.evaluate("window.saved"), ["notes.txt", "blob:"]);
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

test("files sent from the shell's box are posted, after it was told who can open them", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  assert.match(await s.page.evaluate<string>("window.__v2.surface.files()"), /Everyone who works here can open this/);
  assert.equal(await s.page.evaluate("window.__v2.surface.say('', [new File(['hello'], 'notes.txt')])"), true);
  await s.waitFor(".f-file");
  assert.match(await s.text(".f-file"), /notes\.txt/);
  assert.equal(await s.page.evaluate("window.__v2.surface.say('', [1,2,3,4,5].map((n) => new File(['a'], n + '.txt')))"), false);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("one press of Enter posts once, and Enter that only picks a word posts nothing", async () => {
  const s = await open({ id: "prj_calls" });
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.waitFor(".f-comp:not([hidden])");
  await s.fill(".f-comp textarea", "once");
  const enter = "const t = document.querySelector('.f-comp textarea'); const go = (c) => t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: c }));";
  await s.page.evaluate(`(() => { ${enter} go(true); })()`);
  assert.equal((await s.calls()).filter((c: { name?: string }) => c.name === "forum.post").length, 0);
  await s.page.evaluate(`(() => { ${enter} go(false); go(false); })()`);
  await s.waitFor("article.f-pt");
  assert.equal((await s.calls()).filter((c: { name?: string }) => c.name === "forum.post").length, 1);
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

test("the box says who will see what is written", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  assert.equal(await s.page.evaluate("window.__v2.surface.hint()"), "Post to everyone");
  await s.page.evaluate("document.querySelector('[data-open=\"pst_4\"]').click()");
  await s.waitFor(".f-rw.big");
  assert.match(await s.page.evaluate<string>("window.__v2.surface.hint()"), /^Reply to .+\. (Everyone|.+) sees it\.$/);
  await s.close();
});

test("beside a chat, where the shell has no box, the Forum shows its own and posts from it", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.waitFor(".f-comp:not([hidden])");
  assert.equal(await s.page.evaluate("document.querySelector('.f-comp textarea').placeholder"), "Post to everyone");
  await s.fill(".f-comp textarea", "from beside the chat");
  await s.press(".f-comp textarea", "Enter");
  await s.waitFor("article.f-pt:nth-of-type(5)");
  assert.match(await s.text("article.f-pt:first-child"), /from beside the chat/);
  await s.page.evaluate("window.__v2.surface.update({ ownBox: false }); 0");
  assert.equal(await s.count(".f-comp:not([hidden])"), 0);
  await s.close();
});

const posted = async (s: Awaited<ReturnType<typeof open>>) => (await s.calls()).filter((c: { kind?: string }) => c.kind === "act").length;

test("words typed for one page are never sent to another, and are still there on the way back", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.click("article.f-pt:first-child .f-tx");
  await s.waitFor(".f-rw.big");
  await s.fill(".f-comp textarea", "only for this post");
  await s.page.evaluate("window.__v2.surface.update({ id: '' }); 0");
  await s.waitFor("article.f-pt");
  assert.equal(await s.page.evaluate("document.querySelector('.f-comp textarea').value"), "");
  await s.press(".f-comp textarea", "Enter");
  assert.equal(await posted(s), 0);
  await s.click("article.f-pt:first-child .f-tx");
  await s.waitFor(".f-rw.big");
  assert.equal(await s.page.evaluate("document.querySelector('.f-comp textarea').value"), "only for this post");
  await s.close();
});

test("the box says the new place at once on Back, before the list has been read", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate("document.querySelector('[data-open=\\'pst_4\\']').click()");
  await s.waitFor(".f-rw.big");
  assert.equal(await s.page.evaluate("window.__v2.surface.update({ id: '' }), window.__v2.surface.hint()"), "Post to everyone");
  assert.equal(await s.page.evaluate("document.querySelector('.f-comp textarea').placeholder"), "Post to everyone");
  await s.close();
});

test("Try again sends a failed reply to the post it was written for, though the person has gone Back", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.click("article.f-pt:first-child .f-tx");
  await s.waitFor(".f-rw.big");
  await s.page.evaluate("(() => { const p = window.__v2.provider; const real = p.act; p.act = () => { p.act = real; return Promise.reject(new Error('offline')); }; })()");
  await s.fill(".f-comp textarea", "only for this post");
  await s.press(".f-comp textarea", "Enter");
  await s.click(".f-back");
  await s.waitFor("article.f-pt");
  await s.page.evaluate("window.__v2.events.find((e) => e.action && e.action.retry).action.retry(); 0");
  await s.page.waitForFunction(() => (window as unknown as { __v2: { provider: { calls(): { kind: string }[] } } }).__v2.provider.calls().some((c) => c.kind === "act"));
  const acts = (await s.calls()).filter((c: { kind?: string }) => c.kind === "act").map((c: { name?: string }) => c.name);
  assert.deepEqual(acts, ["forum.reply"]);
  await s.close();
});

test("a reply whose answer was lost is the same request when sent again, so it is saved once", async () => {
  const s = await open({ id: "pst_4" });
  await s.waitFor(".f-rw.big");
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  // Vyre takes the send and the answer never arrives: keep what was sent, fail the first two
  await s.page.evaluate("(() => { const p = window.__v2.provider; const real = p.act; window.__keys = []; p.act = (a, input) => { window.__keys.push(input.idempotencyKey); return window.__keys.length < 3 ? Promise.reject(new Error(lost)) : real(a, input); }; })()");
  await s.fill(".f-comp textarea", "once");
  await s.press(".f-comp textarea", "Enter");
  await s.page.evaluate(retryFirst);
  await s.press(".f-comp textarea", "Enter");
  await s.page.waitForFunction("window.__keys.length === 3", undefined, { timeout: 2000 });
  await s.fill(".f-comp textarea", "other words");
  await s.press(".f-comp textarea", "Enter");
  await s.page.waitForFunction("window.__keys.length === 4", undefined, { timeout: 2000 });
  const keys = (await s.page.evaluate("window.__keys")) as string[];
  assert.ok(keys[0], "a send names itself");
  assert.deepEqual(keys.slice(1, 3), [keys[0], keys[0]], "Try again and Enter repeat it");
  assert.notEqual(keys[3], keys[0], "other words are another post");
  await s.close();
});

const offlineOnce = "(() => { const p = window.__v2.provider; const real = p.act; p.act = () => { p.act = real; return Promise.reject(new Error('offline')); }; })()";
const retryFirst = "window.__v2.events.find((e) => e.action && e.action.retry).action.retry(); 0";
const acted = async (s: Awaited<ReturnType<typeof open>>) => (await s.calls()).filter((c: { kind?: string }) => c.kind === "act").map((c: { name?: string }) => c.name);

test("a reply that got through after failing is not posted again by the old Try again", async () => {
  const s = await open({ id: "pst_4" });
  await s.waitFor(".f-rw.big");
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.page.evaluate(offlineOnce);
  await s.fill(".f-comp textarea", "only once");
  await s.press(".f-comp textarea", "Enter");
  await s.press(".f-comp textarea", "Enter");
  await s.page.waitForFunction("window.__v2.events.some((e) => e.action && e.action.type === 'sent' && e.action.what === 'reply')", undefined, { timeout: 2000 });
  await s.page.evaluate(retryFirst);
  assert.deepEqual(await acted(s), ["forum.reply"]);
  await s.close();
});

test("Try again followed at once by Enter posts once", async () => {
  const s = await open({ id: "pst_4" });
  await s.waitFor(".f-rw.big");
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.page.evaluate(offlineOnce);
  await s.fill(".f-comp textarea", "only once");
  await s.press(".f-comp textarea", "Enter");
  await s.page.evaluate(retryFirst.replace("; 0", "") + "; document.querySelector('.f-comp textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); 0");
  await s.page.waitForFunction("window.__v2.events.some((e) => e.action && e.action.type === 'sent')", undefined, { timeout: 2000 });
  assert.deepEqual(await acted(s), ["forum.reply"]);
  await s.close();
});

test("a project's Forum where the shell has its box shows no second one", async () => {
  const s = await open({ id: "prj_calls" });
  await s.waitFor(".f-pt");
  assert.equal(await s.page.evaluate("document.querySelector('.f-comp').hidden"), true);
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

test("the box beside a project's chat lists names after @, and Enter picks one without posting", async () => {
  const s = await open({ id: "prj_calls" });
  await s.waitFor(".f-pt");
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.waitFor(".f-comp:not([hidden])");
  await s.fill(".f-comp textarea", "Ask @Ot");
  await s.waitFor(".v2-at");
  assert.match(await s.text(".v2-at"), /Otto/);
  await s.press(".f-comp textarea", "Enter");
  assert.equal(await s.page.evaluate("document.querySelector('.f-comp textarea').value"), "Ask @Otto ");
  assert.equal(await s.count(".v2-at"), 0);
  assert.deepEqual((await s.calls()).filter((c) => c.kind === "act"), []);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a post in a topic says who reads it, and never names a project", () => {
  const says = (audience: "everyone" | "people" | "me") => {
    const post = { postId: "pst_a", rootId: "pst_a", place: "topic", topic: { topicId: "top_1", name: "Prices", for: audience }, by: { kind: "person", id: "ada" }, body: "Hi", createdAt: 0, reactions: [] } as Post;
    const who = { me: "ada", names: new Map([["ada", { id: "ada", name: "Ada", kind: "person" } as Named]]), pages: new Set<string>(), projects: new Map<string, string>(), now: 0, scope: "" };
    const v: View = { side: { list: new Map(), fresh: null }, who, at: "pst_a", posts: null, more: false, page: { post, above: [], replies: [] }, failed: "", open: new Set(), stamp: "pst_a", allReplies: false };
    assert.match(one(v, post), /in Prices/);
    return [hint(v), openers(v)];
  };
  assert.deepEqual(says("everyone"), ["Reply to Ada. Everyone sees it.", "Everyone who works here can open this. Guests cannot."]);
  assert.deepEqual(says("people"), ["Reply to Ada. Only the people in this topic see it.", "Only the people in this topic can open this."]);
  assert.deepEqual(says("me"), ["Reply to Ada. Only you see it.", "Only you can open this."]);
});
