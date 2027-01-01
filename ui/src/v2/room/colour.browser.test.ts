// An agent's own chat takes that agent's colour: my own messages, and on a phone the top of the screen. A project's chat stays plain.
// @reads /ui/src/v2/room/room.css
// @reads /ui/src/v2/composer.css
// @reads /ui/src/v2/shell/shell.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

async function look(id: string | undefined, theme: "light" | "dark", size?: { width: number; height: number }) {
  const s = await openSurface("room", { ...(id ? { id } : {}), theme, ...(size ? { size } : {}) });
  await s.waitFor(".msg.mine .bub, .msg .md");
  const got = await s.page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".v2-room")!;
    const bub = document.querySelector(".msg.mine .bub");
    return { colour: root.style.getPropertyValue("--c"), top: getComputedStyle(root.querySelector(".rm")!).borderImageSource, bub: bub ? getComputedStyle(bub).backgroundColor : "" };
  });
  assert.deepEqual(s.errors(), []);
  await s.close();
  return got;
}

for (const theme of ["light", "dark"] as const)
  test(`an agent's own chat is in the agent's colour, a project's is not, in ${theme}`, async () => {
    const phone = { width: 420, height: 860 };
    const project = await look(undefined, theme, phone);
    assert.equal(project.colour, "");
    assert.equal(project.top, "none");
    const agent = await look("c:v3", theme, phone);
    assert.match(agent.colour, /^#[0-9a-f]{6}$/i);
    assert.match(agent.top, /linear-gradient/);
    if (agent.bub) assert.notEqual(agent.bub, project.bub);
  });

test("in a window the chat is white, as drawn: no wash of the agent\u2019s colour over the top", async () => {
  const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width: 1440, height: 800 } });
  await s.click("[data-act=\"search\"]");
  await s.page.fill(".x7-palq", "Otto");
  await s.page.waitForFunction((() => document.querySelectorAll(".pal-r:not(.ask)").length === 1) as () => unknown);
  await s.page.press(".x7-palq", "Enter");
  await s.waitFor(".v2-room.tinted .rm-comp");
  const got = await s.page.evaluate(() => [".v2-room.tinted", ".v2-room.tinted .rm"].map((q) => getComputedStyle(document.querySelector(q)!).borderImageSource));
  assert.deepEqual(got, ["none", "none"]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a chat opens with the cursor in a plain box; the first word brings a soft glow in the agent\u2019s colour", async () => {
  const s = await openSurface("room", { id: "c:v3", theme: "dark" });
  await s.waitFor("#rm-field");
  const opened = await s.page.evaluate(() => {
    const box = document.querySelector<HTMLElement>(".rm-comp")!;
    box.style.transition = "none";
    return { at: document.activeElement?.id ?? "", glow: getComputedStyle(box).boxShadow };
  });
  assert.equal(opened.at, "rm-field");
  assert.doesNotMatch(opened.glow, / 0px 0px 0px 3px/);
  await s.page.fill("#rm-field", "Hello");
  const got = await s.page.evaluate(() => {
    const box = document.querySelector<HTMLElement>(".rm-comp")!;
    box.style.transition = "none";
    const glow = () => getComputedStyle(box).boxShadow;
    const theirs = glow();
    box.style.setProperty("--c", "gray");
    return { theirs, plain: glow() };
  });
  assert.match(got.theirs, / 0px 0px 0px 3px/);
  assert.notEqual(got.theirs, got.plain);
  await s.close();
});

test("on a phone a chat opens without the cursor, so no keyboard rises", async () => {
  const s = await openSurface("room", { id: "c:v3", touch: true, size: { width: 420, height: 860 } });
  await s.waitFor("#rm-field");
  assert.notEqual(await s.page.evaluate(() => document.activeElement?.id ?? ""), "rm-field");
  await s.close();
});
