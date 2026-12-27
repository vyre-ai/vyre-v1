// An agent's own chat takes that agent's colour: the top of the window and my own messages. A project's chat stays plain.
// @reads /ui/src/v2/room/room.css
// @reads /ui/src/v2/shell/shell.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

async function look(id: string | undefined, theme: "light" | "dark") {
  const s = await openSurface("room", { ...(id ? { id } : {}), theme });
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
    const project = await look(undefined, theme);
    assert.equal(project.colour, "");
    assert.equal(project.top, "none");
    const agent = await look("c:v3", theme);
    assert.match(agent.colour, /^#[0-9a-f]{6}$/i);
    assert.match(agent.top, /linear-gradient/);
    if (agent.bub) assert.notEqual(agent.bub, project.bub);
  });

test("in a window the colour reaches the window\u2019s sides and top", async () => {
  const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width: 1440, height: 800 } });
  await s.click("[data-act=\"search\"]");
  await s.page.fill(".x7-palq", "Otto");
  await s.page.waitForFunction((() => document.querySelectorAll(".pal-r:not(.ask)").length === 1) as () => unknown);
  await s.page.press(".x7-palq", "Enter");
  await s.waitFor(".v2-room.tinted .rm-comp");
  const gap = await s.page.evaluate(() => {
    const wash = document.querySelector<HTMLElement>(".v2-room.tinted .rm")!;
    const win = wash.closest(".sg-pane")!.getBoundingClientRect();
    const box = wash.getBoundingClientRect();
    const [top = 0, side = 0] = getComputedStyle(wash).borderImageOutset.split(" ").map(parseFloat);
    return { left: box.left - side - win.left, right: win.right - box.right - side, top: box.top - top - win.top };
  });
  assert.ok(gap.left <= 1 && gap.right <= 1 && gap.top <= 1, JSON.stringify(gap));
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a chat opens with the cursor in the box, so the box wears the agent\u2019s ring", async () => {
  const s = await openSurface("room", { id: "c:v3", theme: "dark" });
  await s.waitFor("#rm-field");
  const got = await s.page.evaluate(() => ({ at: document.activeElement?.id ?? "", ring: getComputedStyle(document.querySelector(".rm-comp")!).boxShadow }));
  assert.equal(got.at, "rm-field");
  assert.match(got.ring, /1\.5px/);
  await s.close();
});

test("on a phone a chat opens without the cursor, so no keyboard rises", async () => {
  const s = await openSurface("room", { id: "c:v3", touch: true, size: { width: 420, height: 860 } });
  await s.waitFor("#rm-field");
  assert.notEqual(await s.page.evaluate(() => document.activeElement?.id ?? ""), "rm-field");
  await s.close();
});
