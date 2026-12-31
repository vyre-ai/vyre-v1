// The prototype's click-through checks (next-view/eval.js, the canvas README) on the sample provider, headless in the box's Chromium.
import { told } from "./live.ts";
import { frameUrlOk } from "./file-frame.ts";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";
import { arrangeSpec, askSpec, check, rowsOk } from "./canvas.ts";
import type { CBlock } from "./types.ts";

const dir = import.meta.dirname;
const open = (o: Parameters<typeof openSurface>[1] = {}): Promise<Harness> => openSurface(dir, { view: "file", ...o });
const text = (h: Harness, sel: string): Promise<string> => h.page.locator(sel).first().innerText();
const word = (h: Harness, t: string | RegExp) => h.page.locator(".w", { hasText: t }).first();

after(async () => {
  await closeBrowser();
});

test("a suggestion is accepted or left, and either is taken back; every press tells the shell and the store", async () => {
  const h = await open({ id: "pricing" });
  await h.ready();
  assert.match(await text(h, ".sub"), /2 suggestions from Mira/);
  await word(h, /^Accept$/).click();
  assert.match(await text(h, ".sub"), /1 suggestion from/);
  await word(h, /^Leave$/).click();
  assert.match(await text(h, ".sub"), /Nothing waits on you here/);
  await word(h, /^Undo$/).click();
  assert.match(await text(h, ".sub"), /1 suggestion from/);
  const kinds = (await h.log()).map((l) => l.v["type"]).filter((t) => t !== "title");
  assert.deepEqual(kinds.slice(0, 3), ["accept", "leave", "undo"]);
  assert.deepEqual((await h.acts()).map((a) => a.a).slice(0, 3), ["file.accept", "file.leave", "file.undo"]);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("versions open in place, look at one, bring one back as a new version", async () => {
  const h = await open({ id: "pricing" });
  await h.ready();
  assert.equal(await text(h, ".hs"), "pricing.md");
  await word(h, /^Version \d+$/).click();
  assert.equal(await h.page.locator(".vl").count(), 1);
  await h.page.locator('[data-a="restore"]').nth(1).click();
  assert.match(await text(h, ".sub"), /Version 5/);
  assert.ok((await h.log()).some((l) => l.v["type"] === "restore" && l.v["version"] === 2));
  await h.close();
});

test("the one composer speaks to the file: accept all, show version 2, anything else goes to the agent", async () => {
  const h = await open({ id: "pricing" });
  await h.ready();
  assert.equal(await h.page.evaluate(() => (window as unknown as { __surface: { say(t: string): boolean } }).__surface.say("accept all")), true);
  assert.match(await text(h, ".sub"), /Nothing waits on you here/);
  await h.page.evaluate(() => (window as unknown as { __surface: { say(t: string): boolean } }).__surface.say("show version 2"));
  assert.match(await text(h, ".lk"), /looking at version 2/);
  await h.page.evaluate(() => (window as unknown as { __surface: { say(t: string): boolean } }).__surface.say("make it shorter"));
  await h.page.waitForFunction(() => /Sent to Mira/.test(document.querySelector(".nt")?.textContent ?? ""));
  assert.match(await text(h, ".nt"), /Open the chat/);
  assert.ok((await h.log()).some((l) => l.v["type"] === "say"));
  await h.close();
});

test("words the server did not take go back to the box, with the reason, and nothing is called sent", async () => {
  const h = await open({ id: "pricing" });
  await h.ready();
  await h.page.evaluate(() => {
    const w = window as unknown as { __v2: { provider: { act(a: string, i: unknown): Promise<unknown> } }; __surface: { say(t: string): boolean } };
    w.__v2.provider.act = () => Promise.reject(Object.assign(new Error("no"), { sentence: "No AI account is set up." }));
    w.__surface.say("make it shorter");
  });
  await h.page.waitForFunction(() => /still in the box/.test(document.querySelector(".nt")?.textContent ?? ""));
  assert.match(await text(h, ".nt"), /No AI account is set up\. Your words are still in the box\./);
  const log = await h.log();
  assert.ok(log.some((l) => l.v["type"] === "unsent" && l.v["text"] === "make it shorter"));
  assert.ok(!log.some((l) => l.v["type"] === "say"));
  await h.close();
});

test("files on the box are not quietly dropped: the page keeps them there and says so", async () => {
  const h = await open({ id: "pricing" });
  await h.ready();
  assert.equal(await h.page.evaluate(() => (window as unknown as { __surface: { say(t: string, f: unknown[]): boolean } }).__surface.say("add this", [{}])), false);
  assert.match(await text(h, ".nt"), /Files cannot be added from a file yet/);
  await h.close();
});

test("a sheet cell says how it was made, and accepting the price recomputes January", async () => {
  const h = await open({ id: "plans27" });
  await h.ready();
  await h.page.locator('td[data-r="1"][data-c="3"]').click();
  assert.match(await text(h, "[data-say]"), /180 times \$29/);
  assert.match(await h.page.locator('td[data-r="2"][data-c="3"]').innerText(), /\$4,410/);
  await word(h, /^Accept$/).click();
  assert.match(await h.page.locator('td[data-r="2"][data-c="3"]').innerText(), /\$5,310/);
  await h.close();
});

test("a call: pressing a line jumps there; the track and the player say the time", async () => {
  const h = await open({ id: "democall" });
  await h.ready();
  await h.page.locator(".tl").nth(8).click();
  assert.match(await h.page.locator(".ctl").innerText(), /03:20 of/);
  await h.close();
});

test("code: Run it opens the process; a zip file says what it is, and a download that fails says so", async () => {
  let h = await open({ id: "checkprices" });
  await h.ready();
  await word(h, /^Run it$/).click();
  assert.deepEqual((await h.log()).find((l) => l.kind === "open")?.v, { kind: "proc", id: "screens" });
  await h.close();
  h = await open({ id: "archive" });
  await h.ready();
  assert.match((await h.page.locator(".oth").first().textContent()) ?? "", /This is a zip file, 48 MB\. Vyre can not show it here yet\./);
  await word(h, /^Download$/).click();
  await h.page.locator("[data-got]", { hasText: "That did not download. Try again." }).waitFor();
  await h.close();
});

test("a picture zooms with the wheel, and the crop suggestion crops it", async () => {
  const h = await open({ id: "hero" });
  await h.ready();
  const before = Number(await text(h, "[data-zp]"));
  await h.page.locator("[data-im]").dispatchEvent("wheel", { deltaY: -300, clientX: 300, clientY: 300 });
  assert.ok(Number(await text(h, "[data-zp]")) > before);
  await word(h, /^Accept$/).click();
  assert.match(await text(h, ".zline"), /Cropped to 1600 by 900/);
  await h.close();
});

test("a deck moves with the arrow keys and a slide thumbnail", async () => {
  const h = await open({ id: "pitch" });
  await h.ready();
  assert.match(await text(h, ".ld"), /Slide 3 is showing/);
  await h.page.locator(".th").nth(0).click();
  assert.match(await text(h, ".ld"), /Slide 1 is showing/);
  await h.page.locator(".th").nth(0).focus();
  await h.page.keyboard.press("ArrowRight");
  assert.match(await text(h, ".ld"), /Slide 2 is showing/);
  await h.close();
});

test("outside text stays text: a hostile name and page text draw as words, never as markup", async () => {
  const h = await open({ id: "hostile" });
  await h.ready();
  assert.equal(await h.page.locator(".sc img, .sc script, .sc svg[onload]").count(), 0);
  assert.equal(await h.page.evaluate(() => (window as unknown as { __pwn?: number }).__pwn), undefined);
  assert.match(await text(h, ".fn"), /<img src=x onerror=/);
  assert.match(await text(h, ".doc"), /<script>window\.__pwn=1<\/script>/);
  await h.close();
});

test("the preview of an HTML file is a sandboxed frame: no scripts, never the page's own origin", async () => {
  const h = await open({ id: "landing" });
  await h.ready();
  const fr = h.page.locator("iframe.hfx-fr");
  assert.equal(await fr.count(), 1);
  assert.equal(await fr.getAttribute("sandbox"), "");
  assert.ok(await fr.getAttribute("srcdoc"));
  await h.close();
});

test("the frame has a policy that loads nothing from the network, and its base target comes first", async () => {
  const h = await open({ id: "landing" });
  await h.ready();
  const doc = (await h.page.locator("iframe.hfx-fr").getAttribute("srcdoc")) ?? "";
  const head = doc.slice(doc.indexOf("<head>") + 6);
  assert.ok(head.startsWith('<base target="_blank"><meta http-equiv="Content-Security-Policy"'), head.slice(0, 120));
  assert.ok(doc.includes("default-src 'none'; style-src 'unsafe-inline'; img-src data:"));
  assert.ok(!doc.includes("script-src"), "no script policy by default");
  assert.ok(doc.includes("Run your practice from one room."), "the file's own text is in the frame");
  await h.close();
});

test("scripts are off unless the host passes allowscripts; the file's data cannot turn them on", async () => {
  const off = await open({ id: "landing" });
  await off.ready();
  assert.equal(await off.page.locator("iframe.hfx-fr").getAttribute("sandbox"), "");
  await off.close();
  const on = await open({ id: "landing", start: ["allowscripts"] });
  await on.ready();
  assert.equal(await on.page.locator("iframe.hfx-fr").getAttribute("sandbox"), "allow-scripts");
  assert.ok(((await on.page.locator("iframe.hfx-fr").getAttribute("srcdoc")) ?? "").includes("script-src 'unsafe-inline'"));
  await on.close();
});

test("a frame address must be https, without sign-in, and not this computer or a private network", () => {
  for (const ok of ["https://example.com/a", "https://sub.site.co/x?y=1", "https://8.8.8.8/"]) assert.equal(frameUrlOk(ok), true, ok);
  for (const bad of ["http://example.com", "https://user:pw@example.com", "https://localhost/", "https://app.local/", "https://127.0.0.1/", "https://10.0.0.5/", "https://192.168.1.1/", "https://172.16.0.1/", "https://169.254.169.254/", "https://[::1]/", "https://intranet/", "javascript:alert(1)", "not a url"])
    assert.equal(frameUrlOk(bad), false, bad);
});

/* ---------- the canvas ---------- */
const pageOf = (h: Harness) => h.page.locator("section.b");
const say = (h: Harness, t: string) => h.page.evaluate((x) => (window as unknown as { __surface: { say(t: string): boolean } }).__surface.say(x), t);

test("canvas: the calls page draws seven blocks that keep the kit's rules", async () => {
  const h = await open({ view: "page", id: "calls" });
  await h.ready();
  assert.equal(await pageOf(h).count(), 7);
  assert.match(await text(h, ".cv-made"), /Made by[\s\S]*Mira[\s\S]*7 blocks/);
  assert.equal(await h.page.locator(".l-svg").count(), 1, "the line measured its box and drew");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("canvas: asking changes the list only, and Undo puts the old list back", async () => {
  const h = await open({ view: "page", id: "calls" });
  await h.ready();
  assert.equal(await say(h, "Drop the pipeline. Show replies by hour instead."), true);
  assert.equal(await pageOf(h).count(), 7);
  assert.equal(await h.page.locator(".b-bars .v-bars").count(), 1);
  assert.equal(await h.page.locator(".b-board").count(), 0);
  assert.match(await text(h, ".cv-note"), /Mira changed this page, just now/);
  assert.ok((await h.acts()).some((a) => a.a === "canvas.save"));
  await h.page.locator('[data-a="undo"]').click();
  assert.equal(await h.page.locator(".b-board").count(), 1);
  await say(h, "sing me a song");
  assert.match(await text(h, ".cv-hint"), /cannot draw that from the kit/);
  await h.close();
});

test("canvas: a block opens what it belongs to, and arranging changes the list by the kit's rules", async () => {
  const h = await open({ view: "page", id: "calls" });
  await h.ready();
  await h.page.locator(".b-board .bd").click();
  assert.deepEqual((await h.log()).find((l) => l.kind === "open")?.v, { kind: "app", id: "outreach" });
  await h.page.locator('[data-a="arrange"]').click();
  assert.equal(await h.page.locator(".ar-h").count(), 7);
  await h.page.locator('.b[data-id="rate"] [data-a="ar"][data-how="remove"]').click();
  assert.equal(await pageOf(h).count(), 6);
  assert.ok((await h.log()).some((l) => l.v["type"] === "arrange" && l.v["how"] === "remove"));
  await h.close();
});

test("canvas: the Meta page has two people's views, a locked view, a request and a decision", async () => {
  const h = await open({ view: "page", id: "ads" });
  await h.ready();
  assert.equal(await pageOf(h).count(), 5);
  await h.page.locator('[data-a="decide"]').click();
  await h.page.locator('[data-a="dec"][data-k="yes"]').click();
  assert.match(await text(h, ".nd-q"), /Raised to \$300/);
  assert.ok((await h.log()).some((l) => l.v["type"] === "decision"));
  await h.page.locator('[data-a="whom"]').click();
  await h.page.locator('[data-a="who"][data-k="priya"]').click();
  assert.equal(await pageOf(h).count(), 4);
  await h.remount({ start: ["locked"] });
  await h.ready();
  assert.match(await text(h, ".b-lock"), /You do not have access/);
  await h.remount({ start: ["request"] });
  await h.ready();
  assert.equal(await h.page.locator(".rq-list li").count(), 5);
  await h.page.locator('[data-a="make"]').click();
  assert.equal(await pageOf(h).count(), 5);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("canvas: the kit shows twelve specimens and the seven rules", async () => {
  const h = await open({ view: "kit", id: "kit", theme: "dark" });
  await h.ready();
  assert.equal(await h.page.locator(".k-t").count(), 12);
  assert.equal(await h.page.locator(".k-rules li").count(), 7);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("canvas rules, pure: widths, rows of three, titles of four words, a source", () => {
  const b = (id: string, w: number, title = "Calls booked"): CBlock => ({ id, t: "number", w, title, src: "Leads", d: {} });
  assert.deepEqual(check([b("a", 4), b("b", 4), b("c", 4)]), []);
  assert.deepEqual(check([b("a", 5)]), ["a: width 5"]);
  assert.deepEqual(check([b("a", 3), b("b", 3), b("c", 3), b("d", 3)]), ["d: four blocks in a row"]);
  assert.deepEqual(check([b("a", 4, "One two three four five")]), ["a: title over four words"]);
  assert.equal(rowsOk([b("a", 3), b("b", 3), b("c", 3), b("d", 3)]), false);
  const spec = [b("a", 4), b("b", 4), b("c", 4)];
  assert.equal(arrangeSpec([b("a", 3)], "narrower", "a"), null, "a block cannot go below its smallest width");
  assert.equal(arrangeSpec([b("a", 12)], "wider", "a"), null, "nothing is wider than twelve");
  assert.equal(arrangeSpec(spec, "remove", "a")?.spec.length, 2);
  assert.deepEqual(arrangeSpec(spec, "move", "a", "c", true)?.spec.map((x) => x.id), ["b", "c", "a"]);
  assert.equal(askSpec(spec, "nothing the kit knows", {}, []), null);
});

test("a version the person made themselves says You, and how long ago", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  const [mine, other] = told(
    [
      { n: 2, who: "usr_me", ago: "Thu 24 Dec", at: now - 20_000, note: "Saved", today: false },
      { n: 1, who: "usr_lee", ago: "Tue 1 Dec", at: Date.parse("2026-12-01T12:00:00Z"), note: "Saved", today: false },
    ],
    "usr_me",
    now,
  );
  assert.deepEqual([mine!.who, mine!.ago, mine!.today], ["jordan", "just now", true]);
  assert.deepEqual([other!.who, other!.ago, other!.today], ["usr_lee", "1 Dec", false]);
});

test("a sheet and a transcript work without a mouse", async () => {
  const h = await open({ id: "plans27" });
  await h.ready();
  const cell = (): Promise<string> => h.page.evaluate(() => { const d = (document.activeElement as HTMLElement).dataset; return `${d["r"]},${d["c"]}`; });
  assert.equal(await h.page.locator('td[tabindex="0"]').count(), 1, "one stop for Tab, not one for every cell");
  await h.page.locator('td[tabindex="0"]').press("ArrowDown");
  assert.equal(await cell(), "1,0");
  await h.page.locator('td[tabindex="0"]').press("ArrowRight");
  assert.equal(await cell(), "1,1");
  assert.match(await h.page.locator('[data-say][role="status"]').innerText(), /^B3 is /);
  await h.remount({ id: "democall" });
  await h.ready();
  await h.page.locator(".tl").nth(2).press("Enter");
  assert.equal(await h.page.locator('.tl[aria-current="true"]').count(), 1);
  assert.equal(await h.page.locator(".tl").nth(2).getAttribute("aria-current"), "true");
  assert.deepEqual(h.errors, []);
  await h.close();
});
