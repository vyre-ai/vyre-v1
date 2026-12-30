// The top of a chat with an agent, as in the drawing: logo, the agent, the topic. The agent opens its page, the topic renames the chat.
// @reads ui/src/v2/shell/windows.ts ui/src/v2/shell/stage-dom.ts ui/src/v2/room/index.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

type Keys = { screenshot(o: { path: string }): Promise<unknown>; mouse: { move(x: number, y: number): Promise<void> } };

for (const [width, theme] of [[1440, "light"], [1440, "dark"], [420, "light"], [420, "dark"]] as const) {
  test("a chat with an agent says who and what at the top, at " + width + " " + theme, async () => {
    const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width, height: 800 }, theme });
    try {
      await s.click('[data-act="search"]');
      await s.page.fill(".x7-palq", "Otto");
      await s.page.waitForFunction((() => document.querySelectorAll(".pal-r:not(.ask)").length === 1) as () => unknown);
      await s.page.press(".x7-palq", "Enter");
      await s.waitFor(".v2-room .rm-comp");
      await s.waitFor(".x7-path [data-act=\"crumb-agent\"]");
      assert.equal(await s.text('.x7-path [data-act="crumb-agent"]'), "Otto");
      const look = await s.page.evaluate<{ fill: string; shadow: string; order: boolean }>((() => {
        const a = document.querySelector('.x7-path [data-act="crumb-agent"]') as HTMLElement;
        const home = document.querySelector(".x7-home") as HTMLElement;
        const c = getComputedStyle(a.parentElement as Element);
        return { fill: c.backgroundColor, shadow: c.boxShadow, order: home.getBoundingClientRect().right <= a.getBoundingClientRect().left };
      }) as () => { fill: string; shadow: string; order: boolean });
      assert.deepEqual(look, { fill: "rgba(0, 0, 0, 0)", shadow: "none", order: true }, "no bubble, and the path follows the logo");
      if (process.env.PICS) await (s.page as unknown as Keys).screenshot({ path: process.env.PICS + "/path-" + width + "-" + theme + ".png" });
      if (width === 1440) {
        const mouse = (s.page as unknown as Keys).mouse;
        const seen = () => s.page.evaluate<string>((() => [".sg-ph [data-act=close]", ".rm-head .rm-copy"].map((q) => getComputedStyle(document.querySelector(q) as Element).opacity).join(" ")) as () => string);
        await mouse.move(700, 500);
        await s.page.waitForFunction((() => getComputedStyle(document.querySelector(".rm-head .rm-copy") as Element).opacity === "0") as () => unknown);
        assert.equal(await seen(), "0 0", "the window buttons are out of the way");
        await mouse.move(1405, 78);
        await s.page.waitForFunction((() => [".sg-ph [data-act=close]", ".rm-head .rm-copy"].every((q) => getComputedStyle(document.querySelector(q) as Element).opacity === "1")) as () => unknown);
        assert.equal(await seen(), "1 1", "and there when the mouse is near");
      }
      await s.click('.x7-path [data-act="crumb-agent"]');
      await s.advance(600);
      if (process.env.PICS) await (s.page as unknown as Keys).screenshot({ path: process.env.PICS + "/agent-" + width + "-" + theme + ".png" });
      await s.waitFor(".v2-team");
      if (width === 1440) {
        // beside the agent page the chat is narrow: the topic may run right up to the window buttons before it is cut
        await s.advance(1200);
        const g = await s.page.evaluate<number>((() => Math.round((document.querySelector(".rm-head .rm-right") as Element).getBoundingClientRect().left - (document.querySelector(".x7-capslot") as Element).getBoundingClientRect().right)) as () => number);
        assert.ok(g >= 0 && g <= 8, "the path ends just before the buttons, not " + g + " px short of them");
      }
      assert.deepEqual(s.errors(), []);
    } finally {
      await s.close();
    }
  });
}

test("a long agent name is shown whole at the top of a chat when there is room", async () => {
  const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width: 1440, height: 800 }, theme: "light" });
  try {
    await s.click("[data-act=\"search\"]");
    await s.page.fill(".x7-palq", "Otto");
    await s.page.waitForFunction((() => document.querySelectorAll(".pal-r:not(.ask)").length === 1) as () => unknown);
    await s.page.press(".x7-palq", "Enter");
    await s.waitFor(".x7-path [data-act=\"crumb-agent\"]");
    const cut = await s.page.evaluate<boolean>((() => {
      const a = document.querySelector(".x7-path [data-act=\"crumb-agent\"]") as HTMLElement;
      (a.querySelector("bdi") as HTMLElement).textContent = "Olivia\u0027s Assistant";
      return a.scrollWidth > a.clientWidth;
    }) as () => boolean);
    assert.equal(cut, false, "the name is cut with the whole top line free");
    if (process.env.PICS) await (s.page as unknown as Keys).screenshot({ path: process.env.PICS + "/long-name.png" });
    assert.deepEqual(s.errors(), []);
  } finally {
    await s.close();
  }
});

test("a chat with an agent that is in no project still opens that agent's browser and terminal", async () => {
  const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width: 1440, height: 800 }, theme: "light" });
  try {
    await s.click("[data-act=\"search\"]");
    await s.page.fill(".x7-palq", "Otto");
    await s.page.waitForFunction((() => document.querySelectorAll(".pal-r:not(.ask)").length === 1) as () => unknown);
    await s.page.press(".x7-palq", "Enter");
    await s.waitFor(".x7-path [data-act=\"crumb-agent\"]");
    const agent = await s.page.evaluate<string>((() => (document.querySelector(".x7-path [data-act=\"crumb-agent\"]") as HTMLElement).dataset["id"] ?? "") as () => string);
    // the button at the top shows only while the agent uses Chrome: an idle agent is reached through the chat's menu
    await s.waitFor(".rm-head [data-act=\"cmopen\"]");
    await s.click(".rm-head [data-act=\"cmopen\"]");
    await s.waitFor("[data-act=\"chromeopen\"]");
    await s.click("[data-act=\"chromeopen\"]");
    await s.waitFor(".v2-work");
    const opened = await s.page.evaluate<string>((() => (document.querySelector(".v2-work")?.closest("article") as HTMLElement).dataset["key"] ?? "") as () => string);
    assert.equal(opened, "work." + agent, "the window is this agent\u0027s own, not the chat\u0027s or an empty one");
    assert.deepEqual(s.errors(), []);
  } finally {
    await s.close();
  }
});
