// A published page running in Files: it says who changed it and with which model, keeps every version, and draws a newer one by itself.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";
import { pageUrlOk } from "./live-page.ts";

const dir = import.meta.dirname;
const open = async (id: string): Promise<Harness> => {
  const h = await openSurface(dir, { view: "live", id });
  await h.page.route("https://pages.example/**", (r) => r.fulfill({ contentType: "text/html", body: "<p>the page</p>" }));
  await h.ready();
  return h;
};
const text = (h: Harness, sel: string): Promise<string> => h.page.locator(sel).first().innerText();

after(async () => {
  await closeBrowser();
});

test("the page runs in a closed frame and says who changed it, with which model; every version is one press away", async () => {
  const h = await open("sit_numbers");
  assert.match(await text(h, ".hs"), /December numbers\. Otto with GPT-6 Codex changed it (on \d+ [A-Z]|\d+ (min|h) ago|yesterday|just now)/);
  const fr = h.page.locator("iframe.hfx-fr");
  assert.equal(await fr.getAttribute("sandbox"), "allow-scripts allow-forms allow-popups allow-downloads");
  // framed on another host, the page is only let in when it is asked for as a framed page
  assert.match((await fr.getAttribute("src")) ?? "", /\/x\/[0-9a-f]{48}\?embed=1$/);
  assert.equal(await h.page.locator(".vl").count(), 0);
  await h.page.locator('[data-a="vers"]').click();
  const rows = await h.page.locator(".vr").allInnerTexts();
  assert.equal(rows.length, 2);
  assert.match(rows[0]!, /Version 2\s+Otto with GPT-6 Codex, .* Added the total row/);
  assert.match(rows[1]!, /Version 1\s+Mira with Sonnet 5\.6, .* First draft/);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a newer version is drawn by itself, and nothing is redrawn while there is none", async () => {
  const h = await open("sit_numbers");
  const src = (): Promise<string | null> => h.page.locator("iframe.hfx-fr").getAttribute("src");
  const before = await src();
  const ping = (): Promise<unknown> => h.page.evaluate(() => (window as unknown as { __v2: { provider: { act(a: string, i: unknown): Promise<unknown> } } }).__v2.provider.act("file.say", { file: "x", text: "y" }));
  await ping();
  assert.equal(await src(), before);
  await h.page.evaluate(() => ((globalThis as { __pageAt?: number }).__pageAt = Date.UTC(2026, 11, 12, 6, 44)));
  await ping();
  await h.page.waitForFunction((old) => document.querySelector("iframe.hfx-fr")?.getAttribute("src") !== old, before);
  await h.close();
});

test("a page deleted while it is open leaves the screen", async () => {
  const h = await open("sit_numbers");
  await h.page.evaluate(() => {
    (globalThis as { __pageGone?: boolean }).__pageGone = true;
    return (window as unknown as { __v2: { provider: { act(a: string, i: unknown): Promise<unknown> } } }).__v2.provider.act("file.say", { file: "x", text: "y" });
  });
  await h.page.waitForFunction(() => !document.querySelector("iframe.hfx-fr"));
  assert.match(await text(h, ".lvp-head"), /That page is not here/);
  await h.close();
});

test("a page that is gone or cannot be shown says so; names and notes are only ever text", async () => {
  const gone = await open("sit_gone");
  assert.match(await text(gone, ".lvp-head"), /That page is not here/);
  assert.equal(await gone.page.locator("iframe").count(), 0);
  await gone.close();
  const bad = await open("sit_badurl");
  assert.match(await text(bad, ".lvp-head"), /could not be shown/);
  assert.equal(await bad.page.locator("iframe").count(), 0);
  await bad.close();
  const hostile = await open("sit_hostile");
  await hostile.page.locator('[data-a="vers"]').click();
  assert.equal(await hostile.page.evaluate(() => (window as unknown as { __pwn?: number }).__pwn), undefined);
  assert.equal(await hostile.page.locator(".lvp-head img, .lvp-head script").count(), 0);
  await hostile.close();
  assert.ok(pageUrlOk("http://a.localhost:8420/x/1"));
  assert.ok(!pageUrlOk("javascript:alert(1)") && !pageUrlOk("https://u:p@pages.example/x"));
});

test("a page still being published is waited for, and no error is said meanwhile", async () => {
  const h = await openSurface(dir, { view: "live", id: "sit_new" });
  await h.page.route("https://pages.example/**", (r) => r.fulfill({ contentType: "text/html", body: "<p>the page</p>" }));
  // the surface's clock stands still in a test: each wait is moved past by hand
  for (let i = 0; i < 20 && !(await h.page.locator("iframe.hfx-fr").count()); i++) {
    assert.doesNotMatch(await h.page.locator(".v2").first().innerText(), /no site by that name|Try again/);
    await h.page.evaluate(() => (window as unknown as { __v2: { clock: { advance(ms: number): void } } }).__v2.clock.advance(1000));
  }
  await h.page.locator("iframe.hfx-fr").waitFor();
  assert.doesNotMatch(await h.page.locator(".lvp").innerText(), /no site by that name|Try again/);
  await h.close();
});
