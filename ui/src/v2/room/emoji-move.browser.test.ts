// Emoji in a chat move once as a message arrives, from a person and from an agent, on the computer and the phone. What was there when the chat opened stays still.
// @reads /ui/src/v2/room/room.css /ui/src/v2/phone/phone.css /ui/src/v2/tokens.css
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const SHOTS = process.env["VYRE_SHOTS"];
async function shoot(page: object, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${name}.png`, await (page as { screenshot(): Promise<Buffer> }).screenshot());
}
type Surface = Awaited<ReturnType<typeof openSurface>>;
/** Each large emoji on the page: how many movements it has, and its size. */
const large = (s: Surface) =>
  s.page.evaluate(() => Array.from(document.querySelectorAll(".big .rm-emo"), (e) => ({ sign: e.textContent, moves: e.getAnimations().length, size: getComputedStyle(e).fontSize })));
const PARTY = "\u{1F389}", SMILE = "\u{1F600}";

for (const theme of ["light", "dark"] as const) {
  test(`computer, ${theme}: my emoji and the agent's answer come large and move once`, async () => {
    const s = await openSurface("room", { id: "web", theme, motion: true, size: { width: 1440, height: 900 } });
    await s.waitFor("#rm-field");
    await s.fill("#rm-field", PARTY);
    await s.press("#rm-field", "Enter");
    await s.waitFor(".md.big .rm-emo.bounce");
    assert.deepEqual(await large(s), [{ sign: PARTY, moves: 1, size: "44px" }, { sign: SMILE, moves: 1, size: "44px" }]);
    await s.page.waitForFunction(() => Array.from(document.querySelectorAll(".big .rm-emo")).every((e) => e.getAnimations().length === 0));
    await shoot(s.page, `emoji-computer-${theme}`);
    // the next message leaves the ones before it still
    await s.fill("#rm-field", `Thanks ${PARTY}`);
    await s.press("#rm-field", "Enter");
    await s.waitFor(".bub:not(.big) .rm-emo");
    assert.deepEqual((await large(s)).map((e) => e.moves), [0, 0]);
    await s.click(".md.big .rm-emo");
    assert.deepEqual((await large(s)).map((e) => e.moves), [0, 1]);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

  test(`phone, ${theme}: what is there stays still, what arrives moves once`, async () => {
    const s = await openSurface("phone", { view: "thread", id: "calls:followup", theme, motion: true, size: { width: 390, height: 844 } });
    await s.waitFor(".ms.me");
    // the chat as the server has it: an old emoji message, and later the new ones that arrive
    await s.page.evaluate(() => {
      type Chat = { messages: object[] };
      type Told = (v: unknown) => void;
      const w = window as unknown as { __more: object[]; __arrive(...m: object[]): void; __v2: { provider: { get(q: string, i?: unknown): Promise<unknown>; watch(q: string, i: unknown, on: Told): () => void } } };
      const { provider } = w.__v2;
      const get = provider.get.bind(provider), watch = provider.watch.bind(provider);
      const withMore = (q: string, r: unknown): unknown => (q === "phone.thread" ? { ...(r as Chat), messages: [...(r as Chat).messages, ...w.__more] } : r);
      w.__more = [{ k: "m", id: "old", by: "mira", at: "9:00", t: "\u2764\uFE0F" }];
      provider.get = async (q, i) => withMore(q, await get(q, i));
      provider.watch = (q, i, on) => {
        const tell: Told = (v) => {
          if (q === "phone.thread") w.__arrive = (...m) => (w.__more.push(...m), tell(v));
          on(withMore(q, v));
        };
        return watch(q, i, tell);
      };
    });
    const open = async (id: string): Promise<void> => void (await s.page.evaluate(`window.__v2.surface.update({ view: "thread", id: "${id}" })`));
    await s.page.evaluate(`window.__v2.surface.update({ view: "home", id: "" })`);
    await s.waitFor(".hm");
    await open("calls:followup");
    await s.waitFor(".ms-t.big .rm-emo.beat");
    assert.deepEqual(await large(s), [{ sign: "\u2764\uFE0F", moves: 0, size: "44px" }]);

    await s.page.evaluate(() => {
      (window as unknown as { __arrive(...m: object[]): void }).__arrive({ k: "m", id: "new1", by: "jordan", at: "9:01", t: "\u{1F389}" }, { k: "m", id: "new2", by: "mira", at: "9:02", t: "\u{1F600}" }, { k: "m", id: "new3", by: "mira", at: "9:02", t: "Booked \u{1F389} for Monday" });
    });
    await s.waitFor(".ms-t.md.big .rm-emo.bounce");
    assert.deepEqual(await large(s), [{ sign: "\u2764\uFE0F", moves: 0, size: "44px" }, { sign: PARTY, moves: 1, size: "44px" }, { sign: SMILE, moves: 1, size: "44px" }]);
    await s.page.waitForFunction(() => Array.from(document.querySelectorAll(".big .rm-emo")).every((e) => e.getAnimations().length === 0));
    await shoot(s.page, `emoji-phone-${theme}`);
    await s.click(".ms.me .big .rm-emo");
    assert.deepEqual((await large(s)).map((e) => e.moves), [0, 1, 0]);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}

test("with movement turned off nothing moves, also not when pressed", async () => {
  const s = await openSurface("room", { id: "web", size: { width: 1440, height: 900 } });
  await (s.page as unknown as { emulateMedia(o: object): Promise<void> }).emulateMedia({ reducedMotion: "reduce" });
  await s.waitFor("#rm-field");
  await s.fill("#rm-field", PARTY);
  await s.press("#rm-field", "Enter");
  await s.waitFor(".md.big .rm-emo");
  await s.click(".bub.big .rm-emo");
  assert.deepEqual((await large(s)).map((e) => e.moves), [0, 0]);
  await s.close();
});
