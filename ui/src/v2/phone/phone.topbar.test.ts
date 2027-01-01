// The phone chat's top bar: the chat's name is read whole, and Copy context stands in the chat's menu.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeOwn, withHome } from "./tests/phone-kit.ts";

after(closeOwn);

test("Copy context is in Chat options, not a button on the bar, and a long name takes a second line", async () => {
  const p = await withHome(() => {}, {
    "chatmenu.chat": { threadId: "v3", title: "Price list", members: [{ kind: "person", id: "usr_me" }] },
  }, "thread", "calls:v3");
  await p.waitForSelector(".at-top .cap-t");
  assert.equal(await p.locator('.at-top [data-a="copyctx"]').count(), 0);
  const whole = await p.evaluate(() => {
    const t = document.querySelector<HTMLElement>(".at-top .cap-t")!;
    t.textContent = "Follow-up emails for dental clinics";
    return { cut: t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth, lines: Math.round(t.clientHeight / parseFloat(getComputedStyle(t).lineHeight)) };
  });
  assert.deepEqual(whole, { cut: false, lines: 2 });
  await p.click('[data-a="chatmenu"]');
  await p.waitForSelector('.bs [data-a="copyctx"]');
  await p.click('.bs [data-a="copyctx"]');
  await p.waitForSelector(".bs", { state: "detached" });
  await p.close();
});

test("the top bar: Chat options first, then the agent's screen and Huddle side by side, as drawn", async () => {
  const p = await withHome(() => {}, {
    "shell.chrome": [{ agentId: "mira", busy: true, working: true }],
    "shell.members": ["mira"],
    "phone.thread": { project: { id: "prj_calls", n: "Book 10 demo calls" }, thread: { id: "v3", n: "Version 3 copy", st: "", who: ["mira"], asks: [] }, messages: [{ k: "day", t: "Today" }] },
  }, "thread", "prj_calls:v3");
  await p.waitForSelector('.at-top [data-a="chromeopen"]');
  const order = await p.evaluate(() => Array.from(document.querySelectorAll(".at-top [data-a]") as unknown as ArrayLike<HTMLElement>).map((b) => b.dataset["a"]).filter((a) => ["chatmenu", "chromeopen", "huddle"].includes(a!)));
  assert.deepEqual(order, ["chatmenu", "chromeopen", "huddle"]);
  // voice is the sound-wave of the drawing: lines only, not the two faces
  assert.equal(await p.locator('.at-top [data-a="huddle"] path[d^="M4 10v4"]').count(), 1);
  await p.close();
});
